import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { queryActiveFieldsAtPosition } from '../../../systems/field.system.ts';
import { createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getEntityMovementModes } from '../../../systems/movement_displacement.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { ComponentType, type DamageComponent, type InteractionChain } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveActorSkillCheckWithReactions } from '../skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import {
  addProneCondition,
  consumeOneChargeOrDestroyActorItem,
  deployTacticalFloorHazardItem,
  resolveFootwearArmorContribution,
  resolveItemTags
} from './floor_hazard_item_utils.ts';
import { applyAndConsumeWeaponCoatingOnHit } from './weapon_coating_on_hit.ts';
import { resolveCraftAlchemyPotionIdentification, resolveDipWeaponCoating } from './weapon_coating_resolver.ts';

export {
  applyAndConsumeWeaponCoatingOnHit,
  consumeOneChargeOrDestroyActorItem,
  deployTacticalFloorHazardItem,
  resolveCraftAlchemyPotionIdentification,
  resolveDipWeaponCoating
};

/** SRD Caltrops base attack bonus (`+0`). */
const CALTROPS_ATTACK_BONUS = 0;

/** SRD Caltrops pierce damage (`1`). */
const CALTROPS_PIERCE_DAMAGE = 1;

/** SRD Caltrops limping wound duration in turns (`14400` = 24 hours unless cured by DC 15 Heal or 8h rest). */
const CALTROPS_LIMP_DURATION_TURNS = 14400;

/** SRD Marbles / Slippery Ice Balance check DC (`10`). */
const MARBLES_BALANCE_DC = 10;

/** SRD Grease Balance / Reflex check DC (`15`). */
const GREASE_BALANCE_DC = 15;

/** Movement context flags evaluated when stepping onto floor hazards. */
export interface FloorStepHazardContext {
  readonly isHalfSpeedOrSlower?: boolean | undefined;
  readonly isChargingOrRunning?: boolean | undefined;
  readonly interaction?: InteractionChain | undefined;
}

/**
 * Resolves stepping onto a square containing `caltrops` (either as a floor field or a dropped `caltrops_hazard` item):
 * - Moving at half-speed or slower safely avoids caltrops without triggering an attack roll (`PHB p. 126`).
 * - Caltrops make a `BAB +0` attack against the mover's **Foot AC** (`dag.dagResult.acBreakdown.footAC + footwearBonus`,
 *   ignoring armor, shield, and deflection bonuses per SRD, `+2` if wearing shoes/boots).
 * - On hit, deals `1` piercing damage, applies `'limping'` (`50%` movement speed), and immediately halts
 *   charging or running movement (`haltMovement: true`).
 *
 * @param state Current immutable GameState.
 * @param entityId Moving actor EntityId.
 * @param x Destination X coordinate.
 * @param y Destination Y coordinate.
 * @param forcedD20 Optional deterministic `1..20` roll override.
 * @param context Optional movement context (`isHalfSpeedOrSlower`, `isChargingOrRunning`, `interaction`).
 * @returns Updated GameState, whether caltrops attacked, whether they hit, and whether movement must halt.
 */
export function resolveCaltropsStepHazard(
  state: GameState,
  entityId: EntityId,
  x: number,
  y: number,
  forcedD20?: number,
  context?: FloorStepHazardContext,
  z?: number
): {
  readonly state: GameState;
  readonly triggered: boolean;
  readonly hit: boolean;
  readonly haltMovement: boolean;
} {
  if (context?.isHalfSpeedOrSlower === true) {
    return { state, triggered: false, hit: false, haltMovement: false };
  }

  const modes = getEntityMovementModes(state, entityId);
  if (modes?.fly !== undefined && modes.fly > 0) {
    return { state, triggered: false, hit: false, haltMovement: false };
  }

  const pos = getComponent(state, entityId, ComponentType.Position);
  const resolvedZ = z ?? pos?.z ?? 0;
  const activeFields = queryActiveFieldsAtPosition(state, x, y, resolvedZ);
  const caltropFieldEntry = activeFields.find((f) => f.field.fieldType === 'caltrops');
  const tileEntities = getEntitiesAtPosition(state, x, y, resolvedZ);
  const caltropItemId = tileEntities.find((eid) => resolveItemTags(state, eid).includes('caltrops_hazard'));

  if (!caltropFieldEntry && caltropItemId === undefined) {
    return { state, triggered: false, hit: false, haltMovement: false };
  }

  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const baseFootAc = dag?.dagResult.acBreakdown.footAC ?? 10 + (dag?.dagResult.acBreakdown.sizeContribution ?? 0);
  const footwearBonus = resolveFootwearArmorContribution(state, entityId);
  const targetFootAc = baseFootAc + footwearBonus;

  const roll = rollD20('attack', CALTROPS_ATTACK_BONUS, forcedD20);
  const actorName = resolveEntityDisplayName(state, entityId, 'The mover');
  const hit = roll.naturalRoll === 20 || (roll.naturalRoll !== 1 && roll.total >= targetFootAc);

  if (!hit) {
    return {
      state: addMessage(
        state,
        `Caltrops clatter underfoot (${roll.total} vs Foot AC ${targetFootAc}) without piercing ${actorName}.`,
        MessageLogCategory.CombatMiss
      ),
      triggered: true,
      hit: false,
      haltMovement: false
    };
  }

  const sourceEntityId = caltropFieldEntry?.field.sourceEntityId;
  const baseChain =
    caltropFieldEntry?.field.interaction ??
    context?.interaction ??
    (sourceEntityId !== undefined && caltropFieldEntry?.entityId !== undefined
      ? createInteractionChain(sourceEntityId, {
          kind: 'field',
          fieldEntityId: caltropFieldEntry.entityId,
          fieldType: 'caltrops'
        })
      : undefined);

  const existingDmg = getComponent(state, entityId, ComponentType.Damage) as DamageComponent | undefined;
  const instances = existingDmg ? [...existingDmg.instances] : [];
  instances.push({
    amount: CALTROPS_PIERCE_DAMAGE,
    ...(sourceEntityId !== undefined ? { sourceEntityId } : {}),
    tags: ['piercing', 'physical', 'hazard', 'caltrops'],
    ...(baseChain !== undefined ? { interaction: baseChain } : {})
  });
  let nextState = addComponent(state, entityId, {
    type: ComponentType.Damage,
    instances
  });
  nextState = applyStatusEffect(
    nextState,
    entityId,
    'limping',
    CALTROPS_LIMP_DURATION_TURNS,
    sourceEntityId,
    baseChain
  );
  nextState = addMessage(
    nextState,
    `A caltrop pierces ${actorName}'s foot (${roll.total} vs Foot AC ${targetFootAc}) for ${CALTROPS_PIERCE_DAMAGE} damage, causing a half-speed limp!`,
    MessageLogCategory.CombatHit
  );

  let haltMovement = context?.isChargingOrRunning === true;
  const dndData = getDnD35EntityData(nextState, entityId);
  if (dndData.actionBudget) {
    const halvedRemaining = Math.floor(dndData.actionBudget.movementRemainingFt / 2);
    if (dndData.conditions.includes('charging')) {
      haltMovement = true;
    }
    nextState = setDnD35EntityData(nextState, entityId, {
      ...dndData,
      actionBudget: {
        ...dndData.actionBudget,
        movementRemainingFt: haltMovement ? 0 : halvedRemaining,
        ...(haltMovement ? { canMoveFurtherThisRound: false } : {})
      }
    });
  }

  return {
    state: nextState,
    triggered: true,
    hit: true,
    haltMovement
  };
}

/**
 * Resolves stepping onto a slippery surface (`marbles`, `grease`, `ice_sheet`, or `frozen_surface` crossing):
 * - Rolls a `Balance` skill check (`DC 10` for marbles/ice, `DC 15` for grease).
 * - On failure, knocks the mover `'prone'`.
 *
 * @param state Current immutable GameState.
 * @param entityId Moving actor EntityId.
 * @param x Destination X coordinate.
 * @param y Destination Y coordinate.
 * @param forcedD20 Optional deterministic `1..20` roll override.
 * @returns Updated GameState and whether the actor slipped prone.
 */
export function resolveSlipperyFloorStepHazard(
  state: GameState,
  entityId: EntityId,
  x: number,
  y: number,
  forcedD20?: number,
  z?: number
): { readonly state: GameState; readonly triggered: boolean; readonly fellProne: boolean } {
  const modes = getEntityMovementModes(state, entityId);
  if (modes?.fly !== undefined && modes.fly > 0) {
    return { state, triggered: false, fellProne: false };
  }

  const pos = getComponent(state, entityId, ComponentType.Position);
  const resolvedZ = z ?? pos?.z ?? 0;
  const activeFields = queryActiveFieldsAtPosition(state, x, y, resolvedZ);
  const dndData = getDnD35EntityData(state, entityId);
  if (dndData.conditions.includes('prone')) {
    return { state, triggered: false, fellProne: false };
  }

  const declarativeSlipField = activeFields.find((f) => f.field.slipperyBalanceDc !== undefined);
  const hasGrease = activeFields.some((f) => f.field.fieldType === 'grease' || f.field.fieldType === 'field_grease');
  const hasMarblesField = activeFields.some(
    (f) => f.field.fieldType === 'marbles' || f.field.fieldType === 'ice' || f.field.fieldType === 'frozen_surface'
  );
  const tileEntities = getEntitiesAtPosition(state, x, y, resolvedZ);
  const hasMarblesItem = tileEntities.some((eid) => resolveItemTags(state, eid).includes('marbles_hazard'));

  if (!declarativeSlipField && !hasGrease && !hasMarblesField && !hasMarblesItem) {
    return { state, triggered: false, fellProne: false };
  }

  const dc = declarativeSlipField?.field.slipperyBalanceDc ?? (hasGrease ? GREASE_BALANCE_DC : MARBLES_BALANCE_DC);
  const hazardLabel =
    declarativeSlipField?.field.fieldType === 'frozen_surface' || declarativeSlipField?.field.fieldType === 'ice'
      ? 'ice slick'
      : hasGrease || declarativeSlipField?.field.fieldType === 'field_grease'
        ? 'grease slick'
        : 'marbles';
  const skillRes = resolveActorSkillCheckWithReactions(state, entityId, 'balance', dc, 'roll', undefined, forcedD20);
  const actorName = resolveEntityDisplayName(skillRes.state, entityId, 'The mover');

  if (skillRes.check.success) {
    return {
      state: addMessage(
        skillRes.state,
        `${actorName} keeps their footing across the ${hazardLabel} (Balance ${skillRes.check.totalRoll} vs DC ${dc}).`,
        MessageLogCategory.System
      ),
      triggered: true,
      fellProne: false
    };
  }

  let nextState = addProneCondition(skillRes.state, entityId);
  nextState = addMessage(
    nextState,
    `${actorName} slips on the ${hazardLabel} (Balance ${skillRes.check.totalRoll} vs DC ${dc}) and falls prone!`,
    MessageLogCategory.CombatHit
  );
  return {
    state: nextState,
    triggered: true,
    fellProne: true
  };
}

/**
 * Evaluates all floor step hazards (`caltrops`, `marbles`, `grease`, `ice`) when an actor steps onto `(x, y)`.
 */
export function evaluateActorFloorStepHazards(
  state: GameState,
  entityId: EntityId,
  x: number,
  y: number,
  context?: FloorStepHazardContext,
  z?: number
): GameState {
  const caltropRes = resolveCaltropsStepHazard(state, entityId, x, y, undefined, context, z);
  const slipRes = resolveSlipperyFloorStepHazard(caltropRes.state, entityId, x, y, undefined, z);
  return slipRes.state;
}
