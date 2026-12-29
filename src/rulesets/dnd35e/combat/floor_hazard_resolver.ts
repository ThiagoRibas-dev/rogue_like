import { getComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { queueDamageInstance } from '../../../systems/combat/damage_queue.ts';
import { queryActiveFieldsAtPosition } from '../../../systems/field.system.ts';
import { createInteractionChain } from '../../../systems/interaction_provenance.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getEntityMovementModes } from '../../../systems/movement_displacement.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import type { FieldStepHazard } from '../../../types/campaign/world.ts';
import {
  ComponentType,
  type FieldComponent,
  type InteractionChain,
  type ItemComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveFieldBehaviorProfile } from '../../../utils/field_profiles.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { executeDnD35eSpellCast } from '../magic/spell_cast_resolver.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveActorSkillCheckWithReactions } from '../skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  addProneCondition,
  consumeOneChargeOrDestroyActorItem,
  deployTacticalFloorHazardItem,
  isDeployableFieldItem,
  resolveFootwearArmorContribution,
  resolveItemDeploymentSpec,
  resolveMergedItemDefinition
} from './floor_hazard_item_utils.ts';
import { applyAndConsumeWeaponCoatingOnHit } from './weapon_coating_on_hit.ts';
import { resolveCraftAlchemyPotionIdentification, resolveDipWeaponCoating } from './weapon_coating_resolver.ts';

export {
  applyAndConsumeWeaponCoatingOnHit,
  consumeOneChargeOrDestroyActorItem,
  deployTacticalFloorHazardItem,
  isDeployableFieldItem,
  resolveCraftAlchemyPotionIdentification,
  resolveDipWeaponCoating
};

/** Default SRD limping wound duration in turns (`14400` = 24 hours unless cured by DC 15 Heal or 8h rest). */
const DEFAULT_PUNCTURE_STATUS_DURATION_TURNS = 14400;

interface ResolvedStepHazardSource {
  readonly hazard: FieldStepHazard;
  readonly fieldEntityId?: EntityId | undefined;
  readonly field?: FieldComponent | undefined;
  readonly label: string;
}

function collectStepHazardSources(
  state: Readonly<GameState>,
  x: number,
  y: number,
  z: number
): ReadonlyArray<ResolvedStepHazardSource> {
  const sources: ResolvedStepHazardSource[] = [];

  for (const { entityId, field } of queryActiveFieldsAtPosition(state, x, y, z)) {
    const fieldDef = state.campaign.fields[field.fieldType];
    const profile = resolveFieldBehaviorProfile(fieldDef);
    const hazard: FieldStepHazard | undefined =
      field.stepHazard ??
      profile.stepHazard ??
      (field.slipperyBalanceDc !== undefined
        ? {
            kind: 'slippery',
            balanceDc: field.slipperyBalanceDc,
            ...(field.triggerSlipOnTurnStart !== undefined ? { triggerOnTurnStart: field.triggerSlipOnTurnStart } : {})
          }
        : undefined);
    if (!hazard) continue;
    sources.push({
      hazard,
      fieldEntityId: entityId,
      field,
      label:
        hazard.kind === 'slippery' && hazard.label
          ? hazard.label
          : (fieldDef?.name ?? field.fieldType.replace(/_/g, ' ')).toLowerCase()
    });
  }

  for (const eid of getEntitiesAtPosition(state as GameState, x, y, z)) {
    const itemComp = getComponent(state, eid, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = resolveMergedItemDefinition(state, itemComp);
    const deploySpec = resolveItemDeploymentSpec(itemDef);
    if (!deploySpec) continue;
    const fieldDef = state.campaign.fields[deploySpec.fieldId];
    const stepHazard = resolveFieldBehaviorProfile(fieldDef).stepHazard;
    if (!stepHazard) continue;
    sources.push({
      hazard: stepHazard,
      label:
        stepHazard.kind === 'slippery' && stepHazard.label
          ? stepHazard.label
          : (fieldDef?.name ?? deploySpec.fieldId.replace(/_/g, ' ')).toLowerCase()
    });
  }

  return sources;
}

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
  const pos = getComponent(state, entityId, ComponentType.Position);
  const resolvedZ = z ?? pos?.z ?? 0;
  const punctureSource = collectStepHazardSources(state, x, y, resolvedZ).find(
    (s): s is ResolvedStepHazardSource & { readonly hazard: Extract<FieldStepHazard, { readonly kind: 'puncture' }> } =>
      s.hazard.kind === 'puncture'
  );

  if (!punctureSource) {
    return { state, triggered: false, hit: false, haltMovement: false };
  }
  if (context?.isHalfSpeedOrSlower === true && punctureSource.hazard.allowHalfSpeedBypass) {
    return { state, triggered: false, hit: false, haltMovement: false };
  }

  const hazard = punctureSource.hazard;
  const dag = evaluateDnD35eEntityDAG(state, entityId);
  const baseFootAc = dag?.dagResult.acBreakdown.footAC ?? 10 + (dag?.dagResult.acBreakdown.sizeContribution ?? 0);
  const footwearBonus = resolveFootwearArmorContribution(state, entityId);
  const targetFootAc = baseFootAc + footwearBonus;

  const roll = rollD20('attack', hazard.attackBonus, forcedD20);
  const actorName = resolveEntityDisplayName(state, entityId, 'The mover');
  const hit = roll.naturalRoll === 20 || (roll.naturalRoll !== 1 && roll.total >= targetFootAc);

  if (!hit) {
    return {
      state: addMessage(
        state,
        `${punctureSource.label} clatter underfoot (${roll.total} vs Foot AC ${targetFootAc}) without piercing ${actorName}.`,
        MessageLogCategory.CombatMiss
      ),
      triggered: true,
      hit: false,
      haltMovement: false
    };
  }

  const sourceEntityId = punctureSource.field?.sourceEntityId;
  const fieldType = punctureSource.field?.fieldType ?? punctureSource.label;
  const baseChain =
    punctureSource.field?.interaction ??
    context?.interaction ??
    (sourceEntityId !== undefined && punctureSource.fieldEntityId !== undefined
      ? createInteractionChain(sourceEntityId, {
          kind: 'field',
          fieldEntityId: punctureSource.fieldEntityId,
          fieldType
        })
      : undefined);

  let nextState = queueDamageInstance(state, entityId, {
    amount: hazard.damage,
    ...(sourceEntityId !== undefined ? { sourceEntityId } : {}),
    tags: [hazard.damageType, 'physical', 'hazard', fieldType],
    ...(baseChain !== undefined ? { interaction: baseChain } : {})
  });
  if (hazard.statusEffectId) {
    nextState = applyStatusEffect(
      nextState,
      entityId,
      hazard.statusEffectId,
      hazard.statusDurationTurns ?? DEFAULT_PUNCTURE_STATUS_DURATION_TURNS,
      sourceEntityId,
      baseChain
    );
  }
  nextState = addMessage(
    nextState,
    `A ${punctureSource.label} hazard pierces ${actorName}'s foot (${roll.total} vs Foot AC ${targetFootAc}) for ${hazard.damage} ${hazard.damageType} damage!`,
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
  const dndData = getDnD35EntityData(state, entityId);
  if (dndData.conditions.includes('prone')) {
    return { state, triggered: false, fellProne: false };
  }

  const slipSource = collectStepHazardSources(state, x, y, resolvedZ).find(
    (s): s is ResolvedStepHazardSource & { readonly hazard: Extract<FieldStepHazard, { readonly kind: 'slippery' }> } =>
      s.hazard.kind === 'slippery'
  );

  if (!slipSource) {
    return { state, triggered: false, fellProne: false };
  }

  const dc = slipSource.hazard.balanceDc;
  const hazardLabel = slipSource.label;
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
 * Evaluates all declarative floor step hazards (`puncture`, `slippery`, `trigger_spell`)
 * when an actor steps onto `(x, y, z)`.
 */
export function evaluateActorFloorStepHazards(
  state: GameState,
  entityId: EntityId,
  x: number,
  y: number,
  context?: FloorStepHazardContext,
  z?: number
): GameState {
  const modes = getEntityMovementModes(state, entityId);
  const isFlying = modes?.fly !== undefined && modes.fly > 0;
  let nextState = state;
  if (!isFlying) {
    nextState = resolveCaltropsStepHazard(nextState, entityId, x, y, undefined, context, z).state;
    nextState = resolveSlipperyFloorStepHazard(nextState, entityId, x, y, undefined, z).state;
  }

  const pos = getComponent(nextState, entityId, ComponentType.Position);
  const resolvedZ = z ?? pos?.z ?? 0;
  const spellSources = collectStepHazardSources(nextState, x, y, resolvedZ).filter(
    (
      s
    ): s is ResolvedStepHazardSource & {
      readonly hazard: Extract<FieldStepHazard, { readonly kind: 'trigger_spell' }>;
    } => s.hazard.kind === 'trigger_spell'
  );
  for (const src of spellSources) {
    const casterId = src.field?.sourceEntityId ?? entityId;
    const spellDef = getDnD35SystemContent(nextState.campaign)?.spells?.[src.hazard.spellId];
    const resolvedClassId = Object.keys(spellDef?.levelByClass ?? {})[0] ?? 'wizard';
    if (src.hazard.consumeFieldOnTrigger && src.fieldEntityId !== undefined) {
      nextState = removeEntity(nextState, src.fieldEntityId);
    }
    const castRes = executeDnD35eSpellCast(
      nextState,
      casterId,
      { x, y, z: resolvedZ },
      {
        classId: resolvedClassId,
        spellId: src.hazard.spellId,
        allowSelfTarget: true,
        bypassSlotSpend: true,
        bypassActionCost: true,
        isSpellLikeAbility: true,
        casterLevelOverride: src.hazard.casterLevel
      }
    );
    nextState = castRes.state;
  }

  return nextState;
}
