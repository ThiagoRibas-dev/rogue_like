/**
 * @file Polymorphic Tome of Battle Martial Counter unit registry (`MARTIAL_COUNTER_UNITS`).
 * Pure leaf registry receiving optional higher-level hooks (`MartialCounterExecutionHooks`)
 * so `maneuver_counter_units.ts`, `immediate_reactions.ts`, and `pending_reaction_resolver.ts`
 * compose cleanly with zero circular imports (`lint:arch`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { displaceEntityStep } from '../../../systems/movement_displacement.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHandWieldSlot } from '../../../utils/equipment.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { computeActorTacticalLandSpeedFt } from '../cartridge/action_budget_hydration.ts';
import { DND35E_FEATURE_TAG, DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { isTargetWithinMeleeReach, measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE, SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemDefinition } from '../srd_registry.ts';
import type { SaveType, StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35CounterKind,
  type DnD35ManeuverCounterProfile,
  type DnD35ManeuverDefinition
} from '../types/dnd35e_system.types.ts';
import { computeLeafCounterMeleeAttackBonus, computeLeafCounterSkillBonus } from './maneuver_counter_context.ts';

/** Optional lazy execution hooks supplied by higher-level callers to avoid circular dependencies. */
export interface MartialCounterExecutionHooks {
  readonly findBestEvadeTile?:
    | ((
        state: GameState,
        defenderId: EntityId,
        defenderPos: PositionComponent,
        threatPos: PositionComponent,
        maxTiles: number
      ) => { readonly x: number; readonly y: number } | undefined)
    | undefined;
  readonly findBestApproachTile?:
    | ((
        state: GameState,
        moverId: EntityId,
        moverPos: PositionComponent,
        targetPos: PositionComponent,
        maxTiles: number
      ) => { readonly x: number; readonly y: number } | undefined)
    | undefined;
  readonly resolveSkillBonus?: ((state: GameState, actorId: EntityId, skillId: string) => number) | undefined;
  readonly resolveMeleeAttackBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly resolveShieldAcBonus?: ((state: GameState, actorId: EntityId) => number) | undefined;
  readonly executeCounterAttack?:
    | ((
        state: GameState,
        reactorId: EntityId,
        targetId: EntityId,
        options?: { readonly attackBonusOffset?: number | undefined }
      ) => { readonly state: GameState; readonly success: boolean; readonly hit?: boolean | undefined })
    | undefined;
  readonly executeTouchCounterAttack?:
    | ((
        state: GameState,
        reactorId: EntityId,
        targetId: EntityId,
        damageDice: string,
        damageType: string
      ) => { readonly state: GameState; readonly success: boolean })
    | undefined;
  readonly applyImmediateBuffEffect?:
    | ((params: {
        readonly state: GameState;
        readonly reactorId: EntityId;
        readonly maneuverDef: DnD35ManeuverDefinition;
        readonly counterProfile: DnD35ManeuverCounterProfile;
        readonly initiatorLevel: number;
        readonly selfTags: ReadonlyArray<string>;
        readonly statModifiers: ReadonlyArray<StatModifier>;
      }) => GameState)
    | undefined;
}

/** Normalized execution context passed to a `MartialCounterUnit`. */
export interface MartialCounterUnitContext {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly maneuverDef: DnD35ManeuverDefinition;
  readonly counterProfile: DnD35ManeuverCounterProfile;
  readonly initiatorLevel: number;
  readonly selfTags: ReadonlyArray<string>;
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly isOnTurn: boolean;
  readonly saveType?: SaveType | undefined;
  readonly attackerId?: EntityId | undefined;
  readonly vacatedTile?: { readonly x: number; readonly y: number } | undefined;
  readonly forcedNaturalRoll?: number | undefined;
  readonly hooks?: MartialCounterExecutionHooks | undefined;
}

/** Outcome returned by a polymorphic `MartialCounterUnit.execute` call. */
export interface MartialCounterExecuteResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly saveBonus?: number | undefined;
  readonly replacementSaveTotal?: number | undefined;
  readonly replacementSaveNaturalRoll?: number | undefined;
  readonly replacementAllowAutoFailOnOne?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly allyAcBonus?: number | undefined;
  readonly selfAcBonus?: number | undefined;
  readonly attackerAttackBonus?: number | undefined;
  readonly aooProvokeCounterActive?: boolean | undefined;
  readonly defenderTeleportedOutOfReach?: boolean | undefined;
  readonly attackNegated?: boolean | undefined;
}

/** Self-contained polymorphic unit for one Tome of Battle Counter kind (`AGENTS.md` Rule #21). */
export interface MartialCounterUnit {
  readonly kind: DnD35CounterKind;
  readonly canTrigger: (ctx: MartialCounterUnitContext) => boolean;
  readonly execute: (ctx: MartialCounterUnitContext) => MartialCounterExecuteResult;
}

/** Aggregate result returned by `evaluateSaveMartialCounters` / `evaluateAttackMartialCounters`. */
export interface MartialCounterEvaluationResult {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly promptedForReaction: boolean;
  readonly triggeredManeuverName?: string | undefined;
  readonly saveBonus: number;
  readonly replacementSaveTotal?: number | undefined;
  readonly replacementSaveNaturalRoll?: number | undefined;
  readonly replacementAllowAutoFailOnOne?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly allyAcBonus?: number | undefined;
  readonly selfAcBonus?: number | undefined;
  readonly attackerAttackBonus?: number | undefined;
  readonly aooProvokeCounterActive?: boolean | undefined;
  readonly defenderTeleportedOutOfReach: boolean;
  readonly attackNegated: boolean;
}

function isFlatFootedWithoutUncanny(ctx: MartialCounterUnitContext): boolean {
  if (
    ctx.selfTags.includes(DND35E_FEATURE_TAG.UncannyDodge) ||
    ctx.selfTags.includes(DND35E_FEATURE_TAG.ImprovedUncannyDodge)
  ) {
    return false;
  }
  const dnd = getDnD35EntityData(ctx.state, ctx.reactorId);
  return dnd.actionBudget?.isFlatFooted === true || ctx.selfTags.includes('condition:flat_footed');
}

/** Computes a counter's effective flat bonus, optionally scaling by Initiator Level (`flatBonusScalesWithIl`). */
export function resolveEffectiveCounterFlatBonus(profile: DnD35ManeuverCounterProfile, initiatorLevel: number): number {
  return profile.flatBonus + (profile.flatBonusScalesWithIl ? initiatorLevel : 0);
}

function resolveCounterSkillBonus(ctx: MartialCounterUnitContext, skillId: string): number {
  const base =
    ctx.hooks?.resolveSkillBonus?.(ctx.state, ctx.reactorId, skillId) ??
    computeLeafCounterSkillBonus(ctx.state, ctx.reactorId, skillId, ctx.statModifiers);
  return base + resolveEffectiveCounterFlatBonus(ctx.counterProfile, ctx.initiatorLevel);
}

function hasEquippedManufacturedWeapon(state: GameState, actorId: EntityId): boolean {
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equip) return false;
  const sysContent = getDnD35SystemContent(state.campaign);
  for (const slot of equip.slots) {
    if (!isHandWieldSlot(slot)) continue;
    if (slot.equippedItem === null) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = sysContent?.items?.[itemComp.itemId] ?? state.campaign.items[itemComp.itemId];
    if (!itemDef) continue;
    const tags = itemDef.tags ?? [];
    if (tags.includes('natural') || tags.includes('unarmed')) continue;
    if (itemDef.category === 'weapon' || tags.includes('weapon')) return true;
  }
  return false;
}

function hasEquippedShield(state: GameState, actorId: EntityId): boolean {
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equip) return false;
  for (const slot of equip.slots) {
    if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = getDnD35ItemDefinition(state.campaign, itemComp.itemId);
    if (!itemDef) continue;
    const cat = itemDef.armorStats?.armorCategory;
    if (cat === 'shield' || cat === 'tower_shield' || (itemDef.tags ?? []).includes('shield')) {
      return true;
    }
  }
  return (getDnD35EntityData(state, actorId).shieldBonus ?? 0) > 0;
}

function findAdjacentRedirectTarget(state: GameState, reactorId: EntityId, attackerId: EntityId): EntityId | undefined {
  const rPos = getComponent(state, reactorId, ComponentType.Position) as PositionComponent | undefined;
  if (!rPos) return undefined;
  const rW = Math.max(1, rPos.footprintWidth ?? 1);
  const rH = Math.max(1, rPos.footprintHeight ?? 1);
  let fallbackAdjacent: EntityId | undefined;
  for (const candId of state.entities) {
    if (candId === reactorId || candId === attackerId) continue;
    if (getComponent(state, candId, ComponentType.Death) !== undefined) continue;
    const candFighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!candFighter || candFighter.hp <= 0) continue;
    const cPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!cPos) continue;
    const distFt = measureFootprintToFootprintDistanceFt(
      rPos.x,
      rPos.y,
      rW,
      rH,
      cPos.x,
      cPos.y,
      Math.max(1, cPos.footprintWidth ?? 1),
      Math.max(1, cPos.footprintHeight ?? 1)
    );
    if (distFt > FEET_PER_GRID_SQUARE) continue;
    if (isTargetWithinMeleeReach(state, attackerId, candId).inReach) {
      return candId;
    }
    if (fallbackAdjacent === undefined) {
      fallbackAdjacent = candId;
    }
  }
  return fallbackAdjacent;
}

function resolveEvadeMaxTiles(ctx: MartialCounterUnitContext): number {
  const distanceFt =
    ctx.counterProfile.useActorSpeed === true
      ? computeActorTacticalLandSpeedFt(
          ctx.state,
          ctx.reactorId,
          getDnD35EntityData(ctx.state, ctx.reactorId).movementModes?.land
        )
      : ctx.counterProfile.extraStepFt;
  return Math.max(1, Math.floor(distanceFt / FEET_PER_GRID_SQUARE));
}

function isTileUnoccupiedByLivingActor(state: Readonly<GameState>, x: number, y: number, z: number): boolean {
  const entities = getEntitiesAtPosition(state as GameState, x, y, z);
  for (const eid of entities) {
    if (getComponent(state, eid, ComponentType.Death) !== undefined) continue;
    const fighter = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter && fighter.hp > 0) return false;
  }
  return true;
}

const OPPOSED_PUSH_DISTANCE_TILES = 2;
const OPPOSED_PUSH_SIZE_BONUS = 4;
const OPPOSED_PUSH_LOSS_ATTACK_BONUS = 2;

/** Exhaustive polymorphic registry of all 10 Tome of Battle counter execution families. */
export const MARTIAL_COUNTER_UNITS: Readonly<Record<DnD35CounterKind, MartialCounterUnit>> = {
  skill_replaces_save: {
    kind: 'skill_replaces_save',
    canTrigger: (ctx) =>
      ctx.counterProfile.skillId !== undefined &&
      ctx.saveType !== undefined &&
      (ctx.counterProfile.replacesSaveType === undefined || ctx.counterProfile.replacesSaveType === ctx.saveType),
    execute: (ctx) => {
      const skillId = ctx.counterProfile.skillId;
      if (!skillId) return { state: ctx.state, success: false };
      const bonus = resolveCounterSkillBonus(ctx, skillId);
      const roll = rollD20('skill_check', bonus, ctx.forcedNaturalRoll);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (${skillId} check ${roll.naturalRoll} + ${bonus} = ${roll.total}) in place of ${ctx.saveType?.toUpperCase() ?? 'save'}!`,
        MessageLogCategory.System
      );
      return {
        state: next,
        success: true,
        replacementSaveTotal: roll.total,
        replacementSaveNaturalRoll: roll.naturalRoll,
        replacementAllowAutoFailOnOne: ctx.counterProfile.allowAutoFailOnOne
      };
    }
  },
  attack_replaces_ac: {
    kind: 'attack_replaces_ac',
    canTrigger: (ctx) => ctx.attackerId !== undefined && !isFlatFootedWithoutUncanny(ctx),
    execute: (ctx) => {
      const atkBonus =
        (ctx.hooks?.resolveMeleeAttackBonus?.(ctx.state, ctx.reactorId) ??
          computeLeafCounterMeleeAttackBonus(ctx.state, ctx.reactorId, ctx.statModifiers)) +
        resolveEffectiveCounterFlatBonus(ctx.counterProfile, ctx.initiatorLevel);
      const roll = rollD20('attack', atkBonus, ctx.forcedNaturalRoll);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (attack roll ${roll.naturalRoll} + ${atkBonus} = ${roll.total}) as AC floor!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, defenseAcFloor: roll.total };
    }
  },
  skill_replaces_ac: {
    kind: 'skill_replaces_ac',
    canTrigger: (ctx) =>
      ctx.attackerId !== undefined && ctx.counterProfile.skillId !== undefined && !isFlatFootedWithoutUncanny(ctx),
    execute: (ctx) => {
      const skillId = ctx.counterProfile.skillId;
      if (!skillId) return { state: ctx.state, success: false };
      const bonus = resolveCounterSkillBonus(ctx, skillId);
      const roll = rollD20('skill_check', bonus, ctx.forcedNaturalRoll);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (${skillId} check ${roll.total}) as AC floor!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, defenseAcFloor: roll.total };
    }
  },
  evade_step_or_teleport: {
    kind: 'evade_step_or_teleport',
    canTrigger: (ctx) => {
      if (!ctx.attackerId) return false;
      const defPos = getComponent(ctx.state, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      if (!defPos || !atkPos) return false;
      if (ctx.counterProfile.evadeMode === 'into_vacated_square') {
        return (
          ctx.vacatedTile !== undefined &&
          isTileUnoccupiedByLivingActor(ctx.state, ctx.vacatedTile.x, ctx.vacatedTile.y, defPos.z ?? 0)
        );
      }
      const maxTiles = resolveEvadeMaxTiles(ctx);
      if (ctx.counterProfile.evadeMode === 'adjacent_to_attacker') {
        return Boolean(ctx.hooks?.findBestApproachTile?.(ctx.state, ctx.reactorId, defPos, atkPos, maxTiles));
      }
      return Boolean(ctx.hooks?.findBestEvadeTile?.(ctx.state, ctx.reactorId, defPos, atkPos, maxTiles));
    },
    execute: (ctx) => {
      if (!ctx.attackerId) return { state: ctx.state, success: false };
      const defPos = getComponent(ctx.state, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const atkPos = getComponent(ctx.state, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      if (!defPos || !atkPos) return { state: ctx.state, success: false };
      if (ctx.counterProfile.evadeMode === 'into_vacated_square') {
        if (
          ctx.vacatedTile === undefined ||
          !isTileUnoccupiedByLivingActor(ctx.state, ctx.vacatedTile.x, ctx.vacatedTile.y, defPos.z ?? 0)
        ) {
          return { state: ctx.state, success: false };
        }
        const movedRes = displaceEntityStep({
          state: ctx.state,
          entityId: ctx.reactorId,
          targetX: ctx.vacatedTile.x,
          targetY: ctx.vacatedTile.y,
          context: {
            mode: 'voluntary_walk',
            isForced: false,
            provokesAoO: false,
            sourceEntityId: ctx.reactorId
          }
        });
        if (!movedRes.moved) return { state: ctx.state, success: false };
        const name = resolveEntityDisplayName(movedRes.state, ctx.reactorId, 'Initiator');
        let next = addFloatingText(movedRes.state, ctx.reactorId, 'FOLLOW!', '#74b9ff');
        next = addMessage(
          next,
          `[Counter] ${name} steps into the vacated square (${ctx.vacatedTile.x}, ${ctx.vacatedTile.y}) via ${ctx.maneuverDef.name}!`,
          MessageLogCategory.System
        );
        const stillInReach = isTargetWithinMeleeReach(next, ctx.attackerId, ctx.reactorId).inReach;
        return { state: next, success: true, defenderTeleportedOutOfReach: !stillInReach };
      }
      const maxTiles = resolveEvadeMaxTiles(ctx);
      const isApproach = ctx.counterProfile.evadeMode === 'adjacent_to_attacker';
      const isStepAway = ctx.counterProfile.evadeMode === 'step_away';
      const tile = isApproach
        ? ctx.hooks?.findBestApproachTile?.(ctx.state, ctx.reactorId, defPos, atkPos, maxTiles)
        : ctx.hooks?.findBestEvadeTile?.(ctx.state, ctx.reactorId, defPos, atkPos, maxTiles);
      if (!tile) return { state: ctx.state, success: false };
      const movedRes = displaceEntityStep({
        state: ctx.state,
        entityId: ctx.reactorId,
        targetX: tile.x,
        targetY: tile.y,
        context: {
          mode: isStepAway ? 'voluntary_walk' : 'teleport',
          isForced: false,
          provokesAoO: false,
          sourceEntityId: ctx.reactorId
        }
      });
      if (!movedRes.moved) return { state: ctx.state, success: false };
      const name = resolveEntityDisplayName(movedRes.state, ctx.reactorId, 'Initiator');
      let next = addFloatingText(movedRes.state, ctx.reactorId, isApproach ? 'PURSUIT!' : 'EVADE!', '#74b9ff');
      next = addMessage(
        next,
        `[Counter] ${name} ${isApproach ? 'flashes adjacent via' : 'evades via'} ${ctx.maneuverDef.name} to (${tile.x}, ${tile.y})!`,
        MessageLogCategory.System
      );
      const stillInReach = isTargetWithinMeleeReach(next, ctx.attackerId, ctx.reactorId).inReach;
      return { state: next, success: true, defenderTeleportedOutOfReach: !stillInReach };
    }
  },
  immediate_buff_or_effect: {
    kind: 'immediate_buff_or_effect',
    canTrigger: (ctx) => {
      if (ctx.counterProfile.requireShieldEquipped === true && !hasEquippedShield(ctx.state, ctx.reactorId)) {
        return false;
      }
      return true;
    },
    execute: (ctx) => {
      if (ctx.counterProfile.requireShieldEquipped === true && !hasEquippedShield(ctx.state, ctx.reactorId)) {
        return { state: ctx.state, success: false };
      }
      if (ctx.counterProfile.selfAcBonus !== undefined) {
        const selfAcBonus = ctx.counterProfile.selfAcBonus;
        const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
        const next = addMessage(
          ctx.state,
          `[Counter] ${actorName} uses ${ctx.maneuverDef.name} (+${selfAcBonus} dodge AC against this attack)!`,
          MessageLogCategory.System
        );
        return { state: next, success: true, allyAcBonus: selfAcBonus, selfAcBonus };
      }
      const effectiveBonus = resolveEffectiveCounterFlatBonus(ctx.counterProfile, ctx.initiatorLevel);
      if (ctx.counterProfile.allyAcBonusMode === 'shield_plus_flat') {
        const shieldAc =
          ctx.hooks?.resolveShieldAcBonus?.(ctx.state, ctx.reactorId) ??
          getDnD35EntityData(ctx.state, ctx.reactorId).shieldBonus;
        const allyAcBonus = shieldAc + effectiveBonus;
        const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
        const next = addMessage(
          ctx.state,
          `[Counter] ${actorName} interposes with ${ctx.maneuverDef.name} (+${allyAcBonus} AC to ally)!`,
          MessageLogCategory.System
        );
        return { state: next, success: true, allyAcBonus };
      }
      if (ctx.counterProfile.allyAcBonusMode === 'flat' && effectiveBonus !== 0) {
        const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
        const next = addMessage(
          ctx.state,
          `[Counter] ${actorName} shields ally with ${ctx.maneuverDef.name} (+${effectiveBonus} AC)!`,
          MessageLogCategory.System
        );
        return { state: next, success: true, allyAcBonus: effectiveBonus };
      }
      if (ctx.counterProfile.allyAcBonusMode === 'attack_roll') {
        const atkBonus =
          (ctx.hooks?.resolveMeleeAttackBonus?.(ctx.state, ctx.reactorId) ??
            computeLeafCounterMeleeAttackBonus(ctx.state, ctx.reactorId, ctx.statModifiers)) + effectiveBonus;
        const roll = rollD20('attack', atkBonus, ctx.forcedNaturalRoll);
        const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
        const next = addMessage(
          ctx.state,
          `[Counter] ${actorName} intercepts for ally with ${ctx.maneuverDef.name} (attack roll ${roll.naturalRoll} + ${atkBonus} = ${roll.total} AC floor)!`,
          MessageLogCategory.System
        );
        return { state: next, success: true, defenseAcFloor: roll.total };
      }
      if (ctx.hooks?.applyImmediateBuffEffect) {
        return {
          state: ctx.hooks.applyImmediateBuffEffect(ctx),
          success: true,
          ...(ctx.saveType !== undefined && effectiveBonus !== 0 ? { saveBonus: effectiveBonus } : {})
        };
      }
      const sourcePath = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${ctx.maneuverDef.id}`;
      const next = applyStatusEffect(
        ctx.state,
        ctx.reactorId,
        sourcePath,
        ctx.counterProfile.statusDurationRounds,
        ctx.reactorId,
        undefined,
        {
          displayName: ctx.maneuverDef.name,
          sourcePath,
          casterLevel: ctx.initiatorLevel,
          replaceExisting: true,
          polarity: 'buff'
        }
      );
      return {
        state: next,
        success: true,
        ...(ctx.saveType !== undefined && effectiveBonus !== 0 ? { saveBonus: effectiveBonus } : {})
      };
    }
  },
  counter_melee_strike: {
    kind: 'counter_melee_strike',
    canTrigger: (ctx) => {
      if (!ctx.attackerId) return false;
      if (ctx.counterProfile.requireShieldEquipped === true && !hasEquippedShield(ctx.state, ctx.reactorId)) {
        return false;
      }
      if (!isTargetWithinMeleeReach(ctx.state, ctx.reactorId, ctx.attackerId).inReach) return false;
      if (ctx.counterProfile.touchDamageDice) {
        return ctx.hooks?.executeTouchCounterAttack !== undefined || ctx.hooks?.executeCounterAttack !== undefined;
      }
      return ctx.hooks?.executeCounterAttack !== undefined;
    },
    execute: (ctx) => {
      if (!ctx.attackerId) return { state: ctx.state, success: false };
      if (ctx.counterProfile.requireShieldEquipped === true && !hasEquippedShield(ctx.state, ctx.reactorId)) {
        return { state: ctx.state, success: false };
      }
      if (!isTargetWithinMeleeReach(ctx.state, ctx.reactorId, ctx.attackerId).inReach) {
        return { state: ctx.state, success: false };
      }
      if (ctx.counterProfile.touchDamageDice && ctx.hooks?.executeTouchCounterAttack) {
        const res = ctx.hooks.executeTouchCounterAttack(
          ctx.state,
          ctx.reactorId,
          ctx.attackerId,
          ctx.counterProfile.touchDamageDice,
          ctx.counterProfile.touchDamageType ?? 'fire'
        );
        return { state: res.state, success: res.success };
      }
      if (!ctx.hooks?.executeCounterAttack) return { state: ctx.state, success: false };
      const counterOpts =
        ctx.counterProfile.attackPenalty !== 0 ? { attackBonusOffset: ctx.counterProfile.attackPenalty } : undefined;
      const res = ctx.hooks.executeCounterAttack(ctx.state, ctx.reactorId, ctx.attackerId, counterOpts);
      const negates = ctx.counterProfile.negatesTriggeringAttackOnHit === true && res.hit === true;
      return { state: res.state, success: res.success, ...(negates ? { attackNegated: true } : {}) };
    }
  },
  reroll_attack_or_save: {
    kind: 'reroll_attack_or_save',
    canTrigger: () => true,
    execute: (ctx) => {
      const effectiveBonus = resolveEffectiveCounterFlatBonus(ctx.counterProfile, ctx.initiatorLevel);
      return {
        state: ctx.state,
        success: true,
        ...(effectiveBonus !== 0 ? { saveBonus: effectiveBonus } : {})
      };
    }
  },
  deflect_or_redirect_attack: {
    kind: 'deflect_or_redirect_attack',
    canTrigger: (ctx) => {
      if (ctx.attackerId === undefined) return false;
      if (ctx.counterProfile.requireArmedMeleeAttack === true) {
        return hasEquippedManufacturedWeapon(ctx.state, ctx.attackerId);
      }
      return true;
    },
    execute: (ctx) => {
      if (ctx.attackerId === undefined) return { state: ctx.state, success: false };
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      if (ctx.counterProfile.opposedAttackRoll === true) {
        const reactorBonus =
          (ctx.hooks?.resolveMeleeAttackBonus?.(ctx.state, ctx.reactorId) ??
            computeLeafCounterMeleeAttackBonus(ctx.state, ctx.reactorId, ctx.statModifiers)) +
          resolveEffectiveCounterFlatBonus(ctx.counterProfile, ctx.initiatorLevel);
        const reactorRoll = rollD20('attack', reactorBonus, ctx.forcedNaturalRoll);
        const attackerMods = getDnD35EntityData(ctx.state, ctx.attackerId).statModifiers ?? [];
        const attackerBonus =
          ctx.hooks?.resolveMeleeAttackBonus?.(ctx.state, ctx.attackerId) ??
          computeLeafCounterMeleeAttackBonus(ctx.state, ctx.attackerId, attackerMods);
        const attackerRoll = rollD20('attack', attackerBonus);
        if (reactorRoll.total <= attackerRoll.total) {
          const missState = addMessage(
            ctx.state,
            `[Counter] ${actorName} fails to deflect with ${ctx.maneuverDef.name} (${reactorRoll.total} vs ${attackerRoll.total}).`,
            MessageLogCategory.CombatMiss
          );
          return { state: missState, success: true, attackNegated: false };
        }
      }
      let next = addMessage(
        ctx.state,
        `[Counter] ${actorName} deflects the incoming attack with ${ctx.maneuverDef.name}!`,
        MessageLogCategory.CombatMiss
      );
      if (ctx.counterProfile.reflectDamageToAttacker === true && ctx.hooks?.executeCounterAttack) {
        const atkName = resolveEntityDisplayName(next, ctx.attackerId, 'Attacker');
        const reflectRes = ctx.hooks.executeCounterAttack(next, ctx.attackerId, ctx.attackerId);
        next = addMessage(
          reflectRes.state,
          `[Counter] ${actorName} turns ${atkName}'s own blow back against them via ${ctx.maneuverDef.name}!`,
          MessageLogCategory.CombatHit
        );
      }
      if (ctx.counterProfile.redirectToAdjacentTarget === true && ctx.hooks?.executeCounterAttack) {
        const redirectTargetId = findAdjacentRedirectTarget(next, ctx.reactorId, ctx.attackerId);
        if (redirectTargetId !== undefined) {
          const targetName = resolveEntityDisplayName(next, redirectTargetId, 'Target');
          const redirRes = ctx.hooks.executeCounterAttack(next, ctx.reactorId, redirectTargetId);
          next = addMessage(
            redirRes.state,
            `[Counter] ${actorName} redirects the deflected blow into ${targetName} via ${ctx.maneuverDef.name}!`,
            MessageLogCategory.CombatHit
          );
        }
      }
      return { state: next, success: true, attackNegated: true };
    }
  },
  opposed_ability_push: {
    kind: 'opposed_ability_push',
    canTrigger: (ctx) => ctx.attackerId !== undefined,
    execute: (ctx) => {
      if (ctx.attackerId === undefined) return { state: ctx.state, success: false };
      const reactorData = getDnD35EntityData(ctx.state, ctx.reactorId);
      const attackerData = getDnD35EntityData(ctx.state, ctx.attackerId);
      const reactorSizeRank = SIZE_METRICS[reactorData.sizeCategory ?? 'medium']?.rankIndex ?? 0;
      const attackerSizeRank = SIZE_METRICS[attackerData.sizeCategory ?? 'medium']?.rankIndex ?? 0;
      const rStrMod = computeAbilityModifier(computeEffectiveAbilityScore(reactorData.abilityScores.str));
      const rDexMod = computeAbilityModifier(computeEffectiveAbilityScore(reactorData.abilityScores.dex));
      const rStrTotal = rStrMod + (reactorSizeRank > attackerSizeRank ? OPPOSED_PUSH_SIZE_BONUS : 0);
      const rDexTotal = rDexMod + (reactorSizeRank < attackerSizeRank ? OPPOSED_PUSH_SIZE_BONUS : 0);
      const useStr = rStrTotal >= rDexTotal;
      const reactorBonus =
        (useStr ? rStrTotal : rDexTotal) + resolveEffectiveCounterFlatBonus(ctx.counterProfile, ctx.initiatorLevel);
      const aStrMod = computeAbilityModifier(computeEffectiveAbilityScore(attackerData.abilityScores.str));
      const aDexMod = computeAbilityModifier(computeEffectiveAbilityScore(attackerData.abilityScores.dex));
      const attackerBonus = useStr
        ? aStrMod + (attackerSizeRank > reactorSizeRank ? OPPOSED_PUSH_SIZE_BONUS : 0)
        : aDexMod + (attackerSizeRank < reactorSizeRank ? OPPOSED_PUSH_SIZE_BONUS : 0);
      const abilityLabel = useStr ? 'Str' : 'Dex';
      const reactorRoll = rollD20('ability_check', reactorBonus, ctx.forcedNaturalRoll);
      const attackerRoll = rollD20('ability_check', attackerBonus);
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const attackerName = resolveEntityDisplayName(ctx.state, ctx.attackerId, 'Attacker');

      if (reactorRoll.total < attackerRoll.total) {
        const lossState = addMessage(
          ctx.state,
          `[Counter] ${actorName} loses the ${abilityLabel} check for ${ctx.maneuverDef.name} (${reactorRoll.total} vs ${attackerRoll.total}); ${attackerName} gains +${OPPOSED_PUSH_LOSS_ATTACK_BONUS} on the charge attack!`,
          MessageLogCategory.CombatMiss
        );
        return {
          state: lossState,
          success: true,
          attackNegated: false,
          attackerAttackBonus: OPPOSED_PUSH_LOSS_ATTACK_BONUS
        };
      }

      let next = ctx.state;
      const rPos = getComponent(next, ctx.reactorId, ComponentType.Position) as PositionComponent | undefined;
      const aPos = getComponent(next, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
      if (rPos && aPos) {
        const stepX = Math.sign(aPos.x - rPos.x);
        const stepY = Math.sign(aPos.y - rPos.y);
        if (stepX !== 0 || stepY !== 0) {
          for (let step = 0; step < OPPOSED_PUSH_DISTANCE_TILES; step++) {
            const curPos = getComponent(next, ctx.attackerId, ComponentType.Position) as PositionComponent | undefined;
            if (!curPos) break;
            const pushed = displaceEntityStep({
              state: next,
              entityId: ctx.attackerId,
              targetX: curPos.x + stepX,
              targetY: curPos.y + stepY,
              context: {
                mode: 'forced_push',
                isForced: true,
                provokesAoO: false,
                sourceEntityId: ctx.reactorId
              }
            });
            if (!pushed.moved) break;
            next = pushed.state;
          }
        }
      }
      next = addFloatingText(next, ctx.attackerId, 'REPELLED!', '#74b9ff');
      next = addMessage(
        next,
        `[Counter] ${actorName} wins the ${abilityLabel} check for ${ctx.maneuverDef.name} (${reactorRoll.total} vs ${attackerRoll.total}), negating the attack and pushing ${attackerName} back 10 ft!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, attackNegated: true };
    }
  },
  aoo_provoke_counter: {
    kind: 'aoo_provoke_counter',
    canTrigger: (ctx) => ctx.attackerId !== undefined,
    execute: (ctx) => {
      if (ctx.attackerId === undefined) return { state: ctx.state, success: false };
      const actorName = resolveEntityDisplayName(ctx.state, ctx.reactorId, 'Initiator');
      const next = addMessage(
        ctx.state,
        `[Counter] ${actorName} baits the incoming AoO with ${ctx.maneuverDef.name}!`,
        MessageLogCategory.System
      );
      return { state: next, success: true, aooProvokeCounterActive: true };
    }
  }
};
