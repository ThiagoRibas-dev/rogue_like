import type { Verb } from '../../constants/verbs.constants.ts';
import { getComponent, getPlayerEntityId } from '../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import { ComponentType, type FighterComponent, type ItemComponent } from '../../types/components.types.ts';
import type { GameEvent } from '../../types/events.types.ts';
import { type EntityId, type GameState, UIMode } from '../../types/game-state.types.ts';
import type { ApplyIntent, ApplyIntentTarget } from '../../types/intents/interaction.intents.ts';
import { isHostile } from '../../utils/faction.ts';
import { executeDnD35eChargeAction, validateChargeLine } from './combat/charge_resolver.ts';
import {
  executeHarrierHarryCommand,
  findActiveHarrierCompanion,
  HARRIER_COMMAND_RANGE_FT
} from './combat/harrier_orders.ts';
import {
  DND35E_ABILITY_TAG,
  DND35E_DETECT_KEY,
  DND35E_LIVING_SKILL_VERB
} from './constants/protocol_keys.constants.ts';
import {
  resolveDecipherScriptCheck,
  resolveForgeryCheck,
  resolveGatherInformationCheck
} from './skills/living_world_intel_skills.ts';
import {
  resolveProfessionWorkWeek,
  resolveSleightOfHandCheck,
  resolveSurvivalForageOrTrack
} from './skills/living_world_field_skills.ts';
import { executeAuraDetectionSweep } from './magic/aura_detection_resolver.ts';
import { executeActivePerceptionCheck } from './skills/perception_check_resolver.ts';
import { aggregateProgressionChassis } from './progression.ts';
import { measureFootprintToFootprintDistanceFt } from './spatial/footprint_resolver.ts';
import { resolveMonsterLoreCheck, TAKE_10_VALUE, UMD_ACTIVATE_WAND_DC } from './skills.ts';
import { resolveDungeonSkillVerb } from './skills/dungeon_skill_verbs.ts';
import {
  CREATURE_TYPE_TO_KNOWLEDGE_SKILL,
  evaluateActorSkillCheck,
  findTargetEntityWithComponent,
  resolveActorSkillCheckWithReactions,
  resolveEntityDnD35Data
} from './skills/skill_verb_helpers.ts';
import { collectCreatureLoreTraitDescriptors, getPersistedMonsterLoreTraits } from './skills/monster_lore_tracker.ts';
import { resolveSocialCombatSkillVerb } from './skills/social_combat_skill_verbs.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

export * from './skills/skill_verb_helpers.ts';
export * from './skills/dungeon_skill_verbs.ts';
export * from './skills/social_combat_skill_verbs.ts';

/**
 * Resolves D&D 3.5e active dungeon and combat skill verbs (`search`, `unlock`, `disarm`, `heal`, `persuade`, `intimidate`, `feint`).
 */
export function resolveDnD35eSkillVerb(
  state: GameState,
  intent: ApplyIntent
): { state: GameState; success: boolean; events?: readonly GameEvent[] } | null {
  if (intent.verb === DND35E_DETECT_KEY.VerbDetectAuras) {
    const res = executeAuraDetectionSweep(state, intent.entityId);
    return { state: res.state, success: res.detectMagicActive || res.substances.length > 0 };
  }
  if (intent.verb === 'spot' || intent.verb === 'listen') {
    const skillId: 'spot' | 'listen' = intent.verb === 'spot' ? 'spot' : 'listen';
    const res = executeActivePerceptionCheck(state, intent.entityId, skillId, { skipBudgetConsume: true });
    return { state: res.state, success: res.success };
  }
  if (intent.verb === 'charge') {
    let targetEntityId: EntityId | undefined;
    if (intent.target.type === 'entity') {
      targetEntityId = intent.target.entityId;
    } else if (intent.target.type === 'tile') {
      const actorPos = getComponent(state, intent.entityId, ComponentType.Position);
      const targetZ = intent.target.z ?? actorPos?.z ?? 0;
      const candidates = getEntitiesAtPosition(state, intent.target.x, intent.target.y, targetZ);
      targetEntityId = candidates.find((id) => {
        if (id === intent.entityId) return false;
        const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
        return fighter !== undefined && fighter.hp > 0 && isHostile(state, intent.entityId, id);
      });
    }
    if (targetEntityId === undefined) {
      return {
        state: addMessage(state, '[Charge] Select a living target to Charge.', MessageLogCategory.System),
        success: false
      };
    }
    return executeDnD35eChargeAction(state, intent.entityId, targetEntityId);
  }
  if (intent.verb === 'order_harry') {
    let targetEntityId: EntityId | undefined;
    if (intent.target.type === 'entity') {
      targetEntityId = intent.target.entityId;
    } else if (intent.target.type === 'tile') {
      const actorPos = getComponent(state, intent.entityId, ComponentType.Position);
      const targetZ = intent.target.z ?? actorPos?.z ?? 0;
      const candidates = getEntitiesAtPosition(state, intent.target.x, intent.target.y, targetZ);
      targetEntityId = candidates.find((id) => {
        if (id === intent.entityId) return false;
        const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
        return fighter !== undefined && fighter.hp > 0 && isHostile(state, intent.entityId, id);
      });
    }
    if (targetEntityId === undefined) {
      return {
        state: addMessage(state, '[Harry] Select a living hostile target.', MessageLogCategory.System),
        success: false
      };
    }
    return executeHarrierHarryCommand(state, intent.entityId, targetEntityId);
  }
  if (intent.verb === DND35E_LIVING_SKILL_VERB.DecipherScript) {
    const res = resolveDecipherScriptCheck(state, intent.entityId);
    return { state: res.state, success: res.success };
  }
  if (intent.verb === DND35E_LIVING_SKILL_VERB.Forgery) {
    const examinerId = intent.target.type === 'entity' ? intent.target.entityId : undefined;
    const res = resolveForgeryCheck(state, intent.entityId, examinerId !== undefined ? { examinerId } : {});
    return { state: res.state, success: res.success };
  }
  if (intent.verb === DND35E_LIVING_SKILL_VERB.GatherInformation) {
    const res = resolveGatherInformationCheck(state, intent.entityId);
    return { state: res.state, success: res.success };
  }
  if (intent.verb === DND35E_LIVING_SKILL_VERB.ProfessionWork) {
    const res = resolveProfessionWorkWeek(state, intent.entityId);
    return { state: res.state, success: res.success };
  }
  if (intent.verb === DND35E_LIVING_SKILL_VERB.SleightOfHand) {
    const observerId = intent.target.type === 'entity' ? intent.target.entityId : undefined;
    const res = resolveSleightOfHandCheck(state, intent.entityId, observerId !== undefined ? { observerId } : {});
    return { state: res.state, success: res.success };
  }
  if (intent.verb === DND35E_LIVING_SKILL_VERB.SurvivalForage) {
    const res = resolveSurvivalForageOrTrack(state, intent.entityId);
    return { state: res.state, success: res.success };
  }
  return resolveDungeonSkillVerb(state, intent) ?? resolveSocialCombatSkillVerb(state, intent);
}

/**
 * Returns context-valid D&D 3.5e verbs for a target tile or entity.
 */
export function getDnD35eValidVerbsForTarget(
  state: GameState,
  sourceEntityId: EntityId,
  target: ApplyIntentTarget
): ReadonlyArray<Verb> {
  const verbs = new Set<Verb>();

  if (target.type === 'self') {
    verbs.add(DND35E_LIVING_SKILL_VERB.DecipherScript);
    verbs.add(DND35E_LIVING_SKILL_VERB.Forgery);
    verbs.add(DND35E_LIVING_SKILL_VERB.GatherInformation);
    verbs.add(DND35E_LIVING_SKILL_VERB.ProfessionWork);
    verbs.add(DND35E_LIVING_SKILL_VERB.SurvivalForage);
  } else if (target.type === 'tile') {
    verbs.add('search');
    const sourcePos = getComponent(state, sourceEntityId, ComponentType.Position);
    const targetZ = target.z ?? sourcePos?.z ?? 0;
    if (findTargetEntityWithComponent(state, { ...target, z: targetZ }, ComponentType.Lock) !== undefined) {
      verbs.add('unlock');
    }
    if (findTargetEntityWithComponent(state, { ...target, z: targetZ }, ComponentType.Trap) !== undefined) {
      verbs.add('disarm');
    }
    const candidates = getEntitiesAtPosition(state, target.x, target.y, targetZ);
    const hostileTargetId = candidates.find((id) => {
      if (id === sourceEntityId) return false;
      const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return fighter !== undefined && fighter.hp > 0 && isHostile(state, sourceEntityId, id);
    });
    if (hostileTargetId !== undefined && validateChargeLine(state, sourceEntityId, hostileTargetId).valid) {
      verbs.add('charge');
    }
    if (
      hostileTargetId !== undefined &&
      findActiveHarrierCompanion(state, sourceEntityId, DND35E_ABILITY_TAG.CompanionHarry) !== undefined
    ) {
      const srcPos = getComponent(state, sourceEntityId, ComponentType.Position);
      const tgtPos = getComponent(state, hostileTargetId, ComponentType.Position);
      if (srcPos && tgtPos) {
        const distFt = measureFootprintToFootprintDistanceFt(
          srcPos.x,
          srcPos.y,
          srcPos.footprintWidth ?? 1,
          srcPos.footprintHeight ?? 1,
          tgtPos.x,
          tgtPos.y,
          tgtPos.footprintWidth ?? 1,
          tgtPos.footprintHeight ?? 1
        );
        if (distFt <= HARRIER_COMMAND_RANGE_FT) {
          verbs.add('order_harry');
        }
      }
    }
  } else if (target.type === 'entity') {
    if (getComponent(state, target.entityId, ComponentType.Lock) !== undefined) {
      verbs.add('unlock');
    }
    if (getComponent(state, target.entityId, ComponentType.Trap) !== undefined) {
      verbs.add('disarm');
    }
    if (
      getComponent(state, target.entityId, ComponentType.Fighter) !== undefined ||
      getComponent(state, target.entityId, ComponentType.Actor) !== undefined ||
      getComponent(state, target.entityId, ComponentType.Memory) !== undefined
    ) {
      verbs.add('persuade');
      verbs.add('intimidate');
      verbs.add('feint');
      verbs.add('heal');
      verbs.add('apply');
      if (target.entityId !== sourceEntityId) {
        verbs.add(DND35E_LIVING_SKILL_VERB.SleightOfHand);
        verbs.add(DND35E_LIVING_SKILL_VERB.Forgery);
      }
    }
    const targetFighter = getComponent(state, target.entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (
      target.entityId !== sourceEntityId &&
      targetFighter !== undefined &&
      targetFighter.hp > 0 &&
      isHostile(state, sourceEntityId, target.entityId) &&
      validateChargeLine(state, sourceEntityId, target.entityId).valid
    ) {
      verbs.add('charge');
    }
    if (
      target.entityId !== sourceEntityId &&
      targetFighter !== undefined &&
      targetFighter.hp > 0 &&
      isHostile(state, sourceEntityId, target.entityId) &&
      findActiveHarrierCompanion(state, sourceEntityId, DND35E_ABILITY_TAG.CompanionHarry) !== undefined
    ) {
      const srcPos = getComponent(state, sourceEntityId, ComponentType.Position);
      const tgtPos = getComponent(state, target.entityId, ComponentType.Position);
      if (srcPos && tgtPos) {
        const distFt = measureFootprintToFootprintDistanceFt(
          srcPos.x,
          srcPos.y,
          srcPos.footprintWidth ?? 1,
          srcPos.footprintHeight ?? 1,
          tgtPos.x,
          tgtPos.y,
          tgtPos.footprintWidth ?? 1,
          tgtPos.footprintHeight ?? 1
        );
        if (distFt <= HARRIER_COMMAND_RANGE_FT) {
          verbs.add('order_harry');
        }
      }
    }
  }

  return Array.from(verbs);
}

/**
 * Validates whether an actor can activate a wand in D&D 3.5e (either via a Spell Trigger class track
 * whose class spell list contains the wand's spell, or a DC 20 Use Magic Device check where Take 10 is prohibited).
 */
export function validateDnD35eWandActivation(
  state: GameState,
  entityId: EntityId,
  wandEntityId?: EntityId
): { allowed: boolean; state: GameState } {
  const dndData = resolveEntityDnD35Data(state, entityId);
  const sysContent = getDnD35SystemContent(state.campaign);

  let wandSpellId: string | undefined;
  if (wandEntityId !== undefined) {
    const itemComp = getComponent(state, wandEntityId, ComponentType.Item) as ItemComponent | undefined;
    const itemDef = itemComp ? state.campaign.items[itemComp.itemId] : undefined;
    const tagSpellId = itemDef?.tags?.find((t) => t.startsWith('spell:'))?.slice('spell:'.length);
    wandSpellId = itemDef?.zappable?.spellId ?? tagSpellId;
  }

  const spellDef = wandSpellId !== undefined ? sysContent?.spells?.[wandSpellId] : undefined;
  if (spellDef) {
    const hasMatchingClassSpellList = dndData.tracks.some((t) => {
      const classId = t.trackId ?? (t as { readonly classId?: string | undefined }).classId;
      return t.levels > 0 && classId !== undefined && spellDef.levelByClass[classId] !== undefined;
    });
    if (hasMatchingClassSpellList) {
      return { allowed: true, state };
    }
  } else {
    const hasSpellTriggerClass = dndData.tracks.some((t) => {
      if (t.levels <= 0) return false;
      const classId = t.trackId ?? (t as { readonly classId?: string | undefined }).classId;
      if (classId === undefined) return false;
      if ((dndData.spellbooksByClass?.[classId] ?? undefined) !== undefined) return true;
      const classDef = sysContent?.classes?.[classId];
      if (!classDef) return false;
      return (
        classDef.castingMode !== 'none' ||
        classDef.progression.some(
          (row) =>
            row.advancesSpellcasting !== undefined ||
            (row.advancesSubsystems?.some((k) => k === 'arcane' || k === 'divine' || k === 'any_spellcasting') ?? false)
        )
      );
    });
    if (hasSpellTriggerClass) {
      return { allowed: true, state };
    }
  }

  const { state: afterSkillState, check } = resolveActorSkillCheckWithReactions(
    state,
    entityId,
    'use_magic_device',
    UMD_ACTIVATE_WAND_DC,
    'roll'
  );
  if (!check.allowed) {
    return {
      allowed: false,
      state: addMessage(
        afterSkillState,
        'You cannot activate this wand (untrained in Use Magic Device).',
        MessageLogCategory.System
      )
    };
  }

  if (!check.success) {
    return {
      allowed: false,
      state: addMessage(
        afterSkillState,
        `Use Magic Device check failed (${check.totalRoll} vs DC ${UMD_ACTIVATE_WAND_DC}). The wand fails to activate.`,
        MessageLogCategory.System
      )
    };
  }

  return { allowed: true, state: afterSkillState };
}

/**
 * Projects Monster Lore tooltip lines for an inspected creature in D&D 3.5e.
 */
export function projectDnD35eInspectLoreLines(
  state: GameState,
  targetEntityId: EntityId
): ReadonlyArray<{ readonly value: string; readonly color: string }> {
  const targetRulesetComp = getComponent(state, targetEntityId, ComponentType.RulesetData);
  const targetTemplateComp = getComponent(state, targetEntityId, ComponentType.Template);
  if (!targetRulesetComp && !targetTemplateComp) {
    return [];
  }

  const targetDnd = resolveEntityDnD35Data(state, targetEntityId);
  if (!targetDnd.creatureType) {
    return [];
  }

  const typeStr =
    targetDnd.subtypes && targetDnd.subtypes.length > 0
      ? `${targetDnd.creatureType} (${targetDnd.subtypes.join(', ')})`
      : targetDnd.creatureType;

  const extraTraits = collectCreatureLoreTraitDescriptors(state, targetEntityId);

  const playerEntityId = getPlayerEntityId(state);
  if (state.uiMode === UIMode.Debug || playerEntityId === undefined) {
    return [{ value: `Type: ${typeStr}`, color: '#3498db' }, ...extraTraits];
  }

  const persisted = getPersistedMonsterLoreTraits(state, targetEntityId);
  if (persisted !== null) {
    if (persisted.length === 0) return [];
    const lines: Array<{ readonly value: string; readonly color: string }> = [];
    for (const text of persisted) {
      const matched = extraTraits.find((t) => t.value === text);
      lines.push({ value: text, color: matched?.color ?? '#3498db' });
    }
    return lines;
  }

  const knowledgeSkillId = CREATURE_TYPE_TO_KNOWLEDGE_SKILL[targetDnd.creatureType] ?? 'knowledge_local';
  const targetChassis = aggregateProgressionChassis(targetDnd.tracks, 0);
  const { check } = evaluateActorSkillCheck(state, playerEntityId, knowledgeSkillId, 0, 'take10');
  const isTrained = check.wholeRanks >= 1;
  const passiveTotal = TAKE_10_VALUE + check.totalModifier;

  const loreResult = resolveMonsterLoreCheck(
    Math.max(1, targetDnd.cr ?? targetChassis.totalHD),
    passiveTotal,
    isTrained,
    extraTraits.map((t) => t.value)
  );

  if (!loreResult.success) {
    return [];
  }

  const lines: Array<{ readonly value: string; readonly color: string }> = [
    { value: `Type: ${typeStr}`, color: '#3498db' }
  ];
  for (let i = 0; i < Math.min(extraTraits.length, loreResult.piecesOfUsefulInfo); i++) {
    const entry = extraTraits[i];
    if (entry) {
      lines.push(entry);
    }
  }
  return lines;
}
