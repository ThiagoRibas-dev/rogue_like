import { MIN_BOND_STRENGTH, TAG_LIFECYCLE_CAPTURED } from '../../constants/lifecycle.constants.ts';
import { rng } from '../../core/rng.ts';
import type { GameState, EntityId } from '../../types/game-state.types.ts';
import { UIMode } from '../../types/game-state.types.ts';
import type { GameEvent } from '../../types/events.types.ts';
import { GameEventType } from '../../types/events.types.ts';
import type { ConsequenceAction, RunScriptConsequenceFn } from '../../types/trigger.types.ts';
import { ComponentType } from '../../types/components.types.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type {
  ControllerLinkComponent,
  TrapComponent,
  DamageComponent,
  DamageInstance,
  PortalComponent,
  StatusEffectsComponent,
  TagsComponent
} from '../../types/components.types.ts';
import { getComponent, addComponent, removeEntity, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { updateControllerLink } from '../companion_commands.system.ts';
import { applyHealingWithDelayedBuffer } from '../delayed_damage.system.ts';
import { processChangeAreaIntent } from '../map.system.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import { applyStatusEffect } from '../status-effect.system.ts';
import { IntentType } from '../../types/intents/intent.enum.ts';
import { isHostile } from '../../utils/faction.ts';
import { systemicEntityConsequences } from './systemic_entity.ts';

/**
 * Checks if the entity stepped on any physical traps.
 * Marks them triggered, reveals them, and emits a TrapTriggeredEvent.
 * @param state The current game state.
 * @param entityId The ID of the entity that is moving and potentially stepping on traps.
 * @returns The updated game state after evaluating trap triggers.
 */
export function processTraps(state: GameState, entityId: EntityId): GameState {
  const pos = getComponent(state, entityId, ComponentType.Position);
  if (!pos) return state;

  const entitiesAtNewTarget = getEntitiesAtPosition(state, pos.x, pos.y, pos.z ?? 0);

  let nextState = state;

  for (const id of entitiesAtNewTarget) {
    if (id === entityId) continue;

    const trap = getComponent(nextState, id, ComponentType.Trap) as TrapComponent | undefined;
    if (!trap) continue;

    // Auto-rearm if canReset and cooldown has elapsed
    const cooldownActive = trap.cooldownUntilTurn !== undefined && nextState.globalTurn < trap.cooldownUntilTurn;
    const isArmed = trap.armed !== undefined ? trap.armed : !trap.triggered;
    const canFireAfterCooldown =
      Boolean(trap.canReset) && trap.cooldownUntilTurn !== undefined && nextState.globalTurn >= trap.cooldownUntilTurn;
    if ((!isArmed && !canFireAfterCooldown) || cooldownActive) {
      continue;
    }

    const sameTurnActivations = trap.lastTriggeredTurn === nextState.globalTurn ? (trap.turnTriggerCount ?? 0) : 0;
    const maxActivations = trap.maxActivationsPerTurn ?? 5;
    if (sameTurnActivations >= maxActivations) {
      continue;
    }

    if (
      trap.resetByEntityId !== undefined &&
      nextState.entities.includes(trap.resetByEntityId) &&
      (trap.resetByEntityId === entityId || !isHostile(nextState, trap.resetByEntityId, entityId))
    ) {
      continue;
    }

    const nextTrap: TrapComponent = {
      ...trap,
      triggered: true,
      armed: false,
      triggerCount: (trap.triggerCount ?? 0) + 1,
      lastTriggeredTurn: nextState.globalTurn,
      turnTriggerCount: sameTurnActivations + 1,
      ...(trap.cooldownTurns !== undefined && trap.cooldownTurns > 0
        ? { cooldownUntilTurn: nextState.globalTurn + trap.cooldownTurns }
        : {})
    };
    nextState = addComponent(nextState, id, nextTrap);

    const renderCmp = getComponent(nextState, id, ComponentType.Renderable);
    if (!renderCmp) {
      nextState = addComponent(nextState, id, {
        type: ComponentType.Renderable,
        glyph: '^',
        fg: '#e74c3c',
        bg: 'transparent',
        spriteId: 'trap'
      });
    }

    const isPlayer = isPlayerEntity(nextState, entityId);
    const targetName = isPlayer ? 'You' : resolveEntityDisplayName(nextState, entityId, 'Something');

    if (trap.captureProfile !== undefined) {
      const profile = trap.captureProfile;
      const rawTags = (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      const activeStatuses =
        (getComponent(nextState, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
          ?.activeEffects ?? [];
      const rulesetTags = getActiveRuleset(nextState).resolveActorEffectiveTags?.(nextState, entityId) ?? [];
      const effectiveTagSet = new Set<string>([...rawTags, ...rulesetTags]);
      for (const eff of activeStatuses) {
        if (eff.grantedTags) {
          for (const gt of eff.grantedTags) effectiveTagSet.add(gt);
        }
      }
      const allowedOk =
        !profile.allowedTargetTagsAny ||
        profile.allowedTargetTagsAny.length === 0 ||
        profile.allowedTargetTagsAny.some((t) => effectiveTagSet.has(t));
      const excludedHit =
        profile.excludedTargetTagsAny !== undefined &&
        profile.excludedTargetTagsAny.some((t) => effectiveTagSet.has(t));

      if (!allowedOk || excludedHit) {
        continue;
      }

      nextState = applyStatusEffect(
        nextState,
        entityId,
        profile.restraintStatusId,
        profile.durationTurns,
        trap.resetByEntityId,
        undefined,
        { grantedTags: [TAG_LIFECYCLE_CAPTURED] }
      );
      if (profile.bondPenaltyOnCapture !== undefined && profile.bondPenaltyOnCapture > 0) {
        const link = getComponent(nextState, entityId, ComponentType.ControllerLink) as
          ControllerLinkComponent | undefined;
        if (link !== undefined) {
          nextState = updateControllerLink(nextState, entityId, {
            bondStrength: Math.max(MIN_BOND_STRENGTH, (link.bondStrength ?? 0) - profile.bondPenaltyOnCapture)
          });
        }
      }
      nextState = addMessage(nextState, `${targetName} is caught alive in a capture snare!`, MessageLogCategory.System);
    } else {
      nextState = addMessage(nextState, `${targetName} triggered a trap!`, MessageLogCategory.System);
    }

    if (trap.storedSpellPayload !== undefined) {
      const spellTrapHook = getActiveRuleset(nextState).onSpellTrapTriggered;
      if (spellTrapHook !== undefined) {
        nextState = spellTrapHook(nextState, {
          trapEntityId: id,
          trap: nextTrap,
          payload: trap.storedSpellPayload,
          triggererId: entityId,
          x: pos.x,
          y: pos.y,
          z: pos.z ?? 0
        });
      }
    }

    nextState = {
      ...nextState,
      events: [
        ...nextState.events,
        {
          type: GameEventType.TrapTriggered,
          entityId: entityId,
          triggerId: trap.triggerId,
          ...(trap.resetByEntityId !== undefined ? { resetByEntityId: trap.resetByEntityId } : {})
        }
      ]
    };
  }

  return nextState;
}

/**
 * Canonical Tier 1 healing and status-cure consequence SPOC (`Rule #23`) shared by
 * trigger `heal` consequences (`systemicConsequences.heal`) and divine prayer interventions.
 *
 * @param state Current immutable GameState.
 * @param targetEntityId Entity receiving healing / status cleansing.
 * @param consequence Consequence parameters (`amount`, `ratio`, `cureStatusIds`).
 * @returns Updated GameState.
 */
export function applyHealAndCureConsequence(
  state: GameState,
  targetEntityId: EntityId,
  consequence: Pick<Extract<ConsequenceAction, { type: 'heal' }>, 'amount' | 'ratio' | 'cureStatusIds'>
): GameState {
  let nextState = state;
  const fighter = getComponent(nextState, targetEntityId, ComponentType.Fighter);
  if (fighter) {
    const flatAmount = consequence.amount !== undefined ? Math.max(0, Math.trunc(consequence.amount)) : 0;
    const ratioAmount =
      consequence.ratio !== undefined ? Math.max(0, Math.round(fighter.maxHp * consequence.ratio)) : 0;
    const totalHeal = flatAmount + ratioAmount;
    if (totalHeal > 0) {
      nextState = applyHealingWithDelayedBuffer(nextState, targetEntityId, totalHeal, fighter.maxHp).state;
    }
  }

  if (consequence.cureStatusIds && consequence.cureStatusIds.length > 0) {
    const cureSet = new Set(consequence.cureStatusIds);
    const statuses = getComponent(nextState, targetEntityId, ComponentType.StatusEffects);
    if (statuses && statuses.activeEffects.length > 0) {
      const remaining = statuses.activeEffects.filter((eff) => !cureSet.has(eff.effectId));
      if (remaining.length !== statuses.activeEffects.length) {
        nextState = addComponent(nextState, targetEntityId, {
          ...statuses,
          activeEffects: remaining
        });
      }
    }
  }

  return nextState;
}

/**
 * Consequence appliers specific to world events, traps, and systemic interactions.
 */
export const systemicConsequences = {
  remove_entity: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'remove_entity' }>
  ): GameState => {
    let eId: EntityId | undefined;
    if (consequence.targetId === 'event.entityId' && 'entityId' in event) {
      eId = (event as unknown as { entityId: EntityId }).entityId;
    } else if (consequence.targetId) {
      eId = parseInt(consequence.targetId) as EntityId;
    } else {
      const targetPayload = (
        event as unknown as { target?: { type: string; entityId?: EntityId; itemEntityId?: EntityId } }
      ).target;
      if (targetPayload) {
        if (targetPayload.type === 'entity') eId = targetPayload.entityId;
        else if (targetPayload.type === 'item') eId = targetPayload.itemEntityId;
      }
    }

    if (eId !== undefined) {
      return removeEntity(state, eId);
    }
    return state;
  },

  run_script: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'run_script' }>,
    apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
  ): GameState => {
    const code = consequence.scriptCode;
    if (!code) return state;
    let nextState = state;
    try {
      const sandboxFn = new Function('context', code) as RunScriptConsequenceFn;
      const context = { event, state, rng };
      const dynamicConsequences = sandboxFn(code, context);
      if (dynamicConsequences && Array.isArray(dynamicConsequences)) {
        for (const dynCons of dynamicConsequences) {
          nextState = apply(nextState, event, dynCons);
        }
      }
    } catch (e) {
      console.error('Failed to run trigger script:', e);
    }
    return nextState;
  },

  damage: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'damage' }>
  ): GameState => {
    const targetId = consequence.targetId;
    const amount = consequence.amount;

    let eId: EntityId | undefined;
    if (targetId === 'event.entityId' && 'entityId' in event) {
      eId = (event as unknown as { entityId: EntityId }).entityId;
    } else if (targetId === 'player' || targetId === 'self') {
      eId = consequence._playerEntityId ?? consequence.entityId;
    } else if (targetId !== undefined) {
      const parsed = parseInt(targetId, 10);
      if (!Number.isNaN(parsed)) {
        eId = parsed as EntityId;
      }
    } else if (consequence.entityId !== undefined) {
      eId = consequence.entityId;
    }

    if (eId === undefined || amount <= 0) return state;

    const fighter = getComponent(state, eId, ComponentType.Fighter);
    if (!fighter) return state;

    const existingDamageComp = getComponent(state, eId, ComponentType.Damage) as DamageComponent | undefined;

    const resetOwnerId = event.type === GameEventType.TrapTriggered ? event.resetByEntityId : undefined;
    const damageInstance: DamageInstance = {
      amount,
      ...(resetOwnerId !== undefined ? { sourceEntityId: resetOwnerId } : {}),
      tags: ['trigger', 'physical']
    };

    if (existingDamageComp) {
      return addComponent(state, eId, {
        ...existingDamageComp,
        instances: [...existingDamageComp.instances, damageInstance]
      });
    }
    return addComponent(state, eId, {
      type: ComponentType.Damage,
      instances: [damageInstance]
    });
  },

  heal: (state: GameState, event: GameEvent, consequence: Extract<ConsequenceAction, { type: 'heal' }>): GameState => {
    const targetId = consequence.targetId;
    let eId: EntityId | undefined = consequence._playerEntityId ?? consequence.entityId;
    if (targetId === 'event.entityId' && 'entityId' in event) {
      eId = (event as unknown as { entityId: EntityId }).entityId;
    } else if (targetId && targetId !== 'player') {
      const parsed = parseInt(targetId, 10);
      if (!Number.isNaN(parsed)) {
        eId = parsed as EntityId;
      }
    }

    if (eId === undefined) return state;
    return applyHealAndCureConsequence(state, eId, consequence);
  },

  open_barter: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'open_barter' }>
  ): GameState => {
    let npcId: EntityId | undefined = consequence._npcEntityId;
    if (npcId === undefined) {
      if (consequence.targetId === 'event.entityId' && 'entityId' in event) {
        npcId = (event as unknown as { entityId: EntityId }).entityId;
      } else if (consequence.targetId) {
        const parsed = parseInt(consequence.targetId, 10);
        if (!Number.isNaN(parsed)) {
          npcId = parsed as EntityId;
        }
      } else if ('targetId' in event) {
        npcId = (event as unknown as { targetId: EntityId }).targetId;
      }
    }

    if (npcId === undefined || getComponent(state, npcId, ComponentType.Shop) === undefined) {
      return state;
    }

    return {
      ...state,
      uiMode: UIMode.Trade,
      activeTrade: { npcEntityId: npcId },
      activeDialogue: undefined
    };
  },

  trigger_service: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'trigger_service' }>
  ): GameState => {
    let npcId: EntityId | undefined;
    if (consequence.targetId === 'event.entityId' && 'entityId' in event) {
      npcId = (event as unknown as { entityId: EntityId }).entityId;
    } else if (consequence.targetId) {
      npcId = parseInt(consequence.targetId) as EntityId;
    } else if ('targetId' in event) {
      npcId = (event as unknown as { targetId: EntityId }).targetId;
    }

    if (npcId !== undefined) {
      return {
        ...state,
        uiMode: UIMode.Services,
        activeService: { npcEntityId: npcId }
      };
    }
    return state;
  },

  emit_event: (
    state: GameState,
    _event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'emit_event' }>
  ): GameState => {
    const eventType = consequence.eventType;
    const payload = consequence.payload;

    if (!eventType) return state;

    return {
      ...state,
      events: [
        ...state.events,
        {
          type: eventType as GameEventType,
          ...payload
        } as unknown as GameEvent
      ]
    };
  },

  change_area: (
    state: GameState,
    event: GameEvent,
    consequence: Extract<ConsequenceAction, { type: 'change_area' }>
  ): GameState => {
    let targetAreaId = consequence.targetAreaId;
    let targetX = consequence.targetX;
    let targetY = consequence.targetY;
    let targetZ: number | undefined;

    let eId: EntityId | undefined;
    if ('entityId' in event) {
      eId = (event as unknown as { entityId: EntityId }).entityId;
    }

    let nextState = state;
    if (!targetAreaId && event.type === GameEventType.ReactionResolved) {
      const rxEvent = event as unknown as { target: unknown };
      const targetPayload = rxEvent.target as { type: string; entityId?: EntityId } | undefined;
      if (targetPayload?.type === 'entity' && targetPayload.entityId !== undefined) {
        const portalComp = getComponent(state, targetPayload.entityId, ComponentType.Portal) as
          PortalComponent | undefined;
        if (portalComp) {
          targetAreaId = portalComp.targetAreaId;
          targetZ = portalComp.targetZ;
          if (portalComp.preserveCoords) {
            const portalPos = getComponent(state, targetPayload.entityId, ComponentType.Position);
            const actorPos = eId !== undefined ? getComponent(state, eId, ComponentType.Position) : undefined;
            targetX = actorPos?.x ?? portalPos?.x ?? portalComp.targetX;
            targetY = actorPos?.y ?? portalPos?.y ?? portalComp.targetY;
          } else {
            targetX = portalComp.targetX;
            targetY = portalComp.targetY;
          }
        }
      }
    }

    if (eId !== undefined && targetAreaId) {
      const result = processChangeAreaIntent(state, {
        type: IntentType.ChangeArea,
        entityId: eId,
        targetAreaId,
        targetX,
        targetY,
        ...(targetZ !== undefined ? { targetZ } : {})
      });
      if (result.success) {
        nextState = result.state;
      }
    }
    return nextState;
  },

  ...systemicEntityConsequences
} satisfies Partial<
  Record<
    ConsequenceAction['type'],
    (
      state: GameState,
      event: GameEvent,
      consequence: never,
      apply: (state: GameState, event: GameEvent, consequence: ConsequenceAction) => GameState
    ) => GameState
  >
>;
