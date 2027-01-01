/**
 * @file Generalized Manifested Weapon Subsystem (`manifested_weapon.ts` — Gap 11).
 * Drives Soulknife Mind Blade (and future *Call Weaponry* / *Flame Blade* overlays) declaratively
 * via `manifestedWeaponProfile`, supporting materialization, form reshaping, *Two-Bladed Mind Blade*,
 * Psychic Strike charging & on-hit discharge, and scaling enhancement bonuses.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type RulesetDataComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import {
  DND35E_IMMUNITY_KEY,
  DND35E_INCARNUM_KEY,
  DND35E_RULE_KEY,
  DND35E_TAG_PREFIX
} from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import type { DnD35ActiveManifestedWeaponState, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import { resolveEffectiveStackedClassLevelFromTracks } from '../progression/effective_class_levels.ts';
import {
  type DnD35ManifestedWeaponProfile,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';

function readDndData(state: Readonly<GameState>, entityId: EntityId): DnD35EntityData | undefined {
  const comp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  return comp && comp.rulesetId === 'dnd35e' ? (comp.payload as unknown as DnD35EntityData) : undefined;
}

function writeDndData(state: GameState, entityId: EntityId, data: DnD35EntityData): GameState {
  return addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: data as unknown as Readonly<Record<string, unknown>>
  });
}

function lookupNumericAtLevel(matrix: Readonly<Record<string, number>>, lvl: number): number {
  let best = -1;
  let val = 0;
  for (const [k, v] of Object.entries(matrix)) {
    const n = Number(k);
    if (!Number.isNaN(n) && n <= lvl && n > best) {
      best = n;
      val = v;
    }
  }
  return val;
}

interface ResolvedManifestedWeaponCandidate {
  readonly profile: DnD35ManifestedWeaponProfile;
  readonly effectiveLevel: number;
}

/** Collects all available `DnD35ManifestedWeaponProfile` candidates across an actor's tracks and feats, computing stacked levels. */
function collectActorManifestedWeaponProfiles(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined
): ReadonlyArray<ResolvedManifestedWeaponCandidate> {
  if (!sysContent) return [];
  const suppressed = dndData.suppressedBundleIds ?? [];
  const selectedAcfs = dndData.selectedAcfs ?? [];
  const results: ResolvedManifestedWeaponCandidate[] = [];

  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes?.[track.trackId];
    if (!cls?.manifestedWeaponProfile) continue;
    const prof = cls.manifestedWeaponProfile;
    const poolLvl = prof.scalingPoolId ? (dndData.scalingPools?.[prof.scalingPoolId] ?? track.levels) : track.levels;
    const stackedByFeature = resolveEffectiveStackedClassLevelFromTracks(
      track.trackId,
      ['manifested_weapon', prof.id],
      dndData.tracks,
      sysContent.classes,
      selectedAcfs,
      suppressed
    );
    let groupedTrackLevels = track.levels;
    if (prof.stackingGroupId) {
      for (const otherTrack of dndData.tracks) {
        if (otherTrack.trackId === track.trackId || otherTrack.levels <= 0) continue;
        const otherProf = sysContent.classes?.[otherTrack.trackId]?.manifestedWeaponProfile;
        if (otherProf?.stackingGroupId === prof.stackingGroupId) {
          groupedTrackLevels += otherTrack.levels;
        }
      }
    }
    results.push({
      profile: prof,
      effectiveLevel: Math.max(track.levels, poolLvl, stackedByFeature, groupedTrackLevels)
    });
  }

  const extraForms: Array<{
    readonly targetStackingGroupId: string;
    readonly form: DnD35ManifestedWeaponProfile['forms'][number];
  }> = [];

  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressed.includes(rawFeat) || suppressed.includes(baseFeatId)) continue;
    const fDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[baseFeatId];
    if (!fDef) continue;
    const prof = fDef.manifestedWeaponProfile ?? fDef.effectBundle?.manifestedWeaponProfile;
    if (prof) {
      const totalHd = Math.max(
        1,
        dndData.tracks.reduce((s, t) => s + t.levels, 0)
      );
      results.push({ profile: prof, effectiveLevel: totalHd });
    }
    for (const extra of fDef.effectBundle?.additionalManifestedWeaponForms ?? []) {
      const { targetStackingGroupId, ...form } = extra;
      extraForms.push({ targetStackingGroupId, form });
    }
  }

  if (extraForms.length === 0) return results;

  return results.map((cand) => {
    const groupKey = cand.profile.stackingGroupId ?? cand.profile.id;
    const existingIds = new Set(cand.profile.forms.map((f) => f.formId));
    const added = extraForms
      .filter(
        (e) =>
          (e.targetStackingGroupId === groupKey || e.targetStackingGroupId === cand.profile.id) &&
          !existingIds.has(e.form.formId)
      )
      .map((e) => e.form);
    if (added.length === 0) return cand;
    return {
      ...cand,
      profile: {
        ...cand.profile,
        forms: [...cand.profile.forms, ...added]
      }
    };
  });
}

/** Resolves the active `DnD35ManifestedWeaponProfile` and effective class level from an actor's classes/feats. */
function resolveActorManifestedWeaponProfile(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  preferredFormOrProfileId?: string
): ResolvedManifestedWeaponCandidate | undefined {
  const candidates = collectActorManifestedWeaponProfiles(dndData, sysContent);
  if (candidates.length === 0) return undefined;

  if (preferredFormOrProfileId) {
    const byForm = candidates.find((c) => c.profile.forms.some((f) => f.formId === preferredFormOrProfileId));
    if (byForm) return byForm;
    const byProfile = candidates.find((c) => c.profile.id === preferredFormOrProfileId);
    if (byProfile) return byProfile;
  }

  if (dndData.manifestedWeapon?.profileId) {
    const byActiveProfile = candidates.find((c) => c.profile.id === dndData.manifestedWeapon?.profileId);
    if (byActiveProfile) return byActiveProfile;
  }

  return candidates[0];
}

function hasFreeDrawRule(dndData: DnD35EntityData, sysContent: DnD35SystemContent): boolean {
  const suppressed = dndData.suppressedBundleIds ?? [];
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes?.[track.trackId];
    if (!cls) continue;
    for (const fid of dndData.activeClassFeatures ?? []) {
      if (suppressed.includes(fid)) continue;
      const detail = cls.featureDetails?.[fid];
      if (
        detail?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.FreeDrawManifestedWeapon && r.value === true)
      ) {
        return true;
      }
    }
  }
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressed.includes(rawFeat) || suppressed.includes(baseFeatId)) continue;
    const fDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[baseFeatId];
    if (!fDef) continue;
    const rules = [...(fDef.ruleOverrides ?? []), ...(fDef.effectBundle?.ruleOverrides ?? [])];
    if (rules.some((r) => r.ruleKey === DND35E_RULE_KEY.FreeDrawManifestedWeapon && r.value === true)) return true;
  }
  return false;
}

function hasTwoBladedRule(dndData: DnD35EntityData, sysContent: DnD35SystemContent): boolean {
  const suppressed = dndData.suppressedBundleIds ?? [];
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressed.includes(rawFeat) || suppressed.includes(baseFeatId)) continue;
    const fDef = sysContent.feats?.[rawFeat] ?? sysContent.feats?.[baseFeatId];
    if (!fDef) continue;
    const rules = [...(fDef.ruleOverrides ?? []), ...(fDef.effectBundle?.ruleOverrides ?? [])];
    if (rules.some((r) => r.ruleKey === DND35E_RULE_KEY.TwoBladedMindBlade && r.value === true)) return true;
  }
  return false;
}

/**
 * Materializes or reshapes an actor's declarative manifested weapon (`dndData.manifestedWeapon`).
 */
export function materializeManifestedWeapon(
  state: GameState,
  entityId: EntityId,
  requestedFormId?: string,
  options?: { readonly consumeAction?: boolean | undefined }
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly weapon?: DnD35ActiveManifestedWeaponState | undefined;
} {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = readDndData(state, entityId);
  if (!dndData || !sysContent) return { state, success: false };

  const preferredId = requestedFormId ?? dndData.manifestedWeapon?.formId;
  const resolved = resolveActorManifestedWeaponProfile(dndData, sysContent, preferredId);
  if (!resolved) {
    return {
      state: addMessage(state, 'Actor has no manifested weapon capability.', MessageLogCategory.System),
      success: false
    };
  }
  const { profile, effectiveLevel } = resolved;
  const twoBladed = hasTwoBladedRule(dndData, sysContent);
  const targetFormId = preferredId ?? profile.defaultFormId;
  const chosenForm =
    profile.forms.find((f) => f.formId === targetFormId) ??
    profile.forms.find((f) => f.formId === profile.defaultFormId) ??
    profile.forms[0]!;
  const allowDual = twoBladed && chosenForm.allowsDualWieldRuleKey;

  let nextBudget = dndData.actionBudget;
  if (options?.consumeAction && nextBudget) {
    const effectiveCost = hasFreeDrawRule(dndData, sysContent) ? 'free' : profile.formActionCost;
    const costRes = consumeActionCostFromBudget(nextBudget, effectiveCost);
    if (!costRes.allowed) {
      return {
        state: addMessage(
          state,
          costRes.reason ?? 'Insufficient action to manifest weapon.',
          MessageLogCategory.System
        ),
        success: false
      };
    }
    nextBudget = costRes.budget;
  }

  const enhancementBonus = lookupNumericAtLevel(profile.enhancementByClassLevel, effectiveLevel);
  const psychicStrikeDice = lookupNumericAtLevel(profile.psychicStrikeDiceByClassLevel, effectiveLevel);
  const isMindBladeFamily = profile.id === 'mind_blade' || profile.stackingGroupId === 'mind_blade';
  const preservePsychicStrike =
    psychicStrikeDice > 0 &&
    dndData.manifestedWeapon?.profileId === profile.id &&
    dndData.manifestedWeapon?.psychicStrikeCharged === true;
  const nextWeapon: DnD35ActiveManifestedWeaponState = {
    profileId: profile.id,
    name: `${profile.name} (${chosenForm.name})`,
    formId: chosenForm.formId,
    damageDice: chosenForm.damageDice,
    damageType: chosenForm.damageType,
    critThreatMin: chosenForm.critThreatMin,
    critMultiplier: chosenForm.critMultiplier,
    enhancementBonus,
    weaponTags: Array.from(
      new Set([
        ...(isMindBladeFamily ? [DND35E_INCARNUM_KEY.MindBladeWeaponTag] : []),
        `weapon:${profile.id}`,
        `weapon:${chosenForm.formId}`
      ])
    ),
    dualWieldMode: allowDual,
    psychicStrikeCharged: preservePsychicStrike,
    psychicStrikeDice,
    ...(preservePsychicStrike && dndData.manifestedWeapon?.psychicStrikeAbilityDamageTarget !== undefined
      ? { psychicStrikeAbilityDamageTarget: dndData.manifestedWeapon.psychicStrikeAbilityDamageTarget }
      : {}),
    activeEnhancementIds:
      dndData.manifestedWeapon?.profileId === profile.id ? (dndData.manifestedWeapon?.activeEnhancementIds ?? []) : [],
    ...(chosenForm.attackMode !== undefined ? { attackMode: chosenForm.attackMode } : {}),
    ...(chosenForm.rangeIncrementFt !== undefined ? { rangeIncrementFt: chosenForm.rangeIncrementFt } : {}),
    ...(chosenForm.maxReachFt !== undefined ? { maxReachFt: chosenForm.maxReachFt } : {}),
    ...(chosenForm.damageAbilityOverride !== undefined
      ? { damageAbilityOverride: chosenForm.damageAbilityOverride }
      : {})
  };

  let nextState = writeDndData(state, entityId, {
    ...dndData,
    manifestedWeapon: nextWeapon,
    ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {})
  });
  nextState = addMessage(
    nextState,
    `Manifested ${nextWeapon.name}${enhancementBonus > 0 ? ` (+${enhancementBonus})` : ''}${allowDual ? ' [Twin Blades]' : ''}.`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true, weapon: nextWeapon };
}

/**
 * Charges the actor's active manifested weapon with Psychic Strike (`+Nd8` on next non-mindless hit).
 */
export function chargeManifestedWeaponPsychicStrike(
  state: GameState,
  entityId: EntityId
): { readonly state: GameState; readonly success: boolean } {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = readDndData(state, entityId);
  if (!dndData || !sysContent) return { state, success: false };
  const resolved = resolveActorManifestedWeaponProfile(dndData, sysContent);
  if (!resolved) return { state, success: false };
  const weapon = dndData.manifestedWeapon;
  if (!weapon) {
    return {
      state: addMessage(
        state,
        'Materialize a manifested weapon before charging Psychic Strike.',
        MessageLogCategory.System
      ),
      success: false
    };
  }
  const dice = Math.max(
    weapon.psychicStrikeDice,
    lookupNumericAtLevel(resolved.profile.psychicStrikeDiceByClassLevel, resolved.effectiveLevel)
  );
  if (dice <= 0) {
    return {
      state: addMessage(state, 'Psychic Strike is not yet unlocked at this level.', MessageLogCategory.System),
      success: false
    };
  }
  const updated: DnD35ActiveManifestedWeaponState = { ...weapon, psychicStrikeCharged: true, psychicStrikeDice: dice };
  const nextState = writeDndData(state, entityId, { ...dndData, manifestedWeapon: updated });
  return {
    state: addMessage(nextState, `${weapon.name} charged with Psychic Strike (+${dice}d8).`, MessageLogCategory.System),
    success: true
  };
}

/** Dismisses the currently materialized manifested weapon. */
export function dismissManifestedWeapon(state: GameState, entityId: EntityId): GameState {
  const dndData = readDndData(state, entityId);
  if (!dndData?.manifestedWeapon) return state;
  const { manifestedWeapon: _cleared, ...rest } = dndData;
  return writeDndData(state, entityId, rest);
}

/**
 * Configures *Knife to the Soul*: trades charged Psychic Strike dice for Int, Wis, or Cha ability damage on hit.
 */
export function armManifestedWeaponAbilityDamageTrade(
  state: GameState,
  entityId: EntityId,
  abilityTarget: 'int' | 'wis' | 'cha'
): { readonly state: GameState; readonly success: boolean } {
  const dndData = readDndData(state, entityId);
  const mw = dndData?.manifestedWeapon;
  if (!dndData || !mw) {
    return {
      state: addMessage(
        state,
        'Materialize a manifested weapon before using Knife to the Soul.',
        MessageLogCategory.System
      ),
      success: false
    };
  }
  const updated: DnD35ActiveManifestedWeaponState = {
    ...mw,
    psychicStrikeAbilityDamageTarget: abilityTarget
  };
  const nextState = writeDndData(state, entityId, { ...dndData, manifestedWeapon: updated });
  return {
    state: addMessage(
      nextState,
      `${mw.name} attuned to deal ${abilityTarget.toUpperCase()} damage with Psychic Strike.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Discharges an active Psychic Strike charge on a manifested-weapon hit against non-mindless targets.
 */
export function consumeManifestedWeaponPsychicStrikeOnHit(
  state: GameState,
  attackerId: EntityId,
  defenderTags: ReadonlyArray<string>
): {
  readonly state: GameState;
  readonly bonusDamage: number;
  readonly diceUsed: number;
  readonly abilityDamageTarget?: 'int' | 'wis' | 'cha' | undefined;
} {
  const dndData = readDndData(state, attackerId);
  const mw = dndData?.manifestedWeapon;
  if (!dndData || !mw || !mw.psychicStrikeCharged || mw.psychicStrikeDice <= 0) {
    return { state, bonusDamage: 0, diceUsed: 0 };
  }
  const isMindlessOrImmune = defenderTags.some(
    (t) =>
      t === `${DND35E_TAG_PREFIX.Immune}${DND35E_IMMUNITY_KEY.MindAffecting}` ||
      t === `${DND35E_TAG_PREFIX.Type}construct` ||
      t === `${DND35E_TAG_PREFIX.Type}undead` ||
      t === `${DND35E_TAG_PREFIX.Type}ooze` ||
      t === `${DND35E_TAG_PREFIX.Type}plant`
  );
  const { psychicStrikeAbilityDamageTarget: abilityTarget, ...restMw } = mw;
  const nextState = writeDndData(state, attackerId, {
    ...dndData,
    manifestedWeapon: { ...restMw, psychicStrikeCharged: false }
  });
  if (isMindlessOrImmune) {
    return { state: nextState, bonusDamage: 0, diceUsed: 0 };
  }
  if (abilityTarget !== undefined) {
    return { state: nextState, bonusDamage: 0, diceUsed: mw.psychicStrikeDice, abilityDamageTarget: abilityTarget };
  }
  const dmg = Math.max(0, evaluateDiceExpression(`${mw.psychicStrikeDice}d8`).total);
  return { state: nextState, bonusDamage: dmg, diceUsed: mw.psychicStrikeDice };
}

/**
 * Computes extra Essentia damage dice from active `manifested_weapon_essentia_dice` StatModifiers
 * (populated via `allocated_points` valueFormula, honoring timed `effectivePointOverrides`).
 */
export function resolveManifestedWeaponEssentiaBonusDice(
  statModifiers: ReadonlyArray<StatModifier>,
  attackerSelfTags: ReadonlyArray<string>
): number {
  return Math.max(
    0,
    resolveTypedModifiers(
      statModifiers.filter((m) => m.targetStat === 'manifested_weapon_essentia_dice'),
      { selfTags: attackerSelfTags }
    )
  );
}
