/**
 * @file Tome of Magic Truename Magic & Utterance Recitation resolver (`Gap 30`).
 * Implements Lexicon DCs (Evolving Mind `15 + 2*CR/HD`, Crafted Tool `15 + 2*CL` or `25`,
 * Perfected Map `25 + 5*level`), personal truename `+2 DC` / `+4 check bonus`, Law of Resistance
 * (`+2 DC` per prior *successful* use today across normal & reversed, reset on 8h rest),
 * cross-entity Law of Sequence (`truename:utterance:<id>`), and vocal-only silence gate (no ASF).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import {
  DND35E_COMPONENT_TAG,
  DND35E_FIELD_TAG,
  DND35E_RULE_KEY,
  DND35E_STAT_TARGET,
  DND35E_TAG_PREFIX,
  DND35E_TRUENAME_KEY
} from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { computeEffectiveSubsystemClassLevel } from '../progression/prestige_advancement.ts';
import { resolveActorSkillsSnapshot } from '../skills/skill_synergies.ts';
import { measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemDefinition, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type {
  DnD35TruenameLexicon,
  DnD35TruenameUtteranceDefinition
} from '../types/system/truename_magic_system.types.ts';
import {
  applyDeclarativeMagicEffects,
  hasActiveStatusPrefixAcrossEntities,
  hasValidDeclarativeMagicTarget,
  isActorUnderSpatialSuppression
} from './alternate_magic_helpers.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';

const EVOLVING_MIND_BASE_DC = 15;
const CRAFTED_TOOL_MUNDANE_DC = 25;
const PERFECTED_MAP_BASE_DC = 25;
const PERFECTED_MAP_LEVEL_MULT = 5;
const LAW_OF_RESISTANCE_STEP_DC = 2;
const PERSONAL_TRUENAME_DC_MOD = 2;
const PERSONAL_TRUENAME_CHECK_BONUS = 4;
const SPEAK_UNTO_THE_MASSES_MAX_RANGE_FT = 30;
const SPEAK_UNTO_THE_MASSES_DC_PER_EXTRA_TARGET = 2;

/** Self-contained polymorphic unit computing base Truespeak DC for each Lexicon (*ToM* RAW). */
export interface TruenameLexiconUnit {
  readonly lexicon: DnD35TruenameLexicon;
  readonly computeBaseDc: (
    state: Readonly<GameState>,
    casterId: EntityId,
    utterance: DnD35TruenameUtteranceDefinition,
    options?: {
      readonly targetId?: EntityId | undefined;
      readonly targetItemEntityId?: EntityId | undefined;
    }
  ) => number;
}

/** Exhaustive polymorphic registry of Truename Lexicon DC units. */
export const TRUENAME_LEXICON_UNITS: Readonly<Record<DnD35TruenameLexicon, TruenameLexiconUnit>> = {
  evolving_mind: {
    lexicon: 'evolving_mind',
    computeBaseDc: (state, casterId, _utterance, options) => {
      const tid = options?.targetId ?? casterId;
      const targetDnd = getDnD35EntityData(state, tid);
      const fighter = getComponent(state, tid, ComponentType.Fighter) as FighterComponent | undefined;
      const hd = aggregateProgressionChassis(targetDnd.tracks, 0, targetDnd.levelAdjustment ?? 0).totalHD;
      const crOrHd = Math.max(1, targetDnd.cr ?? (hd > 0 ? hd : (fighter?.level ?? 1)));
      return EVOLVING_MIND_BASE_DC + 2 * crOrHd;
    }
  },
  crafted_tool: {
    lexicon: 'crafted_tool',
    computeBaseDc: (state, _casterId, _utterance, options) => {
      const itemId = options?.targetItemEntityId;
      const itemComp =
        itemId !== undefined
          ? (getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined)
          : undefined;
      const itemDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
      const itemCl = itemDef?.casterLevel ?? 0;
      return itemCl > 0 ? EVOLVING_MIND_BASE_DC + 2 * itemCl : CRAFTED_TOOL_MUNDANE_DC;
    }
  },
  perfected_map: {
    lexicon: 'perfected_map',
    computeBaseDc: (_state, _casterId, utterance) => PERFECTED_MAP_BASE_DC + PERFECTED_MAP_LEVEL_MULT * utterance.level
  }
};

/** Resolves total Truenamer class level across truenamer-profile tracks (including prestige advancement). */
export function resolveTruenamerLevel(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined
): number {
  if (!sysContent?.classes) return 0;
  let total = 0;
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const clsDef = sysContent.classes[track.trackId];
    if (clsDef?.truenamerProfile) {
      total += computeEffectiveSubsystemClassLevel(
        dndData.tracks,
        clsDef,
        sysContent.classes,
        dndData.levelHistory,
        'truenaming'
      );
    }
  }
  return total;
}

/** Checks Law of Sequence across ALL active entities (`truename:utterance:<utteranceId>:*`). */
export function isBlockedByLawOfSequence(state: Readonly<GameState>, utteranceId: string): boolean {
  return hasActiveStatusPrefixAcrossEntities(state, `${DND35E_TRUENAME_KEY.UtteranceStatusPrefix}${utteranceId}:`);
}

function actorHasTruenameRuleKey(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  ruleKey: string
): boolean {
  for (const track of dndData.tracks) {
    const cls = sysContent?.classes?.[track.trackId];
    if (!cls || track.levels <= 0) continue;
    for (const row of cls.progression) {
      if (row.level > track.levels) continue;
      for (const fid of row.features ?? []) {
        const detail = cls.featureDetails?.[fid];
        if (detail?.ruleOverrides?.some((r) => r.ruleKey === ruleKey && r.value === true)) {
          return true;
        }
      }
    }
  }
  return false;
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
  const baseDc = TRUENAME_LEXICON_UNITS[utterance.lexicon].computeBaseDc(state, casterId, utterance, options);

  const usePersonal = options?.usePersonalTruename === true;
  const isSelfTarget = options?.targetId === undefined || options.targetId === casterId;
  const hasKnownPersonalTruenameRule = actorHasTruenameRuleKey(
    casterDnd,
    getDnD35SystemContent(state.campaign),
    DND35E_RULE_KEY.KnownPersonalTruename
  );
  const knownPersonal = isSelfTarget
    ? hasKnownPersonalTruenameRule || (casterDnd.knownPersonalTruenameEntityIds ?? []).includes(casterId)
    : (casterDnd.knownPersonalTruenameEntityIds ?? []).includes(options.targetId!);
  const personalDcDelta = usePersonal ? PERSONAL_TRUENAME_DC_MOD : 0;
  const personalCheckBonus = usePersonal && knownPersonal ? PERSONAL_TRUENAME_CHECK_BONUS : 0;

  return {
    dc: baseDc + prior * LAW_OF_RESISTANCE_STEP_DC + personalDcDelta,
    personalCheckBonus,
    priorSuccessesToday: prior
  };
}

/** Extracts creature-type semantic tags (`type:*`) from an actor's `TagsComponent`, `creatureType`, and race definition. */
function getCreatureTypeTags(state: Readonly<GameState>, entityId: EntityId): ReadonlySet<string> {
  const rawTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const types = new Set<string>();
  for (const tag of rawTags) {
    if (tag.startsWith(DND35E_TAG_PREFIX.Type)) {
      types.add(tag);
    }
  }
  const dnd = getDnD35EntityData(state, entityId);
  const sys = getDnD35SystemContent(state.campaign);
  const raceType = dnd.creatureType ?? (dnd.raceId ? sys?.races?.[dnd.raceId]?.creatureType : undefined);
  if (raceType) {
    types.add(`${DND35E_TAG_PREFIX.Type}${raceType.toLowerCase()}`);
  }
  return types;
}

/** Filters `additionalTargetIds` eligible for *Speak unto the Masses* (same `type:*` within 30 ft of primary). */
function resolveSpeakUntoTheMassesTargets(
  state: Readonly<GameState>,
  casterId: EntityId,
  primaryTargetId: EntityId | undefined,
  additionalTargetIds: ReadonlyArray<EntityId> | undefined
): ReadonlyArray<EntityId> {
  if (!primaryTargetId || !additionalTargetIds || additionalTargetIds.length === 0) return [];
  const hasRule = actorHasTruenameRuleKey(
    getDnD35EntityData(state, casterId),
    getDnD35SystemContent(state.campaign),
    DND35E_RULE_KEY.SpeakUntoTheMasses
  );
  if (!hasRule) return [];

  const primaryPos = getComponent(state, primaryTargetId, ComponentType.Position) as PositionComponent | undefined;
  const primaryTypes = getCreatureTypeTags(state, primaryTargetId);
  if (!primaryPos || primaryTypes.size === 0) return [];

  const valid: EntityId[] = [];
  const seen = new Set<EntityId>([primaryTargetId]);
  for (const tid of additionalTargetIds) {
    if (seen.has(tid)) continue;
    seen.add(tid);
    const pos = getComponent(state, tid, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const distFt = measureDnD35Distance3DFt(primaryPos.x, primaryPos.y, primaryPos.z ?? 0, pos.x, pos.y, pos.z ?? 0);
    if (distFt > SPEAK_UNTO_THE_MASSES_MAX_RANGE_FT) continue;
    const targetTypes = getCreatureTypeTags(state, tid);
    let sharesType = false;
    for (const typeTag of targetTypes) {
      if (primaryTypes.has(typeTag)) {
        sharesType = true;
        break;
      }
    }
    if (sharesType) valid.push(tid);
  }
  return valid;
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
    readonly additionalTargetIds?: ReadonlyArray<EntityId> | undefined;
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

  let truespeakDcOut: number | undefined;
  let truespeakTotalOut: number | undefined;
  let recitationSucceeded = false;

  const tx = runValidatedAction({
    state,
    validate: (cleanState) => {
      if (getCapabilityUnit('sp').isSuppressedInAntimagic(isEntityInAntimagicZone(cleanState, actorId))) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Antimagic',
            logMessage: `${utterance.name}: Suppressed by an Antimagic Field.`
          })
        };
      }
      if (isActorUnderSpatialSuppression(cleanState, actorId, DND35E_FIELD_TAG.Silence, DND35E_COMPONENT_TAG.Verbal)) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Silenced',
            logMessage: `${utterance.name}: Cannot recite utterances in silence.`
          })
        };
      }
      const dndData = getDnD35EntityData(cleanState, actorId);
      const known = Object.values(dndData.knownTruenameUtterancesByClass ?? {}).flat();
      if (!known.includes(utteranceId)) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Not Known',
            logMessage: `${utterance.name}: Utterance not known.`
          })
        };
      }
      if (isBlockedByLawOfSequence(cleanState, utteranceId)) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Law of Sequence',
            logMessage: `${utterance.name}: Active instance already in effect (${DND35E_TRUENAME_KEY.LawOfSequenceBlockReason}).`
          })
        };
      }
      if (dndData.actionBudget) {
        const cost = consumeActionCostFromBudget(dndData.actionBudget, utterance.speakingTime);
        if (!cost.allowed) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, actorId, {
              headText: 'No Action',
              logMessage: cost.reason ?? 'No action remaining.'
            })
          };
        }
      }
      const useReversed =
        options?.reversed === true && utterance.hasReversedForm && utterance.reversedEffect !== undefined;
      const effectMode = useReversed ? utterance.reversedEffect! : utterance.normalEffect;
      const actorPos = getComponent(cleanState, actorId, ComponentType.Position) as PositionComponent | undefined;
      const resolvedPos =
        targetPos ?? (actorPos ? { x: actorPos.x, y: actorPos.y, z: actorPos.z ?? 0 } : { x: 0, y: 0, z: 0 });
      if (
        !hasValidDeclarativeMagicTarget({
          state: cleanState,
          casterId: actorId,
          targetScope: effectMode.targetScope,
          targetPos: resolvedPos,
          areaRadiusFt: utterance.areaRadiusFt,
          units: effectMode.spellEffectUnits
        })
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'No Target',
            logMessage: `${utterance.name}: No valid target at destination.`
          })
        };
      }
      return { ok: true, plan: { useReversed, effectMode, resolvedPos } };
    },
    execute: (cleanState, plan) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      const dcInfo = computeTruespeakDc(cleanState, actorId, utterance, {
        targetId: options?.targetId,
        targetItemEntityId: options?.targetItemEntityId,
        usePersonalTruename: options?.usePersonalTruename
      });
      const extraTargets = resolveSpeakUntoTheMassesTargets(
        cleanState,
        actorId,
        options?.targetId,
        options?.additionalTargetIds
      );
      const effectiveDc = dcInfo.dc + extraTargets.length * SPEAK_UNTO_THE_MASSES_DC_PER_EXTRA_TARGET;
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
      truespeakDcOut = effectiveDc;
      truespeakTotalOut = roll.total;

      if (roll.total < effectiveDc) {
        // Zone 2 (ToM p. 235): failed Truespeak spends the action but does NOT increment Law of Resistance.
        recitationSucceeded = false;
        return {
          state: addMessage(
            cleanState,
            `${utterance.name} Truespeak check failed (${roll.total} vs DC ${effectiveDc}).`,
            MessageLogCategory.CombatMiss
          ),
          success: true
        };
      }

      const truenamerLevel = Math.max(1, resolveTruenamerLevel(dndData, sys));
      const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.cha) ?? 10);
      const baseDispatch = {
        casterId: actorId,
        effectId: utteranceId,
        displayName: `${utterance.name}${plan.useReversed ? ' (Reversed)' : ''}`,
        level: utterance.level,
        classification: 'sp' as const,
        duration: plan.effectMode.duration,
        targetScope: plan.effectMode.targetScope,
        areaRadiusFt: utterance.areaRadiusFt,
        saveType: plan.effectMode.saveType,
        saveEffect: plan.effectMode.saveEffect,
        saveDc: 10 + Math.floor(truenamerLevel / 2) + chaMod,
        casterLevel: truenamerLevel,
        casterAbilityMod: chaMod,
        allowsSpellResistance: plan.effectMode.allowsSpellResistance,
        units: plan.effectMode.spellEffectUnits,
        effectBundle: plan.effectMode.effectBundle,
        sysContent: sys ?? undefined,
        statusIdOverride: `${DND35E_TRUENAME_KEY.UtteranceStatusPrefix}${utteranceId}:${actorId}`,
        sourcePathOverride: `${DND35E_TRUENAME_KEY.SourcePathPrefix}${utteranceId}`,
        ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
        ...(options?.forcedSrRoll !== undefined ? { forcedSrRoll: options.forcedSrRoll } : {})
      };
      const dispatched = applyDeclarativeMagicEffects({
        ...baseDispatch,
        state: cleanState,
        targetPos: plan.resolvedPos
      });
      let runningState = dispatched.state;
      let anyHit = !dispatched.noValidTarget;
      for (const extraId of extraTargets) {
        const extraPos = getComponent(runningState, extraId, ComponentType.Position) as PositionComponent | undefined;
        if (!extraPos) continue;
        const extraRes = applyDeclarativeMagicEffects({
          ...baseDispatch,
          state: runningState,
          targetPos: { x: extraPos.x, y: extraPos.y, z: extraPos.z ?? 0 }
        });
        runningState = extraRes.state;
        if (!extraRes.noValidTarget) anyHit = true;
      }
      recitationSucceeded = anyHit;
      return { state: runningState, success: anyHit };
    },
    commit: (executedState) => {
      const latest = getDnD35EntityData(executedState, actorId);
      const nextBudget = latest.actionBudget
        ? consumeActionCostFromBudget(latest.actionBudget, utterance.speakingTime).budget
        : undefined;
      // Law of Resistance increments ONLY on successful recitation (shared across normal + reversed).
      const prevRes = latest.lawOfResistanceCountByUtteranceId?.[utteranceId] ?? 0;
      return setDnD35EntityData(executedState, actorId, {
        ...latest,
        ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {}),
        ...(recitationSucceeded
          ? {
              lawOfResistanceCountByUtteranceId: {
                ...(latest.lawOfResistanceCountByUtteranceId ?? {}),
                [utteranceId]: prevRes + 1
              }
            }
          : {})
      });
    }
  });

  return {
    state: tx.state,
    success: tx.success && recitationSucceeded,
    ...(truespeakDcOut !== undefined ? { truespeakDc: truespeakDcOut } : {}),
    ...(truespeakTotalOut !== undefined ? { truespeakTotal: truespeakTotalOut } : {})
  };
}
