/**
 * @file Tome of Magic Shadow Magic & Mysteries resolver (`Gap 29`, ToM RAW).
 * Dual MAD (Int >= 10 + level cast gate, Cha Save DC), Spell (1/day, ASF/AoO) -> SLA (2/day,
 * no ASF) -> Su (3/day, no SR/AoO/dispel) tier progression, duplicate-mystery daily use stacking
 * without inflating `floor(distinctPaths / 2)` bonus feats, and zero Magic Points.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { runValidatedAction } from '../../../systems/effects/action_transaction.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type PositionComponent, type ResourcePoolComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { DND35E_SHADOW_MAGIC_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { computeEffectiveSubsystemClassLevel } from '../progression/prestige_advancement.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35CharacterLevelRecord, DnD35EntityData, HitDieTrack } from '../types/dnd35e.types.ts';
import { type DnD35SystemContent, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type {
  DnD35ClassShadowMagicProfile,
  DnD35ShadowMysteryCastMode,
  DnD35ShadowMysteryCategory,
  DnD35ShadowMysteryDefinition
} from '../types/system/shadow_magic_system.types.ts';
import { applyDeclarativeMagicEffects, hasValidDeclarativeMagicTarget } from './alternate_magic_helpers.ts';
import { isEntityInAntimagicZone } from './antimagic_zone.ts';
import { collectEquippedArcaneSpellFailure, isCasterThreatenedInMelee } from './spell_cast_helpers.ts';
import { resolveCastPipeline } from './spellcasting.ts';

/** Self-contained polymorphic unit governing a Shadow Mystery category (*Tome of Magic* RAW). */
export interface ShadowMysteryCategoryUnit {
  readonly category: DnD35ShadowMysteryCategory;
  readonly countsForPathBonusFeats: boolean;
  readonly requiresCastAbilityGate: boolean;
  readonly requiresPriorLevelThreshold: boolean;
  readonly resolveModeAndUses: (
    shadowcasterLevel: number,
    profile?: DnD35ClassShadowMagicProfile
  ) => { readonly mode: DnD35ShadowMysteryCastMode; readonly usesPerCopy: number; readonly unlimited: boolean };
  readonly validateUnlock: (
    shadowcasterLevel: number,
    profile: DnD35ClassShadowMagicProfile
  ) => { readonly allowed: boolean; readonly reason?: string | undefined };
}

/** Exhaustive polymorphic registry of Shadow Mystery categories. */
export const SHADOW_MYSTERY_CATEGORY_UNITS: Readonly<Record<DnD35ShadowMysteryCategory, ShadowMysteryCategoryUnit>> = {
  fundamental: {
    category: 'fundamental',
    countsForPathBonusFeats: false,
    requiresCastAbilityGate: false,
    requiresPriorLevelThreshold: false,
    resolveModeAndUses: (level, profile) => {
      const unlimited = level >= (profile?.unlimitedFundamentalsMinLevel ?? 14);
      return {
        mode: 'su',
        usesPerCopy: unlimited ? 0 : (profile?.fundamentalUsesPerDayBeforeUnlimited ?? 3),
        unlimited
      };
    },
    validateUnlock: () => ({ allowed: true })
  },
  apprentice: {
    category: 'apprentice',
    countsForPathBonusFeats: true,
    requiresCastAbilityGate: true,
    requiresPriorLevelThreshold: true,
    resolveModeAndUses: (level, profile) => {
      if (level >= (profile?.masterUnlockLevel ?? 13)) {
        return { mode: 'su', usesPerCopy: profile?.usesPerDaySuMode ?? 3, unlimited: false };
      }
      if (level >= (profile?.initiateUnlockLevel ?? 7)) {
        return { mode: 'sla', usesPerCopy: profile?.usesPerDaySlaMode ?? 2, unlimited: false };
      }
      return { mode: 'spell', usesPerCopy: profile?.usesPerDaySpellMode ?? 1, unlimited: false };
    },
    validateUnlock: () => ({ allowed: true })
  },
  initiate: {
    category: 'initiate',
    countsForPathBonusFeats: true,
    requiresCastAbilityGate: true,
    requiresPriorLevelThreshold: true,
    resolveModeAndUses: (level, profile) => {
      if (level >= (profile?.masterUnlockLevel ?? 13)) {
        return { mode: 'sla', usesPerCopy: profile?.usesPerDaySlaMode ?? 2, unlimited: false };
      }
      return { mode: 'spell', usesPerCopy: profile?.usesPerDaySpellMode ?? 1, unlimited: false };
    },
    validateUnlock: (level, profile) =>
      level >= profile.initiateUnlockLevel
        ? { allowed: true }
        : { allowed: false, reason: `Initiate mysteries unlock at level ${profile.initiateUnlockLevel}.` }
  },
  master: {
    category: 'master',
    countsForPathBonusFeats: true,
    requiresCastAbilityGate: true,
    requiresPriorLevelThreshold: true,
    resolveModeAndUses: (_level, profile) => ({
      mode: 'spell',
      usesPerCopy: profile?.usesPerDaySpellMode ?? 1,
      unlimited: false
    }),
    validateUnlock: (level, profile) =>
      level >= profile.masterUnlockLevel
        ? { allowed: true }
        : { allowed: false, reason: `Master mysteries unlock at level ${profile.masterUnlockLevel}.` }
  }
};

/** Resolves total class level across classes with `shadowMagicProfile` (including prestige advancement) and returns its profile. */
export function resolveShadowcasterClassState(
  dndData: {
    readonly tracks: ReadonlyArray<Pick<HitDieTrack, 'trackId' | 'levels'>>;
    readonly levelHistory?: ReadonlyArray<DnD35CharacterLevelRecord> | undefined;
  },
  sysContent: DnD35SystemContent | null | undefined
): {
  readonly shadowcasterLevel: number;
  readonly classId: string | undefined;
  readonly profile: DnD35ClassShadowMagicProfile | undefined;
} {
  let level = 0;
  let classId: string | undefined;
  let profile: DnD35ClassShadowMagicProfile | undefined;
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent?.classes?.[track.trackId];
    if (cls?.shadowMagicProfile && sysContent?.classes) {
      level += computeEffectiveSubsystemClassLevel(
        dndData.tracks,
        cls,
        sysContent.classes,
        dndData.levelHistory,
        'shadow_magic'
      );
      classId = cls.id;
      profile = cls.shadowMagicProfile;
    }
  }
  return { shadowcasterLevel: level, classId, profile };
}

/** Resolves ToM RAW manifestation mode (`spell` -> `sla` -> `su`) and daily uses per copy learned. */
export function resolveShadowMysteryModeAndUses(
  shadowcasterLevel: number,
  mystery: DnD35ShadowMysteryDefinition,
  profile?: DnD35ClassShadowMagicProfile
): { readonly mode: DnD35ShadowMysteryCastMode; readonly usesPerCopy: number; readonly unlimited: boolean } {
  return SHADOW_MYSTERY_CATEGORY_UNITS[mystery.category].resolveModeAndUses(shadowcasterLevel, profile);
}

/**
 * Counts unique non-fundamental paths known and returns bonus feats (`floor(distinctPaths / 2)`).
 * Learning the same mystery multiple times increases daily uses without inflating distinct path count.
 */
export function computeShadowcasterPathBonusFeats(
  dndData: Pick<DnD35EntityData, 'knownShadowMysteriesByClass'> & {
    readonly tracks: ReadonlyArray<Pick<HitDieTrack, 'trackId' | 'levels'>>;
  },
  sysContent: DnD35SystemContent | undefined
): { readonly distinctPaths: number; readonly bonusFeatsEarned: number } {
  const allKnown = Object.values(dndData.knownShadowMysteriesByClass ?? {}).flat();
  const paths = new Set<string>();
  for (const id of allKnown) {
    const m = sysContent?.shadowMysteries?.[id];
    if (m && SHADOW_MYSTERY_CATEGORY_UNITS[m.category].countsForPathBonusFeats && m.pathId) paths.add(m.pathId);
  }
  const divisor = resolveShadowcasterClassState(dndData, sysContent).profile?.bonusFeatDivisorPaths ?? 2;
  return { distinctPaths: paths.size, bonusFeatsEarned: Math.floor(paths.size / divisor) };
}

/** Checks ToM RAW category unlock, previous mystery in path, and 2-lower-level category threshold. */
export function canLearnShadowMystery(
  dndData: Pick<DnD35EntityData, 'knownShadowMysteriesByClass'> & {
    readonly tracks: ReadonlyArray<Pick<HitDieTrack, 'trackId' | 'levels'>>;
  },
  sysContent: DnD35SystemContent | undefined,
  mysteryId: string
): { readonly allowed: boolean; readonly reason?: string | undefined } {
  const mystery = sysContent?.shadowMysteries?.[mysteryId];
  if (!mystery) return { allowed: false, reason: `Unknown shadow mystery "${mysteryId}".` };
  const sc = resolveShadowcasterClassState(dndData, sysContent);
  if (!sc.profile || sc.shadowcasterLevel <= 0) {
    return { allowed: false, reason: 'Requires Shadowcaster class levels.' };
  }
  const catUnit = SHADOW_MYSTERY_CATEGORY_UNITS[mystery.category];
  const unlock = catUnit.validateUnlock(sc.shadowcasterLevel, sc.profile);
  if (!unlock.allowed) return unlock;
  const knownIds = Object.values(dndData.knownShadowMysteriesByClass ?? {}).flat();
  if (mystery.prerequisiteMysteryId && !knownIds.includes(mystery.prerequisiteMysteryId)) {
    return { allowed: false, reason: `Requires prior path mystery "${mystery.prerequisiteMysteryId}".` };
  }
  if (catUnit.requiresPriorLevelThreshold && mystery.stepIndex > 0) {
    const prevLevelCount = knownIds.filter((id) => {
      const m = sysContent?.shadowMysteries?.[id];
      return m && m.category === mystery.category && m.level === mystery.level - 1;
    }).length;
    if (prevLevelCount < 2) {
      return { allowed: false, reason: `Requires 2 level-${mystery.level - 1} ${mystery.category} mysteries.` };
    }
  }
  return { allowed: true };
}

/** Computes total daily Shadow Magic resource pools (`shadow_mystery:<id>`) for ledger hydration. */
export function buildShadowMysteryPoolDefinitions(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | undefined
): Readonly<Record<string, { readonly max: number; readonly resetOnRest: boolean }>> {
  const sc = resolveShadowcasterClassState(dndData, sysContent);
  if (sc.shadowcasterLevel <= 0) return {};
  const countsById: Record<string, number> = {};
  for (const id of Object.values(dndData.knownShadowMysteriesByClass ?? {}).flat()) {
    countsById[id] = (countsById[id] ?? 0) + 1;
  }
  const pools: Record<string, { readonly max: number; readonly resetOnRest: boolean }> = {};
  for (const [id, copyCount] of Object.entries(countsById)) {
    const mystery = sysContent?.shadowMysteries?.[id];
    if (!mystery) continue;
    const modeInfo = resolveShadowMysteryModeAndUses(sc.shadowcasterLevel, mystery, sc.profile);
    if (modeInfo.unlimited) continue;
    pools[`${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}${id}`] = {
      max: modeInfo.usesPerCopy * copyCount,
      resetOnRest: true
    };
  }
  return pools;
}

/** Casts a known Shadowcaster Fundamental or Mystery following ToM RAW (dual MAD Int/Cha, Spell->SLA->Su). */
export function castShadowMystery(
  state: GameState,
  actorId: EntityId,
  targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options?: {
    readonly mysteryId: string;
    readonly forcedSaveRoll?: number | undefined;
    readonly forcedSrRoll?: number | undefined;
  }
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly castMode?: DnD35ShadowMysteryCastMode | undefined;
} {
  const mysteryId = options?.mysteryId;
  const sys = getDnD35SystemContent(state.campaign);
  const mystery = mysteryId ? sys?.shadowMysteries?.[mysteryId] : undefined;
  if (!mystery || !mysteryId) return { state, success: false };

  const catUnit = SHADOW_MYSTERY_CATEGORY_UNITS[mystery.category];
  let castModeOut: DnD35ShadowMysteryCastMode | undefined;
  let inFictionSucceeded = true;

  const tx = runValidatedAction({
    state,
    validate: (cleanState) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      const allKnown = Object.values(dndData.knownShadowMysteriesByClass ?? {}).flat();
      if (!allKnown.includes(mysteryId)) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Not Known',
            logMessage: `${mystery.name}: Mystery not known.`
          })
        };
      }
      const sc = resolveShadowcasterClassState(dndData, sys);
      const intAb = sc.profile?.castAbilityGate ?? 'int';
      const chaAb = sc.profile?.saveDcAbility ?? 'cha';
      const intScore = computeEffectiveAbilityScore(dndData.abilityScores[intAb]) ?? 0;
      const modeInfo = resolveShadowMysteryModeAndUses(sc.shadowcasterLevel, mystery, sc.profile);
      castModeOut = modeInfo.mode;
      const classification: 'spell' | 'sp' | 'su' =
        modeInfo.mode === 'spell' ? 'spell' : modeInfo.mode === 'sla' ? 'sp' : 'su';
      if (getCapabilityUnit(classification).isSuppressedInAntimagic(isEntityInAntimagicZone(cleanState, actorId))) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Antimagic',
            logMessage: `${mystery.name}: Suppressed by an Antimagic Field.`
          })
        };
      }
      if (catUnit.requiresCastAbilityGate && intScore < 10 + mystery.level) {
        castModeOut = 'spell';
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'Low Int',
            logMessage: `${mystery.name}: Requires ${intAb.toUpperCase()} ${10 + mystery.level} to cast.`
          })
        };
      }
      const poolId = `${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}${mysteryId}`;
      const poolComp = getComponent(cleanState, actorId, ComponentType.ResourcePool) as
        ResourcePoolComponent | undefined;
      if (!modeInfo.unlimited && (poolComp?.pools[poolId]?.current ?? 0) < 1) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: '0 Uses',
            logMessage: `${mystery.name}: No daily uses remaining.`
          })
        };
      }
      if (dndData.actionBudget) {
        const res = consumeActionCostFromBudget(dndData.actionBudget, mystery.castingTime);
        if (!res.allowed) {
          return {
            ok: false,
            state: reportActorActionBlocked(cleanState, actorId, {
              headText: 'No Action',
              logMessage: res.reason ?? 'No action remaining.'
            })
          };
        }
      }
      const actorPos = getComponent(cleanState, actorId, ComponentType.Position) as PositionComponent | undefined;
      const resolvedPos =
        targetPos ?? (actorPos ? { x: actorPos.x, y: actorPos.y, z: actorPos.z ?? 0 } : { x: 0, y: 0, z: 0 });
      if (
        !hasValidDeclarativeMagicTarget({
          state: cleanState,
          casterId: actorId,
          targetScope: mystery.targetScope,
          targetPos: resolvedPos,
          areaRadiusFt: mystery.areaRadiusFt,
          units: mystery.spellEffectUnits
        })
      ) {
        return {
          ok: false,
          state: reportActorActionBlocked(cleanState, actorId, {
            headText: 'No Target',
            logMessage: `${mystery.name}: No valid target at destination.`
          })
        };
      }
      return { ok: true, plan: { sc, intScore, chaAb, modeInfo, classification, poolId, resolvedPos, actorPos } };
    },
    execute: (cleanState, plan) => {
      const dndData = getDnD35EntityData(cleanState, actorId);
      const concBonus = resolveTypedModifiers(
        (dndData.statModifiers ?? []).filter(
          (m) => m.targetStat === DND35E_STAT_TARGET.SkillConcentration || m.targetStat === DND35E_STAT_TARGET.SkillAll
        )
      );
      const concMod =
        (dndData.skillRanks['concentration'] ?? 0) +
        computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con) ?? 10) +
        concBonus;
      const { classification } = plan;
      const pipe = resolveCastPipeline({
        classification,
        spellLevel: mystery.level,
        casterLevel: Math.max(1, plan.sc.shadowcasterLevel),
        keyAbilityScore: plan.intScore,
        concentrationModifier: concMod,
        inAntimagicField: false,
        hasVerbalComponent: false,
        hasSomaticComponent: plan.modeInfo.mode === 'spell',
        arcaneSpellFailurePercent:
          plan.modeInfo.mode === 'spell' ? collectEquippedArcaneSpellFailure(cleanState, actorId) : 0,
        castDefensively:
          plan.modeInfo.mode === 'spell' && plan.actorPos
            ? isCasterThreatenedInMelee(cleanState, actorId, plan.actorPos)
            : false
      });
      if (!pipe.succeeded) {
        // Zone 2 (ToM p. 111): in-fiction ASF / Concentration fizzle spends action & daily use.
        inFictionSucceeded = false;
        return {
          state: addMessage(
            cleanState,
            `${mystery.name} (${plan.modeInfo.mode.toUpperCase()}) failed (${pipe.failureReason ?? 'interrupted'})!`,
            MessageLogCategory.CombatMiss
          ),
          success: true
        };
      }
      const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores[plan.chaAb]) ?? 10);
      const dispatched = applyDeclarativeMagicEffects({
        state: cleanState,
        casterId: actorId,
        effectId: mysteryId,
        displayName: mystery.name,
        level: mystery.level,
        classification,
        duration: mystery.duration,
        targetPos: plan.resolvedPos,
        targetScope: mystery.targetScope,
        areaRadiusFt: mystery.areaRadiusFt,
        saveType: mystery.saveType,
        saveEffect: mystery.saveEffect,
        saveDc: 10 + mystery.level + chaMod,
        casterLevel: Math.max(1, plan.sc.shadowcasterLevel),
        casterAbilityMod: chaMod,
        allowsSpellResistance: plan.modeInfo.mode !== 'su' && mystery.allowsSpellResistance,
        units: mystery.spellEffectUnits,
        effectBundle: mystery.effectBundle,
        sysContent: sys ?? undefined,
        sourcePathOverride: `${DND35E_SHADOW_MAGIC_KEY.SourcePathPrefix}${mysteryId}`,
        ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
        ...(options?.forcedSrRoll !== undefined ? { forcedSrRoll: options.forcedSrRoll } : {})
      });
      return { state: dispatched.state, success: !dispatched.noValidTarget };
    },
    commit: (executedState, plan) => {
      let committed = executedState;
      const latest = getDnD35EntityData(committed, actorId);
      if (latest.actionBudget) {
        const res = consumeActionCostFromBudget(latest.actionBudget, mystery.castingTime);
        if (res.allowed && res.budget) {
          committed = setDnD35EntityData(committed, actorId, { ...latest, actionBudget: res.budget });
        }
      }
      if (!plan.modeInfo.unlimited) {
        committed = consumeResourcePool(committed, actorId, plan.poolId, 1).state;
      }
      return committed;
    }
  });

  return {
    state: tx.state,
    success: tx.success && inFictionSucceeded,
    ...(castModeOut !== undefined ? { castMode: castModeOut } : {})
  };
}
