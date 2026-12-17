/**
 * @file Tome of Magic Shadow Magic & Mysteries resolver (`Gap 29`, ToM RAW).
 * Dual MAD (Int >= 10 + level cast gate, Cha Save DC), Spell (1/day, ASF/AoO) -> SLA (2/day,
 * no ASF) -> Su (3/day, no SR/AoO/dispel) tier progression, duplicate-mystery daily use stacking
 * without inflating `floor(distinctPaths / 2)` bonus feats, and zero Magic Points.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type PositionComponent, type ResourcePoolComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { DND35E_SHADOW_MAGIC_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData, HitDieTrack } from '../types/dnd35e.types.ts';
import { type DnD35SystemContent, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type {
  DnD35ClassShadowMagicProfile,
  DnD35ShadowMysteryCastMode,
  DnD35ShadowMysteryDefinition
} from '../types/system/shadow_magic_system.types.ts';
import { applyDeclarativeMagicEffects } from './alternate_magic_helpers.ts';
import { collectEquippedArcaneSpellFailure, isCasterThreatenedInMelee } from './spell_cast_helpers.ts';
import { resolveCastPipeline } from './spellcasting.ts';

/** Resolves total class level across classes with `shadowMagicProfile` and returns its profile. */
export function resolveShadowcasterClassState(
  dndData: { readonly tracks: ReadonlyArray<Pick<HitDieTrack, 'trackId' | 'levels'>> },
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
    if (cls?.shadowMagicProfile) {
      level += track.levels;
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
  const initLvl = profile?.initiateUnlockLevel ?? 7;
  const masterLvl = profile?.masterUnlockLevel ?? 13;
  const unlimFundLvl = profile?.unlimitedFundamentalsMinLevel ?? 14;

  if (mystery.category === 'fundamental') {
    const unlimited = shadowcasterLevel >= unlimFundLvl;
    return { mode: 'su', usesPerCopy: unlimited ? 0 : (profile?.fundamentalUsesPerDayBeforeUnlimited ?? 3), unlimited };
  }
  if (mystery.category === 'apprentice') {
    if (shadowcasterLevel >= masterLvl)
      return { mode: 'su', usesPerCopy: profile?.usesPerDaySuMode ?? 3, unlimited: false };
    if (shadowcasterLevel >= initLvl)
      return { mode: 'sla', usesPerCopy: profile?.usesPerDaySlaMode ?? 2, unlimited: false };
    return { mode: 'spell', usesPerCopy: profile?.usesPerDaySpellMode ?? 1, unlimited: false };
  }
  if (mystery.category === 'initiate') {
    if (shadowcasterLevel >= masterLvl)
      return { mode: 'sla', usesPerCopy: profile?.usesPerDaySlaMode ?? 2, unlimited: false };
    return { mode: 'spell', usesPerCopy: profile?.usesPerDaySpellMode ?? 1, unlimited: false };
  }
  return { mode: 'spell', usesPerCopy: profile?.usesPerDaySpellMode ?? 1, unlimited: false };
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
    if (m && m.category !== 'fundamental' && m.pathId) paths.add(m.pathId);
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
  if (mystery.category === 'initiate' && sc.shadowcasterLevel < sc.profile.initiateUnlockLevel) {
    return { allowed: false, reason: `Initiate mysteries unlock at level ${sc.profile.initiateUnlockLevel}.` };
  }
  if (mystery.category === 'master' && sc.shadowcasterLevel < sc.profile.masterUnlockLevel) {
    return { allowed: false, reason: `Master mysteries unlock at level ${sc.profile.masterUnlockLevel}.` };
  }
  const knownIds = Object.values(dndData.knownShadowMysteriesByClass ?? {}).flat();
  if (mystery.prerequisiteMysteryId && !knownIds.includes(mystery.prerequisiteMysteryId)) {
    return { allowed: false, reason: `Requires prior path mystery "${mystery.prerequisiteMysteryId}".` };
  }
  if (mystery.category !== 'fundamental' && mystery.stepIndex > 0) {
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

  const dndData = getDnD35EntityData(state, actorId);
  const allKnown = Object.values(dndData.knownShadowMysteriesByClass ?? {}).flat();
  if (!allKnown.includes(mysteryId)) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Not Known',
        logMessage: `${mystery.name}: Mystery not known.`
      }),
      success: false
    };
  }
  const sc = resolveShadowcasterClassState(dndData, sys);
  const intAb = sc.profile?.castAbilityGate ?? 'int';
  const chaAb = sc.profile?.saveDcAbility ?? 'cha';
  const intScore = computeEffectiveAbilityScore(dndData.abilityScores[intAb]) ?? 0;
  if (mystery.category !== 'fundamental' && intScore < 10 + mystery.level) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Low Int',
        logMessage: `${mystery.name}: Requires ${intAb.toUpperCase()} ${10 + mystery.level} to cast.`
      }),
      success: false,
      castMode: 'spell'
    };
  }

  const modeInfo = resolveShadowMysteryModeAndUses(sc.shadowcasterLevel, mystery, sc.profile);
  const poolId = `${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}${mysteryId}`;
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  if (!modeInfo.unlimited && (poolComp?.pools[poolId]?.current ?? 0) < 1) {
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: '0 Uses',
        logMessage: `${mystery.name}: No daily uses remaining.`
      }),
      success: false,
      castMode: modeInfo.mode
    };
  }

  let runningState = state;
  if (dndData.actionBudget) {
    const res = consumeActionCostFromBudget(dndData.actionBudget, mystery.castingTime);
    if (!res.allowed) {
      return {
        state: reportActorActionBlocked(runningState, actorId, {
          headText: 'No Action',
          logMessage: res.reason ?? 'No action remaining.'
        }),
        success: false,
        castMode: modeInfo.mode
      };
    }
    runningState = setDnD35EntityData(runningState, actorId, { ...dndData, actionBudget: res.budget });
  }
  if (!modeInfo.unlimited) {
    runningState = consumeResourcePool(runningState, actorId, poolId, 1).state;
  }

  const actorPos = getComponent(runningState, actorId, ComponentType.Position) as PositionComponent | undefined;
  const resolvedPos =
    targetPos ?? (actorPos ? { x: actorPos.x, y: actorPos.y, z: actorPos.z ?? 0 } : { x: 0, y: 0, z: 0 });
  const concBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter(
      (m) => m.targetStat === DND35E_STAT_TARGET.SkillConcentration || m.targetStat === DND35E_STAT_TARGET.SkillAll
    )
  );
  const concMod =
    (dndData.skillRanks['concentration'] ?? 0) +
    computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con) ?? 10) +
    concBonus;
  const pipe = resolveCastPipeline({
    classification: modeInfo.mode === 'spell' ? 'spell' : modeInfo.mode === 'sla' ? 'sp' : 'su',
    spellLevel: mystery.level,
    casterLevel: Math.max(1, sc.shadowcasterLevel),
    keyAbilityScore: intScore,
    concentrationModifier: concMod,
    hasVerbalComponent: false,
    hasSomaticComponent: modeInfo.mode === 'spell',
    arcaneSpellFailurePercent: modeInfo.mode === 'spell' ? collectEquippedArcaneSpellFailure(runningState, actorId) : 0,
    castDefensively:
      modeInfo.mode === 'spell' && actorPos ? isCasterThreatenedInMelee(runningState, actorId, actorPos) : false
  });
  if (!pipe.succeeded) {
    runningState = addMessage(
      runningState,
      `${mystery.name} (${modeInfo.mode.toUpperCase()}) failed (${pipe.failureReason ?? 'interrupted'})!`,
      MessageLogCategory.CombatMiss
    );
    return { state: runningState, success: false, castMode: modeInfo.mode };
  }

  const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores[chaAb]) ?? 10);
  const dispatched = applyDeclarativeMagicEffects({
    state: runningState,
    casterId: actorId,
    effectId: mysteryId,
    displayName: mystery.name,
    level: mystery.level,
    classification: modeInfo.mode === 'spell' ? 'spell' : modeInfo.mode === 'sla' ? 'sp' : 'su',
    duration: mystery.duration,
    targetPos: resolvedPos,
    targetScope: mystery.targetScope,
    areaRadiusFt: mystery.areaRadiusFt,
    saveType: mystery.saveType,
    saveEffect: mystery.saveEffect,
    saveDc: 10 + mystery.level + chaMod,
    casterLevel: Math.max(1, sc.shadowcasterLevel),
    casterAbilityMod: chaMod,
    allowsSpellResistance: modeInfo.mode !== 'su' && mystery.allowsSpellResistance,
    units: mystery.spellEffectUnits,
    effectBundle: mystery.effectBundle,
    sysContent: sys ?? undefined,
    sourcePathOverride: `${DND35E_SHADOW_MAGIC_KEY.SourcePathPrefix}${mysteryId}`,
    ...(options?.forcedSaveRoll !== undefined ? { forcedSaveRoll: options.forcedSaveRoll } : {}),
    ...(options?.forcedSrRoll !== undefined ? { forcedSrRoll: options.forcedSrRoll } : {})
  });
  return { state: dispatched.state, success: true, castMode: modeInfo.mode };
}
