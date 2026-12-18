/**
 * @file Tome of Magic Truename Magic & Utterance Recitation resolver (`Gap 30`).
 * Implements Lexicon DCs (Evolving Mind `15 + 2*CR/HD`, Crafted Tool `15 + 2*CL` or `25`,
 * Perfected Map `25 + 5*level`), personal truename `+2 DC` / `+4 check bonus`, Law of Resistance
 * (`+2 DC` per prior *successful* use today across normal & reversed, reset on 8h rest),
 * cross-entity Law of Sequence (`truename:utterance:<id>`), and vocal-only silence gate (no ASF).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import {
  DND35E_COMPONENT_TAG,
  DND35E_FIELD_TAG,
  DND35E_STAT_TARGET,
  DND35E_TRUENAME_KEY
} from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { resolveActorSkillsSnapshot } from '../skills/skill_synergies.ts';
import { getDnD35EntityData, getDnD35ItemDefinition, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35TruenameUtteranceDefinition } from '../types/system/truename_magic_system.types.ts';
import {
  applyDeclarativeMagicEffects,
  hasActiveStatusPrefixAcrossEntities,
  isActorUnderSpatialSuppression
} from './alternate_magic_helpers.ts';

const EVOLVING_MIND_BASE_DC = 15;
const CRAFTED_TOOL_MUNDANE_DC = 25;
const PERFECTED_MAP_BASE_DC = 25;
const PERFECTED_MAP_LEVEL_MULT = 5;
const LAW_OF_RESISTANCE_STEP_DC = 2;
const PERSONAL_TRUENAME_DC_MOD = 2;
const PERSONAL_TRUENAME_CHECK_BONUS = 4;

/** Resolves total Truenamer class level across truenamer-profile tracks. */
export function resolveTruenamerLevel(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined
): number {
  let total = 0;
  for (const track of dndData.tracks) {
    if (track.levels > 0 && sysContent?.classes?.[track.trackId]?.truenamerProfile) {
      total += track.levels;
    }
  }
  return total;
}

/** Checks Law of Sequence across ALL active entities (`truename:utterance:<utteranceId>:*`). */
export function isBlockedByLawOfSequence(state: Readonly<GameState>, utteranceId: string): boolean {
  return hasActiveStatusPrefixAcrossEntities(state, `${DND35E_TRUENAME_KEY.UtteranceStatusPrefix}${utteranceId}:`);
}

/** Computes Lexicon Truespeak DC + Law of Resistance (`+2/success today`) + personal truename modifiers. */
export function computeTruespeakDc(
  state: Readonly<GameState>,
  casterId: EntityId,
  utterance: DnD35TruenameUtteranceDefinition,
  options?: {
    readonly targetId?: EntityId | undefined;
    readonly targetItemEntityId?: EntityId | undefined;
    readonly usePersonalTruename?: boolean | undefined;
  }
): { readonly dc: number; readonly personalCheckBonus: number; readonly priorSuccessesToday: number } {
  const casterDnd = getDnD35EntityData(state, casterId);
  const prior = casterDnd.lawOfResistanceCountByUtteranceId?.[utterance.id] ?? 0;
  let baseDc = EVOLVING_MIND_BASE_DC;

  if (utterance.lexicon === 'evolving_mind') {
    const tid = options?.targetId ?? casterId;
    const targetDnd = getDnD35EntityData(state, tid);
    const fighter = getComponent(state, tid, ComponentType.Fighter) as FighterComponent | undefined;
    const hd = aggregateProgressionChassis(targetDnd.tracks, 0, targetDnd.levelAdjustment ?? 0).totalHD;
    const crOrHd = Math.max(1, targetDnd.cr ?? (hd > 0 ? hd : (fighter?.level ?? 1)));
    baseDc = EVOLVING_MIND_BASE_DC + 2 * crOrHd;
  } else if (utterance.lexicon === 'crafted_tool') {
    const itemId = options?.targetItemEntityId;
    const itemComp =
      itemId !== undefined ? (getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined) : undefined;
    const itemDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
    const itemCl = itemDef?.casterLevel ?? 0;
    baseDc = itemCl > 0 ? EVOLVING_MIND_BASE_DC + 2 * itemCl : CRAFTED_TOOL_MUNDANE_DC;
  } else {
    baseDc = PERFECTED_MAP_BASE_DC + PERFECTED_MAP_LEVEL_MULT * utterance.level;
  }

  const usePersonal = options?.usePersonalTruename === true;
  const knownPersonal =
    options?.targetId === undefined ||
    options.targetId === casterId ||
    (casterDnd.knownPersonalTruenameEntityIds ?? []).includes(options.targetId);
  const personalDcDelta = usePersonal ? PERSONAL_TRUENAME_DC_MOD : 0;
  const personalCheckBonus = usePersonal && knownPersonal ? PERSONAL_TRUENAME_CHECK_BONUS : 0;

  return {
    dc: baseDc + prior * LAW_OF_RESISTANCE_STEP_DC + personalDcDelta,
    personalCheckBonus,
    priorSuccessesToday: prior
  };
}

/** Recites an Utterance (normal or reversed), enforcing Silence, Law of Sequence, Truespeak roll, and Law of Resistance. */
export function reciteTruenameUtterance(
  state: GameState,
  actorId: EntityId,
  targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: {
    readonly utteranceId: string;
    readonly reversed?: boolean | undefined;
    readonly targetId?: EntityId | undefined;
    readonly targetItemEntityId?: EntityId | undefined;
    readonly usePersonalTruename?: boolean | undefined;
    readonly forcedTruespeakRoll?: number | undefined;
    readonly forcedSaveRoll?: number | undefined;
    readonly forcedSrRoll?: number | undefined;
  }
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly truespeakDc?: number | undefined;
  readonly truespeakTotal?: number | undefined;
} {
  const utteranceId = options?.utteranceId;
  const sys = getDnD35SystemContent(state.campaign);
  const utterance = utteranceId ? sys?.truenameUtterances?.[utteranceId] : undefined;
  if (!utterance || !utteranceId) return { state, success: false };

  if (isActorUnderSpatialSuppression(state, actorId, DND35E_FIELD_TAG.Silence, DND35E_COMPONENT_TAG.Verbal)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Silenced',
        logMessage: `${utterance.name}: Cannot recite utterances in silence.`
      }),
      success: false
    };
  }

  const dndData = getDnD35EntityData(state, actorId);
  const known = Object.values(dndData.knownTruenameUtterancesByClass ?? {}).flat();
  if (!known.includes(utteranceId)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Not Known',
        logMessage: `${utterance.name}: Utterance not known.`
      }),
      success: false
    };
  }
  if (isBlockedByLawOfSequence(state, utteranceId)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Law of Sequence',
        logMessage: `${utterance.name}: Active instance already in effect (${DND35E_TRUENAME_KEY.LawOfSequenceBlockReason}).`
      }),
      success: false
    };
  }

  let runningState = state;
  if (dndData.actionBudget) {
    const cost = consumeActionCostFromBudget(dndData.actionBudget, utterance.speakingTime);
    if (!cost.allowed) {
      return {
        state: reportActorActionBlocked(runningState, actorId, {
          headText: 'No Action',
          logMessage: cost.reason ?? 'No action remaining.'
        }),
        success: false
      };
    }
    runningState = setDnD35EntityData(runningState, actorId, { ...dndData, actionBudget: cost.budget });
  }

  const dcInfo = computeTruespeakDc(runningState, actorId, utterance, {
    targetId: options?.targetId,
    targetItemEntityId: options?.targetItemEntityId,
    usePersonalTruename: options?.usePersonalTruename
  });
  const intMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.int) ?? 10);
  const truespeakSnap = sys
    ? resolveActorSkillsSnapshot({
        skillRanks: dndData.skillRanks,
        effectiveAbilityModifiers: { str: 0, dex: 0, con: 0, int: intMod, wis: 0, cha: 0 },
        statModifiers: dndData.statModifiers,
        conditions: dndData.conditions,
        skillRegistry: sys.skills
      })[DND35E_TRUENAME_KEY.SkillTruespeak]
    : undefined;
  const checkMod =
    (truespeakSnap?.totalModifier ?? (dndData.skillRanks[DND35E_TRUENAME_KEY.SkillTruespeak] ?? 0) + intMod) +
    dcInfo.personalCheckBonus;
  const roll = rollD20(DND35E_STAT_TARGET.SkillCheck, checkMod, options?.forcedTruespeakRoll);

  if (roll.total < dcInfo.dc) {
    runningState = addMessage(
      runningState,
      `${utterance.name} Truespeak check failed (${roll.total} vs DC ${dcInfo.dc}).`,
      MessageLogCategory.CombatMiss
    );
    return { state: runningState, success: false, truespeakDc: dcInfo.dc, truespeakTotal: roll.total };
  }

  // Law of Resistance: increment ONLY on successful recitation (shared across normal + reversed).
  const latest = getDnD35EntityData(runningState, actorId);
  const prevRes = latest.lawOfResistanceCountByUtteranceId?.[utteranceId] ?? 0;
  runningState = setDnD35EntityData(runningState, actorId, {
    ...latest,
    lawOfResistanceCountByUtteranceId: {
      ...(latest.lawOfResistanceCountByUtteranceId ?? {}),
      [utteranceId]: prevRes + 1
    }
  });

  const useReversed = options?.reversed === true && utterance.hasReversedForm && utterance.reversedEffect !== undefined;
  const effectMode = useReversed ? utterance.reversedEffect! : utterance.normalEffect;
  const truenamerLevel = Math.max(1, resolveTruenamerLevel(dndData, sys));
  const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.cha) ?? 10);
  const actorPos = getComponent(runningState, actorId, ComponentType.Position) as PositionComponent | undefined;
  const resolvedPos =
    targetPos ?? (actorPos ? { x: actorPos.x, y: actorPos.y, z: actorPos.z ?? 0 } : { x: 0, y: 0, z: 0 });
  const dispatched = applyDeclarativeMagicEffects({
    state: runningState,
    casterId: actorId,
    effectId: utteranceId,
    displayName: `${utterance.name}${useReversed ? ' (Reversed)' : ''}`,
    level: utterance.level,
    classification: 'sp',
    duration: effectMode.duration,
    targetPos: resolvedPos,
    targetScope: effectMode.targetScope,
    areaRadiusFt: utterance.areaRadiusFt,
    saveType: effectMode.saveType,
    saveEffect: effectMode.saveEffect,
    saveDc: 10 + Math.floor(truenamerLevel / 2) + chaMod,
    casterLevel: truenamerLevel,
    casterAbilityMod: chaMod,
    allowsSpellResistance: effectMode.allowsSpellResistance,
    units: effectMode.spellEffectUnits,
    effectBundle: effectMode.effectBundle,
    sysContent: sys ?? undefined,
    statusIdOverride: `${DND35E_TRUENAME_KEY.UtteranceStatusPrefix}${utteranceId}:${actorId}`,
    sourcePathOverride: `${DND35E_TRUENAME_KEY.SourcePathPrefix}${utteranceId}`,
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(options?.forcedSrRoll !== undefined ? { forcedSrRoll: options.forcedSrRoll } : {})
  });
  return { state: dispatched.state, success: true, truespeakDc: dcInfo.dc, truespeakTotal: roll.total };
}
