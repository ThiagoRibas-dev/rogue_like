/**
 * @file Reactor context, leaf fallback math, Counter Stance free-swap, and commit helpers
 * for Tome of Battle Martial Counters (`maneuver_counter_units.ts` & `maneuver_counter_registry.ts`).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { clearPreArmedReactionPolicy } from '../../../systems/combat/reaction_prompt.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { toggleConsoleStanceGroup } from '../../../systems/stance.system.ts';
import { expendTacticalDeckCard } from '../../../systems/tactical_deck.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PropertyOverlayComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { DND35E_MANEUVER_KEY, DND35E_STAT_TARGET } from '../constants/protocol_keys.constants.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis, collectClassFeaturesUpToLevel } from '../progression.ts';
import {
  buildClassAndDomainEffectModifiers,
  buildFeatEffectModifiers,
  collectActiveClassAndDomainRuleOverrides,
  collectActiveFeatRuleOverrides
} from '../progression/ledger_modifiers.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { resolveSkillCheck } from '../skills.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, DnD35ActionBudget, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35CounterTriggerWindow,
  type DnD35ManeuverDefinition,
  type DnD35RuleOverrideEntry,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { resolveEffectiveEntityDataWithOverlays } from '../wild_shape.ts';
import {
  resolveActiveMartialStancesFromDoctrine,
  resolveMartialStanceCapacity,
  validateMartialStanceDistinctDiscipline
} from './maneuver_stance_helpers.ts';
import { commitFreeCounterLatch, commitValidatedActionBudget } from './reaction_orchestrator.ts';

const COUNTER_INCAPACITATING_CONDITIONS: ReadonlySet<string> = new Set([
  'paralyzed',
  'stunned',
  'dazed',
  'unconscious',
  'helpless',
  'nauseated'
]);

const CONDITION_TAG_PREFIX = 'condition:';

/**
 * Returns true if `actorId` is dead (`Death` component or `hp <= 0`) or afflicted by an
 * incapacitating condition (`paralyzed`, `stunned`, `dazed`, `unconscious`, `helpless`, `nauseated`)
 * that prevents initiating immediate-action martial counters.
 */
export function isActorDeadOrIncapacitatedForCounter(
  state: Readonly<GameState>,
  actorId: EntityId,
  selfTags?: ReadonlyArray<string>
): boolean {
  if (getComponent(state, actorId, ComponentType.Death) !== undefined) return true;
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter !== undefined && fighter.hp <= 0) return true;
  const dndData = getDnD35EntityData(state, actorId);
  if ((dndData.conditions ?? []).some((c) => COUNTER_INCAPACITATING_CONDITIONS.has(c))) return true;
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (
    statusComp?.activeEffects.some(
      (e) =>
        (e.duration > 0 || e.isPermanent === true) &&
        (COUNTER_INCAPACITATING_CONDITIONS.has(e.effectId) ||
          (e.baseStatusId !== undefined && COUNTER_INCAPACITATING_CONDITIONS.has(e.baseStatusId)))
    )
  ) {
    return true;
  }
  if (
    selfTags?.some(
      (t) =>
        t.startsWith(CONDITION_TAG_PREFIX) &&
        COUNTER_INCAPACITATING_CONDITIONS.has(t.slice(CONDITION_TAG_PREFIX.length))
    )
  ) {
    return true;
  }
  return false;
}

/** Collected reactor state, semantic tags, stat modifiers, and rule overrides for counter evaluation. */
export interface MartialCounterReactorContext {
  readonly rawDnd: DnD35EntityData;
  readonly selfTags: ReadonlyArray<string>;
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
}

/** Checks whether any configured counter trigger window matches `requested`. */
export function matchesCounterWindow(
  configured: ReadonlyArray<DnD35CounterTriggerWindow>,
  requested: DnD35CounterTriggerWindow
): boolean {
  if (configured.includes(requested)) return true;
  if (
    (requested === 'on_will_save' || requested === 'on_fort_save' || requested === 'on_ref_save') &&
    configured.includes('on_any_save')
  ) {
    return true;
  }
  return requested === 'before_melee_attack' && configured.includes('before_any_attack');
}

/** Pure leaf fallback skill modifier used only when callers omit `hooks.resolveSkillBonus`. */
export function computeLeafCounterSkillBonus(
  state: GameState,
  actorId: EntityId,
  skillId: string,
  allModifiers: ReadonlyArray<StatModifier>
): number {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dnd = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(state, actorId),
    getComponent(state, actorId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );
  const rawRanks = dnd.skillRanks?.[skillId] ?? 0;
  const skillDef = sysContent?.skills?.[skillId];
  const keyAbility: AbilityId = (skillDef?.keyAbility ?? 'con') as AbilityId;
  const keyMod = computeAbilityModifier(computeEffectiveAbilityScore(dnd.abilityScores[keyAbility]));
  const mods = allModifiers.filter(
    (m) =>
      m.targetStat === `skill:${skillId}` ||
      m.targetStat === DND35E_STAT_TARGET.SkillAll ||
      m.targetStat === DND35E_STAT_TARGET.SkillCheck
  );
  const check = resolveSkillCheck({
    definition: {
      skillId,
      keyAbility,
      trainedOnly: skillDef?.trainedOnly ?? false,
      acpMultiplier: (skillDef?.acpMultiplier ?? 0) as 0 | 1 | 2,
      synergyFromSkills: skillDef?.synergyFromSkills ?? []
    },
    rawRanks,
    allSkillRanks: dnd.skillRanks ?? {},
    keyAbilityModifier: keyMod,
    armorCheckPenalty: 0,
    modifiers: mods,
    dc: 0,
    forcedNaturalRoll: 10
  });
  return check.allowed ? check.totalModifier : Math.floor(Math.max(0, rawRanks)) + keyMod + resolveTypedModifiers(mods);
}

/** Pure leaf fallback melee attack bonus used only when callers omit `hooks.resolveMeleeAttackBonus`. */
export function computeLeafCounterMeleeAttackBonus(
  state: GameState,
  actorId: EntityId,
  allModifiers: ReadonlyArray<StatModifier>
): number {
  const dnd = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(state, actorId),
    getComponent(state, actorId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );
  const chassis = aggregateProgressionChassis(dnd.tracks ?? [], 0);
  const strMod = computeAbilityModifier(computeEffectiveAbilityScore(dnd.abilityScores.str));
  const atkMods = allModifiers.filter((m) => m.targetStat === DND35E_STAT_TARGET.Attack);
  return chassis.totalBab + strMod + resolveTypedModifiers(atkMods);
}

function collectActiveStatusPoolRuleOverrides(
  state: GameState,
  reactorId: EntityId,
  rawDnd: DnD35EntityData,
  sysContent: DnD35SystemContent
): ReadonlyArray<DnD35RuleOverrideEntry> {
  const statusComp = getComponent(state, reactorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) return [];
  const activeIds = new Set(
    statusComp.activeEffects.filter((e) => e.duration > 0 || e.isPermanent === true).map((e) => e.effectId)
  );
  if (activeIds.size === 0) return [];
  const suppressed = rawDnd.suppressedBundleIds ?? [];
  const overrides: DnD35RuleOverrideEntry[] = [];
  for (const track of rawDnd.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const fid of collectClassFeaturesUpToLevel(cls, track.levels, rawDnd.selectedAcfs ?? [])) {
      if (suppressed.includes(fid)) continue;
      const pa = cls.featureDetails[fid]?.resourcePool?.poolAction;
      if (pa?.kind === 'status_buff' && activeIds.has(pa.statusId) && pa.ruleOverrides.length > 0) {
        overrides.push(...pa.ruleOverrides);
      }
    }
  }
  return overrides;
}

/** Collects a reactor's effective data, semantic tags, active stat modifiers, and rule overrides. */
export function collectMartialCounterReactorContext(
  state: GameState,
  reactorId: EntityId,
  sysContent: DnD35SystemContent
): MartialCounterReactorContext {
  const rawDnd = resolveEffectiveEntityDataWithOverlays(
    getDnD35EntityData(state, reactorId),
    getComponent(state, reactorId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined
  );
  const situational = resolveEntitySituationalTagContext(state, reactorId, rawDnd);
  const rawTags = (getComponent(state, reactorId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const selfTags = projectDnD35ActorSemanticTags(
    rawDnd,
    rawTags,
    situational,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats,
    sysContent.conditionEffects
  );
  const suppressed = rawDnd.suppressedBundleIds ?? [];
  const doctrine = getComponent(state, reactorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activeStances = resolveActiveMartialStancesFromDoctrine(
    doctrine,
    sysContent,
    isEntityInAntimagicZone(state, reactorId)
  );
  const stanceStatModifiers: StatModifier[] = [];
  const stanceRuleOverrides: DnD35RuleOverrideEntry[] = [];
  for (const stanceDef of activeStances) {
    for (const m of stanceDef.stanceProfile?.modifiers ?? []) {
      stanceStatModifiers.push({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: `stance:${stanceDef.id}:${m.id}`,
        sourcePath: `maneuver:stance/${stanceDef.id}/${m.id}`,
        origin: stanceDef.classification,
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
    for (const sm of stanceDef.stanceProfile?.effectBundle?.modifiers ?? []) {
      stanceStatModifiers.push({
        targetStat: sm.target,
        value: sm.value,
        ...(sm.valueFormula !== undefined ? { valueFormula: sm.valueFormula } : {}),
        bonusType: sm.type,
        sourceId: `stance:${stanceDef.id}:${sm.id}`,
        sourcePath: `maneuver:stance/${stanceDef.id}/${sm.id}`,
        origin: stanceDef.classification,
        ...(sm.effectTags !== undefined ? { effectTags: sm.effectTags } : {}),
        ...(sm.condition !== undefined ? { condition: sm.condition } : {})
      });
    }
    if (stanceDef.stanceProfile?.ruleOverrides) {
      stanceRuleOverrides.push(...stanceDef.stanceProfile.ruleOverrides);
    }
    if (stanceDef.stanceProfile?.effectBundle?.ruleOverrides) {
      stanceRuleOverrides.push(...stanceDef.stanceProfile.effectBundle.ruleOverrides);
    }
  }
  const statModifiers: StatModifier[] = [
    ...(rawDnd.statModifiers ?? []),
    ...buildClassAndDomainEffectModifiers(
      rawDnd.tracks,
      rawDnd.selectedAcfs ?? [],
      rawDnd.domains ?? [],
      sysContent.classes,
      sysContent.domains,
      suppressed,
      selfTags,
      rawDnd.tradedDomainPowers ?? [],
      rawDnd.domainGrantSources,
      rawDnd.activeClassFeatures ?? [],
      rawDnd.classFeatureChoiceValues
    ),
    ...buildFeatEffectModifiers(rawDnd.feats ?? [], sysContent.feats, suppressed, selfTags),
    ...stanceStatModifiers
  ];
  const ruleOverrides: DnD35RuleOverrideEntry[] = [
    ...collectActiveClassAndDomainRuleOverrides(
      rawDnd.tracks,
      rawDnd.selectedAcfs ?? [],
      rawDnd.domains ?? [],
      sysContent.classes,
      sysContent.domains,
      suppressed,
      selfTags
    ),
    ...collectActiveFeatRuleOverrides(rawDnd.feats ?? [], sysContent.feats, suppressed, selfTags),
    ...collectActiveStatusPoolRuleOverrides(state, reactorId, rawDnd, sysContent),
    ...stanceRuleOverrides
  ];
  return { rawDnd, selfTags, statModifiers, ruleOverrides };
}

/** Applies a free martial stance switch when Master of Nine *Counter Stance* is active. */
export function maybeApplyCounterStance(
  state: GameState,
  reactorId: EntityId,
  switchToStanceId: string | undefined,
  sysContent: DnD35SystemContent
): GameState {
  const ctx = collectMartialCounterReactorContext(state, reactorId, sysContent);
  const canFreeSwitch = ctx.ruleOverrides.some(
    (r) => r.ruleKey === DND35E_MANEUVER_KEY.RuleCounterAllowsFreeStanceChange && r.value === true
  );
  if (!canFreeSwitch) return state;
  const doctrine = getComponent(state, reactorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const desired = switchToStanceId ?? doctrine?.settings?.[DND35E_MANEUVER_KEY.CounterStanceTargetSetting];
  if (typeof desired !== 'string' || !(ctx.rawDnd.knownStances ?? []).includes(desired)) return state;
  const stanceDef = sysContent.maneuvers?.[desired];
  if (!stanceDef || stanceDef.maneuverType !== 'stance') return state;
  const capacity = resolveMartialStanceCapacity(ctx.statModifiers, ctx.ruleOverrides, ctx.selfTags);
  if (!validateMartialStanceDistinctDiscipline(doctrine, stanceDef, capacity, sysContent).allowed) return state;
  let next = addComponent(
    state,
    reactorId,
    toggleConsoleStanceGroup(doctrine, DND35E_MANEUVER_KEY.StanceGroupMartial, desired, false, capacity.totalMaxStances)
  );
  const name = resolveEntityDisplayName(next, reactorId, 'Initiator');
  next = addMessage(next, `[Counter Stance] ${name} shifts into ${stanceDef.name}!`, MessageLogCategory.System);
  return next;
}

/** Commits action budget, card expenditure, pre-arm clear, floating text, and optional Counter Stance swap. */
export function commitMartialCounterState(params: {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly nextBudget: DnD35ActionBudget | undefined;
  readonly deckId: string;
  readonly maneuverDef: DnD35ManeuverDefinition;
  readonly policyKey: string;
  readonly switchToStanceId: string | undefined;
  readonly sysContent: DnD35SystemContent;
  readonly consumedFreeCounterLatch?: boolean | undefined;
}): GameState {
  let committed = params.consumedFreeCounterLatch
    ? commitFreeCounterLatch(params.state, params.reactorId)
    : commitValidatedActionBudget(params.state, params.reactorId, params.nextBudget);
  committed = expendTacticalDeckCard(committed, params.reactorId, params.deckId, params.maneuverDef.id).state;
  committed = clearPreArmedReactionPolicy(committed, params.reactorId, params.policyKey);
  committed = addFloatingText(committed, params.reactorId, 'COUNTER!', '#fbbf24');
  return maybeApplyCounterStance(committed, params.reactorId, params.switchToStanceId, params.sysContent);
}
