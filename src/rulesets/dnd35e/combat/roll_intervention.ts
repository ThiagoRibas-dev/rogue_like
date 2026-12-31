/**
 * @file Universal Declarative Roll-Intervention SPOC (`roll_intervention.ts`).
 * Single Point of Contact for:
 * 1. `armDeclaredRollBonusStatus` — arms a 1-use declared roll bonus status (e.g. *Servant of the Heavens*,
 *    *Good Fortune*, *Protected Destiny*) on self or an eligible ally.
 * 2. `consumeArmedDeclaredRollBonus` — resolves & consumes any matching armed roll bonus prior to a d20/damage roll.
 * 3. `tryExecuteDeclarativeRollReroll` — evaluates and executes any active declarative `roll_reroll` resource pool
 *    across saving throws, attack rolls, skill checks, ability checks, damage rolls, power damage, and ML/CL checks,
 *    with strict anti-recursion guarding, immediate/swift action enforcement, and `accept_second | take_higher | take_lower`
 *    resolution.
 */

import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { resolveReactionPolicyMode } from '../../../systems/combat/reaction_prompt.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { getActorInvariantTracks } from '../../../systems/invariant_track.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ActiveStatusDeclaredRollBonus,
  type ActiveStatusEffect,
  type EquipmentComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { resolveActiveStatusCapabilitySource } from '../capabilities/capability_status_source.ts';
import { isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { DND35E_MANEUVER_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { collectActorEffectBundles, parseParameterizedFeatId } from '../effect_bundle.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveActiveProgressionTier } from '../families/progression_tier_lookup.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { resolveDynamicModifierValues } from '../modifiers/dynamic_formulas.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveActorSkillsSnapshot } from '../skills.ts';
import { projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry } from '../srd_registry.ts';
import type { BonusType, SaveType, StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35ItemDefinition,
  type DnD35PoolActionDescriptor,
  type DnD35RollSubstitutionSpec,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { computeClassInitiatorLevel } from './initiator.ts';
import {
  collectMartialCounterReactorContext,
  commitMartialCounterState,
  isActorDeadOrIncapacitatedForCounter,
  matchesCounterWindow
} from './maneuver_counter_context.ts';
import { resolveEffectiveCounterFlatBonus } from './maneuver_counter_registry.ts';
import { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';
import { commitValidatedActionBudget, validateImmediateOrSwiftAction } from './reaction_orchestrator.ts';

/** Canonical D&D 3.5e roll categories eligible for declarative rerolls and armed declared bonuses. */
export type DnD35RollKind =
  | 'save'
  | 'attack'
  | 'skill'
  | 'ability_check'
  | 'damage'
  | 'power_damage'
  | 'manifester_level_check'
  | 'caster_level_check'
  | 'initiative'
  | 'healing';

/** Normalized outcome returned by a caller-supplied `rerollFn` callback. */
export interface RollRerollOutcome {
  readonly naturalRoll: number;
  readonly total: number;
  readonly succeeded?: boolean | undefined;
}

/** Input parameters for the universal `tryExecuteDeclarativeRollReroll` SPOC. */
export interface RollRerollRequest {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly rollKind: DnD35RollKind;
  readonly initialNaturalRoll: number;
  readonly initialTotal: number;
  readonly expectedAverage?: number | undefined;
  readonly succeeded?: boolean | undefined;
  readonly saveType?: SaveType | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly allowReroll?: boolean | undefined;
  readonly rollLabel?: string | undefined;
  readonly rerollFn: (bonusDelta: number) => RollRerollOutcome;
}

/** Outcome returned by `tryExecuteDeclarativeRollReroll`. */
export interface RollRerollResult {
  readonly state: GameState;
  readonly rerolled: boolean;
  readonly naturalRoll: number;
  readonly total: number;
  readonly succeeded: boolean;
  readonly rerolledByFeatureName?: string | undefined;
  readonly poolId?: string | undefined;
}

/** Result returned by `consumeArmedDeclaredRollBonus`. */
export interface ConsumedDeclaredRollBonusResult {
  readonly state: GameState;
  readonly bonusValue: number;
  readonly bonusType?: BonusType | undefined;
  readonly consumedCount: number;
  readonly sourceNames: ReadonlyArray<string>;
}

/** Request payload for generic pre-roll d20 substitution (`timing: 'before_roll'`). */
export interface PreRollSubstitutionRequest {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly rollKind: DnD35RollKind;
  readonly saveType?: SaveType | undefined;
  readonly skillId?: string | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly selfTags?: ReadonlyArray<string> | undefined;
}

/** Result returned by `tryConsumePreRollSubstitution`. */
export interface PreRollSubstitutionResult {
  readonly state: GameState;
  readonly substituted: boolean;
  readonly substitutedValue?: number | undefined;
  /** When `substituteSkillId` triggers, the complete `1d20 + skillMod` total replacing the entire roll. */
  readonly substitutedTotal?: number | undefined;
  readonly substitutedSkillId?: string | undefined;
  readonly suppressCriticalThreat?: boolean | undefined;
  readonly sourceName?: string | undefined;
  readonly specId?: string | undefined;
}

/** Request payload for generic post-roll floor substitution (`timing: 'after_roll_if_lower'`). */
export interface PostRollSubstitutionRequest extends PreRollSubstitutionRequest {
  readonly initialNaturalRoll: number;
}

/** Result returned by `tryApplyPostRollSubstitution`. */
export interface PostRollSubstitutionResult {
  readonly state: GameState;
  readonly substituted: boolean;
  readonly naturalRoll: number;
  readonly suppressCriticalThreat?: boolean | undefined;
  readonly sourceName?: string | undefined;
  readonly specId?: string | undefined;
}

interface RollSubstitutionCandidate {
  readonly spec: DnD35RollSubstitutionSpec;
  readonly sourceName: string;
}

function resolveRollSubOrigin(category: string): StatModifier['origin'] {
  if (category === 'su' || category === 'sp' || category === 'ex' || category === 'spell') {
    return category;
  }
  return undefined;
}

function collectActorRollSubstitutionCandidates(
  state: Readonly<GameState>,
  entityId: EntityId,
  sysContent: DnD35SystemContent | undefined
): ReadonlyArray<RollSubstitutionCandidate> {
  if (!sysContent) return [];
  const dndData = getDnD35EntityData(state, entityId);
  const inAntimagic = isEntityInAntimagicZone(state, entityId);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const results: RollSubstitutionCandidate[] = [];
  const seenIds = new Set<string>();

  const pushSpec = (spec: DnD35RollSubstitutionSpec, fallbackName: string): void => {
    if (seenIds.has(spec.id) || suppressedIds.includes(spec.id)) return;
    seenIds.add(spec.id);
    results.push({ spec, sourceName: spec.label ?? fallbackName });
  };

  for (const { bundle } of collectActorEffectBundles(dndData, sysContent)) {
    if (inAntimagic && isOriginSuppressedByAntimagic(resolveRollSubOrigin(bundle.category))) continue;
    for (const spec of bundle.rollSubstitutions ?? []) {
      pushSpec(spec, bundle.name || bundle.bundleId);
    }
  }

  for (const stanceDef of resolveActiveMartialStanceDefinitions(state, entityId, sysContent, inAntimagic)) {
    const subs = stanceDef.stanceProfile?.effectBundle?.rollSubstitutions;
    if (subs && subs.length > 0) {
      for (const spec of subs) {
        pushSpec(spec, stanceDef.name);
      }
    }
  }

  const equipComp = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equipComp) {
    const itemsReg = getDnD35ItemsRegistry(state.campaign);
    for (const slot of equipComp.slots) {
      if (slot.equippedItem === null) continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const rawDef = itemsReg[itemComp.itemId] as DnD35ItemDefinition | undefined;
      if (!rawDef) continue;
      const effDef = resolveEffectiveItemDefinition(rawDef, itemsReg, itemComp);
      const bundle = effDef.effectBundle;
      if (!bundle?.rollSubstitutions?.length) continue;
      if (inAntimagic && isOriginSuppressedByAntimagic(resolveRollSubOrigin(bundle.category))) continue;
      for (const spec of bundle.rollSubstitutions) {
        pushSpec(spec, effDef.name);
      }
    }
  }

  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (statusComp) {
    for (const eff of statusComp.activeEffects) {
      if (eff.duration <= 0 && eff.isPermanent !== true) continue;
      const capSrc = resolveActiveStatusCapabilitySource(eff.effectId, sysContent, { sourcePath: eff.sourcePath });
      if (!capSrc?.effectBundle?.rollSubstitutions?.length) continue;
      if (inAntimagic && isOriginSuppressedByAntimagic(capSrc.classification)) continue;
      for (const spec of capSrc.effectBundle.rollSubstitutions) {
        pushSpec(spec, capSrc.name);
      }
    }
  }

  return results;
}

function matchesRollSubstitutionSpec(
  spec: DnD35RollSubstitutionSpec,
  req: PreRollSubstitutionRequest,
  timing: 'before_roll' | 'after_roll_if_lower',
  getSelfTags: () => ReadonlyArray<string>
): boolean {
  if (spec.timing !== timing) return false;
  if (!spec.eligibleRollKinds.includes(req.rollKind)) return false;
  if (req.rollKind === 'save' && spec.saveTypes && spec.saveTypes.length > 0) {
    if (!req.saveType || !spec.saveTypes.includes(req.saveType)) return false;
  }
  if (req.rollKind === 'skill' && spec.skillIds && spec.skillIds.length > 0) {
    if (!req.skillId || !spec.skillIds.includes(req.skillId)) return false;
  }
  if (spec.effectTagsAny && spec.effectTagsAny.length > 0) {
    const rollTags = req.effectTags ?? [];
    if (!spec.effectTagsAny.some((t) => rollTags.includes(t))) return false;
  }
  if (spec.requiredSelfTagsAll && spec.requiredSelfTagsAll.length > 0) {
    const selfTags = getSelfTags();
    if (!spec.requiredSelfTagsAll.every((t) => selfTags.includes(t))) return false;
  }
  return true;
}

function canAffordRollSubstitutionCadence(
  state: Readonly<GameState>,
  entityId: EntityId,
  spec: DnD35RollSubstitutionSpec
): boolean {
  if (spec.cadence === 'unlimited') return true;
  if (spec.cadence === 'per_round') {
    const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const key = `${DND35E_MANEUVER_KEY.RollSubstitutionReactionPrefix}${spec.id}`;
    return canUseTriggeredReactionThisRound(doctrine, key, spec.usesPerRound);
  }
  if (!spec.poolId) return false;
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const entry = poolComp?.pools[spec.poolId];
  return entry?.unlimitedUses === true || (entry?.current ?? 0) >= spec.costPerUse;
}

function consumeRollSubstitutionCadence(
  state: GameState,
  entityId: EntityId,
  spec: DnD35RollSubstitutionSpec
): { readonly state: GameState; readonly consumed: boolean } {
  if (spec.cadence === 'unlimited') return { state, consumed: true };
  if (spec.cadence === 'per_round') {
    const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const key = `${DND35E_MANEUVER_KEY.RollSubstitutionReactionPrefix}${spec.id}`;
    if (!canUseTriggeredReactionThisRound(doctrine, key, spec.usesPerRound)) {
      return { state, consumed: false };
    }
    return {
      state: addComponent(state, entityId, incrementTriggeredReactionUse(doctrine, key)),
      consumed: true
    };
  }
  if (!spec.poolId) return { state, consumed: false };
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const entry = poolComp?.pools[spec.poolId];
  if (entry?.unlimitedUses === true) return { state, consumed: true };
  const res = consumeResourcePool(state, entityId, spec.poolId, spec.costPerUse);
  return { state: res.state, consumed: res.allowed };
}

/**
 * Universal SPOC for pre-roll d20 substitutions (`timing: 'before_roll'`).
 * Collects across all active effect bundles (stances, items, feats, class features, domains,
 * races, templates, statuses) and consumes the highest eligible substitution.
 */
export function tryConsumePreRollSubstitution(req: PreRollSubstitutionRequest): PreRollSubstitutionResult {
  const sysContent = getDnD35SystemContent(req.state.campaign) ?? undefined;
  const candidates = collectActorRollSubstitutionCandidates(req.state, req.entityId, sysContent);
  if (candidates.length === 0) return { state: req.state, substituted: false };

  let cachedSelfTags: ReadonlyArray<string> | undefined = req.selfTags;
  const getSelfTags = (): ReadonlyArray<string> => {
    if (cachedSelfTags === undefined) {
      cachedSelfTags = getActorSelfTagsLightweight(req.state, req.entityId, sysContent);
    }
    return cachedSelfTags;
  };

  const eligible = candidates
    .filter(
      (c) =>
        matchesRollSubstitutionSpec(c.spec, req, 'before_roll', getSelfTags) &&
        canAffordRollSubstitutionCadence(req.state, req.entityId, c.spec)
    )
    .sort((a, b) => (b.spec.substituteValue ?? 0) - (a.spec.substituteValue ?? 0));

  const chosen = eligible[0];
  if (!chosen) return { state: req.state, substituted: false };

  const consumed = consumeRollSubstitutionCadence(req.state, req.entityId, chosen.spec);
  if (!consumed.consumed) return { state: req.state, substituted: false };

  const actorName = resolveEntityDisplayName(consumed.state, req.entityId, `Actor #${req.entityId}`);
  if (chosen.spec.substituteSkillId !== undefined) {
    const dndData = getDnD35EntityData(consumed.state, req.entityId);
    const abModOf = (ab: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'): number => {
      const score = computeEffectiveAbilityScore(dndData.abilityScores[ab]);
      return score === null ? 0 : computeAbilityModifier(score);
    };
    const skillDef = sysContent?.skills?.[chosen.spec.substituteSkillId];
    const keyAb = skillDef?.keyAbility ?? 'int';
    const abMod = abModOf(keyAb);
    const snapshot = resolveActorSkillsSnapshot({
      skillRanks: dndData.skillRanks,
      effectiveAbilityModifiers: {
        str: abModOf('str'),
        dex: abModOf('dex'),
        con: abModOf('con'),
        int: abModOf('int'),
        wis: abModOf('wis'),
        cha: abModOf('cha')
      },
      armorCheckPenalty: 0,
      skillRegistry: sysContent?.skills ?? {},
      statModifiers: dndData.statModifiers ?? []
    });
    const skillMod =
      snapshot[chosen.spec.substituteSkillId]?.totalModifier ??
      (dndData.skillRanks[chosen.spec.substituteSkillId] ?? 0) + abMod;
    const rolled = rollD20('skill_check', skillMod);
    const nextState = addMessage(
      consumed.state,
      `${chosen.sourceName}: ${actorName} substitutes ${chosen.spec.substituteSkillId} (${rolled.total}) on ${req.rollKind.replace(/_/g, ' ')}.`,
      MessageLogCategory.System
    );
    return {
      state: nextState,
      substituted: true,
      substitutedValue: rolled.naturalRoll,
      substitutedTotal: rolled.total,
      substitutedSkillId: chosen.spec.substituteSkillId,
      suppressCriticalThreat: chosen.spec.suppressCriticalThreat,
      sourceName: chosen.sourceName,
      specId: chosen.spec.id
    };
  }

  const fixedValue = chosen.spec.substituteValue ?? 10;
  const nextState = addMessage(
    consumed.state,
    `${chosen.sourceName}: ${actorName} substitutes a natural ${fixedValue} on ${req.rollKind.replace(/_/g, ' ')}.`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    substituted: true,
    substitutedValue: fixedValue,
    suppressCriticalThreat: chosen.spec.suppressCriticalThreat,
    sourceName: chosen.sourceName,
    specId: chosen.spec.id
  };
}

/**
 * Universal SPOC for post-roll floor substitutions (`timing: 'after_roll_if_lower'`),
 * such as "treat a skill check / save that rolls less than 10 as a 10 once per day".
 */
export function tryApplyPostRollSubstitution(req: PostRollSubstitutionRequest): PostRollSubstitutionResult {
  const sysContent = getDnD35SystemContent(req.state.campaign) ?? undefined;
  const candidates = collectActorRollSubstitutionCandidates(req.state, req.entityId, sysContent);
  if (candidates.length === 0) {
    return { state: req.state, substituted: false, naturalRoll: req.initialNaturalRoll };
  }

  let cachedSelfTags: ReadonlyArray<string> | undefined = req.selfTags;
  const getSelfTags = (): ReadonlyArray<string> => {
    if (cachedSelfTags === undefined) {
      cachedSelfTags = getActorSelfTagsLightweight(req.state, req.entityId, sysContent);
    }
    return cachedSelfTags;
  };

  const eligible = candidates
    .filter(
      (c) =>
        c.spec.substituteValue !== undefined &&
        req.initialNaturalRoll < c.spec.substituteValue &&
        matchesRollSubstitutionSpec(c.spec, req, 'after_roll_if_lower', getSelfTags) &&
        canAffordRollSubstitutionCadence(req.state, req.entityId, c.spec)
    )
    .sort((a, b) => (b.spec.substituteValue ?? 0) - (a.spec.substituteValue ?? 0));

  const chosen = eligible[0];
  if (!chosen) {
    return { state: req.state, substituted: false, naturalRoll: req.initialNaturalRoll };
  }

  const consumed = consumeRollSubstitutionCadence(req.state, req.entityId, chosen.spec);
  if (!consumed.consumed) {
    return { state: req.state, substituted: false, naturalRoll: req.initialNaturalRoll };
  }

  const replacedVal = chosen.spec.substituteValue ?? req.initialNaturalRoll;
  const actorName = resolveEntityDisplayName(consumed.state, req.entityId, `Actor #${req.entityId}`);
  const nextState = addMessage(
    consumed.state,
    `${chosen.sourceName}: ${actorName} replaces natural ${req.initialNaturalRoll} with ${replacedVal} on ${req.rollKind.replace(/_/g, ' ')}.`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    substituted: true,
    naturalRoll: replacedVal,
    suppressCriticalThreat: chosen.spec.suppressCriticalThreat,
    sourceName: chosen.sourceName,
    specId: chosen.spec.id
  };
}

function actorSatisfiesConductPredicate(
  state: Readonly<GameState>,
  entityId: EntityId,
  predicate: 'exalted' | 'good' | 'lawful' | undefined
): boolean {
  if (predicate === undefined) return true;
  const dndData = getDnD35EntityData(state, entityId);
  const alignment = (dndData.alignment ?? '').toUpperCase();
  if (predicate === 'lawful') {
    return alignment.startsWith('L');
  }
  if (predicate === 'good') {
    return alignment.endsWith('G');
  }
  // 'exalted' requires Good alignment and no violated moral/exalted invariant tracks.
  if (!alignment.endsWith('G')) return false;
  const tracks = getActorInvariantTracks(state, entityId);
  return !tracks.some((t) => t.status === 'violated');
}

function getActorSelfTagsLightweight(
  state: Readonly<GameState>,
  entityId: EntityId,
  sysContent: DnD35SystemContent | undefined
): ReadonlyArray<string> {
  const dndData = getDnD35EntityData(state, entityId);
  return projectDnD35ActorSemanticTags(
    dndData,
    [],
    undefined,
    sysContent?.classes,
    sysContent?.skills,
    sysContent?.domains,
    sysContent?.feats,
    sysContent?.conditionEffects
  );
}

/**
 * Arms a single-use `ActiveStatusEffect.declaredRollBonus` (e.g., *Servant of the Heavens*,
 * *Luck Domain* declared luck roll, *Protected Destiny*) onto `targetId`.
 * Note: Pool charges and action cost are expected to have been consumed cleanly by the caller (`pool_ability_resolver.ts`).
 */
export function armDeclaredRollBonusStatus(params: {
  readonly state: GameState;
  readonly sourceEntityId: EntityId;
  readonly targetEntityId: EntityId;
  readonly poolId: string;
  readonly label: string;
  readonly action: Extract<DnD35PoolActionDescriptor, { readonly kind: 'arm_declared_roll_bonus' }>;
}): { readonly state: GameState; readonly armed: boolean } {
  const { state, sourceEntityId, targetEntityId, poolId, label, action } = params;
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;

  if (!actorSatisfiesConductPredicate(state, targetEntityId, action.requiresConductPredicate)) {
    const targetName = resolveEntityDisplayName(state, targetEntityId, 'Target');
    return {
      state: addMessage(
        state,
        `${label}: ${targetName} does not uphold the ${action.requiresConductPredicate ?? 'required'} conduct predicate.`,
        MessageLogCategory.System
      ),
      armed: false
    };
  }

  if (action.requiredSelfTagsAll && action.requiredSelfTagsAll.length > 0) {
    const selfTags = getActorSelfTagsLightweight(state, targetEntityId, sysContent);
    const missing = action.requiredSelfTagsAll.some((tag) => !selfTags.includes(tag));
    if (missing) {
      const targetName = resolveEntityDisplayName(state, targetEntityId, 'Target');
      return {
        state: addMessage(
          state,
          `${label}: ${targetName} does not meet required trait tags.`,
          MessageLogCategory.System
        ),
        armed: false
      };
    }
  }

  let resolvedBonusValue = action.bonusValue;
  if (action.valueFormula !== undefined) {
    const sourceDnd = getDnD35EntityData(state, sourceEntityId);
    const evaluated = resolveDynamicModifierValues(
      [
        {
          targetStat: 'saves',
          value: action.bonusValue,
          valueFormula: action.valueFormula,
          bonusType: action.bonusType,
          sourceId: `${poolId}:${action.statusId}`,
          sourcePath: `pool:${poolId}/${action.statusId}`,
          origin: 'su'
        }
      ],
      sourceDnd,
      sysContent
    );
    resolvedBonusValue = evaluated[0]?.value ?? action.bonusValue;
  }

  const declaredPayload: ActiveStatusDeclaredRollBonus = {
    eligibleRollKinds: action.eligibleRollKinds,
    bonusValue: resolvedBonusValue,
    bonusType: action.bonusType,
    ...(action.requiredSelfTagsAll !== undefined && action.requiredSelfTagsAll.length > 0
      ? { requiredSelfTagsAll: action.requiredSelfTagsAll }
      : {}),
    ...(action.requiresConductPredicate !== undefined
      ? { requiresConductPredicate: action.requiresConductPredicate }
      : {})
  };

  const sourcePath = `pool:${poolId}/${action.statusId}`;
  let nextState = applyStatusEffect(
    state,
    targetEntityId,
    action.statusId,
    action.durationRounds,
    sourceEntityId,
    undefined,
    {
      displayName: label,
      sourcePath,
      replaceExisting: true,
      polarity: 'buff',
      declaredRollBonus: declaredPayload
    }
  );

  const sign = resolvedBonusValue >= 0 ? `+${resolvedBonusValue}` : `${resolvedBonusValue}`;
  const kindsLabel = action.eligibleRollKinds.join('/');
  const targetName = resolveEntityDisplayName(nextState, targetEntityId, 'Target');
  nextState = addFloatingText(nextState, targetEntityId, `${sign} ${action.bonusType.toUpperCase()}`, '#ffd166');
  nextState = addMessage(
    nextState,
    `${label}: ${targetName} is blessed with a one-use ${sign} ${action.bonusType} bonus on their next ${kindsLabel} roll (${action.durationRounds} rounds).`,
    MessageLogCategory.System
  );
  return { state: nextState, armed: true };
}

/**
 * Inspects `entityId`'s active `StatusEffectsComponent` for any armed 1-use `declaredRollBonus`
 * matching `rollKind`, validates conduct/tag predicates, removes the consumed status entry(ies),
 * and resolves the net stacking bonus according to D&D 3.5e bonus-type stacking rules.
 */
export function consumeArmedDeclaredRollBonus(
  state: GameState,
  entityId: EntityId,
  rollKind: DnD35RollKind
): ConsumedDeclaredRollBonusResult {
  const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) {
    return { state, bonusValue: 0, consumedCount: 0, sourceNames: [] };
  }

  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  let cachedSelfTags: ReadonlyArray<string> | undefined;
  const matchedEffects: ActiveStatusEffect[] = [];
  const keptEffects: ActiveStatusEffect[] = [];

  for (const eff of statusComp.activeEffects) {
    const decl = eff.declaredRollBonus;
    if (!decl || !decl.eligibleRollKinds.includes(rollKind)) {
      keptEffects.push(eff);
      continue;
    }
    if (!actorSatisfiesConductPredicate(state, entityId, decl.requiresConductPredicate)) {
      keptEffects.push(eff);
      continue;
    }
    if (decl.requiredSelfTagsAll && decl.requiredSelfTagsAll.length > 0) {
      if (cachedSelfTags === undefined) {
        cachedSelfTags = getActorSelfTagsLightweight(state, entityId, sysContent);
      }
      if (!decl.requiredSelfTagsAll.every((t) => cachedSelfTags!.includes(t))) {
        keptEffects.push(eff);
        continue;
      }
    }
    matchedEffects.push(eff);
  }

  if (matchedEffects.length === 0) {
    return { state, bonusValue: 0, consumedCount: 0, sourceNames: [] };
  }

  let nextState = state;
  if (keptEffects.length === 0) {
    nextState = removeComponent(nextState, entityId, ComponentType.StatusEffects);
  } else {
    nextState = addComponent(nextState, entityId, { ...statusComp, activeEffects: keptEffects });
  }

  const targetStatForRollKind =
    rollKind === 'attack'
      ? 'attack'
      : rollKind === 'save'
        ? 'saves'
        : rollKind === 'damage' || rollKind === 'power_damage'
          ? 'damage'
          : rollKind === 'caster_level_check' || rollKind === 'manifester_level_check'
            ? 'caster_level'
            : rollKind === 'ability_check'
              ? 'ability_check'
              : 'skills';
  const modifiers: StatModifier[] = matchedEffects.map((eff, idx) => ({
    targetStat: targetStatForRollKind,
    value: eff.declaredRollBonus!.bonusValue,
    bonusType: eff.declaredRollBonus!.bonusType as BonusType,
    sourceId: `declared:${eff.effectId}:${idx}`,
    sourcePath: eff.sourcePath ?? `status:${eff.effectId}`,
    origin: 'su'
  }));
  const netBonus = resolveTypedModifiers(modifiers);
  const firstType = matchedEffects[0]!.declaredRollBonus!.bonusType as BonusType;
  const sourceNames = matchedEffects.map((e) => e.displayName ?? e.effectId.replace(/_/g, ' '));
  const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
  const sign = netBonus >= 0 ? `+${netBonus}` : `${netBonus}`;
  nextState = addMessage(
    nextState,
    `${sourceNames.join(', ')}: ${actorName} expends armed declared bonus (${sign} ${firstType}) on ${rollKind.replace(/_/g, ' ')}.`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    bonusValue: netBonus,
    bonusType: firstType,
    consumedCount: matchedEffects.length,
    sourceNames
  };
}

interface RerollPoolCandidate {
  readonly poolId: string;
  readonly featureName: string;
  readonly action: Extract<DnD35PoolActionDescriptor, { readonly kind: 'roll_reroll' }>;
}

function collectEligibleRollRerollCandidates(
  state: GameState,
  entityId: EntityId,
  sysContent: DnD35SystemContent
): ReadonlyArray<RerollPoolCandidate> {
  const poolComp = getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const pools = poolComp?.pools;
  if (!pools) return [];

  const dndData = getDnD35EntityData(state, entityId);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const results: RerollPoolCandidate[] = [];
  const seenPoolIds = new Set<string>();

  const tryPush = (poolId: string, featureName: string, action: DnD35PoolActionDescriptor | undefined): void => {
    if (!action || action.kind !== 'roll_reroll') return;
    if (seenPoolIds.has(poolId)) return;
    const entry = pools[poolId];
    const hasCharges = entry?.unlimitedUses === true || (entry?.current ?? 0) >= action.costPerUse;
    if (!hasCharges) return;
    seenPoolIds.add(poolId);
    results.push({ poolId, featureName, action });
  };

  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const detail of Object.values(cls.featureDetails ?? {})) {
      const rp = detail.resourcePool;
      if (!rp?.poolAction) continue;
      if (suppressedIds.includes(detail.id) || suppressedIds.includes(rp.poolId)) continue;
      if (!(dndData.activeClassFeatures ?? []).includes(detail.id)) continue;
      tryPush(rp.poolId, detail.name, rp.poolAction);
    }
  }

  for (const domId of dndData.domains ?? []) {
    if (dndData.tradedDomainPowers?.includes(domId) || suppressedIds.includes(domId)) continue;
    const dom = sysContent.domains[domId];
    const rp = dom?.resourcePool ?? dom?.grantedPowerBundle?.resourcePool;
    if (!dom || !rp?.poolAction) continue;
    if (suppressedIds.includes(rp.poolId)) continue;
    tryPush(rp.poolId, dom.name, rp.poolAction);
  }

  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    if (suppressedIds.includes(rawFeatId) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    if (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId)) continue;
    const rp = featDef.effectBundle?.resourcePool;
    if (!rp?.poolAction || suppressedIds.includes(rp.poolId)) continue;
    tryPush(rp.poolId, featDef.name, rp.poolAction);
  }

  if (dndData.raceId) {
    const race = sysContent.races?.[dndData.raceId];
    if (race) {
      for (const tb of race.traitBundles ?? []) {
        if (suppressedIds.includes(tb.bundleId)) continue;
        const rp = tb.resourcePool;
        if (!rp?.poolAction || suppressedIds.includes(rp.poolId)) continue;
        tryPush(rp.poolId, tb.name, rp.poolAction);
      }
      const tiers = race.rhdProgression?.tiers ?? [];
      const curTier = resolveActiveProgressionTier(dndData, race, sysContent.classes);
      if (curTier) {
        for (const t of tiers) {
          if (t.tierIndex > curTier.tierIndex) continue;
          for (const ub of t.unlockedBundles ?? []) {
            if (suppressedIds.includes(ub.bundleId)) continue;
            const rp = ub.resourcePool;
            if (!rp?.poolAction || suppressedIds.includes(rp.poolId)) continue;
            tryPush(rp.poolId, ub.name, rp.poolAction);
          }
        }
      }
    }
  }

  for (const tplId of dndData.appliedTemplateIds ?? []) {
    if (suppressedIds.includes(tplId)) continue;
    const tpl = sysContent.templates?.[tplId];
    if (!tpl) continue;
    if (tpl.invariantProfile && suppressedIds.includes(tpl.invariantProfile.trackId)) continue;
    for (const sq of tpl.specialQualityBundles ?? []) {
      if (suppressedIds.includes(sq.bundleId)) continue;
      const rp = sq.resourcePool;
      if (!rp?.poolAction || suppressedIds.includes(rp.poolId)) continue;
      tryPush(rp.poolId, sq.name, rp.poolAction);
    }
  }

  const equipComp = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equipComp) {
    const itemsReg = getDnD35ItemsRegistry(state.campaign);
    for (const slot of equipComp.slots) {
      if (slot.equippedItem === null) continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const rawDef = itemsReg[itemComp.itemId] as DnD35ItemDefinition | undefined;
      if (!rawDef) continue;
      const effDef = resolveEffectiveItemDefinition(rawDef, itemsReg, itemComp);
      const rp = effDef.effectBundle?.resourcePool;
      if (rp?.poolAction && !suppressedIds.includes(rp.poolId)) {
        tryPush(rp.poolId, effDef.name, rp.poolAction);
      }
    }
  }

  return results;
}

function matchesRerollTriggerCondition(
  action: Extract<DnD35PoolActionDescriptor, { readonly kind: 'roll_reroll' }>,
  req: RollRerollRequest
): boolean {
  const tc = action.triggerCondition;
  if (tc.onFailureOnly && req.succeeded === true) {
    return false;
  }
  if (tc.belowExpectedAverage === true) {
    if (req.expectedAverage !== undefined) {
      if (req.initialTotal >= req.expectedAverage) {
        return false;
      }
    } else if (req.succeeded === true) {
      return false;
    }
  }
  if (tc.naturalRollMax !== undefined && req.initialNaturalRoll > tc.naturalRollMax) {
    return false;
  }
  if (tc.naturalRollMin !== undefined && req.initialNaturalRoll < tc.naturalRollMin) {
    return false;
  }
  if (tc.saveTypes && tc.saveTypes.length > 0 && req.rollKind === 'save') {
    if (!req.saveType || !tc.saveTypes.includes(req.saveType)) {
      return false;
    }
  }
  if (tc.effectTagsAny && tc.effectTagsAny.length > 0) {
    const rollTags = req.effectTags ?? [];
    if (!tc.effectTagsAny.some((t) => rollTags.includes(t))) {
      return false;
    }
  }
  return true;
}

/**
 * Universal SPOC for executing any declarative `roll_reroll` intervention (e.g., *Zealous Surge*,
 * *Good Fortune*, *Protected Destiny*, *Psychic Luck*). Enforces single-reroll anti-recursion,
 * checks immediate/swift action economy if `actionCost` is `'immediate'` or `'swift'`,
 * consumes `costPerUse` charges, and evaluates `accept_second | take_higher | take_lower`.
 */
export function tryExecuteDeclarativeRollReroll(req: RollRerollRequest): RollRerollResult {
  const initialSucceeded = req.succeeded ?? false;
  if (req.allowReroll === false) {
    return {
      state: req.state,
      rerolled: false,
      naturalRoll: req.initialNaturalRoll,
      total: req.initialTotal,
      succeeded: initialSucceeded
    };
  }

  const sysContent = getDnD35SystemContent(req.state.campaign);
  if (!sysContent) {
    return {
      state: req.state,
      rerolled: false,
      naturalRoll: req.initialNaturalRoll,
      total: req.initialTotal,
      succeeded: initialSucceeded
    };
  }

  const candidates = collectEligibleRollRerollCandidates(req.state, req.entityId, sysContent);
  for (const candidate of candidates) {
    const { action } = candidate;
    if (!action.eligibleRollKinds.includes(req.rollKind)) continue;
    if (!matchesRerollTriggerCondition(action, req)) continue;

    // Rule #22 Validate → Commit: verify BOTH action budget AND pool sufficiency before mutating state.
    const actionCheck =
      action.actionCost === 'immediate' || action.actionCost === 'swift'
        ? validateImmediateOrSwiftAction(req.state, req.entityId, action.actionCost)
        : { allowed: true as const };
    if (!actionCheck.allowed) continue;

    const poolEntry = (
      getComponent(req.state, req.entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined
    )?.pools[candidate.poolId];
    if (poolEntry?.unlimitedUses !== true && (poolEntry?.current ?? 0) < action.costPerUse) {
      continue;
    }

    let runningState = req.state;
    if (poolEntry?.unlimitedUses !== true) {
      const consumed = consumeResourcePool(runningState, req.entityId, candidate.poolId, action.costPerUse);
      if (!consumed.allowed) continue;
      runningState = consumed.state;
    }
    runningState = commitValidatedActionBudget(runningState, req.entityId, actionCheck.nextBudget);

    const rerollOutcome = req.rerollFn(action.bonusDelta);
    let chosen = rerollOutcome;
    if (action.resolutionMode === 'take_higher') {
      chosen =
        rerollOutcome.total >= req.initialTotal
          ? rerollOutcome
          : {
              naturalRoll: req.initialNaturalRoll,
              total: req.initialTotal,
              succeeded: initialSucceeded
            };
    } else if (action.resolutionMode === 'take_lower') {
      chosen =
        rerollOutcome.total <= req.initialTotal
          ? rerollOutcome
          : {
              naturalRoll: req.initialNaturalRoll,
              total: req.initialTotal,
              succeeded: initialSucceeded
            };
    }

    const finalSucceeded = chosen.succeeded ?? initialSucceeded;
    const displayLabel = action.label ?? candidate.featureName;
    const rollDesc = req.rollLabel ?? req.rollKind.replace(/_/g, ' ');
    const deltaNote =
      action.bonusDelta !== 0
        ? ` (${action.bonusDelta > 0 ? `+${action.bonusDelta}` : action.bonusDelta} ${action.bonusType})`
        : '';
    const outcomeNote =
      req.succeeded !== undefined || chosen.succeeded !== undefined
        ? finalSucceeded
          ? ' -> SUCCESS!'
          : ' -> FAILED'
        : '';
    runningState = addMessage(
      runningState,
      `${displayLabel}: Rerolled ${rollDesc}${deltaNote} (${req.initialTotal} -> ${rerollOutcome.total}, kept ${chosen.total})${outcomeNote}`,
      finalSucceeded ? MessageLogCategory.CombatHit : MessageLogCategory.CombatMiss
    );

    return {
      state: runningState,
      rerolled: true,
      naturalRoll: chosen.naturalRoll,
      total: chosen.total,
      succeeded: finalSucceeded,
      rerolledByFeatureName: displayLabel,
      poolId: candidate.poolId
    };
  }

  const counterReroll = tryExecuteMartialCounterReroll(req, sysContent);
  if (counterReroll) {
    return counterReroll;
  }

  return {
    state: req.state,
    rerolled: false,
    naturalRoll: req.initialNaturalRoll,
    total: req.initialTotal,
    succeeded: initialSucceeded
  };
}

function tryExecuteMartialCounterReroll(
  req: RollRerollRequest,
  sysContent: DnD35SystemContent
): RollRerollResult | undefined {
  if (req.rollKind !== 'attack' && req.rollKind !== 'save') return undefined;
  const doctrine = getComponent(req.state, req.entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const deckComp = getComponent(req.state, req.entityId, ComponentType.TacticalDeck) as
    TacticalDeckComponent | undefined;
  if (!doctrine?.reactionPolicies || !deckComp) return undefined;

  const reactorCtx = collectMartialCounterReactorContext(req.state, req.entityId, sysContent);
  if (isActorDeadOrIncapacitatedForCounter(req.state, req.entityId, reactorCtx.selfTags)) return undefined;
  const freeCountersPerRound = Math.max(
    0,
    resolveTypedModifiers(
      reactorCtx.statModifiers.filter((m) => m.targetStat === DND35E_STAT_TARGET.FreeCountersPerRound),
      { selfTags: reactorCtx.selfTags }
    )
  );
  const isOnTurn = isEntityCurrentlyOnTurn(req.state, req.entityId);
  const immCheck = validateImmediateOrSwiftAction(req.state, req.entityId, 'immediate', {
    isOnTurn,
    enforceMode: 'always',
    isMartialCounter: true,
    freeCountersPerRound
  });
  if (!immCheck.allowed) return undefined;
  const inAntimagic = isEntityInAntimagicZone(req.state, req.entityId);

  for (const [policyKey, policy] of Object.entries(doctrine.reactionPolicies)) {
    if (!policy.enabled) continue;
    const { eligible } = resolveReactionPolicyMode(policy, 'auto_trigger');
    if (!eligible) continue;

    const maneuverId = policyKey.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)
      ? policyKey.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length)
      : policyKey;
    const maneuverDef = sysContent.maneuvers?.[maneuverId];
    const counterProfile = maneuverDef?.counterProfile;
    if (
      !maneuverDef ||
      maneuverDef.maneuverType !== 'counter' ||
      !counterProfile ||
      counterProfile.counterKind !== 'reroll_attack_or_save'
    ) {
      continue;
    }
    const kindCfg = counterProfile.rerollRollKind ?? 'both';
    if (kindCfg !== 'both' && kindCfg !== req.rollKind) continue;
    if (req.rollKind === 'save') {
      const expectedSaveWindow =
        req.saveType === 'fort'
          ? 'on_fort_save'
          : req.saveType === 'ref'
            ? 'on_ref_save'
            : req.saveType === 'will'
              ? 'on_will_save'
              : 'on_any_save';
      if (!matchesCounterWindow(counterProfile.triggerWindows, expectedSaveWindow)) continue;
    }
    if (req.succeeded === true) continue;
    if (inAntimagic && isOriginSuppressedByAntimagic(maneuverDef.classification)) continue;
    if (
      maneuverDef.initiationCondition &&
      !matchesEntityTagCondition(maneuverDef.initiationCondition, undefined, req.effectTags, reactorCtx.selfTags)
    ) {
      continue;
    }
    const owningDeck = Object.values(deckComp.decks).find((d) => d.grantedIds.includes(maneuverId));
    if (!owningDeck) continue;

    const il = computeClassInitiatorLevel(
      reactorCtx.rawDnd.tracks,
      owningDeck.ownerSourceId ?? 'martial_study',
      sysContent
    );
    const bonusDelta = resolveEffectiveCounterFlatBonus(counterProfile, il);
    const initialSucceeded = req.succeeded ?? false;
    const rerollOutcome = req.rerollFn(bonusDelta);
    const mode = counterProfile.rerollResolutionMode ?? 'replace';
    const chosen =
      mode === 'take_higher' && rerollOutcome.total < req.initialTotal
        ? { naturalRoll: req.initialNaturalRoll, total: req.initialTotal, succeeded: initialSucceeded }
        : rerollOutcome;
    const finalSucceeded = chosen.succeeded ?? initialSucceeded;
    let nextState = commitMartialCounterState({
      state: req.state,
      reactorId: req.entityId,
      nextBudget: immCheck.nextBudget,
      consumedFreeCounterLatch: immCheck.consumedFreeCounterLatch,
      deckId: owningDeck.deckId,
      maneuverDef,
      policyKey,
      switchToStanceId: undefined,
      sysContent
    });
    const rollDesc = req.rollLabel ?? req.rollKind.replace(/_/g, ' ');
    const deltaNote = bonusDelta !== 0 ? ` (${bonusDelta > 0 ? `+${bonusDelta}` : bonusDelta})` : '';
    nextState = addMessage(
      nextState,
      `[Counter] ${maneuverDef.name}: Rerolled ${rollDesc}${deltaNote} (${req.initialTotal} -> ${rerollOutcome.total}, kept ${chosen.total}).`,
      finalSucceeded ? MessageLogCategory.CombatHit : MessageLogCategory.CombatMiss
    );
    return {
      state: nextState,
      rerolled: true,
      naturalRoll: chosen.naturalRoll,
      total: chosen.total,
      succeeded: finalSucceeded,
      rerolledByFeatureName: maneuverDef.name
    };
  }
  return undefined;
}
