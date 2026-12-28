import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { SLEEPING_STATUS_ID } from '../../../systems/rest.system.ts';
import { neutralizePendingSecondaryStatuses } from '../../../systems/status-effect.system.ts';
import { applyMedicalTreatmentCheckToActor } from '../afflictions/affliction_cure.ts';
import { triggerContagiousPoisonContactTransfer } from '../afflictions/affliction_contagion.ts';
import { contaminateConsumableItem, isTaintableConsumableItem } from '../afflictions/affliction_vectors.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type LockComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TrapComponent
} from '../../../types/components.types.ts';
import {
  type ApplyFailedEvent,
  type ApplyResolvedEvent,
  type GameEvent,
  GameEventType
} from '../../../types/events.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { ApplyIntent } from '../../../types/intents/interaction.intents.ts';
import {
  closeStructuralDoor,
  openStructuralDoor,
  probeTrapWithReachTool,
  repairRuinedItem,
  spikeDoorWithWedge
} from '../../../systems/durability.system.ts';
import { DND35E_RULE_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  deployTacticalFloorHazardItem,
  resolveCraftAlchemyPotionIdentification,
  resolveDipWeaponCoating
} from '../combat/floor_hazard_resolver.ts';
import { consumeOneChargeOrDestroyActorItem } from '../combat/floor_hazard_item_utils.ts';
import { resolveSrdBreakObjectCheck } from '../combat/object_durability_resolver.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { getDnD35ItemsRegistry } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { collectInventoryMedicalKitHealModifiers } from '../magic/rest_recovery.ts';
import { transcribeSpellFromBook } from '../magic/spellbook_loot.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers.ts';
import {
  HEAL_SKILL_STANDARD_DC,
  OPEN_LOCK_DEFAULT_SIMPLE_DC,
  resolveDisableTrapCheck,
  resolveHealSkillCheck,
  resolveOpenLockCheck,
  resolveTrapSearchCheck
} from '../skills.ts';
import { resolveRigCrossingWithGear } from '../spatial/terrain_traversal_resolver.ts';
import type { DnD35ConditionId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';
import {
  DEFAULT_TRAP_DISABLE_DC,
  DEFAULT_TRAP_SEARCH_DC,
  findTargetEntityWithComponent,
  resolveActorSkillCheckWithReactions,
  resolveEntityDnD35Data,
  saveEntityDnD35Data,
  SEARCH_SCAN_RADIUS_TILES
} from './skill_verb_helpers.ts';

/** Margin above disarm DC required to safely invert ownership and reset a trap (`+5`). */
const TRAP_RESET_MARGIN = 5;

/** Declarative item tag identifying physical restraint tools (`manacles`, `masterwork_manacles`). */
const RESTRAINTS_ITEM_TAG = 'restraints';

/** Declarative item tag identifying thieves' tools (`thieves_tools`, `masterwork_thieves_tools`). */
const THIEVES_TOOLS_TAG = 'thieves_tools';

/** PHB p. 72/79 improvised tool circumstance penalty when attempting Open Lock or Disable Device without thieves' tools (`-2`). */
const IMPROVISED_TOOL_SKILL_PENALTY = -2;

/**
 * Checks whether `actorId` carries any item whose resolved effective definition (including
 * `baseItemId` inheritance and `shapedAsItemId` psychoreactive shaping) contains `requiredTag`.
 */
export function hasActorCarriedToolWithTag(
  state: Readonly<GameState>,
  actorId: EntityId,
  requiredTag: string
): boolean {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const candidateIds: EntityId[] = [...(inv?.items ?? [])];
  for (const slot of equip?.slots ?? []) {
    if (slot.equippedItem !== null && slot.suppressed !== true) {
      candidateIds.push(slot.equippedItem);
    }
  }
  if (candidateIds.length === 0) return false;
  const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
  for (const itemEntityId of candidateIds) {
    const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawDef = itemsRegistry[itemComp.itemId];
    if (!rawDef) continue;
    const effectiveDef = resolveEffectiveItemDefinition(rawDef, itemsRegistry, itemComp);
    if ((effectiveDef.tags ?? []).includes(requiredTag)) {
      return true;
    }
  }
  return false;
}

function buildImprovisedThievesToolPenalty(skillId: 'open_lock' | 'disable_device'): ReadonlyArray<StatModifier> {
  return [
    {
      targetStat: skillId,
      value: IMPROVISED_TOOL_SKILL_PENALTY,
      bonusType: 'circumstance',
      sourceId: 'improvised_tool:missing_thieves_tools',
      sourcePath: `rule:improvised_tool/${skillId}`,
      origin: 'mundane'
    }
  ];
}

/** Standard Escape Artist DC to slip out of iron manacles (`30` per PHB p. 126). */
const STANDARD_MANACLES_ESCAPE_ARTIST_DC = 30;

/** Masterwork Escape Artist DC to slip out of masterwork manacles (`35` per PHB p. 126). */
const MASTERWORK_MANACLES_ESCAPE_ARTIST_DC = 35;

/** Standard Strength Break DC to burst iron manacles (`26` per PHB p. 126). */
const STANDARD_MANACLES_BREAK_DC = 26;

/** Masterwork Strength Break DC to burst masterwork manacles (`28` per PHB p. 126). */
const MASTERWORK_MANACLES_BREAK_DC = 28;

/** Conditions on a target that allow applying physical restraints (`manacles`). */
const RESTRAINABLE_CONDITIONS: ReadonlySet<DnD35ConditionId> = new Set([
  'helpless',
  'unconscious',
  'paralyzed',
  'stunned',
  'bound'
]);

/** Status effect IDs representing foot wounds cured by a DC 15 Heal check. */
const HEAL_CURED_LIMP_STATUS_IDS: ReadonlySet<string> = new Set(['limping', 'caltrop_wound']);

/**
 * Checks whether `targetEntityId` is currently incapacitated (`helpless`, `unconscious`, `paralyzed`,
 * `stunned`, `bound`, or `'sleeping'` status effect) and therefore eligible to be bound in manacles.
 */
export function isTargetEligibleForRestraints(state: GameState, targetEntityId: EntityId): boolean {
  const dndData = resolveEntityDnD35Data(state, targetEntityId);
  if ((dndData.conditions ?? []).some((c) => RESTRAINABLE_CONDITIONS.has(c))) {
    return true;
  }
  const statusComp = getComponent(state, targetEntityId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  return statusComp?.activeEffects.some((e) => e.effectId === SLEEPING_STATUS_ID) ?? false;
}

/**
 * Attempts to free a bound actor (`entityId`) from physical restraints (`manacles` / `masterwork_manacles`)
 * using either an `escape_artist` skill check or a raw `strength_break` d20 + STR check.
 *
 * @param state Current immutable GameState.
 * @param entityId Bound actor EntityId.
 * @param method `'escape_artist'` or `'strength_break'`.
 * @param forcedD20 Optional deterministic `1..20` natural d20 roll override.
 * @returns Updated GameState, whether the escape/break succeeded, roll total, and target DC.
 */
export function attemptEscapeOrBreakRestraints(
  state: GameState,
  entityId: EntityId,
  method: 'escape_artist' | 'strength_break',
  forcedD20?: number
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly totalRoll: number;
  readonly dc: number;
} {
  const dndData = resolveEntityDnD35Data(state, entityId);
  const binding = dndData.restraintBinding;
  const escapeDc = binding?.escapeArtistDc ?? STANDARD_MANACLES_ESCAPE_ARTIST_DC;
  const breakDc = binding?.breakDc ?? STANDARD_MANACLES_BREAK_DC;
  const dc = method === 'escape_artist' ? escapeDc : breakDc;

  let totalRoll: number;
  if (method === 'escape_artist') {
    const dag = evaluateDnD35eEntityDAG(state, entityId);
    const mod = dag?.resolvedSkills['escape_artist']?.totalModifier ?? 0;
    const d20 = rollD20('skill_check', mod, forcedD20);
    totalRoll = d20.total;
  } else {
    const dag = evaluateDnD35eEntityDAG(state, entityId);
    const strMod =
      dag?.dagResult.effectiveAbilityModifiers.str ?? Math.floor(((dndData.abilityScores?.str?.base ?? 10) - 10) / 2);
    const d20 = rollD20('ability_check', strMod, forcedD20);
    totalRoll = d20.total;
  }

  const success = totalRoll >= dc;
  const actorName = resolveEntityDisplayName(state, entityId, 'The captive');
  if (!success) {
    return {
      state: addMessage(
        state,
        `${actorName} struggles against the restraints (${method === 'escape_artist' ? 'Escape Artist' : 'Strength Break'} ${totalRoll} vs DC ${dc}) but remains bound!`,
        MessageLogCategory.System
      ),
      success: false,
      totalRoll,
      dc
    };
  }

  const nextConditions = (dndData.conditions ?? []).filter((c) => c !== 'bound');
  const { restraintBinding: _cleared, ...restDnd } = dndData;
  const updatedDnd: DnD35EntityData = {
    ...restDnd,
    conditions: nextConditions
  };
  let nextState = saveEntityDnD35Data(state, entityId, updatedDnd);
  nextState = addMessage(
    nextState,
    `${actorName} breaks free from the restraints (${method === 'escape_artist' ? 'Escape Artist' : 'Strength Break'} ${totalRoll} vs DC ${dc})!`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    success: true,
    totalRoll,
    dc
  };
}

/**
 * Resolves dungeon exploration, restraint binding, and first-aid skill verbs (`search`, `unlock`, `disarm`, `heal`, `apply`).
 */
export function resolveDungeonSkillVerb(
  state: GameState,
  intent: ApplyIntent
): { state: GameState; success: boolean; events?: readonly GameEvent[] } | null {
  switch (intent.verb) {
    case 'search': {
      const { state: afterSkillState, check } = resolveActorSkillCheckWithReactions(
        state,
        intent.entityId,
        'search',
        DEFAULT_TRAP_SEARCH_DC
      );
      const searchDag = evaluateDnD35eEntityDAG(afterSkillState, intent.entityId);
      const hasTrapfinding =
        (searchDag?.selfTags.includes(DND35E_TRAIT_TAG.Trapfinding) ?? false) ||
        (searchDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.Trapfinding && r.value === true) ?? false);

      const centerPos: { readonly x: number; readonly y: number } | undefined =
        intent.target.type === 'tile'
          ? { x: intent.target.x, y: intent.target.y }
          : intent.target.type === 'entity'
            ? (getComponent(afterSkillState, intent.target.entityId, ComponentType.Position) as
                PositionComponent | undefined)
            : (getComponent(afterSkillState, intent.entityId, ComponentType.Position) as PositionComponent | undefined);

      let spottedTraps = 0;
      if (centerPos) {
        for (let dy = -SEARCH_SCAN_RADIUS_TILES; dy <= SEARCH_SCAN_RADIUS_TILES; dy++) {
          for (let dx = -SEARCH_SCAN_RADIUS_TILES; dx <= SEARCH_SCAN_RADIUS_TILES; dx++) {
            const entitiesAt = getEntitiesAtPosition(
              afterSkillState,
              centerPos.x + dx,
              centerPos.y + dy,
              'z' in centerPos && typeof centerPos.z === 'number' ? centerPos.z : 0
            );
            for (const eid of entitiesAt) {
              const trap = getComponent(afterSkillState, eid, ComponentType.Trap) as TrapComponent | undefined;
              if (trap && !trap.triggered) {
                const searchDc = trap.searchDc ?? DEFAULT_TRAP_SEARCH_DC;
                if (resolveTrapSearchCheck(check.totalRoll, searchDc, hasTrapfinding)) {
                  spottedTraps++;
                }
              }
            }
          }
        }
      }

      const msg =
        spottedTraps > 0
          ? `You search carefully (Search roll: ${check.totalRoll}) and spot ${spottedTraps} hidden trap mechanism(s)!`
          : `You search carefully (Search roll: ${check.totalRoll}). Nothing hidden found nearby.`;

      const event: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return {
        state: addMessage(afterSkillState, msg, MessageLogCategory.System),
        success: true,
        events: [event]
      };
    }

    case 'unlock': {
      const lockEntityId = findTargetEntityWithComponent(state, intent.target, ComponentType.Lock);
      const lockComp =
        lockEntityId !== undefined
          ? (getComponent(state, lockEntityId, ComponentType.Lock) as LockComponent | undefined)
          : undefined;
      const lockDc = lockComp && lockComp.difficulty > 0 ? lockComp.difficulty : OPEN_LOCK_DEFAULT_SIMPLE_DC;

      const hasThievesTools = hasActorCarriedToolWithTag(state, intent.entityId, THIEVES_TOOLS_TAG);
      const { state: afterSkillState, check } = resolveActorSkillCheckWithReactions(
        state,
        intent.entityId,
        'open_lock',
        lockDc,
        'roll',
        undefined,
        undefined,
        hasThievesTools ? undefined : buildImprovisedThievesToolPenalty('open_lock')
      );
      if (!check.allowed) {
        return {
          state: addMessage(
            afterSkillState,
            'You cannot pick locks without training in Open Lock.',
            MessageLogCategory.System
          ),
          success: false
        };
      }

      if (lockComp?.jammed === true) {
        return {
          state: addMessage(
            afterSkillState,
            'The lock mechanism is jammed and cannot be picked.',
            MessageLogCategory.System
          ),
          success: false
        };
      }

      const success = resolveOpenLockCheck(check.totalRoll, lockDc);
      let nextState = afterSkillState;
      if (success && lockEntityId !== undefined && lockComp !== undefined) {
        nextState = addComponent(nextState, lockEntityId, {
          ...lockComp,
          locked: false
        });
      }

      const event: ApplyResolvedEvent | ApplyFailedEvent = success
        ? {
            type: GameEventType.ApplyResolved,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId
          }
        : {
            type: GameEventType.ApplyFailed,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId,
            reason: 'Open Lock check failed'
          };

      return {
        state: addMessage(
          nextState,
          success
            ? `You successfully pick the lock (roll: ${check.totalRoll} vs DC ${lockDc})!`
            : `You fail to pick the lock (roll: ${check.totalRoll} vs DC ${lockDc}).`,
          MessageLogCategory.System
        ),
        success,
        events: [event]
      };
    }

    case 'disarm': {
      const trapEntityId = findTargetEntityWithComponent(state, intent.target, ComponentType.Trap);
      const trapComp =
        trapEntityId !== undefined
          ? (getComponent(state, trapEntityId, ComponentType.Trap) as TrapComponent | undefined)
          : undefined;
      const trapDc = trapComp?.disableDc ?? DEFAULT_TRAP_DISABLE_DC;

      const hasThievesTools = hasActorCarriedToolWithTag(state, intent.entityId, THIEVES_TOOLS_TAG);
      const { state: afterSkillState, check } = resolveActorSkillCheckWithReactions(
        state,
        intent.entityId,
        'disable_device',
        trapDc,
        'roll',
        undefined,
        undefined,
        hasThievesTools ? undefined : buildImprovisedThievesToolPenalty('disable_device')
      );
      if (!check.allowed) {
        return {
          state: addMessage(
            afterSkillState,
            'You cannot disarm mechanisms without training in Disable Device.',
            MessageLogCategory.System
          ),
          success: false
        };
      }

      const disarmDag = evaluateDnD35eEntityDAG(afterSkillState, intent.entityId);
      const hasTrapfinding =
        (disarmDag?.selfTags.includes(DND35E_TRAIT_TAG.Trapfinding) ?? false) ||
        (disarmDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.Trapfinding && r.value === true) ?? false);
      const isMagicTrap = trapComp?.triggerId.includes('magic') === true || trapComp?.storedSpellPayload !== undefined;
      const disarmOutcome = resolveDisableTrapCheck(check.totalRoll, trapDc, isMagicTrap, hasTrapfinding);

      let nextState = afterSkillState;
      let wasReset = false;
      if (disarmOutcome.success && trapEntityId !== undefined && trapComp !== undefined) {
        const hasLock = getComponent(nextState, trapEntityId, ComponentType.Lock) !== undefined;
        if (!hasLock && trapComp.canReset !== false && check.totalRoll >= trapDc + TRAP_RESET_MARGIN) {
          wasReset = true;
          nextState = addComponent(nextState, trapEntityId, {
            ...trapComp,
            triggered: false,
            resetByEntityId: intent.entityId
          });
          if (!getComponent(nextState, trapEntityId, ComponentType.Renderable)) {
            nextState = addComponent(nextState, trapEntityId, {
              type: ComponentType.Renderable,
              glyph: '^',
              fg: '#4ade80',
              bg: 'transparent',
              spriteId: 'trap'
            });
          }
        } else {
          nextState = removeComponent(nextState, trapEntityId, ComponentType.Trap);
        }
      } else if (disarmOutcome.triggeredTrap && trapEntityId !== undefined && trapComp !== undefined) {
        nextState = addComponent(nextState, trapEntityId, {
          ...trapComp,
          triggered: true
        });
      }

      const event: ApplyResolvedEvent | ApplyFailedEvent = disarmOutcome.success
        ? {
            type: GameEventType.ApplyResolved,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId
          }
        : {
            type: GameEventType.ApplyFailed,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId,
            reason: disarmOutcome.triggeredTrap
              ? 'Disable Device failed by 5+ and sprung trap'
              : 'Disable Device check failed'
          };

      const msg = wasReset
        ? `You disarm and reset the trap against hostiles (roll: ${check.totalRoll} vs DC ${trapDc + TRAP_RESET_MARGIN})!`
        : disarmOutcome.success
          ? `You successfully disarm the mechanism (roll: ${check.totalRoll} vs DC ${trapDc})!`
          : disarmOutcome.triggeredTrap
            ? `Your Disable Device attempt goes awry (roll: ${check.totalRoll} vs DC ${trapDc}) and springs the trap!`
            : `You fail to disarm the mechanism (roll: ${check.totalRoll} vs DC ${trapDc}).`;

      return {
        state: addMessage(nextState, msg, MessageLogCategory.System),
        success: disarmOutcome.success,
        events: [event]
      };
    }

    case 'heal': {
      const { state: afterSkillState, check } = resolveActorSkillCheckWithReactions(
        state,
        intent.entityId,
        'heal',
        HEAL_SKILL_STANDARD_DC
      );
      const kitInfo = collectInventoryMedicalKitHealModifiers(afterSkillState, intent.entityId);
      const dag = evaluateDnD35eEntityDAG(afterSkillState, intent.entityId);
      const existingHealMods = dag?.resolvedSkills['heal']?.modifierBreakdown.activeModifiers ?? [];
      const kitBonus =
        kitInfo.modifiers.length > 0
          ? resolveTypedModifiers([...existingHealMods, ...kitInfo.modifiers]) - resolveTypedModifiers(existingHealMods)
          : 0;
      const effectiveRoll = check.totalRoll + kitBonus;
      const success = resolveHealSkillCheck(effectiveRoll, HEAL_SKILL_STANDARD_DC);

      let nextState = afterSkillState;
      const patientId = intent.target.type === 'entity' ? intent.target.entityId : intent.entityId;
      if (success) {
        const patientDnd = resolveEntityDnD35Data(nextState, patientId);
        const updatedPatient: DnD35EntityData = {
          ...patientDnd,
          isStable: true
        };
        nextState = saveEntityDnD35Data(nextState, patientId, updatedPatient);

        const patientStatuses = getComponent(nextState, patientId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        if (patientStatuses && patientStatuses.activeEffects.some((e) => HEAL_CURED_LIMP_STATUS_IDS.has(e.effectId))) {
          const remaining = patientStatuses.activeEffects.filter((e) => !HEAL_CURED_LIMP_STATUS_IDS.has(e.effectId));
          nextState = addComponent(nextState, patientId, { ...patientStatuses, activeEffects: remaining });
        }

        const neutralized = neutralizePendingSecondaryStatuses(nextState, patientId);
        nextState = neutralized.state;
      }

      const treatRes = applyMedicalTreatmentCheckToActor({
        state: nextState,
        healerId: intent.entityId,
        patientId,
        healRollTotal: effectiveRoll
      });
      nextState = treatRes.state;
      if (patientId !== intent.entityId) {
        nextState = triggerContagiousPoisonContactTransfer({
          state: nextState,
          carrierId: patientId,
          recipientId: intent.entityId,
          contactKind: 'heal_skill',
          bidirectional: true
        }).state;
      }
      const anyMedicalSuccess = success || treatRes.treatedNames.length > 0;

      const event: ApplyResolvedEvent | ApplyFailedEvent = anyMedicalSuccess
        ? {
            type: GameEventType.ApplyResolved,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId
          }
        : {
            type: GameEventType.ApplyFailed,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId,
            reason: 'Heal check failed'
          };

      const msg =
        treatRes.treatedNames.length > 0
          ? `Heal check (${effectiveRoll}): First Aid ${success ? 'succeeds' : 'not needed'}; treated ${treatRes.treatedNames.join(', ')} (+4 competence on next save).`
          : success
            ? `You administer First Aid (Heal check: ${effectiveRoll} vs DC ${HEAL_SKILL_STANDARD_DC}). The patient is stabilized.`
            : `Your First Aid attempt fails (Heal check: ${effectiveRoll} vs DC ${HEAL_SKILL_STANDARD_DC}).`;

      return {
        state: addMessage(nextState, msg, MessageLogCategory.System),
        success: anyMedicalSuccess,
        events: [event]
      };
    }

    case 'dip': {
      if (intent.toolEntityId === undefined) return null;
      const targetItemEntityId =
        intent.target.type === 'item'
          ? intent.target.itemEntityId
          : intent.target.type === 'entity'
            ? intent.target.entityId
            : undefined;
      if (targetItemEntityId === undefined) return null;

      const toolItem = getComponent(state, intent.toolEntityId, ComponentType.Item) as ItemComponent | undefined;
      const rawToolDef = toolItem
        ? (state.campaign.items[toolItem.itemId] as DnD35ItemDefinition | undefined)
        : undefined;
      const toolDef =
        toolItem && rawToolDef ? resolveEffectiveItemDefinition(rawToolDef, state.campaign.items, toolItem) : undefined;
      const poisonId = toolItem?.coatingOverride?.poisonId ?? toolDef?.coating?.poisonId;
      const sysContent = getDnD35SystemContent(state.campaign);
      const affDef = poisonId ? (sysContent?.poisons?.[poisonId] ?? sysContent?.diseases?.[poisonId]) : undefined;
      if (
        toolItem &&
        poisonId &&
        affDef?.deliveryVectors.includes('ingested') &&
        isTaintableConsumableItem(state, targetItemEntityId)
      ) {
        const taintRes = contaminateConsumableItem({
          state,
          itemEntityId: targetItemEntityId,
          afflictionId: poisonId,
          vector: 'ingested',
          ...(toolItem.coatingOverride?.dcOverride !== undefined
            ? { dcOverride: toolItem.coatingOverride.dcOverride }
            : toolDef?.coating?.dcOverride !== undefined
              ? { dcOverride: toolDef.coating.dcOverride }
              : {}),
          ...((toolItem.coatingOverride?.qualities ?? toolDef?.coating?.qualities) !== undefined
            ? { qualities: toolItem.coatingOverride?.qualities ?? toolDef?.coating?.qualities }
            : {}),
          sourceEntityId: intent.entityId
        });
        if (taintRes.contaminated) {
          let nextState = consumeOneChargeOrDestroyActorItem(taintRes.state, intent.entityId, intent.toolEntityId);
          const targetName = resolveEntityDisplayName(nextState, targetItemEntityId, 'the consumable');
          nextState = addMessage(
            nextState,
            `You secretly lace ${targetName} with ${affDef.name}.`,
            MessageLogCategory.System
          );
          return {
            state: nextState,
            success: true,
            events: [
              {
                type: GameEventType.ApplyResolved,
                entityId: intent.entityId,
                verb: intent.verb,
                target: intent.target,
                toolEntityId: intent.toolEntityId
              }
            ]
          };
        }
      }

      const dipRes = resolveDipWeaponCoating({
        state,
        actorId: intent.entityId,
        targetItemEntityId,
        coatingSourceEntityId: intent.toolEntityId
      });
      const evt: ApplyResolvedEvent | ApplyFailedEvent = dipRes.success
        ? {
            type: GameEventType.ApplyResolved,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId
          }
        : {
            type: GameEventType.ApplyFailed,
            entityId: intent.entityId,
            verb: intent.verb,
            target: intent.target,
            toolEntityId: intent.toolEntityId,
            reason: dipRes.poisonMishap ? 'Poison application mishap' : 'Invalid coating target'
          };
      return {
        state: dipRes.state,
        success: dipRes.success,
        events: [evt]
      };
    }

    case 'apply': {
      if (intent.toolEntityId === undefined) {
        return null;
      }
      const itemComp = getComponent(state, intent.toolEntityId, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) return null;
      const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
      const rawDef = itemsRegistry[itemComp.itemId];
      if (!rawDef) return null;
      const itemDef = resolveEffectiveItemDefinition(rawDef, itemsRegistry, itemComp);
      const toolTags = itemDef.tags ?? [];

      if (intent.target.type === 'tile') {
        if (toolTags.includes('reach_probe') || itemDef.probeReachFt !== undefined) {
          const maxRangeTiles =
            itemDef.probeReachFt !== undefined
              ? Math.max(1, Math.floor(itemDef.probeReachFt / FEET_PER_GRID_SQUARE))
              : undefined;
          const probeRes = probeTrapWithReachTool(
            state,
            intent.entityId,
            intent.target.x,
            intent.target.y,
            maxRangeTiles
          );
          return { state: probeRes.state, success: probeRes.success };
        }
        if (toolTags.includes('door_spike')) {
          const doorId = findTargetEntityWithComponent(state, intent.target, ComponentType.Structural);
          if (doorId !== undefined) {
            const spikeRes = spikeDoorWithWedge(state, intent.entityId, doorId, intent.toolEntityId);
            return { state: spikeRes.state, success: spikeRes.success };
          }
        }
        if (
          toolTags.includes('grappling_anchor') ||
          toolTags.includes('crossing_ladder') ||
          toolTags.includes('rope')
        ) {
          const rigRes = resolveRigCrossingWithGear({
            state,
            entityId: intent.entityId,
            targetX: intent.target.x,
            targetY: intent.target.y,
            crossingKind: toolTags.includes('crossing_ladder') ? 'ladder_span' : 'rope_line'
          });
          return {
            state: rigRes.state,
            success: rigRes.success
          };
        }
        if (
          toolTags.includes('caltrops_hazard') ||
          toolTags.includes('marbles_hazard') ||
          toolTags.includes('flammable_oil') ||
          toolTags.includes('smoke_emitter')
        ) {
          return deployTacticalFloorHazardItem(
            state,
            intent.entityId,
            intent.toolEntityId,
            intent.target.x,
            intent.target.y
          );
        }
        return null;
      }

      if (intent.target.type === 'item') {
        if (toolTags.includes('repair_tool')) {
          const repairRes = repairRuinedItem(state, intent.entityId, intent.target.itemEntityId);
          return { state: repairRes.state, success: repairRes.success };
        }
        return resolveCraftAlchemyPotionIdentification(state, intent.entityId, intent.target.itemEntityId);
      }

      if (intent.target.type !== 'entity') {
        return null;
      }
      if (toolTags.includes('door_spike')) {
        const spikeRes = spikeDoorWithWedge(state, intent.entityId, intent.target.entityId, intent.toolEntityId);
        return { state: spikeRes.state, success: spikeRes.success };
      }
      if (toolTags.includes('repair_tool')) {
        const repairRes = repairRuinedItem(state, intent.entityId, intent.target.entityId);
        return { state: repairRes.state, success: repairRes.success };
      }
      if (!toolTags.includes(RESTRAINTS_ITEM_TAG)) {
        return null;
      }

      const targetId = intent.target.entityId;
      if (!isTargetEligibleForRestraints(state, targetId)) {
        const failedEvent: ApplyFailedEvent = {
          type: GameEventType.ApplyFailed,
          entityId: intent.entityId,
          verb: intent.verb,
          target: intent.target,
          toolEntityId: intent.toolEntityId,
          reason: 'Target is not helpless or incapacitated'
        };
        return {
          state: addMessage(
            state,
            `You can only lock ${itemDef.name} onto a helpless, sleeping, or incapacitated target!`,
            MessageLogCategory.System
          ),
          success: false,
          events: [failedEvent]
        };
      }

      const isMasterwork = itemDef.magicalProperties?.isMasterwork === true || toolTags.includes('masterwork');
      const escapeArtistDc = isMasterwork ? MASTERWORK_MANACLES_ESCAPE_ARTIST_DC : STANDARD_MANACLES_ESCAPE_ARTIST_DC;
      const breakDc = isMasterwork ? MASTERWORK_MANACLES_BREAK_DC : STANDARD_MANACLES_BREAK_DC;

      const targetDnd = resolveEntityDnD35Data(state, targetId);
      const conds = targetDnd.conditions ?? [];
      const nextConditions: ReadonlyArray<DnD35ConditionId> = conds.includes('bound') ? conds : [...conds, 'bound'];
      const updatedTarget: DnD35EntityData = {
        ...targetDnd,
        conditions: nextConditions,
        restraintBinding: {
          escapeArtistDc,
          breakDc,
          restraintItemId: itemDef.id
        }
      };

      const targetName = resolveEntityDisplayName(state, targetId, 'the captive');
      let nextState = saveEntityDnD35Data(state, targetId, updatedTarget);
      nextState = addMessage(
        nextState,
        `You lock ${itemDef.name} onto ${targetName} (Escape Artist DC ${escapeArtistDc}, Break DC ${breakDc})!`,
        MessageLogCategory.System
      );

      const resolvedEvent: ApplyResolvedEvent = {
        type: GameEventType.ApplyResolved,
        entityId: intent.entityId,
        verb: intent.verb,
        target: intent.target,
        toolEntityId: intent.toolEntityId
      };
      return {
        state: nextState,
        success: true,
        events: [resolvedEvent]
      };
    }

    case 'open': {
      const doorId = findTargetEntityWithComponent(state, intent.target, ComponentType.Structural);
      if (doorId === undefined) return null;
      const res = openStructuralDoor(state, intent.entityId, doorId);
      return { state: res.state, success: res.success };
    }

    case 'close': {
      const doorId = findTargetEntityWithComponent(state, intent.target, ComponentType.Structural);
      if (doorId === undefined) return null;
      const res = closeStructuralDoor(state, intent.entityId, doorId);
      return { state: res.state, success: res.success };
    }

    case 'kick': {
      const doorId = findTargetEntityWithComponent(state, intent.target, ComponentType.Structural);
      if (doorId === undefined) return null;
      const res = resolveSrdBreakObjectCheck(state, intent.entityId, doorId);
      return { state: res.state, success: res.success };
    }

    case 'read': {
      const bookId =
        intent.target.type === 'item'
          ? intent.target.itemEntityId
          : intent.target.type === 'entity'
            ? intent.target.entityId
            : intent.toolEntityId;
      if (bookId === undefined) return null;
      const bookItem = getComponent(state, bookId, ComponentType.Item) as ItemComponent | undefined;
      const bookDef = bookItem ? state.campaign.items[bookItem.itemId] : undefined;
      if (!bookDef?.tags.includes('spellbook')) return null;
      const res = transcribeSpellFromBook(state, intent.entityId, bookId);
      return { state: res.state, success: res.success };
    }

    default:
      return null;
  }
}
