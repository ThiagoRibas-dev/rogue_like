import { CONSOLE_TAG_PREFIX } from '../constants/protocol_keys.constants.ts';
import {
  DEED_TAG,
  DEITY_ALTAR_TAKEOVER_DESECRATION_SEVERITY,
  DEITY_ALTAR_TAKEOVER_FAVOR_BONUS,
  DEITY_ALTAR_TAKEOVER_MIN_FAVOR,
  DEITY_ALLY_HARMED_AUTO_FAVOR_PENALTY,
  DEITY_ALLY_HARMED_AUTO_PENANCE,
  DEITY_DEFAULT_PRAYER_INTERVENTION_COOLDOWN_TURNS,
  DEITY_DEFAULT_WRATH_DURATION_TURNS,
  DEITY_ENEMY_SLAIN_AUTO_FAVOR_BONUS,
  DEITY_FAVOR_ANATHEMA_THRESHOLD,
  DEITY_FAVOR_CHOSEN_THRESHOLD,
  DEITY_FAVOR_DISFAVORED_THRESHOLD,
  DEITY_FAVOR_FAVORED_THRESHOLD,
  DEITY_OFFERING_ABHORRED_FAVOR_PENALTY,
  DEITY_OFFERING_ABHORRED_PENANCE_DEBT,
  DEITY_OFFERING_DISLIKED_FAVOR_PENALTY,
  DEITY_OFFERING_LIKED_FAVOR_BONUS,
  DEITY_OFFERING_LOVED_FAVOR_BONUS,
  DEITY_OFFERING_NEUTRAL_FAVOR_BONUS,
  DEITY_OFFERING_SACRED_FAVOR_BONUS,
  DEITY_OFFERING_VALUE_DIVISOR,
  DEITY_OFFERING_VALUE_MAX_BONUS
} from '../constants/social.constants.ts';
import { addComponent, getComponent, isPlayerEntity, queryEntities } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import type { DeityDefinition, DeityFavorTierBoon } from '../types/campaign/social.ts';
import { isMaterialMetallic } from '../utils/material_registry.ts';
import {
  ComponentType,
  type FighterComponent,
  type InteractableComponent,
  type InventoryComponent,
  type ItemComponent,
  type ReligionComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import { GameEventType, type GameEvent } from '../types/events.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type { DeedEvaluationPayload } from '../types/ruleset.types.ts';
import type { ConsequenceAction } from '../types/trigger.types.ts';
import { processDamageSystem } from './damage.system.ts';
import { processDeathSystem } from './death.system.ts';
import { runValidatedAction } from './effects/action_transaction.ts';
import { reportActorActionBlocked } from './feedback.system.ts';
import { consumeItemChargeOrRemove } from './inventory/item_charges.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import {
  canActorOfficiateRite,
  isActorClergy,
  performClergyAtonementRite,
  type RiteOfficiantEligibilityResult
} from './religion/clergy_rites.ts';
import { evaluateWitnessedDeed } from './reputation.system.ts';
import { evaluateDeedReactionRules } from './social/deed_reaction.ts';
import {
  buildDialogueContextFactBag,
  expandDialogueTemplateTokens,
  resolveDialoguePools,
  selectBestSnippetRule
} from './social/procedural_dialogue.ts';
import {
  evaluateDeityRelationPolarity,
  evaluateItemTagAffinity,
  type ItemAffinityTier
} from './social/tag_affinity.ts';
import {
  resolveAllDeities,
  resolveDeityDefinition,
  resolveMergedDeitiesForCampaign
} from './religion/deity_registry.ts';
import { executeConsequenceAction } from './trigger/consequence_executor.ts';

export {
  canActorOfficiateRite,
  isActorClergy,
  performClergyAtonementRite,
  resolveAllDeities,
  resolveDeityDefinition,
  resolveMergedDeitiesForCampaign,
  type RiteOfficiantEligibilityResult
};

/** Qualitative diegetic tier describing an actor's standing with their patron deity. */
export type DeityFavorTier = 'anathema' | 'disfavored' | 'neutral' | 'favored' | 'chosen';

const DEFAULT_VIRTUE_FAVOR_BONUS = 10;

/**
 * Classifies an actor's `ReligionComponent` into a qualitative diegetic favor tier (`anathema`..`chosen`)
 * without exposing raw favor or penance integers to player-facing UI.
 */
export function classifyDeityFavorTier(religion: ReligionComponent | undefined): DeityFavorTier {
  if (!religion) return 'neutral';
  if (religion.favorScore <= DEITY_FAVOR_ANATHEMA_THRESHOLD) return 'anathema';
  if (religion.penanceDebt > 0 || religion.favorScore <= DEITY_FAVOR_DISFAVORED_THRESHOLD) return 'disfavored';
  if (religion.favorScore >= DEITY_FAVOR_CHOSEN_THRESHOLD) return 'chosen';
  if (religion.favorScore >= DEITY_FAVOR_FAVORED_THRESHOLD) return 'favored';
  return 'neutral';
}

/** Default penance debt added when an actor violates one of their deity/patron's taboos (`10`). */
export const DEFAULT_TABOO_PENANCE_DEBT = 10;

/** Favor penalty applied when an actor violates a taboo (`-15`). */
export const DEFAULT_TABOO_FAVOR_PENALTY = -15;

/** Default favor bonus granted when praying at a sacred altar or shrine (`5`). */
export const DEFAULT_ALTAR_PRAYER_FAVOR_BONUS = 5;

/** Prefix on entity/template tags identifying an altar or shrine's patron deity (`deity:<id>`). */
const DEITY_TAG_PREFIX = CONSOLE_TAG_PREFIX.Deity;

/**
 * Initializes or updates an actor's `ReligionComponent` with `deityOrPatronId`.
 */
export function upsertActorReligion(state: GameState, actorId: EntityId, deityOrPatronId: string): GameState {
  const existing = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  return addComponent(state, actorId, {
    ...(existing ?? {}),
    type: ComponentType.Religion,
    deityOrPatronId,
    favorScore: existing?.favorScore ?? 0,
    penanceDebt: existing?.penanceDebt ?? 0,
    taboosViolated: existing?.taboosViolated ?? []
  });
}

/**
 * Selects and emits a diegetic god whisper message for `deity` using Ruskin `DialogueSnippetRule`s
 * (`deity.whisperSnippets` + campaign `dialoguePools` via `selectBestSnippetRule` & `expandDialogueTemplateTokens`)
 * or falls back cleanly to `fallbackText`.
 */
export function emitDeityWhisper(
  state: GameState,
  actorId: EntityId,
  deity: DeityDefinition | undefined,
  category: string,
  fallbackText: string
): { readonly state: GameState; readonly whisperText: string } {
  const campaignPools = resolveDialoguePools(state.campaign);
  const combinedPools = deity ? [...deity.whisperSnippets, ...campaignPools] : campaignPools;
  if (combinedPools.length === 0) {
    return {
      state: addMessage(state, fallbackText, MessageLogCategory.System),
      whisperText: fallbackText
    };
  }

  const contextOverrides = { ...(deity ? { deityName: deity.name } : {}) };
  const factBag = buildDialogueContextFactBag(state, actorId, actorId, contextOverrides);
  const currentTurn = state.globalTurn ?? 0;

  let selected = selectBestSnippetRule(combinedPools, category, factBag, actorId, currentTurn);
  if (!selected && category === 'offering_loved') {
    selected = selectBestSnippetRule(combinedPools, 'offering_accepted', factBag, actorId, currentTurn);
  }
  if (!selected && category === 'offering_abhorred') {
    selected = selectBestSnippetRule(combinedPools, 'anathema_rebuke', factBag, actorId, currentTurn);
  }

  if (!selected || selected.rule.templates.length === 0) {
    return {
      state: addMessage(state, fallbackText, MessageLogCategory.System),
      whisperText: fallbackText
    };
  }

  const templateIdx = Math.abs(currentTurn + Number(actorId)) % selected.rule.templates.length;
  const rawTemplate = selected.rule.templates[templateIdx] ?? selected.rule.templates[0]!;
  const whisperText = expandDialogueTemplateTokens(
    rawTemplate,
    state,
    actorId,
    actorId,
    factBag,
    combinedPools,
    contextOverrides
  );

  return {
    state: addMessage(state, whisperText, MessageLogCategory.System),
    whisperText
  };
}

function executeReligionConsequences(
  state: GameState,
  actorId: EntityId,
  consequences: ReadonlyArray<ConsequenceAction>,
  options?: { readonly nonlethalRebuke?: boolean | undefined }
): GameState {
  if (consequences.length === 0) return state;
  let nextState = state;
  const nonlethalDamage = options?.nonlethalRebuke === true;
  const syntheticEvent: GameEvent = {
    type: GameEventType.WorldEventFired,
    entityId: actorId,
    summary: 'Divine intervention'
  };

  for (const cons of consequences) {
    if (cons.type === 'damage' && nonlethalDamage) {
      const fighter = getComponent(nextState, actorId, ComponentType.Fighter) as FighterComponent | undefined;
      if (fighter) {
        const dmgAmount = Math.max(0, Math.trunc(cons.amount));
        nextState = addComponent(nextState, actorId, {
          ...fighter,
          hp: Math.max(1, fighter.hp - dmgAmount)
        });
      }
      continue;
    }
    if (cons.type === 'damage_area' && nonlethalDamage) {
      const radius = cons.radius ?? 1;
      const dmgAmount = Math.max(0, Math.trunc(cons.amount ?? 0));
      const actorPos = getComponent(nextState, actorId, ComponentType.Position);
      if (actorPos && dmgAmount > 0) {
        for (const id of nextState.entities) {
          const fighter = getComponent(nextState, id, ComponentType.Fighter) as FighterComponent | undefined;
          const pos = getComponent(nextState, id, ComponentType.Position);
          if (!fighter || !pos) continue;
          const dist = Math.hypot(pos.x - actorPos.x, pos.y - actorPos.y);
          if (dist <= radius) {
            nextState = addComponent(nextState, id, {
              ...fighter,
              hp: Math.max(1, fighter.hp - dmgAmount)
            });
          }
        }
      }
      continue;
    }
    const injectedCons: ConsequenceAction = {
      ...cons,
      ...('targetId' in cons && (cons.targetId === undefined || cons.targetId === 'player' || cons.targetId === 'self')
        ? { targetId: String(actorId) }
        : {}),
      entityId: cons.entityId ?? actorId,
      _playerEntityId: cons._playerEntityId ?? actorId
    };
    nextState = executeConsequenceAction(nextState, syntheticEvent, injectedCons);
  }
  if (queryEntities(nextState, [ComponentType.Damage]).length > 0) {
    nextState = processDamageSystem(nextState);
    nextState = processDeathSystem(nextState);
  }
  return nextState;
}

/** Normalized modifier inside an `ActiveDeityFavorBoonEntry`. */
export interface NormalizedDeityBoonStatModifier {
  readonly targetStat: string;
  readonly value: number;
  readonly bonusType: string;
  readonly sourcePath: string;
}

/**
 * Active favor-tier Layer B boon entry projected with hierarchical `sourcePath` (`"religion:<deityId>/tier:<tier>"`).
 */
export interface ActiveDeityFavorBoonEntry {
  readonly deityId: string;
  readonly deityName: string;
  readonly tier: 'favored' | 'chosen';
  readonly sourcePath: string;
  readonly boon: {
    readonly label?: string | undefined;
    readonly statModifiers: ReadonlyArray<NormalizedDeityBoonStatModifier>;
    readonly classicAttackBonus: number;
    readonly classicDefenseBonus: number;
    readonly grantedTags: ReadonlyArray<string>;
  };
}

function normalizeBoonStatTarget(rawTarget: string): string {
  if (rawTarget === 'save_fortitude') return 'fort';
  if (rawTarget === 'save_reflex') return 'ref';
  if (rawTarget === 'save_will') return 'will';
  return rawTarget;
}

function buildNormalizedBoonEntry(
  deity: DeityDefinition,
  tier: 'favored' | 'chosen',
  rawBoon: DeityFavorTierBoon
): ActiveDeityFavorBoonEntry {
  const sourcePath = `religion:${deity.id}/tier:${tier}`;
  const statModifiers: NormalizedDeityBoonStatModifier[] = rawBoon.dnd35eModifiers
    .map((m) => ({
      targetStat: normalizeBoonStatTarget(m.targetStat),
      value: m.value,
      bonusType: m.bonusType,
      sourcePath
    }))
    .filter((m) => m.targetStat.length > 0 && m.value !== 0);

  const canonicalTierTag = `deity_boon:${deity.id}:${tier}`;
  const grantedTags = Array.from(new Set([...rawBoon.grantedTags, canonicalTierTag]));

  return {
    deityId: deity.id,
    deityName: deity.name,
    tier,
    sourcePath,
    boon: {
      ...(rawBoon.label !== undefined ? { label: rawBoon.label } : {}),
      statModifiers,
      classicAttackBonus: rawBoon.classicAttackBonus,
      classicDefenseBonus: rawBoon.classicDefenseBonus,
      grantedTags
    }
  };
}

/**
 * Collects active patron deity favor-tier boons (`favored` and/or `chosen`) for `actorId`
 * when `penanceDebt === 0` (`Rule #19` Layer B).
 */
export function collectActiveDeityFavorBoons(
  state: Readonly<GameState>,
  actorId: EntityId
): ReadonlyArray<ActiveDeityFavorBoonEntry> {
  const religion = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  if (!religion || religion.penanceDebt > 0) return [];
  const tier = classifyDeityFavorTier(religion);
  if (tier !== 'favored' && tier !== 'chosen') return [];

  const deity = resolveDeityDefinition(state, religion.deityOrPatronId);
  if (!deity?.favorTierBoons) return [];

  const entries: ActiveDeityFavorBoonEntry[] = [];
  const favoredBoon = deity.favorTierBoons.favored;
  if (favoredBoon) {
    entries.push(buildNormalizedBoonEntry(deity, 'favored', favoredBoon));
  }
  if (tier === 'chosen') {
    const chosenBoon = deity.favorTierBoons.chosen;
    if (chosenBoon) {
      entries.push(buildNormalizedBoonEntry(deity, 'chosen', chosenBoon));
    }
  }
  return entries;
}

/**
 * Adjusts an actor's `ReligionComponent.favorScore` with their patron deity (`deityOrPatronId`),
 * initializing the component only when an explicit `deityOrPatronId` or existing `ReligionComponent` is present.
 *
 * @param state Current immutable GameState.
 * @param actorId Worshipping actor EntityId.
 * @param delta Signed favor adjustment (`+` for offerings/vows, `-` for transgressions).
 * @param deityOrPatronId Optional deity ID if initializing a new `ReligionComponent`.
 * @returns Updated GameState and new `favorScore`.
 */
export function recordDeityFavorDelta(
  state: GameState,
  actorId: EntityId,
  delta: number,
  deityOrPatronId?: string
): { readonly state: GameState; readonly favorScore: number } {
  const existing = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const resolvedDeityId = existing?.deityOrPatronId ?? deityOrPatronId;
  if (!resolvedDeityId) {
    return { state, favorScore: 0 };
  }
  const nextFavor = (existing?.favorScore ?? 0) + Math.trunc(delta);
  const updated: ReligionComponent = {
    ...(existing ?? {}),
    type: ComponentType.Religion,
    deityOrPatronId: resolvedDeityId,
    favorScore: nextFavor,
    penanceDebt: existing?.penanceDebt ?? 0,
    taboosViolated: existing?.taboosViolated ?? []
  };

  const nextState = addComponent(state, actorId, updated);
  return { state: nextState, favorScore: nextFavor };
}

/**
 * Records a taboo violation against the actor's deity/patron, incrementing `penanceDebt`,
 * reducing `favorScore`, and appending `tabooId` to `taboosViolated`.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor EntityId.
 * @param tabooId Identifier of the violated taboo (e.g. `'desecrate_altar'`, `'cast_evil_descriptor'`).
 * @param penanceAdded Penance debt added (defaults to `DEFAULT_TABOO_PENANCE_DEBT`).
 * @param deityOrPatronId Optional explicit deity ID if the actor does not yet have a `ReligionComponent`.
 * @param favorPenalty Optional signed favor penalty override (defaults to `DEFAULT_TABOO_FAVOR_PENALTY`).
 * @returns Updated GameState.
 */
export function recordTabooViolation(
  state: GameState,
  actorId: EntityId,
  tabooId: string,
  penanceAdded = DEFAULT_TABOO_PENANCE_DEBT,
  deityOrPatronId?: string,
  favorPenalty = DEFAULT_TABOO_FAVOR_PENALTY
): GameState {
  const existing = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const deityId = existing?.deityOrPatronId ?? deityOrPatronId;
  if (!deityId) {
    return state;
  }
  const signedPenalty = favorPenalty <= 0 ? Math.trunc(favorPenalty) : -Math.trunc(favorPenalty);
  const nextFavor = (existing?.favorScore ?? 0) + signedPenalty;
  const nextPenance = (existing?.penanceDebt ?? 0) + Math.max(1, Math.trunc(penanceAdded));
  const nextTaboos = Array.from(new Set([...(existing?.taboosViolated ?? []), tabooId]));

  let nextState = addComponent(state, actorId, {
    ...(existing ?? {}),
    type: ComponentType.Religion,
    deityOrPatronId: deityId,
    favorScore: nextFavor,
    penanceDebt: nextPenance,
    taboosViolated: nextTaboos
  });

  const deityDef = resolveDeityDefinition(nextState, deityId);
  const deityLabel = deityDef?.name ?? deityId;
  const actorName = resolveEntityDisplayName(nextState, actorId, 'The devotee');
  nextState = addMessage(
    nextState,
    `${actorName} feels the stern displeasure of ${deityLabel} for violating a sacred tenet.`,
    MessageLogCategory.System
  );
  return nextState;
}

/**
 * Clears or reduces an actor's `penanceDebt` and `taboosViolated` when praying/offering at a sacred altar or shrine.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor praying or making an offering at an altar.
 * @param atonementAmount Amount of penance debt cleared (defaults to full clearance).
 * @param favorGranted Bonus favor granted upon atonement (defaults to `5`).
 * @returns `{ state, success, remainingPenanceDebt }`.
 */
export function atonePenanceAtAltar(
  state: GameState,
  actorId: EntityId,
  atonementAmount?: number,
  favorGranted = DEFAULT_ALTAR_PRAYER_FAVOR_BONUS
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly remainingPenanceDebt: number;
} {
  const existing = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  if (!existing) {
    return { state, success: false, remainingPenanceDebt: 0 };
  }

  const cleared = atonementAmount !== undefined ? Math.max(0, Math.trunc(atonementAmount)) : existing.penanceDebt;
  const remainingPenanceDebt = Math.max(0, existing.penanceDebt - cleared);
  const nextFavor = existing.favorScore + Math.trunc(favorGranted);

  let nextState = addComponent(state, actorId, {
    ...existing,
    favorScore: nextFavor,
    penanceDebt: remainingPenanceDebt,
    taboosViolated: remainingPenanceDebt === 0 ? [] : existing.taboosViolated
  });

  const deityDef = resolveDeityDefinition(nextState, existing.deityOrPatronId);
  const deityLabel = deityDef?.name ?? existing.deityOrPatronId;
  const actorName = resolveEntityDisplayName(nextState, actorId, 'The devotee');
  const atoneLine =
    remainingPenanceDebt === 0
      ? `${actorName} kneels at the altar of ${deityLabel}; the heavy burden of penance lifts.`
      : `${actorName} offers contrite prayer at the altar of ${deityLabel}, easing part of their penance.`;
  nextState = emitDeityWhisper(nextState, actorId, deityDef, 'atonement', atoneLine).state;

  return {
    state: nextState,
    success: true,
    remainingPenanceDebt
  };
}

function collectAltarTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  const interactableComp = getComponent(state, entityId, ComponentType.Interactable) as
    InteractableComponent | undefined;
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign.entities[templateComp.templateId]?.tags ?? []) : [];
  return [...(tagsComp?.tags ?? []), ...(interactableComp?.tags ?? []), ...templateTags];
}

/**
 * Returns `true` when `entityId` carries an `'altar'` or `'shrine'` tag.
 */
export function isAltarOrShrineEntity(state: Readonly<GameState>, entityId: EntityId): boolean {
  const tags = collectAltarTags(state, entityId);
  return tags.includes('altar') || tags.includes('shrine');
}

/**
 * Resolves the patron deity ID (`deity:<id>`) declared on an altar or shrine entity.
 */
export function resolveAltarDeityId(state: Readonly<GameState>, altarEntityId: EntityId): string | undefined {
  const tagsComp = getComponent(state, altarEntityId, ComponentType.Tags) as TagsComponent | undefined;
  const directDeityTag = tagsComp?.tags.find((tag) => tag.startsWith(DEITY_TAG_PREFIX));
  if (directDeityTag) {
    const id = directDeityTag.slice(DEITY_TAG_PREFIX.length).trim();
    if (id.length > 0) return id;
  }
  const interactableComp = getComponent(state, altarEntityId, ComponentType.Interactable) as
    InteractableComponent | undefined;
  const interactableDeityTag = interactableComp?.tags?.find((tag) => tag.startsWith(DEITY_TAG_PREFIX));
  if (interactableDeityTag) {
    const id = interactableDeityTag.slice(DEITY_TAG_PREFIX.length).trim();
    if (id.length > 0) return id;
  }
  const tags = collectAltarTags(state, altarEntityId);
  const deityTag = tags.find((tag) => tag.startsWith(DEITY_TAG_PREFIX));
  if (!deityTag) return undefined;
  const id = deityTag.slice(DEITY_TAG_PREFIX.length).trim();
  return id.length > 0 ? id : undefined;
}

/**
 * Adopts a patron deity or switches from an existing patron deity (apostasy),
 * triggering `oldDeity.apostasyWrath` consequences when abandoning a patron (`M209`).
 */
export function adoptOrSwitchPatronDeity(
  state: GameState,
  actorId: EntityId,
  newDeityId: string
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly switched: boolean;
  readonly wasApostasy: boolean;
  readonly apostasyFromDeityId?: string | undefined;
} {
  const existing = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const newDeity = resolveDeityDefinition(state, newDeityId);
  const newDeityName = newDeity?.name ?? newDeityId;
  const actorName = resolveEntityDisplayName(state, actorId, 'The devotee');

  if (!existing || !existing.deityOrPatronId) {
    let nextState = addComponent(state, actorId, {
      type: ComponentType.Religion,
      deityOrPatronId: newDeityId,
      favorScore: 0,
      penanceDebt: 0,
      taboosViolated: []
    });
    nextState = emitDeityWhisper(
      nextState,
      actorId,
      newDeity,
      'welcome',
      `${actorName} pledges devotion to ${newDeityName}.`
    ).state;
    return { state: nextState, success: true, switched: true, wasApostasy: false };
  }

  if (existing.deityOrPatronId === newDeityId) {
    return { state, success: true, switched: false, wasApostasy: false };
  }

  const oldDeityId = existing.deityOrPatronId;
  const oldDeity = resolveDeityDefinition(state, oldDeityId);
  const oldDeityName = oldDeity?.name ?? oldDeityId;
  const isAlliedSwitch =
    oldDeity !== undefined &&
    evaluateDeityRelationPolarity(oldDeity, [`${DEITY_TAG_PREFIX}${newDeityId}`]).polarity === 'allied';

  const formerDeityIds = Array.from(new Set([...(existing.formerDeityIds ?? []), oldDeityId]));
  let nextState = state;
  let wrathUntilTurnByDeity: Readonly<Record<string, number>> | undefined = existing.wrathUntilTurnByDeity;

  if (!isAlliedSwitch) {
    const wrathDuration = oldDeity?.apostasyWrath?.durationTurns ?? DEITY_DEFAULT_WRATH_DURATION_TURNS;
    wrathUntilTurnByDeity = {
      ...(existing.wrathUntilTurnByDeity ?? {}),
      [oldDeityId]: (state.globalTurn ?? 0) + wrathDuration
    };
    nextState = emitDeityWhisper(
      nextState,
      actorId,
      oldDeity,
      'apostasy_wrath',
      `${actorName} forsakes ${oldDeityName} for ${newDeityName}! The spurned patron's wrath descends!`
    ).state;
    const wrathConsequences = oldDeity?.apostasyWrath?.consequences ?? [];
    if (wrathConsequences.length > 0) {
      nextState = executeReligionConsequences(nextState, actorId, wrathConsequences);
    }
    nextState = evaluateWitnessedDeed(nextState, {
      actorId,
      deedTags: [DEED_TAG.Apostasy, DEED_TAG.OathBreach],
      severity: 50,
      polarity: 'negative',
      requireLoSWitnesses: false
    }).state;
  }

  nextState = addComponent(nextState, actorId, {
    ...existing,
    type: ComponentType.Religion,
    deityOrPatronId: newDeityId,
    favorScore: 0,
    penanceDebt: 0,
    taboosViolated: [],
    formerDeityIds,
    ...(wrathUntilTurnByDeity !== undefined ? { wrathUntilTurnByDeity } : {})
  });

  nextState = emitDeityWhisper(
    nextState,
    actorId,
    newDeity,
    'welcome',
    isAlliedSwitch
      ? `${actorName} transfers devotion cleanly from allied ${oldDeityName} to ${newDeityName}.`
      : `${newDeityName} accepts ${actorName} as a new initiate.`
  ).state;

  const hook = getActiveRuleset(nextState)?.onActorInvariantStateChanged;
  if (hook) {
    nextState = hook(nextState, actorId, 'religion_switch', 'active');
  }

  return {
    state: nextState,
    success: true,
    switched: true,
    wasApostasy: !isAlliedSwitch,
    ...(!isAlliedSwitch ? { apostasyFromDeityId: oldDeityId } : {})
  };
}

function meetsAltarTakeoverFavorTier(rel: ReligionComponent, requiredTier: 'neutral' | 'favored' | 'chosen'): boolean {
  if (rel.penanceDebt > 0) return false;
  const tier = classifyDeityFavorTier(rel);
  switch (requiredTier) {
    case 'neutral':
      return tier === 'neutral' || tier === 'favored' || tier === 'chosen';
    case 'favored':
      return (tier === 'favored' || tier === 'chosen') && rel.favorScore >= DEITY_ALTAR_TAKEOVER_MIN_FAVOR;
    case 'chosen':
      return tier === 'chosen';
    default: {
      const _exhaustive: never = requiredTier;
      return _exhaustive;
    }
  }
}

/**
 * Reconsecrates a rival altar or shrine to `actorId`'s patron deity (`Elona/Elin` altar takeover),
 * mutating the altar's `deity:<id>` tag, honoring `altarTakeover` parameters, triggering `evaluateWitnessedDeed`
 * (`act:desecration` with `['altar', 'deity:<oldId>']`), and invoking the displaced deity's wrath (`M209`).
 */
export function convertRivalAltarOrShrine(
  state: GameState,
  actorId: EntityId,
  altarEntityId: EntityId
): { readonly state: GameState; readonly converted: boolean; readonly newDeityId?: string | undefined } {
  const religion = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const oldAltarDeityId = resolveAltarDeityId(state, altarEntityId);
  if (!religion?.deityOrPatronId || !oldAltarDeityId || religion.deityOrPatronId === oldAltarDeityId) {
    return { state, converted: false };
  }

  const newDeityId = religion.deityOrPatronId;
  const newDeity = resolveDeityDefinition(state, newDeityId);
  if (newDeity?.altarTakeover?.allowed === false) {
    return {
      state: addMessage(state, `${newDeity.name} forbids usurping another deity's shrine.`, MessageLogCategory.System),
      converted: false
    };
  }
  const oldDeity = resolveDeityDefinition(state, oldAltarDeityId);
  const currentTags = collectAltarTags(state, altarEntityId);
  const updatedTags = Array.from(
    new Set([...currentTags.filter((tag) => !tag.startsWith(DEITY_TAG_PREFIX)), `${DEITY_TAG_PREFIX}${newDeityId}`])
  );

  let nextState = addComponent(state, altarEntityId, {
    type: ComponentType.Tags,
    tags: updatedTags
  });
  const interactable = getComponent(nextState, altarEntityId, ComponentType.Interactable) as
    InteractableComponent | undefined;
  if (interactable) {
    const updatedInteractableTags = Array.from(
      new Set([
        ...(interactable.tags ?? []).filter((tag) => !tag.startsWith(DEITY_TAG_PREFIX)),
        `${DEITY_TAG_PREFIX}${newDeityId}`
      ])
    );
    nextState = addComponent(nextState, altarEntityId, {
      ...interactable,
      tags: updatedInteractableTags
    });
  }

  const wrathDuration = oldDeity?.apostasyWrath?.durationTurns ?? DEITY_DEFAULT_WRATH_DURATION_TURNS;
  const favorBonus = newDeity?.altarTakeover?.favorBonusOnSuccess ?? DEITY_ALTAR_TAKEOVER_FAVOR_BONUS;
  const desecrationSeverity = newDeity?.altarTakeover?.desecrationSeverity ?? DEITY_ALTAR_TAKEOVER_DESECRATION_SEVERITY;

  const wrathUntilTurnByDeity: Record<string, number> = {
    ...(religion.wrathUntilTurnByDeity ?? {}),
    [oldAltarDeityId]: (nextState.globalTurn ?? 0) + wrathDuration
  };
  nextState = addComponent(nextState, actorId, {
    ...religion,
    favorScore: religion.favorScore + favorBonus,
    lastAltarTakeoverTurn: nextState.globalTurn ?? 0,
    wrathUntilTurnByDeity
  });

  const actorName = resolveEntityDisplayName(nextState, actorId, 'The devotee');
  const oldName = oldDeity?.name ?? oldAltarDeityId;
  const newName = newDeity?.name ?? newDeityId;
  nextState = emitDeityWhisper(
    nextState,
    actorId,
    newDeity,
    'altar_convert',
    `The altar of ${oldName} shudders and blazes with the sigil of ${newName}! ${actorName} has claimed the shrine for ${newName}!`
  ).state;

  const displacedWrath =
    oldDeity?.apostasyWrath?.consequences && oldDeity.apostasyWrath.consequences.length > 0
      ? oldDeity.apostasyWrath.consequences
      : oldDeity?.prayerInterventions?.anathemaRebuke;
  if (displacedWrath && displacedWrath.length > 0) {
    nextState = executeReligionConsequences(nextState, actorId, displacedWrath);
  }

  // Record desecration deed so nearby followers/temple guards of the displaced deity react
  nextState = evaluateWitnessedDeed(nextState, {
    actorId,
    targetEntityId: altarEntityId,
    deedTags: [DEED_TAG.Desecration],
    targetTags: ['altar', `${DEITY_TAG_PREFIX}${oldAltarDeityId}`],
    severity: desecrationSeverity,
    polarity: 'negative',
    requireLoSWitnesses: true
  }).state;

  return { state: nextState, converted: true, newDeityId };
}

function consumeOneOfferedItemFromInventory(state: GameState, actorId: EntityId, itemEntityId: EntityId): GameState {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return state;

  return consumeItemChargeOrRemove(state, actorId, itemEntityId).state;
}

function collectOfferedItemTags(
  state: Readonly<GameState>,
  itemEntityId: EntityId
): {
  readonly itemId: string;
  readonly itemName: string;
  readonly itemValue: number;
  readonly tags: ReadonlyArray<string>;
} | null {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return null;
  const itemDef = state.campaign.items[itemComp.itemId] as
    | {
        readonly name?: string | undefined;
        readonly category?: string | undefined;
        readonly baseValue?: number | undefined;
        readonly value?: number | undefined;
        readonly tags?: ReadonlyArray<string> | undefined;
        readonly specialMaterial?: string | undefined;
        readonly armorStats?: { readonly isMetal?: boolean | undefined } | undefined;
      }
    | undefined;
  const entityTags = (getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const effectiveMaterial = itemComp.specialMaterial ?? itemDef?.specialMaterial;
  const combinedRawTags = [...entityTags, ...(itemDef?.tags ?? [])];
  const materialIsMetallic = isMaterialMetallic(
    state,
    effectiveMaterial,
    combinedRawTags,
    itemDef?.armorStats?.isMetal === true
  );
  const tags = new Set<string>([
    ...combinedRawTags,
    `item:${itemComp.itemId}`,
    itemComp.itemId,
    ...(itemDef?.category ? [`category:${itemDef.category}`, itemDef.category] : []),
    ...(effectiveMaterial ? [`material:${effectiveMaterial}`, effectiveMaterial] : []),
    ...(materialIsMetallic ? ['metal'] : [])
  ]);
  return {
    itemId: itemComp.itemId,
    itemName: resolveEntityDisplayName(state, itemEntityId, itemDef?.name ?? itemComp.itemId),
    itemValue: itemDef?.baseValue ?? itemDef?.value ?? 0,
    tags: Array.from(tags)
  };
}

function computeBaseOfferingPietyDelta(tier: ItemAffinityTier): number {
  switch (tier) {
    case 'sacred':
      return DEITY_OFFERING_SACRED_FAVOR_BONUS;
    case 'loved':
      return DEITY_OFFERING_LOVED_FAVOR_BONUS;
    case 'liked':
      return DEITY_OFFERING_LIKED_FAVOR_BONUS;
    case 'neutral':
      return DEITY_OFFERING_NEUTRAL_FAVOR_BONUS;
    case 'disliked':
      return DEITY_OFFERING_DISLIKED_FAVOR_PENALTY;
    case 'abhorred':
      return DEITY_OFFERING_ABHORRED_FAVOR_PENALTY;
  }
}

/**
 * Evaluates how an altar's deity (or the actor's patron deity) would judge a candidate inventory item
 * without mutating state (used by `apply.system.ts` to populate `SubTargetCandidateDTO` hints).
 */
export function previewAltarOfferingAffinity(
  state: Readonly<GameState>,
  deityId: string | undefined,
  itemEntityId: EntityId
): { readonly tier: ItemAffinityTier; readonly accepted: boolean; readonly pietyDelta: number } {
  const itemInfo = collectOfferedItemTags(state, itemEntityId);
  if (!itemInfo) return { tier: 'neutral', accepted: false, pietyDelta: 0 };
  const deity = resolveDeityDefinition(state, deityId);
  if (!deity) return { tier: 'liked', accepted: true, pietyDelta: DEITY_OFFERING_LIKED_FAVOR_BONUS };
  const res = evaluateItemTagAffinity(deity.tagAffinities, deity.tabooTags, itemInfo.tags);
  if (res.tier === 'disliked') {
    return { tier: 'disliked', accepted: false, pietyDelta: DEITY_OFFERING_DISLIKED_FAVOR_PENALTY };
  }
  if (res.tier === 'neutral' && !deity.acceptUnmatchedOfferings) {
    return { tier: 'neutral', accepted: false, pietyDelta: 0 };
  }
  const rawValueBonus =
    res.tier === 'abhorred'
      ? 0
      : Math.min(
          DEITY_OFFERING_VALUE_MAX_BONUS,
          Math.max(0, Math.floor(itemInfo.itemValue / DEITY_OFFERING_VALUE_DIVISOR))
        );
  const valueBonus = Math.round(rawValueBonus * deity.offeringValueWeight);
  return {
    tier: res.tier,
    accepted: true,
    pietyDelta: computeBaseOfferingPietyDelta(res.tier) + valueBonus
  };
}

/**
 * Executes an *Elona/Elin*-style item offering (`verb: 'offer'`) at a sacred altar or shrine (`M209`).
 * Supports graduated affinity scoring (`sacred`, `loved`, `liked`, `neutral`, `disliked`, `abhorred`),
 * strict altar diets (`acceptUnmatchedOfferings: false`), allied-shrine goodwill, penance reduction,
 * and rival shrine takeover.
 */
export function offerAtAltarOrShrine(
  state: GameState,
  actorId: EntityId,
  altarEntityId: EntityId,
  itemEntityId: EntityId
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly accepted: boolean;
  readonly tier: ItemAffinityTier | 'rejected';
  readonly convertedAltar?: boolean | undefined;
  readonly affinityTier?: ItemAffinityTier | undefined;
} {
  if (!isAltarOrShrineEntity(state, altarEntityId)) {
    const msg = 'There is no sacred altar or shrine there.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Altar',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      accepted: false,
      tier: 'rejected'
    };
  }

  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || !inv.items.includes(itemEntityId)) {
    const msg = 'You do not carry that offering in your pack.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Offering',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      accepted: false,
      tier: 'rejected'
    };
  }

  const itemInfo = collectOfferedItemTags(state, itemEntityId);
  if (!itemInfo) {
    const msg = 'That cannot be offered upon an altar.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Rejected',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      accepted: false,
      tier: 'rejected'
    };
  }

  const existingRel = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const altarDeityId = resolveAltarDeityId(state, altarEntityId);
  const patronDeityId = existingRel?.deityOrPatronId ?? altarDeityId;
  if (!patronDeityId) {
    const msg = 'This shrine bears no recognizable divine patron.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Patron',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      accepted: false,
      tier: 'rejected'
    };
  }

  const patronDeity = resolveDeityDefinition(state, patronDeityId);
  const altarDeity = resolveDeityDefinition(state, altarDeityId ?? patronDeityId);
  const hasDifferentAltar = Boolean(
    existingRel?.deityOrPatronId && altarDeityId && existingRel.deityOrPatronId !== altarDeityId
  );
  const altarPolarity =
    hasDifferentAltar && altarDeity && existingRel?.deityOrPatronId
      ? evaluateDeityRelationPolarity(altarDeity, [`${DEITY_TAG_PREFIX}${existingRel.deityOrPatronId}`]).polarity
      : ('neutral' as const);
  const isAlliedAltar = hasDifferentAltar && altarPolarity === 'allied';
  const isRivalAltar = hasDifferentAltar && !isAlliedAltar;

  // If the altar's own deity has a strict diet and rejects unmatched items, inspect both patron and altar deity
  const patronAffinity = patronDeity
    ? evaluateItemTagAffinity(patronDeity.tagAffinities, patronDeity.tabooTags, itemInfo.tags)
    : { tier: 'liked' as const, peakScore: 25, matchedTabooTags: [] };
  const altarAffinity = altarDeity
    ? evaluateItemTagAffinity(altarDeity.tagAffinities, altarDeity.tabooTags, itemInfo.tags)
    : patronAffinity;

  // Strict diet check: unmatched neutral items are not consumed when acceptUnmatchedOfferings === false
  if (
    (altarDeity &&
      !altarDeity.acceptUnmatchedOfferings &&
      altarAffinity.tier === 'neutral' &&
      patronAffinity.tier === 'neutral') ||
    (!isRivalAltar && patronDeity && !patronDeity.acceptUnmatchedOfferings && patronAffinity.tier === 'neutral')
  ) {
    const strictDeity = !isRivalAltar ? (patronDeity ?? altarDeity) : (altarDeity ?? patronDeity);
    const strictName = strictDeity?.name ?? altarDeityId ?? patronDeityId;
    const rejectLine = `The altar of ${strictName} remains cold; ${strictName} takes no interest in ${itemInfo.itemName}.`;
    const whispered = emitDeityWhisper(state, actorId, strictDeity, 'offering_rejected', rejectLine).state;
    return {
      state: isPlayerEntity(whispered, actorId)
        ? reportActorActionBlocked(whispered, actorId, { headText: 'Rejected' })
        : whispered,
      success: false,
      accepted: false,
      tier: 'rejected',
      affinityTier: 'neutral'
    };
  }

  const evaluatingDeity = isRivalAltar || isAlliedAltar ? patronDeity : (altarDeity ?? patronDeity);
  const evaluatingDeityId =
    evaluatingDeity?.id ?? (isRivalAltar || isAlliedAltar ? patronDeityId : (altarDeityId ?? patronDeityId));
  const evaluatingDeityName = evaluatingDeity?.name ?? evaluatingDeityId;
  const affinity = isRivalAltar ? patronAffinity : isAlliedAltar ? altarAffinity : altarAffinity;

  // Non-allied rival altar takeover check: offering a sacred or loved tribute to one's own patron on a rival altar
  if (isRivalAltar && existingRel) {
    const takeoverAllowed = patronDeity?.altarTakeover?.allowed !== false;
    const minFavorTier = patronDeity?.altarTakeover?.minFavorTier ?? 'favored';
    const canConvert =
      takeoverAllowed &&
      (affinity.tier === 'sacred' || affinity.tier === 'loved') &&
      meetsAltarTakeoverFavorTier(existingRel, minFavorTier);
    if (!canConvert) {
      const altarName = altarDeity?.name ?? altarDeityId ?? 'the rival god';
      const failMsg = !takeoverAllowed
        ? `${evaluatingDeityName} does not seek to usurp the shrine of ${altarName}.`
        : !meetsAltarTakeoverFavorTier(existingRel, minFavorTier)
          ? `Your standing with ${evaluatingDeityName} is not yet strong enough to claim the altar of ${altarName}.`
          : `${itemInfo.itemName} is not a worthy enough tribute to wrest the altar of ${altarName} for ${evaluatingDeityName}.`;
      return {
        state: isPlayerEntity(state, actorId)
          ? reportActorActionBlocked(state, actorId, {
              headText: 'Unworthy',
              logMessage: failMsg,
              logCategory: MessageLogCategory.System
            })
          : addMessage(state, failMsg, MessageLogCategory.System),
        success: false,
        accepted: false,
        tier: 'rejected',
        affinityTier: affinity.tier
      };
    }

    const takeoverRes = runValidatedAction({
      state,
      validate: () => ({ ok: true as const, plan: itemEntityId }),
      execute: (cleanState) => {
        const convertRes = convertRivalAltarOrShrine(cleanState, actorId, altarEntityId);
        return {
          state: convertRes.state,
          success: convertRes.converted,
          converted: convertRes.converted
        };
      },
      commit: (executedState, offeredItemId) =>
        consumeOneOfferedItemFromInventory(executedState, actorId, offeredItemId)
    });
    const converted = 'converted' in takeoverRes && takeoverRes.converted === true;
    return {
      state: takeoverRes.state,
      success: converted,
      accepted: converted,
      tier: affinity.tier,
      convertedAltar: converted,
      affinityTier: affinity.tier
    };
  }

  let nextState = state;
  if (!existingRel) {
    nextState = addComponent(nextState, actorId, {
      type: ComponentType.Religion,
      deityOrPatronId: evaluatingDeityId,
      favorScore: 0,
      penanceDebt: 0,
      taboosViolated: []
    });
  }

  const rawValueBonus = Math.min(
    DEITY_OFFERING_VALUE_MAX_BONUS,
    Math.max(0, Math.floor(itemInfo.itemValue / DEITY_OFFERING_VALUE_DIVISOR))
  );
  const valueBonus = Math.round(rawValueBonus * (evaluatingDeity?.offeringValueWeight ?? 1));

  switch (affinity.tier) {
    case 'abhorred': {
      nextState = consumeOneOfferedItemFromInventory(nextState, actorId, itemEntityId);
      nextState = recordTabooViolation(
        nextState,
        actorId,
        affinity.matchedTabooTags[0] ?? `offering:${itemInfo.itemId}`,
        DEITY_OFFERING_ABHORRED_PENANCE_DEBT,
        evaluatingDeityId,
        DEITY_OFFERING_ABHORRED_FAVOR_PENALTY
      );
      nextState = emitDeityWhisper(
        nextState,
        actorId,
        evaluatingDeity,
        'offering_abhorred',
        `Black smoke coils from the altar! ${evaluatingDeityName} is outraged by the profane offering of ${itemInfo.itemName}!`
      ).state;
      if (
        evaluatingDeity?.prayerInterventions?.anathemaRebuke &&
        evaluatingDeity.prayerInterventions.anathemaRebuke.length > 0
      ) {
        nextState = executeReligionConsequences(
          nextState,
          actorId,
          evaluatingDeity.prayerInterventions.anathemaRebuke,
          { nonlethalRebuke: evaluatingDeity.prayerInterventions.nonlethalRebuke !== false }
        );
      }
      const tabooHook = getActiveRuleset(nextState)?.onActorInvariantStateChanged;
      if (tabooHook) {
        nextState = tabooHook(nextState, actorId, 'religion_taboo', 'violated');
      }
      return {
        state: nextState,
        success: true,
        accepted: true,
        tier: 'abhorred',
        affinityTier: 'abhorred'
      };
    }
    case 'disliked': {
      // Disliked offerings are politely/coldly refused WITHOUT consuming the item from pack
      nextState = recordDeityFavorDelta(
        nextState,
        actorId,
        DEITY_OFFERING_DISLIKED_FAVOR_PENALTY,
        evaluatingDeityId
      ).state;
      nextState = emitDeityWhisper(
        nextState,
        actorId,
        evaluatingDeity,
        'offering_disliked',
        `The flames upon the altar sputter and recoil; ${evaluatingDeityName} rejects ${itemInfo.itemName}.`
      ).state;
      return {
        state: nextState,
        success: false,
        accepted: false,
        tier: 'disliked',
        affinityTier: 'disliked'
      };
    }
    case 'neutral':
    case 'liked':
    case 'loved':
    case 'sacred': {
      nextState = consumeOneOfferedItemFromInventory(nextState, actorId, itemEntityId);
      const baseFavor = computeBaseOfferingPietyDelta(affinity.tier);
      const totalFavor = isAlliedAltar ? Math.max(1, Math.floor((baseFavor + valueBonus) / 2)) : baseFavor + valueBonus;
      const currentRel = getComponent(nextState, actorId, ComponentType.Religion) as ReligionComponent | undefined;
      if (currentRel && currentRel.penanceDebt > 0) {
        nextState = atonePenanceAtAltar(nextState, actorId, totalFavor, Math.ceil(totalFavor / 2)).state;
      } else {
        nextState = recordDeityFavorDelta(nextState, actorId, totalFavor, evaluatingDeityId).state;
      }

      const category = affinity.tier === 'sacred' || affinity.tier === 'loved' ? 'offering_loved' : 'offering_accepted';
      const fallbackMsg = isAlliedAltar
        ? `${itemInfo.itemName} dissolves cleanly upon the allied shrine of ${altarDeity?.name ?? altarDeityId}, honoring ${evaluatingDeityName}.`
        : affinity.tier === 'sacred'
          ? `Golden radiance consumes ${itemInfo.itemName} upon the altar! ${evaluatingDeityName} is deeply exalted by your sacred tribute.`
          : affinity.tier === 'loved'
            ? `A warm resonance fills the shrine as ${itemInfo.itemName} vanishes; ${evaluatingDeityName} delights in your offering.`
            : `${itemInfo.itemName} dissolves in a quiet shimmer upon the altar of ${evaluatingDeityName}.`;
      nextState = emitDeityWhisper(
        nextState,
        actorId,
        isAlliedAltar ? (altarDeity ?? evaluatingDeity) : evaluatingDeity,
        category,
        fallbackMsg
      ).state;
      return {
        state: nextState,
        success: true,
        accepted: true,
        tier: affinity.tier,
        affinityTier: affinity.tier
      };
    }
    default: {
      const _exhaustive: never = affinity.tier;
      return _exhaustive;
    }
  }
}

/** Optional parameters when invoking `prayAtAltarOrShrine`. */
export interface PrayAtAltarOptions {
  readonly switchPatron?: boolean | undefined;
}

/**
 * Executes the `'pray'` interaction verb at an altar or shrine entity (`M209`):
 * - Unaffiliated devotees adopt the altar's patron deity.
 * - Devotees at a rival altar either convert (`options.switchPatron === true`), pray respectfully at an allied shrine,
 *   or suffer a rebuke at a hostile rival shrine.
 * - Devotees in `'anathema'` standing trigger `anathemaRebuke`.
 * - Devotees with `penanceDebt > 0` atone penance.
 * - Devotees in `'favored'` or `'chosen'` standing receive cooldown-gated `favoredAid` / `chosenAid` interventions.
 */
export function prayAtAltarOrShrine(
  state: GameState,
  actorId: EntityId,
  altarEntityId: EntityId,
  options?: PrayAtAltarOptions
): { readonly state: GameState; readonly success: boolean; readonly intervened: boolean } {
  if (!isAltarOrShrineEntity(state, altarEntityId)) {
    const msg = 'There is no sacred altar or shrine there.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Altar',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      intervened: false
    };
  }

  const existing = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const altarDeityId = resolveAltarDeityId(state, altarEntityId);
  const deityId = existing?.deityOrPatronId ?? altarDeityId;
  if (!deityId) {
    const msg = 'This shrine bears no recognizable divine patron.';
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'No Patron',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      intervened: false
    };
  }

  // 1. Unaffiliated actor adopts the altar's deity
  if (!existing || !existing.deityOrPatronId) {
    const adoptRes = adoptOrSwitchPatronDeity(state, actorId, deityId);
    const favorRes = recordDeityFavorDelta(adoptRes.state, actorId, DEFAULT_ALTAR_PRAYER_FAVOR_BONUS, deityId);
    return { state: favorRes.state, success: true, intervened: false };
  }

  // 2. Actor praying at a different deity's altar
  if (altarDeityId && existing.deityOrPatronId !== altarDeityId) {
    if (options?.switchPatron === true) {
      const switchRes = adoptOrSwitchPatronDeity(state, actorId, altarDeityId);
      return { state: switchRes.state, success: switchRes.success, intervened: false };
    }

    const altarDeity = resolveDeityDefinition(state, altarDeityId);
    const patronDeity = resolveDeityDefinition(state, existing.deityOrPatronId);
    const relation = altarDeity
      ? evaluateDeityRelationPolarity(altarDeity, [`deity:${existing.deityOrPatronId}`]).polarity
      : ('neutral' as const);

    if (relation === 'rival') {
      let nextState = emitDeityWhisper(
        state,
        actorId,
        altarDeity,
        'anathema_rebuke',
        `The altar of ${altarDeity?.name ?? altarDeityId} recoils from a follower of ${patronDeity?.name ?? existing.deityOrPatronId}!`
      ).state;
      if (altarDeity?.prayerInterventions?.anathemaRebuke && altarDeity.prayerInterventions.anathemaRebuke.length > 0) {
        nextState = executeReligionConsequences(nextState, actorId, altarDeity.prayerInterventions.anathemaRebuke, {
          nonlethalRebuke: altarDeity.prayerInterventions.nonlethalRebuke !== false
        });
      }
      if (isPlayerEntity(nextState, actorId)) {
        nextState = reportActorActionBlocked(nextState, actorId, { headText: 'Rebuked!' });
      }
      return { state: nextState, success: false, intervened: true };
    }

    if (relation === 'allied') {
      const favorRes = recordDeityFavorDelta(
        state,
        actorId,
        Math.max(1, Math.floor(DEFAULT_ALTAR_PRAYER_FAVOR_BONUS / 2)),
        existing.deityOrPatronId
      );
      const actorName = resolveEntityDisplayName(favorRes.state, actorId, 'The devotee');
      const nextState = addMessage(
        favorRes.state,
        `${actorName} offers respectful prayer at the allied shrine of ${altarDeity?.name ?? altarDeityId}.`,
        MessageLogCategory.System
      );
      return { state: nextState, success: true, intervened: false };
    }

    const msg = `This shrine is dedicated to ${altarDeity?.name ?? altarDeityId}, not your patron ${patronDeity?.name ?? existing.deityOrPatronId}.`;
    return {
      state: isPlayerEntity(state, actorId)
        ? reportActorActionBlocked(state, actorId, {
            headText: 'Wrong Shrine',
            logMessage: msg,
            logCategory: MessageLogCategory.System
          })
        : addMessage(state, msg, MessageLogCategory.System),
      success: false,
      intervened: false
    };
  }

  let nextState = state;
  const deityDef = resolveDeityDefinition(nextState, deityId);
  const deityLabel = deityDef?.name ?? deityId;
  const currentRel = getComponent(nextState, actorId, ComponentType.Religion) as ReligionComponent;
  const tier = classifyDeityFavorTier(currentRel);

  // 3. Penance debt atonement at altar
  if (currentRel.penanceDebt > 0) {
    const atoneRes = atonePenanceAtAltar(nextState, actorId);
    return { state: atoneRes.state, success: atoneRes.success, intervened: false };
  }

  // 4. Anathema standing triggers divine rebuke when not atoning penance
  if (tier === 'anathema') {
    nextState = emitDeityWhisper(
      nextState,
      actorId,
      deityDef,
      'anathema_rebuke',
      `${deityLabel} rejects your prayer in cold fury! Seek a priest of the faith for formal Atonement.`
    ).state;
    if (deityDef?.prayerInterventions?.anathemaRebuke && deityDef.prayerInterventions.anathemaRebuke.length > 0) {
      nextState = executeReligionConsequences(nextState, actorId, deityDef.prayerInterventions.anathemaRebuke, {
        nonlethalRebuke: deityDef.prayerInterventions.nonlethalRebuke !== false
      });
    }
    if (isPlayerEntity(nextState, actorId)) {
      nextState = reportActorActionBlocked(nextState, actorId, { headText: 'Rebuked!' });
    }
    return { state: nextState, success: false, intervened: true };
  }

  // 5. Grant prayer favor & evaluate cooldown-gated divine aid intervention
  const favorRes = recordDeityFavorDelta(nextState, actorId, DEFAULT_ALTAR_PRAYER_FAVOR_BONUS, deityId);
  nextState = favorRes.state;
  const updatedRel = getComponent(nextState, actorId, ComponentType.Religion) as ReligionComponent;
  const updatedTier = classifyDeityFavorTier(updatedRel);

  const cooldownTurns =
    deityDef?.prayerInterventions?.cooldownTurns ?? DEITY_DEFAULT_PRAYER_INTERVENTION_COOLDOWN_TURNS;
  const currentTurn = nextState.globalTurn ?? 0;
  const offCooldown =
    updatedRel.lastPrayerInterventionTurn === undefined ||
    currentTurn - updatedRel.lastPrayerInterventionTurn >= cooldownTurns;

  const aidConsequences =
    updatedTier === 'chosen' && (deityDef?.prayerInterventions?.chosenAid?.length ?? 0) > 0
      ? deityDef?.prayerInterventions?.chosenAid
      : (updatedTier === 'chosen' || updatedTier === 'favored') &&
          (deityDef?.prayerInterventions?.favoredAid?.length ?? 0) > 0
        ? deityDef?.prayerInterventions?.favoredAid
        : undefined;

  if (offCooldown && aidConsequences && aidConsequences.length > 0) {
    nextState = executeReligionConsequences(nextState, actorId, aidConsequences, { nonlethalRebuke: false });
    const relAfterAid = getComponent(nextState, actorId, ComponentType.Religion) as ReligionComponent | undefined;
    if (relAfterAid) {
      nextState = addComponent(nextState, actorId, {
        ...relAfterAid,
        lastPrayerInterventionTurn: currentTurn
      });
    }
    const actorName = resolveEntityDisplayName(nextState, actorId, 'The devotee');
    nextState = emitDeityWhisper(
      nextState,
      actorId,
      deityDef,
      'prayer_aid',
      `${deityLabel} answers ${actorName}'s prayer with a surge of divine grace!`
    ).state;
    return { state: nextState, success: true, intervened: true };
  }

  const actorName = resolveEntityDisplayName(nextState, actorId, 'The devotee');
  nextState = emitDeityWhisper(
    nextState,
    actorId,
    deityDef,
    'prayer_quiet',
    `${actorName} offers a quiet prayer at the sacred shrine of ${deityLabel}.`
  ).state;
  return { state: nextState, success: true, intervened: false };
}

/** Normalized canonical tenet resolution returned by {@link resolveCanonicalDeityTenets}. */
export interface CanonicalDeityTenets {
  readonly deityId: string;
  readonly source: 'deity_registry' | 'legacy_rules_adapter';
  readonly tabooDeedTags: ReadonlyArray<string>;
  readonly virtueDeedTags: ReadonlyArray<string>;
  readonly penancePerTaboo: number;
  readonly favorPerVirtue: number;
}

/**
 * Resolves canonical deity tenets from either `DeityDefinition` (`campaign.deities` / cartridge)
 * or the deprecated legacy `campaign.rules.religion.deityTenets` adapter (`M219`).
 */
export function resolveCanonicalDeityTenets(
  state: Readonly<GameState>,
  deityId: string | undefined
): CanonicalDeityTenets | undefined {
  if (!deityId) return undefined;
  const deityDef = resolveDeityDefinition(state, deityId);
  if (deityDef) {
    const tabooDeedTags: string[] = [];
    const virtueDeedTags: string[] = [];
    let penancePerTaboo = DEFAULT_TABOO_PENANCE_DEBT;
    let favorPerVirtue = DEFAULT_VIRTUE_FAVOR_BONUS;

    for (const rule of deityDef.deedReactionRules) {
      if (rule.penanceAdded > 0 || rule.favorDelta < 0) {
        tabooDeedTags.push(...rule.deedTagsAny, ...rule.deedTagsAll);
        if (rule.penanceAdded > 0) penancePerTaboo = rule.penanceAdded;
      } else if (rule.favorDelta > 0) {
        virtueDeedTags.push(...rule.deedTagsAny, ...rule.deedTagsAll);
        favorPerVirtue = rule.favorDelta;
      }
    }

    return {
      deityId,
      source: 'deity_registry',
      tabooDeedTags: Array.from(new Set(tabooDeedTags)),
      virtueDeedTags: Array.from(new Set(virtueDeedTags)),
      penancePerTaboo,
      favorPerVirtue
    };
  }

  const religionRules = state.campaign?.rules?.religion;
  const legacyProfile = religionRules?.deityTenets?.[deityId];
  if (!legacyProfile) return undefined;

  return {
    deityId,
    source: 'legacy_rules_adapter',
    tabooDeedTags: Array.from(
      new Set([...(religionRules?.defaultTabooDeedTags ?? []), ...(legacyProfile.tabooDeedTags ?? [])])
    ),
    virtueDeedTags: Array.from(
      new Set([...(religionRules?.defaultVirtueDeedTags ?? []), ...(legacyProfile.virtueDeedTags ?? [])])
    ),
    penancePerTaboo: legacyProfile.penancePerTaboo ?? DEFAULT_TABOO_PENANCE_DEBT,
    favorPerVirtue: legacyProfile.favorPerVirtue ?? DEFAULT_VIRTUE_FAVOR_BONUS
  };
}

/**
 * Pure migration helper converting legacy `campaign.rules.religion.deityTenets` entries into canonical
 * `campaign.deities` (`DeityDefinition`) entries with identical `DeedReactionRule` behavior (`M219`).
 */
export function migrateLegacyDeityTenetsToRegistry(campaign: CampaignData): CampaignData {
  const religionRules = campaign.rules?.religion;
  const legacyTenets = religionRules?.deityTenets ?? {};
  const legacyEntries = Object.entries(legacyTenets);
  if (legacyEntries.length === 0) return campaign;

  const defaultTaboos = religionRules?.defaultTabooDeedTags ?? [];
  const defaultVirtues = religionRules?.defaultVirtueDeedTags ?? [];
  const nextDeities: Record<string, DeityDefinition> = { ...(campaign.deities ?? {}) };

  for (const [deityId, profile] of legacyEntries) {
    if (nextDeities[deityId]) continue;
    const tabooTags = Array.from(new Set([...defaultTaboos, ...(profile.tabooDeedTags ?? [])]));
    const virtueTags = Array.from(new Set([...defaultVirtues, ...(profile.virtueDeedTags ?? [])]));
    const penancePerTaboo = profile.penancePerTaboo ?? DEFAULT_TABOO_PENANCE_DEBT;
    const favorPerVirtue = profile.favorPerVirtue ?? DEFAULT_VIRTUE_FAVOR_BONUS;

    const deedReactionRules: DeityDefinition['deedReactionRules'] = [];
    for (const tTag of tabooTags) {
      deedReactionRules.push({
        id: tTag,
        polarity: 'anathema',
        severity: 'moderate',
        deedTagsAny: [tTag],
        deedTagsAll: [],
        effectTagsAny: [],
        targetTagsAny: [],
        targetTagsAll: [],
        targetTagsNone: [],
        opinionDelta: 0,
        standingDelta: 0,
        fameDelta: 0,
        infamyDelta: 0,
        favorDelta: DEFAULT_TABOO_FAVOR_PENALTY,
        penanceAdded: penancePerTaboo,
        addsPersonalGrudge: false
      });
    }
    for (const vTag of virtueTags) {
      deedReactionRules.push({
        id: `virtue_${vTag}`,
        polarity: 'edict',
        severity: 'moderate',
        deedTagsAny: [vTag],
        deedTagsAll: [],
        effectTagsAny: [],
        targetTagsAny: [],
        targetTagsAll: [],
        targetTagsNone: [],
        opinionDelta: 0,
        standingDelta: 0,
        fameDelta: 0,
        infamyDelta: 0,
        favorDelta: favorPerVirtue,
        penanceAdded: 0,
        addsPersonalGrudge: false
      });
    }

    nextDeities[deityId] = {
      id: deityId,
      name: deityId,
      patronKind: 'deity',
      domains: [],
      tagAffinities: {},
      tabooTags: [],
      acceptUnmatchedOfferings: true,
      offeringValueWeight: 1,
      deedReactionRules,
      favorTierBoons: {},
      whisperSnippets: []
    };
  }

  return {
    ...campaign,
    deities: nextDeities,
    rules: {
      ...campaign.rules,
      ...(religionRules
        ? {
            religion: {
              ...religionRules,
              deityTenets: {}
            }
          }
        : {})
    }
  };
}

/**
 * Evaluates a committed deed against the acting character's `ReligionComponent` by combining:
 * 1. Active Cartridge ethos (`RulesetContract.evaluateDeedAgainstReligion?`),
 * 2. Declarative `DeityDefinition.deedReactionRules` (`evaluateDeedReactionRules` SPOC) and automatic
 *    `tagAffinities`/`tabooTags` target resonance (slaying rival enemies / harming allied targets),
 * 3. Legacy fallback `campaign.rules.religion.deityTenets` when no `DeityDefinition` exists.
 *
 * @param state Current immutable GameState.
 * @param deed Normalized deed evaluation payload.
 * @returns Updated GameState.
 */
export function evaluateDeedAgainstActorReligion(state: GameState, deed: DeedEvaluationPayload): GameState {
  const religion = getComponent(state, deed.actorId, ComponentType.Religion) as ReligionComponent | undefined;
  if (!religion || deed.deedTags.length === 0) {
    return state;
  }

  let nextState = state;
  const recordedTaboos = new Set<string>();

  const deityDef = resolveDeityDefinition(nextState, religion.deityOrPatronId);
  if (deityDef) {
    const reaction = evaluateDeedReactionRules(
      deityDef.deedReactionRules,
      deed.deedTags,
      deed.effectTags ?? [],
      deed.targetTags ?? []
    );

    for (const whisper of reaction.whisperTexts) {
      nextState = addMessage(nextState, whisper, MessageLogCategory.System);
    }

    const negativeRules = reaction.matchedRules.filter((r) => r.penanceAdded > 0 || r.favorDelta < 0);
    const positiveRules = reaction.matchedRules.filter((r) => r.penanceAdded === 0 && r.favorDelta > 0);

    if (negativeRules.length > 0) {
      const primaryNeg = negativeRules.reduce((worst, cur) => (cur.favorDelta < worst.favorDelta ? cur : worst));
      const peakPenance = Math.max(...negativeRules.map((r) => r.penanceAdded));
      const peakPenalty = Math.min(...negativeRules.map((r) => r.favorDelta));
      recordedTaboos.add(primaryNeg.id);
      if (peakPenance > 0) {
        nextState = recordTabooViolation(
          nextState,
          deed.actorId,
          primaryNeg.id,
          peakPenance,
          religion.deityOrPatronId,
          peakPenalty < 0 ? peakPenalty : DEFAULT_TABOO_FAVOR_PENALTY
        );
      } else {
        nextState = recordDeityFavorDelta(nextState, deed.actorId, peakPenalty, religion.deityOrPatronId).state;
      }
      for (const extraRule of negativeRules) {
        if (extraRule.id !== primaryNeg.id && !recordedTaboos.has(extraRule.id)) {
          recordedTaboos.add(extraRule.id);
          const curRel = getComponent(nextState, deed.actorId, ComponentType.Religion) as ReligionComponent | undefined;
          if (curRel && !curRel.taboosViolated.includes(extraRule.id)) {
            nextState = addComponent(nextState, deed.actorId, {
              ...curRel,
              taboosViolated: [...curRel.taboosViolated, extraRule.id]
            });
          }
        }
      }
    } else if (positiveRules.length > 0) {
      const peakBonus = Math.max(...positiveRules.map((r) => r.favorDelta));
      nextState = recordDeityFavorDelta(nextState, deed.actorId, peakBonus, religion.deityOrPatronId).state;
    }

    // Automatic target tagAffinities/tabooTags resonance when no explicit deedReactionRule matched
    if (reaction.matchedRules.length === 0 && deed.targetTags && deed.targetTags.length > 0) {
      const targetPolarity = evaluateDeityRelationPolarity(deityDef, deed.targetTags);
      if (deed.isKill && targetPolarity.polarity === 'rival') {
        nextState = recordDeityFavorDelta(
          nextState,
          deed.actorId,
          DEITY_ENEMY_SLAIN_AUTO_FAVOR_BONUS,
          religion.deityOrPatronId
        ).state;
        nextState = emitDeityWhisper(
          nextState,
          deed.actorId,
          deityDef,
          'edict_fulfilled',
          `${deityDef.name} approves as a hated foe falls before you.`
        ).state;
      } else if (deed.polarity === 'negative' && targetPolarity.polarity === 'allied') {
        const tabooId = `harm_ally:${targetPolarity.matchedTag ?? 'allied'}`;
        if (!recordedTaboos.has(tabooId)) {
          recordedTaboos.add(tabooId);
          nextState = recordTabooViolation(
            nextState,
            deed.actorId,
            tabooId,
            DEITY_ALLY_HARMED_AUTO_PENANCE,
            religion.deityOrPatronId,
            DEITY_ALLY_HARMED_AUTO_FAVOR_PENALTY
          );
        }
      }
    }

    // Fall back to Cartridge alignment-ethos evaluation only when no explicit DeityDefinition reaction matched
    if (reaction.matchedRules.length === 0 && recordedTaboos.size === 0) {
      const rulesetOutcome = getActiveRuleset(nextState)?.evaluateDeedAgainstReligion?.(nextState, deed) ?? null;
      if (rulesetOutcome) {
        if (rulesetOutcome.whisperText) {
          nextState = addMessage(nextState, rulesetOutcome.whisperText, MessageLogCategory.System);
        }
        if (rulesetOutcome.violatedTabooId) {
          recordedTaboos.add(rulesetOutcome.violatedTabooId);
          nextState = recordTabooViolation(
            nextState,
            deed.actorId,
            rulesetOutcome.violatedTabooId,
            rulesetOutcome.penanceAdded ?? DEFAULT_TABOO_PENANCE_DEBT,
            religion.deityOrPatronId,
            rulesetOutcome.favorDelta < 0 ? rulesetOutcome.favorDelta : DEFAULT_TABOO_FAVOR_PENALTY
          );
        } else if (rulesetOutcome.favorDelta !== 0) {
          nextState = recordDeityFavorDelta(
            nextState,
            deed.actorId,
            rulesetOutcome.favorDelta,
            religion.deityOrPatronId
          ).state;
        }
      }
    }

    const hook = getActiveRuleset(nextState)?.onActorInvariantStateChanged;
    if (hook && recordedTaboos.size > 0) {
      nextState = hook(nextState, deed.actorId, 'religion_taboo', 'violated');
    }
    return nextState;
  }

  const rulesetOutcome = getActiveRuleset(nextState)?.evaluateDeedAgainstReligion?.(nextState, deed) ?? null;
  if (rulesetOutcome) {
    if (rulesetOutcome.whisperText) {
      nextState = addMessage(nextState, rulesetOutcome.whisperText, MessageLogCategory.System);
    }
    if (rulesetOutcome.violatedTabooId) {
      recordedTaboos.add(rulesetOutcome.violatedTabooId);
      nextState = recordTabooViolation(
        nextState,
        deed.actorId,
        rulesetOutcome.violatedTabooId,
        rulesetOutcome.penanceAdded ?? DEFAULT_TABOO_PENANCE_DEBT,
        religion.deityOrPatronId,
        rulesetOutcome.favorDelta < 0 ? rulesetOutcome.favorDelta : DEFAULT_TABOO_FAVOR_PENALTY
      );
    } else if (rulesetOutcome.favorDelta !== 0) {
      nextState = recordDeityFavorDelta(
        nextState,
        deed.actorId,
        rulesetOutcome.favorDelta,
        religion.deityOrPatronId
      ).state;
    }
  }

  // Fallback to legacy campaign.rules.religion.deityTenets ONLY when explicitly declared for this deity
  const canonicalTenets = resolveCanonicalDeityTenets(nextState, religion.deityOrPatronId);
  if (canonicalTenets && canonicalTenets.source === 'legacy_rules_adapter') {
    const tabooTags = new Set<string>(canonicalTenets.tabooDeedTags);
    const virtueTags = new Set<string>(canonicalTenets.virtueDeedTags);
    const penancePerTaboo = canonicalTenets.penancePerTaboo;
    const favorPerVirtue = canonicalTenets.favorPerVirtue;

    let appliedDeclarativeVirtue = false;
    for (const tag of deed.deedTags) {
      if (tabooTags.has(tag) && !recordedTaboos.has(tag)) {
        recordedTaboos.add(tag);
        nextState = recordTabooViolation(nextState, deed.actorId, tag, penancePerTaboo, religion.deityOrPatronId);
      } else if (
        virtueTags.has(tag) &&
        !appliedDeclarativeVirtue &&
        deed.polarity !== 'negative' &&
        rulesetOutcome === null
      ) {
        appliedDeclarativeVirtue = true;
        nextState = recordDeityFavorDelta(nextState, deed.actorId, favorPerVirtue, religion.deityOrPatronId).state;
      }
    }
  }

  const hook = getActiveRuleset(nextState)?.onActorInvariantStateChanged;
  if (hook && recordedTaboos.size > 0) {
    nextState = hook(nextState, deed.actorId, 'religion_taboo', 'violated');
  }

  return nextState;
}
