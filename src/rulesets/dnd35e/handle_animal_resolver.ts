/**
 * @file D&D 3.5e PHB p. 74–75 Handle Animal Skill Resolver (12 Tricks, 7 General Purposes,
 * Handle Known Trick DC 10, Push Animal DC 25, Teach Trick DC 15/20, Train General Purpose,
 * Rear Wild Animal DC 15+HD, Druid/Ranger +4 Link & Bonus Tricks vs. Tamed/Purchased Beasts).
 */

import {
  BEAST_TRICK_GATE_MAX_INT,
  PUSH_ANIMAL_DURATION_TURNS,
  TRICK_SLOTS_PER_INT_POINT
} from '../../constants/command_authority.constants.ts';
import {
  DEFAULT_BEAST_CARE_NEED_IDS,
  REARED_BEAST_INITIAL_BOND_STRENGTH
} from '../../constants/lifecycle.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { rng } from '../../core/rng.ts';
import { resolveControllerLinkRoleProfile } from '../../utils/companion_profiles.ts';
import { updateControllerLink } from '../../systems/companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import type { AnimalGeneralPurposeId, CommandTrickId } from '../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type RulesetDataComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from './cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_COMMAND_AUTHORITY_MATRIX,
  DRUID_RANGER_COMPANION_LINK_BONUS,
  EPIC_TRAIN_MAGICAL_BEAST_BASE_DC,
  EPIC_TRAIN_OTHER_CREATURE_BASE_DC,
  EPIC_TRAIN_VERMIN_BASE_DC,
  HANDLE_ANIMAL_KNOWN_TRICK_BASE_DC,
  HANDLE_ANIMAL_NON_ANIMAL_LOW_INT_DC_PENALTY,
  HANDLE_ANIMAL_PUSH_BASE_DC,
  HANDLE_ANIMAL_REAR_WILD_BASE_DC,
  HANDLE_ANIMAL_WOUNDED_DC_PENALTY,
  STARTER_CLASS_COMPANION_TRICKS
} from './constants/leadership.constants.ts';
import { resolveTypedModifiers } from './modifiers/stacking_engine.ts';
import { aggregateProgressionChassis } from './progression.ts';
import { getDnD35EntityData } from './srd_registry.ts';
import type { DnD35EntityData } from './types/dnd35e.types.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

const DEFAULT_UNHYDRATED_INT_SCORE = 10;
const D20_SIDES = 20;

function rollD20(): number {
  return Math.floor(rng.getUniform() * D20_SIDES) + 1;
}

function hasExplicitDnD35EntityData(state: Readonly<GameState>, entityId: EntityId): boolean {
  const rulesetComp = getComponent(state as GameState, entityId, ComponentType.RulesetData) as
    RulesetDataComponent | undefined;
  return Boolean(rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined);
}

function resolveEffectiveAnimalCompanionLevelForLeader(leaderDnd: DnD35EntityData): number {
  const poolLevel = leaderDnd.scalingPools?.['animal_companion_effective_level'];
  if (poolLevel !== undefined && poolLevel > 0) {
    return poolLevel;
  }
  return leaderDnd.animalCompanionId ? 1 : 0;
}

function computeUsedTrickSlots(trainedTricks: ReadonlyArray<string>): number {
  let slots = 0;
  for (const trickId of trainedTricks) {
    const def = DND35E_COMMAND_AUTHORITY_MATRIX.tricks[trickId];
    slots += def ? def.slotCost : 1;
  }
  return slots;
}

/** Evaluated Handle Animal check context for a master and beast/companion. */
export interface HandleAnimalCheckContext {
  readonly ranks: number;
  readonly totalSkillModifier: number;
  readonly chaModifier: number;
  readonly isClassAnimalCompanion: boolean;
  readonly isDomesticOrFriendlyBeast: boolean;
  readonly linkCircumstanceBonus: number;
  readonly woundedDcPenalty: number;
  readonly nonAnimalLowIntDcPenalty: number;
  readonly canTeachOrTrain: boolean;
  readonly canHandleOrPush: boolean;
  readonly effectiveHandleOrPushModifier: number;
  readonly effectiveTrainModifier: number;
  readonly handleActionCost: 'free' | 'move';
  readonly pushActionCost: 'move' | 'full_round';
  readonly intScore: number;
  readonly bonusTricks: number;
  readonly maxTrickSlots: number;
  readonly usedTrickSlots: number;
}

/** Outcome of a Handle Animal check (`handle`, `push`, `train_trick`, `train_purpose`, `rear_wild`). */
export interface HandleAnimalActionOutcome {
  readonly state: GameState;
  readonly success: boolean;
  readonly roll: number;
  readonly modifier: number;
  readonly total: number;
  readonly dc: number;
  readonly actionCost: 'free' | 'move' | 'full_round' | 'downtime';
  readonly message: string;
}

/**
 * Computes the complete SRD Handle Animal check context between `leaderId` and `targetId`,
 * distinguishing Druid/Ranger class-feature `animal_companion` (`+4` Link bonus, `bonusTricks`,
 * Free-action handle / Move-action push) from tamed/purchased beasts (`0` bonus tricks, Move-action
 * handle / Full-Round push, untrained Charisma check fallback for domestic handle/push).
 *
 * @param state Current readonly GameState.
 * @param leaderId Handler EntityId.
 * @param targetId Target animal/beast EntityId.
 * @returns Computed `HandleAnimalCheckContext`.
 */
export function computeHandleAnimalCheckContext(
  state: Readonly<GameState>,
  leaderId: EntityId,
  targetId: EntityId
): HandleAnimalCheckContext {
  const leaderDnd = getDnD35EntityData(state as GameState, leaderId);
  const leaderDag = evaluateDnD35eEntityDAG(state as GameState, leaderId);
  const link = getComponent(state as GameState, targetId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  const fighter = getComponent(state as GameState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const tagsComp = getComponent(state as GameState, targetId, ComponentType.Tags) as TagsComponent | undefined;
  const isHydratedTarget = hasExplicitDnD35EntityData(state, targetId);
  const targetDnd = isHydratedTarget ? getDnD35EntityData(state as GameState, targetId) : undefined;
  const targetDag = isHydratedTarget ? evaluateDnD35eEntityDAG(state as GameState, targetId) : null;
  const sys = getDnD35SystemContent(state.campaign);

  const ranks = leaderDnd.skillRanks['handle_animal'] ?? 0;
  const baseChaMod = leaderDag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const chaCheckMods = (leaderDag?.statModifiers ?? []).filter((m) => m.targetStat === 'cha_check');
  const chaCheckBonus =
    chaCheckMods.length > 0
      ? resolveTypedModifiers(chaCheckMods, {
          selfTags: leaderDag?.selfTags ?? [],
          ...(targetDag ? { targetTags: targetDag.selfTags } : {})
        })
      : 0;
  const chaModifier = baseChaMod + chaCheckBonus;
  const totalSkillModifier = leaderDag?.resolvedSkills['handle_animal']?.totalModifier ?? chaModifier + ranks;

  const allTags = [...new Set([...(link?.tags ?? []), ...(tagsComp?.tags ?? []), ...(targetDag?.selfTags ?? [])])];

  // Authentic SRD distinction: is this the handler's class-feature Animal Companion, or a tamed/purchased beast?
  const isClassAnimalCompanion =
    link?.controllerEntityId === leaderId &&
    allTags.includes('animal_companion') &&
    !allTags.includes('tamed_beast') &&
    !allTags.includes('purchased_beast');

  const isDomesticOrFriendlyBeast =
    isClassAnimalCompanion ||
    allTags.includes('domestic_beast') ||
    allTags.includes('purchased_beast') ||
    allTags.includes('tamed_beast') ||
    allTags.includes('mount') ||
    resolveControllerLinkRoleProfile(link?.role).countsAsDomesticLivestockBeast;

  let classAgnosticCompanionBonus = 0;
  let featTargetOverrideAllowsNonAnimal = false;
  if (sys?.feats) {
    for (const rawFeatId of leaderDnd.feats ?? []) {
      const fDef = sys.feats[rawFeatId] ?? sys.feats[rawFeatId.split(':')[0] ?? rawFeatId];
      if (!fDef) continue;
      if (fDef.companionHandleAnimalBonus !== undefined && link?.controllerEntityId === leaderId) {
        classAgnosticCompanionBonus = Math.max(classAgnosticCompanionBonus, fDef.companionHandleAnimalBonus);
      }
      if (fDef.handleAnimalTargetOverride !== undefined) {
        const targetType =
          (targetDnd?.raceId && sys ? sys.races[targetDnd.raceId]?.creatureType : targetDnd?.creatureType) ?? 'animal';
        if (
          fDef.handleAnimalTargetOverride.allowedCreatureTypes.includes(targetType) ||
          allTags.some((t) =>
            fDef.handleAnimalTargetOverride!.allowedCreatureTypes.some((allowed) => t === `type:${allowed}`)
          )
        ) {
          featTargetOverrideAllowsNonAnimal = true;
        }
      }
    }
  }

  const linkCircumstanceBonus = isClassAnimalCompanion
    ? Math.max(DRUID_RANGER_COMPANION_LINK_BONUS, classAgnosticCompanionBonus)
    : classAgnosticCompanionBonus;

  const hasAbilityDamage =
    targetDnd !== undefined &&
    Object.values(targetDnd.abilityScores).some((entry) => entry.damage > 0 || entry.drain > 0);
  const isWounded =
    (fighter !== undefined && fighter.hp < fighter.maxHp) || (targetDnd?.nonlethalDamage ?? 0) > 0 || hasAbilityDamage;
  const woundedDcPenalty = isWounded ? HANDLE_ANIMAL_WOUNDED_DC_PENALTY : 0;

  const intScore =
    targetDag?.dagResult.abilityBreakdowns?.int?.effectiveScore ??
    targetDnd?.abilityScores.int.base ??
    DEFAULT_UNHYDRATED_INT_SCORE;

  const raceCreatureType =
    targetDnd?.raceId && sys ? sys.races[targetDnd.raceId]?.creatureType : targetDnd?.creatureType;
  const isAnimalType =
    featTargetOverrideAllowsNonAnimal ||
    raceCreatureType === 'animal' ||
    targetDnd?.creatureType === 'animal' ||
    allTags.includes('type:animal') ||
    allTags.includes('animal_companion') ||
    (!raceCreatureType && !allTags.some((t) => t.startsWith('type:') && t !== 'type:animal'));

  const isNonAnimalLowInt = intScore <= BEAST_TRICK_GATE_MAX_INT && !isAnimalType;
  const nonAnimalLowIntDcPenalty = isNonAnimalLowInt ? HANDLE_ANIMAL_NON_ANIMAL_LOW_INT_DC_PENALTY : 0;

  // SRD Untrained rule: 0 ranks cannot Teach, Rear, or Train, but CAN use a Charisma check to Handle/Push domestic animals or own animal companion
  const canTeachOrTrain = ranks > 0;
  const canHandleOrPush = ranks > 0 || isDomesticOrFriendlyBeast;
  const effectiveHandleOrPushModifier = (ranks > 0 ? totalSkillModifier : chaModifier) + linkCircumstanceBonus;
  const effectiveTrainModifier = totalSkillModifier + linkCircumstanceBonus;

  const effCompLevel = isClassAnimalCompanion ? resolveEffectiveAnimalCompanionLevelForLeader(leaderDnd) : 0;
  const bonusTricks = isClassAnimalCompanion && effCompLevel > 0 ? Math.max(0, Math.floor(effCompLevel / 3)) + 1 : 0;

  const trickSlotModifiers = [
    ...(targetDnd?.statModifiers ?? []).filter((m) => m.targetStat === 'companion_trick_slots'),
    ...(leaderDnd.statModifiers ?? []).filter((m) => m.targetStat === 'companion_trick_slots')
  ];
  const extraTrickSlotsFromMods = resolveTypedModifiers(trickSlotModifiers);

  const maxTrickSlots = Math.max(
    0,
    Math.max(0, intScore) * TRICK_SLOTS_PER_INT_POINT + bonusTricks + extraTrickSlotsFromMods
  );
  const effectiveTrainedTricks =
    link?.trainedTricks ?? (isClassAnimalCompanion ? [...STARTER_CLASS_COMPANION_TRICKS, 'attack_unnatural'] : []);
  const usedTrickSlots = computeUsedTrickSlots(effectiveTrainedTricks);

  return {
    ranks,
    totalSkillModifier,
    chaModifier,
    isClassAnimalCompanion,
    isDomesticOrFriendlyBeast,
    linkCircumstanceBonus,
    woundedDcPenalty,
    nonAnimalLowIntDcPenalty,
    canTeachOrTrain,
    canHandleOrPush,
    effectiveHandleOrPushModifier,
    effectiveTrainModifier,
    handleActionCost: isClassAnimalCompanion ? 'free' : 'move',
    pushActionCost: isClassAnimalCompanion ? 'move' : 'full_round',
    intScore,
    bonusTricks,
    maxTrickSlots,
    usedTrickSlots
  };
}

/**
 * Performs an authentic D&D 3.5e Handle Animal check (`Base DC 10 + wounded +2 + non-animal +5`)
 * to direct an animal to perform a trick it already knows.
 */
export function handleAnimalKnownTrickCheck(
  state: GameState,
  leaderId: EntityId,
  targetId: EntityId,
  trickId: CommandTrickId
): HandleAnimalActionOutcome {
  const ctx = computeHandleAnimalCheckContext(state, leaderId, targetId);
  const targetName = resolveEntityDisplayName(state, targetId, 'Beast');
  const link = getComponent(state, targetId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;

  if (!ctx.canHandleOrPush) {
    const msg = `Cannot handle ${targetName} untrained (Handle Animal requires training for non-domestic beasts).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveHandleOrPushModifier,
      total: 0,
      dc: HANDLE_ANIMAL_KNOWN_TRICK_BASE_DC,
      actionCost: ctx.handleActionCost,
      message: msg
    };
  }

  const knowsTrick =
    (link?.trainedTricks ?? []).includes(trickId) || (link?.temporaryTricks ?? []).some((t) => t.trickId === trickId);
  if (!knowsTrick) {
    const msg = `${targetName} does not know the '${trickId}' trick — use Push Animal (DC 25) or teach the trick first.`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveHandleOrPushModifier,
      total: 0,
      dc: HANDLE_ANIMAL_KNOWN_TRICK_BASE_DC,
      actionCost: ctx.handleActionCost,
      message: msg
    };
  }

  const dc = HANDLE_ANIMAL_KNOWN_TRICK_BASE_DC + ctx.woundedDcPenalty + ctx.nonAnimalLowIntDcPenalty;
  const roll = rollD20();
  const total = roll + ctx.effectiveHandleOrPushModifier;
  const success = total >= dc;
  const msg = `Handle Animal (${trickId}) on ${targetName}: d20(${roll}) + ${ctx.effectiveHandleOrPushModifier} = ${total} vs DC ${dc} — ${success ? 'SUCCESS' : 'FAILURE'}.`;
  return {
    state: addMessage(state, msg, MessageLogCategory.System),
    success,
    roll,
    modifier: ctx.effectiveHandleOrPushModifier,
    total,
    dc,
    actionCost: ctx.handleActionCost,
    message: msg
  };
}

/**
 * Performs an authentic D&D 3.5e `Push Animal` check (`Base DC 25 + wounded +2 + non-animal +5`)
 * to urge an animal to perform a trick it does not know or attack unnatural creatures (`undead`, `aberrations`, etc.).
 */
export function pushAnimalCompanionOrder(
  state: GameState,
  leaderId: EntityId,
  targetId: EntityId
): HandleAnimalActionOutcome {
  const ctx = computeHandleAnimalCheckContext(state, leaderId, targetId);
  const targetName = resolveEntityDisplayName(state, targetId, 'Beast');

  if (!ctx.canHandleOrPush) {
    const msg = `Cannot push ${targetName} untrained (Handle Animal requires ranks for non-domestic beasts).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveHandleOrPushModifier,
      total: 0,
      dc: HANDLE_ANIMAL_PUSH_BASE_DC,
      actionCost: ctx.pushActionCost,
      message: msg
    };
  }

  const dc = HANDLE_ANIMAL_PUSH_BASE_DC + ctx.woundedDcPenalty + ctx.nonAnimalLowIntDcPenalty;
  const roll = rollD20();
  const total = roll + ctx.effectiveHandleOrPushModifier;
  const success = total >= dc;
  let nextState = state;
  if (success) {
    const pushedUntilTurn = (state.globalTurn ?? 0) + PUSH_ANIMAL_DURATION_TURNS;
    nextState = updateControllerLink(nextState, targetId, { pushedUntilTurn });
  }
  const msg = `Push Animal on ${targetName}: d20(${roll}) + ${ctx.effectiveHandleOrPushModifier} = ${total} vs DC ${dc} — ${success ? `SUCCESS (${targetName} obeys untrained and unnatural-target commands for ${PUSH_ANIMAL_DURATION_TURNS} turns!)` : 'FAILURE'}.`;
  nextState = addMessage(nextState, msg, MessageLogCategory.System);
  return {
    state: nextState,
    success,
    roll,
    modifier: ctx.effectiveHandleOrPushModifier,
    total,
    dc,
    actionCost: ctx.pushActionCost,
    message: msg
  };
}

/**
 * Teaches a specific SRD Handle Animal trick (`DC 15` or `DC 20`, plus `+5` for non-animal `INT 1–2`,
 * or Epic creature training DC + optional accelerated time modifier `+25/+50/+75/+100`) to `targetId`.
 */
export function trainAnimalCompanionTrick(
  state: GameState,
  leaderId: EntityId,
  targetId: EntityId,
  trickId: CommandTrickId,
  options: {
    readonly isBonusTrick?: boolean | undefined;
    readonly acceleratedTimeDcMod?: 0 | 25 | 50 | 75 | 100 | undefined;
  } = {}
): HandleAnimalActionOutcome {
  const ctx = computeHandleAnimalCheckContext(state, leaderId, targetId);
  const targetName = resolveEntityDisplayName(state, targetId, 'Beast');
  const trickDef = DND35E_COMMAND_AUTHORITY_MATRIX.tricks[trickId];
  const link = getComponent(state, targetId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;

  if (!trickDef || !link) {
    return {
      state,
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: 15,
      actionCost: 'downtime',
      message: `Unknown trick "${trickId}".`
    };
  }

  const currentTricks = link.trainedTricks ?? [];
  if (currentTricks.includes(trickId)) {
    const msg = `${targetName} already knows the '${trickDef.name}' trick.`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: trickDef.trainDc,
      actionCost: 'downtime',
      message: msg
    };
  }

  if (!options.isBonusTrick && !ctx.canTeachOrTrain) {
    const msg = `Teaching '${trickDef.name}' requires at least 1 rank in Handle Animal (Trained Only).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: trickDef.trainDc,
      actionCost: 'downtime',
      message: msg
    };
  }

  if (trickDef.requiresTrait) {
    const targetDag = hasExplicitDnD35EntityData(state, targetId) ? evaluateDnD35eEntityDAG(state, targetId) : null;
    const tags = (getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    const hasTrait =
      (targetDag?.selfTags ?? []).includes(trickDef.requiresTrait) || tags.includes(trickDef.requiresTrait);
    if (!hasTrait) {
      const msg = `${targetName} cannot learn '${trickDef.name}' because it lacks required trait '${trickDef.requiresTrait}'.`;
      return {
        state: addMessage(state, msg, MessageLogCategory.System),
        success: false,
        roll: 0,
        modifier: ctx.effectiveTrainModifier,
        total: 0,
        dc: trickDef.trainDc,
        actionCost: 'downtime',
        message: msg
      };
    }
  }

  if (ctx.usedTrickSlots + trickDef.slotCost > ctx.maxTrickSlots) {
    const msg = `${targetName} lacks trick capacity for '${trickDef.name}' (requires ${trickDef.slotCost} slot(s); ${ctx.usedTrickSlots}/${ctx.maxTrickSlots} used at INT ${ctx.intScore}${ctx.bonusTricks > 0 ? ` incl. ${ctx.bonusTricks} bonus` : ''}).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: trickDef.trainDc,
      actionCost: 'downtime',
      message: msg
    };
  }

  // Druid/Ranger bonus tricks do not require a Handle Animal check or training time (SRD)
  if (options.isBonusTrick && ctx.isClassAnimalCompanion) {
    const nextTricks = [...currentTricks, trickId];
    let nextState = updateControllerLink(state, targetId, { trainedTricks: nextTricks });
    const msg = `${targetName} learns bonus trick '${trickDef.name}' automatically via Druid/Ranger Companion bond.`;
    nextState = addMessage(nextState, msg, MessageLogCategory.System);
    return {
      state: nextState,
      success: true,
      roll: 20,
      modifier: ctx.effectiveTrainModifier,
      total: 20 + ctx.effectiveTrainModifier,
      dc: 0,
      actionCost: 'free',
      message: msg
    };
  }

  const dc = trickDef.trainDc + ctx.nonAnimalLowIntDcPenalty + (options.acceleratedTimeDcMod ?? 0);
  const roll = rollD20();
  const total = roll + ctx.effectiveTrainModifier;
  const success = total >= dc;
  let nextState = state;
  if (success) {
    const nextTricks = [...currentTricks, trickId];
    nextState = updateControllerLink(nextState, targetId, { trainedTricks: nextTricks });
  }
  const msg = `Teach Trick '${trickDef.name}' to ${targetName}: d20(${roll}) + ${ctx.effectiveTrainModifier} = ${total} vs DC ${dc} — ${success ? 'SUCCESS' : 'FAILURE'}.`;
  nextState = addMessage(nextState, msg, MessageLogCategory.System);
  return {
    state: nextState,
    success,
    roll,
    modifier: ctx.effectiveTrainModifier,
    total,
    dc,
    actionCost: 'downtime',
    message: msg
  };
}

/**
 * Trains an animal for one of the 7 SRD General Purposes (`combat_riding`, `fighting`, `guarding`,
 * `heavy_labor`, `hunting`, `performance`, `riding`).
 */
export function trainAnimalGeneralPurpose(
  state: GameState,
  leaderId: EntityId,
  targetId: EntityId,
  purposeId: AnimalGeneralPurposeId,
  options: { readonly acceleratedTimeDcMod?: 0 | 25 | 50 | 75 | 100 | undefined } = {}
): HandleAnimalActionOutcome {
  const ctx = computeHandleAnimalCheckContext(state, leaderId, targetId);
  const targetName = resolveEntityDisplayName(state, targetId, 'Beast');
  const pkg = DND35E_COMMAND_AUTHORITY_MATRIX.generalPurposes[purposeId];

  if (!pkg) {
    return {
      state,
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: 20,
      actionCost: 'downtime',
      message: `Unknown General Purpose "${purposeId}".`
    };
  }

  if (!ctx.canTeachOrTrain) {
    const msg = `Training ${targetName} for '${pkg.name}' requires at least 1 rank in Handle Animal (Trained Only).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: pkg.trainDc,
      actionCost: 'downtime',
      message: msg
    };
  }

  if (ctx.intScore < pkg.minIntRequired) {
    const msg = `${targetName} (INT ${ctx.intScore}) cannot be trained for '${pkg.name}' — packages with more than 3 tricks require INT >= ${pkg.minIntRequired}.`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: pkg.trainDc,
      actionCost: 'downtime',
      message: msg
    };
  }

  // Validate trick prerequisites (e.g., 'hunting' requires 'track' -> 'trait:scent')
  const isHydratedTarget = hasExplicitDnD35EntityData(state, targetId);
  const targetDag = isHydratedTarget ? evaluateDnD35eEntityDAG(state, targetId) : null;
  const tags = (getComponent(state, targetId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  for (const tId of pkg.trickIds) {
    const tDef = DND35E_COMMAND_AUTHORITY_MATRIX.tricks[tId];
    if (tDef?.requiresTrait) {
      const hasTrait = (targetDag?.selfTags ?? []).includes(tDef.requiresTrait) || tags.includes(tDef.requiresTrait);
      if (!hasTrait) {
        const msg = `${targetName} cannot be trained for '${pkg.name}' because trick '${tDef.name}' requires '${tDef.requiresTrait}'.`;
        return {
          state: addMessage(state, msg, MessageLogCategory.System),
          success: false,
          roll: 0,
          modifier: ctx.effectiveTrainModifier,
          total: 0,
          dc: pkg.trainDc,
          actionCost: 'downtime',
          message: msg
        };
      }
    }
  }

  // Check if Epic non-animal creature training DC applies (Magical Beast 40+HD, Vermin 50+HD, Other 60+HD)
  const targetDnd = isHydratedTarget ? getDnD35EntityData(state, targetId) : undefined;
  const sys = getDnD35SystemContent(state.campaign);
  const raceType = targetDnd?.raceId && sys ? sys.races[targetDnd.raceId]?.creatureType : targetDnd?.creatureType;
  const hd = targetDnd
    ? Math.max(1, aggregateProgressionChassis(targetDnd.tracks, 0, targetDnd.levelAdjustment ?? 0).totalHD)
    : 1;
  let baseDc = pkg.trainDc + ctx.nonAnimalLowIntDcPenalty;
  if (raceType === 'magical_beast' && ctx.intScore > BEAST_TRICK_GATE_MAX_INT) {
    baseDc = EPIC_TRAIN_MAGICAL_BEAST_BASE_DC + hd;
  } else if (raceType === 'vermin' && ctx.intScore === 0) {
    baseDc = EPIC_TRAIN_VERMIN_BASE_DC + hd;
  } else if (raceType && raceType !== 'animal' && ctx.intScore === 0) {
    baseDc = EPIC_TRAIN_OTHER_CREATURE_BASE_DC + hd;
  }
  const dc = baseDc + (options.acceleratedTimeDcMod ?? 0);

  const roll = rollD20();
  const total = roll + ctx.effectiveTrainModifier;
  const success = total >= dc;
  let nextState = state;
  if (success) {
    const link = getComponent(nextState, targetId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
    const nextTags =
      pkg.grantsWarTrainedMount === true && link ? [...new Set([...link.tags, 'mount', 'war_trained'])] : link?.tags;
    nextState = updateControllerLink(nextState, targetId, {
      generalPurpose: purposeId,
      trainedTricks: [...pkg.trickIds],
      ...(nextTags !== undefined ? { tags: nextTags } : {})
    });
  }

  const isUpgrade =
    pkg.upgradeFromPurposeId !== undefined &&
    getComponent(state, targetId, ComponentType.ControllerLink)?.generalPurpose === pkg.upgradeFromPurposeId;
  const weeksLabel = isUpgrade
    ? `${pkg.upgradeWeeks ?? pkg.trainingWeeks} weeks (Upgrade)`
    : `${pkg.trainingWeeks} weeks`;
  const msg = `Train General Purpose '${pkg.name}' (${weeksLabel}) on ${targetName}: d20(${roll}) + ${ctx.effectiveTrainModifier} = ${total} vs DC ${dc} — ${success ? `SUCCESS (Learned ${pkg.trickIds.join(', ')})` : 'FAILURE'}.`;
  nextState = addMessage(nextState, msg, MessageLogCategory.System);
  return {
    state: nextState,
    success,
    roll,
    modifier: ctx.effectiveTrainModifier,
    total,
    dc,
    actionCost: 'downtime',
    message: msg
  };
}

/**
 * Rears a wild animal (DC `15 + HD`, or Epic `30 + HD` Magical Beast / `35 + HD` Vermin / `40 + HD` Other)
 * into a domesticated, friendly beast linked to `leaderId`.
 */
export function rearWildCreatureCheck(
  state: GameState,
  leaderId: EntityId,
  targetId: EntityId,
  creatureCategory: 'animal' | 'magical_beast' | 'vermin' | 'other' = 'animal'
): HandleAnimalActionOutcome {
  const ctx = computeHandleAnimalCheckContext(state, leaderId, targetId);
  const targetName = resolveEntityDisplayName(state, targetId, 'Wild Creature');
  if (!ctx.canTeachOrTrain) {
    const msg = `Rearing ${targetName} requires at least 1 rank in Handle Animal (Trained Only).`;
    return {
      state: addMessage(state, msg, MessageLogCategory.System),
      success: false,
      roll: 0,
      modifier: ctx.effectiveTrainModifier,
      total: 0,
      dc: HANDLE_ANIMAL_REAR_WILD_BASE_DC + 1,
      actionCost: 'downtime',
      message: msg
    };
  }

  const targetDnd = hasExplicitDnD35EntityData(state, targetId) ? getDnD35EntityData(state, targetId) : undefined;
  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  const hd = targetDnd
    ? Math.max(1, aggregateProgressionChassis(targetDnd.tracks, 0, targetDnd.levelAdjustment ?? 0).totalHD)
    : Math.max(1, fighter?.level ?? 1);

  const baseByCategory: Readonly<Record<typeof creatureCategory, number>> = {
    animal: HANDLE_ANIMAL_REAR_WILD_BASE_DC,
    magical_beast: 30,
    vermin: 35,
    other: 40
  };
  const dc = baseByCategory[creatureCategory] + hd;
  const roll = rollD20();
  const total = roll + ctx.effectiveTrainModifier;
  const success = total >= dc;
  let nextState = state;
  if (success) {
    const existingLink = getComponent(nextState, targetId, ComponentType.ControllerLink) as
      ControllerLinkComponent | undefined;
    nextState = updateControllerLink(nextState, targetId, {
      controllerEntityId: leaderId,
      role: 'companion',
      tags: [...new Set([...(existingLink?.tags ?? []), 'tamed_beast', 'domestic_beast'])],
      stance: existingLink?.stance ?? 'defensive',
      domesticated: true,
      bondStrength: Math.max(existingLink?.bondStrength ?? 0, REARED_BEAST_INITIAL_BOND_STRENGTH),
      careNeedIds: existingLink?.careNeedIds ?? DEFAULT_BEAST_CARE_NEED_IDS
    });
  }
  const msg = `Rear Wild Creature (${targetName}, ${hd} HD): d20(${roll}) + ${ctx.effectiveTrainModifier} = ${total} vs DC ${dc} — ${success ? 'SUCCESS (Domesticated!)' : 'FAILURE (Cannot try again)'}.`;
  nextState = addMessage(nextState, msg, MessageLogCategory.System);
  return {
    state: nextState,
    success,
    roll,
    modifier: ctx.effectiveTrainModifier,
    total,
    dc,
    actionCost: 'downtime',
    message: msg
  };
}

/**
 * Selects a class-companion bonus trick during character build or level-up without requiring a
 * training check (`cartridge:class-companion-bonus-trick-selection`).
 */
export function selectClassCompanionBonusTrick(
  state: GameState,
  leaderId: EntityId,
  companionId: EntityId,
  trickId: CommandTrickId,
  allowedBonusTrickPool?: ReadonlyArray<CommandTrickId>
): { readonly state: GameState; readonly selected: boolean } {
  const ctx = computeHandleAnimalCheckContext(state, leaderId, companionId);
  if (!ctx.isClassAnimalCompanion || ctx.bonusTricks <= 0) {
    return { state, selected: false };
  }
  if (allowedBonusTrickPool !== undefined && !allowedBonusTrickPool.includes(trickId)) {
    return { state, selected: false };
  }
  const link = getComponent(state, companionId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const currentTricks = link?.trainedTricks ?? [];
  if (currentTricks.includes(trickId) || currentTricks.length >= ctx.maxTrickSlots) {
    return { state, selected: false };
  }
  const nextState = updateControllerLink(state, companionId, {
    trainedTricks: [...currentTricks, trickId]
  });
  return { state: nextState, selected: true };
}

/**
 * Grants a spell-derived temporary trick (`temporaryTricks`) to an animal or companion so it can
 * execute that trick via `handleAnimalKnownTrickCheck` without consuming permanent `trainedTricks`
 * capacity (`cartridge:spell-granted-arbitrary-trick-execution`).
 */
export function grantTemporarySpellTrickToAnimal(
  state: GameState,
  targetId: EntityId,
  trickId: CommandTrickId
): GameState {
  const link = getComponent(state, targetId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  const existing = link?.temporaryTricks ?? [];
  if (existing.some((t) => t.trickId === trickId)) {
    return state;
  }
  return updateControllerLink(state, targetId, {
    temporaryTricks: [...existing, { trickId }]
  });
}

/**
 * Resolves an SRD *Wild Empathy* check (`1d20 + Wild Empathy level + Cha modifier + 2 Handle Animal synergy`)
 * against an Animal or Magical Beast (`Int 1 or 2` at `-4` penalty), enforcing canonical 1-minute
 * (`10 rounds`) timing and the Diplomacy attitude shift table (`cartridge:wild-empathy-animal-target-taxonomy`,
 * `cartridge:wild-empathy-canonical-outcome-and-timing`).
 */
export function resolveWildEmpathyCheck(
  state: Readonly<GameState>,
  actorId: EntityId,
  targetId: EntityId,
  options?: {
    readonly startingAttitude?: 'hostile' | 'unfriendly' | 'indifferent' | 'friendly' | 'helpful';
    readonly forcedD20Roll?: number;
  }
): {
  readonly eligibleTarget: boolean;
  readonly roll: number;
  readonly totalModifier: number;
  readonly total: number;
  readonly magicBeastPenalty: number;
  readonly synergyBonus: number;
  readonly requiredDurationRounds: number;
  readonly newAttitude: 'hostile' | 'unfriendly' | 'indifferent' | 'friendly' | 'helpful';
  readonly attitudeImproved: boolean;
} {
  const leaderDnd = getDnD35EntityData(state as GameState, actorId);
  const leaderDag = evaluateDnD35eEntityDAG(state as GameState, actorId);
  const targetDnd = hasExplicitDnD35EntityData(state, targetId)
    ? getDnD35EntityData(state as GameState, targetId)
    : undefined;
  const targetDag = hasExplicitDnD35EntityData(state, targetId)
    ? evaluateDnD35eEntityDAG(state as GameState, targetId)
    : null;
  const sys = getDnD35SystemContent(state.campaign);
  const raceCreatureType =
    targetDnd?.raceId && sys ? sys.races[targetDnd.raceId]?.creatureType : targetDnd?.creatureType;
  const creatureType = raceCreatureType ?? targetDnd?.creatureType ?? 'animal';
  const intScore =
    targetDag?.dagResult.abilityBreakdowns?.int?.effectiveScore ?? targetDnd?.abilityScores.int.base ?? 2;

  const isAnimal = creatureType === 'animal';
  const isLowIntMagicalBeast = creatureType === 'magical_beast' && (intScore === 1 || intScore === 2);
  const eligibleTarget = isAnimal || isLowIntMagicalBeast;
  const startingAttitude = options?.startingAttitude ?? 'unfriendly';
  if (!eligibleTarget) {
    return {
      eligibleTarget: false,
      roll: 0,
      totalModifier: 0,
      total: 0,
      magicBeastPenalty: 0,
      synergyBonus: 0,
      requiredDurationRounds: 10,
      newAttitude: startingAttitude,
      attitudeImproved: false
    };
  }

  const wildEmpathyPool =
    leaderDnd.scalingPools?.['wild_empathy_effective_level'] ?? leaderDnd.scalingPools?.['wild_empathy_level'];
  const effectiveLevel = Math.max(1, wildEmpathyPool ?? 1);
  const chaMod = leaderDag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
  const handleAnimalRanks = leaderDnd.skillRanks['handle_animal'] ?? 0;
  const synergyBonus = handleAnimalRanks >= 5 ? 2 : 0;
  const magicBeastPenalty = isLowIntMagicalBeast ? -4 : 0;
  const totalModifier = effectiveLevel + chaMod + synergyBonus + magicBeastPenalty;
  const roll = options?.forcedD20Roll ?? rollD20();
  const total = roll + totalModifier;

  // SRD Diplomacy / Wild Empathy attitude thresholds (from Unfriendly default):
  // Hostile -> Unfriendly (15), Indifferent (25), Friendly (35), Helpful (50)
  // Unfriendly -> Indifferent (15), Friendly (25), Helpful (40)
  // Indifferent -> Friendly (15), Helpful (30)
  // Friendly -> Helpful (20)
  const attitudeOrder: ReadonlyArray<'hostile' | 'unfriendly' | 'indifferent' | 'friendly' | 'helpful'> = [
    'hostile',
    'unfriendly',
    'indifferent',
    'friendly',
    'helpful'
  ];
  const startIdx = attitudeOrder.indexOf(startingAttitude);
  let stepsUp = 0;
  if (startingAttitude === 'hostile') {
    if (total >= 50) stepsUp = 4;
    else if (total >= 35) stepsUp = 3;
    else if (total >= 25) stepsUp = 2;
    else if (total >= 15) stepsUp = 1;
  } else if (startingAttitude === 'unfriendly') {
    if (total >= 40) stepsUp = 3;
    else if (total >= 25) stepsUp = 2;
    else if (total >= 15) stepsUp = 1;
  } else if (startingAttitude === 'indifferent') {
    if (total >= 30) stepsUp = 2;
    else if (total >= 15) stepsUp = 1;
  } else if (startingAttitude === 'friendly') {
    if (total >= 20) stepsUp = 1;
  }
  const newAttitude = attitudeOrder[Math.min(attitudeOrder.length - 1, startIdx + stepsUp)] ?? startingAttitude;

  return {
    eligibleTarget: true,
    roll,
    totalModifier,
    total,
    magicBeastPenalty,
    synergyBonus,
    requiredDurationRounds: 10,
    newAttitude,
    attitudeImproved: newAttitude !== startingAttitude
  };
}
