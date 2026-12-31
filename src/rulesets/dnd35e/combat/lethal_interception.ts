/**
 * @file Canonical SPOC Lethal-HP Interception Resolver (`evaluateLethalDamageInterception`).
 * Evaluates in priority order:
 * 1. Dormant contingency watchers stored on `ActiveStatusEffect.contingency` (e.g. *Fortunate Fate*).
 * 2. Active `suppress_hp_death_threshold` rule overrides (e.g. *Delay Death*).
 * 3. Armed off-turn Immediate Action spells (`on_lethal_hp_threshold`), honoring
 *    `auto_trigger`, `pre_arm_next_roll`, and `auto_pause_prompt` reaction modes.
 */

import { addComponent, getComponent, isPlayerEntity, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  clearPreArmedReactionPolicy,
  isPlayerOrCompanionReactor,
  raisePendingReactionPrompt,
  resolveReactionPolicyMode
} from '../../../systems/combat/reaction_prompt.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getPoolActionDescriptor } from './pool_action_descriptors.ts';
import {
  ComponentType,
  type FighterComponent,
  type InteractionChain,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { type EntityId, type GameState, type PendingReactionOption } from '../../../types/game-state.types.ts';
import { buildDnD35DeferredContext, buildDnD35ReactionOption } from '../types/dnd35e_reaction.types.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { isHostile } from '../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG, type DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { isEntityCurrentlyOnTurn } from '../cartridge/action_budget_hydration.ts';
import { validateImmediateOrSwiftAction } from './reaction_orchestrator.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { deactivateMartialStanceById, resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';
import { findActorResourcePoolDescriptor } from '../progression/ledger_resource_pools.ts';
import { triggerStatusEffectRelease } from '../magic/effect_lifecycle_resolver.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { applyResolvedSpellEffectsToTarget } from '../magic/spell_cast_effects.ts';
import { computeSpellRangeTiles, expendCasterSpellSlot, summarizeMetamagic } from '../magic/spell_cast_helpers.ts';
import { evaluateSpellEffectUnitsForTarget } from '../magic/spell_effects.ts';
import { resolveSpellEffectiveCasterLevel } from '../magic/spell_modifiers.ts';
import { computeClassLevelSlotSummaries, reconcilePreparedSlots } from '../magic/spellbook_slots.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ClassSpellbookState } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';
import { DND35E_DEATH_HP_THRESHOLD, evaluateVitalityStatus, resolveSavingThrow } from './damage_vitality.ts';
import { applyDnD35eHealingToActor } from './maneuver_healing.ts';

const DEFAULT_CONTINGENCY_HEAL_PER_CL = 10;
const DEFAULT_CONTINGENCY_HEAL_CAP = 150;
const POLICY_SPELL_PREFIX = 'spell:';

/** Outcome returned by `evaluateLethalDamageInterception`. */
export interface LethalInterceptionResult {
  readonly state: GameState;
  readonly deathPrevented: boolean;
  readonly promptedForReaction: boolean;
  readonly resultingHp: number;
  readonly autoStabilized?: boolean;
}

function findCastableClassForSpell(
  state: GameState,
  casterId: EntityId,
  spell: DnD35SpellDefinition,
  sysContent: DnD35SystemContent | undefined
): { readonly classId: string; readonly book: DnD35ClassSpellbookState } | undefined {
  const dndData = getDnD35EntityData(state, casterId);
  for (const [classId, book] of Object.entries(dndData.spellbooksByClass ?? {})) {
    if (book.castingMode === 'prepared') {
      const hydratedSlots =
        book.preparedSlots && book.preparedSlots.length > 0
          ? book.preparedSlots
          : reconcilePreparedSlots(
              book,
              computeClassLevelSlotSummaries(book, dndData, dndData.abilityScores, sysContent),
              sysContent?.spells
            );
      if (hydratedSlots.some((s) => s.preparedSpellId === spell.id && !s.expended)) {
        return { classId, book };
      }
      continue;
    }

    if (!book.knownSpellIds.includes(spell.id)) continue;
    const spellLvl = spell.levelByClass[classId] ?? spell.level;
    if (spellLvl > book.maxCastableSpellLevel) continue;
    const lvlKey = String(spellLvl);
    const maxDaily = book.spellsPerDay[lvlKey] ?? 0;
    const used = book.spontaneousSlotsUsedByLevel?.[lvlKey] ?? 0;
    if (maxDaily > 0 && used < maxDaily) {
      return { classId, book };
    }
  }
  return undefined;
}

function parseSpellIdFromPolicyKey(policyKey: string): string {
  return policyKey.startsWith(POLICY_SPELL_PREFIX) ? policyKey.slice(POLICY_SPELL_PREFIX.length) : policyKey;
}

/**
 * Executes an armed immediate-cast defensive spell (such as *Delay Death*) from `reactorId` onto `targetId`,
 * consuming one spell slot and an off-turn (or on-turn) Immediate Action and applying the spell's resolved effects.
 */
export function executeArmedImmediateSpellOption(params: {
  readonly state: GameState;
  readonly reactorId: EntityId;
  readonly targetId: EntityId;
  readonly spellId: string;
  readonly preferredClassId?: string | undefined;
  readonly policyKey?: string | undefined;
  readonly isOnTurn?: boolean | undefined;
}): { readonly state: GameState; readonly success: boolean } {
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const spell = sysContent?.spells?.[params.spellId];
  if (!spell) return { state: params.state, success: false };

  const reactorDag = evaluateDnD35eEntityDAG(params.state, params.reactorId);
  if (!reactorDag) return { state: params.state, success: false };

  const isOnTurn = params.isOnTurn === true;
  const immCheck = validateImmediateOrSwiftAction(params.state, params.reactorId, 'immediate', {
    isOnTurn,
    enforceMode: 'always'
  });
  if (!immCheck.allowed) {
    return {
      state: addMessage(
        params.state,
        `${spell.name}: No Immediate Action available this round.`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  const slotCandidate =
    params.preferredClassId && reactorDag.dndData.spellbooksByClass?.[params.preferredClassId]
      ? { classId: params.preferredClassId, book: reactorDag.dndData.spellbooksByClass[params.preferredClassId]! }
      : findCastableClassForSpell(params.state, params.reactorId, spell, sysContent);
  if (!slotCandidate) {
    return {
      state: addMessage(params.state, `${spell.name}: No spell slot remaining.`, MessageLogCategory.System),
      success: false
    };
  }

  const slotRes = expendCasterSpellSlot(
    slotCandidate.book,
    spell,
    { classId: slotCandidate.classId, spellId: spell.id },
    0,
    params.state,
    params.reactorId,
    sysContent
  );
  if (!slotRes.ok) {
    return {
      state: addMessage(params.state, slotRes.reason ?? `${spell.name}: No slot available.`, MessageLogCategory.System),
      success: false
    };
  }

  const rawReactorDnd = getDnD35EntityData(params.state, params.reactorId);
  let nextState = setDnD35EntityData(params.state, params.reactorId, {
    ...rawReactorDnd,
    spellbooksByClass: {
      ...(rawReactorDnd.spellbooksByClass ?? {}),
      [slotCandidate.classId]: slotRes.updatedBook
    },
    ...(immCheck.nextBudget !== undefined ? { actionBudget: immCheck.nextBudget } : {})
  });

  if (params.policyKey) {
    nextState = clearPreArmedReactionPolicy(nextState, params.reactorId, params.policyKey);
  }

  const noMeta = summarizeMetamagic(undefined, sysContent).flags;
  const casterMods = reactorDag.statModifiers ?? reactorDag.dndData.statModifiers ?? [];
  const chassis = aggregateProgressionChassis(reactorDag.dndData.tracks, 0);
  const effectiveCl = resolveSpellEffectiveCasterLevel(spell, slotCandidate.book.effectiveCasterLevel, casterMods, {
    casterSelfTags: reactorDag.selfTags,
    metamagic: noMeta,
    actorTotalHd: chassis.totalHD,
    castingClassId: slotCandidate.classId
  });
  const targetDag = evaluateDnD35eEntityDAG(nextState, params.targetId);
  const units = evaluateSpellEffectUnitsForTarget(spell, {
    casterSelfTags: reactorDag.selfTags,
    targetTags: targetDag?.selfTags ?? [],
    metamagic: noMeta,
    casterLevel: effectiveCl
  });

  const targetPosComp = getComponent(nextState, params.targetId, ComponentType.Position) as
    PositionComponent | undefined;
  const targetPos = targetPosComp
    ? { x: targetPosComp.x, y: targetPosComp.y, z: targetPosComp.z ?? 0 }
    : { x: 0, y: 0 };
  const govAbMod =
    reactorDag.dagResult.effectiveAbilityModifiers[
      slotCandidate.book.saveDcAbility ?? slotCandidate.book.governingAbility
    ] ?? 0;
  const castId = `imm_${nextState.globalTurn}_${nextState.messages.length}_${spell.id}`;

  nextState = applyResolvedSpellEffectsToTarget({
    state: nextState,
    casterId: params.reactorId,
    targetId: params.targetId,
    targetPos,
    spell,
    units,
    casterLevel: effectiveCl,
    castId,
    metamagic: noMeta,
    casterAbilityMod: govAbMod,
    totalBab: chassis.totalBab,
    saveResultByUnitId: {},
    sysContent
  });

  const reactorName = resolveEntityDisplayName(nextState, params.reactorId, 'Caster');
  const targetName = resolveEntityDisplayName(nextState, params.targetId, 'Ally');
  nextState = addFloatingText(nextState, params.targetId, spell.name.toUpperCase(), '#a29bfe');
  nextState = addMessage(
    nextState,
    `[Immediate Action] ${reactorName} casts ${spell.name} on ${params.reactorId === params.targetId ? 'self' : targetName}!`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

/**
 * Evaluates active contingency healing/curing, active death-threshold suppression, and armed
 * off-turn Immediate Action rescue spells before lethal death is committed on `entityId`.
 */
export function evaluateLethalDamageInterception(params: {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly newHp: number;
  readonly previousHp?: number | undefined;
  readonly incomingDamage?: number | undefined;
  readonly realHpDamageApplied?: number | undefined;
  readonly tempHpAbsorbed?: number | undefined;
  readonly forcedDefensiveSaveRoll?: number | undefined;
  readonly killerId?: EntityId | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly defenderDag?: DnD35EntityDAGResult | undefined;
}): LethalInterceptionResult {
  let nextState = params.state;
  const { entityId } = params;
  const targetName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
  const dndData = getDnD35EntityData(nextState, entityId);
  const conIsNull = dndData.abilityScores?.con?.base === null;
  const initialDag = params.defenderDag ?? evaluateDnD35eEntityDAG(nextState, entityId);
  const deathThreshold = initialDag?.dagResult.deathHpThreshold ?? DND35E_DEATH_HP_THRESHOLD;

  // 1. Dormant Contingency Watcher (e.g. Fortunate Fate) & Generic Trigger-Release Watchers (Gap 25)
  const relSysContent = getDnD35SystemContent(nextState.campaign) ?? undefined;
  const relRes = triggerStatusEffectRelease(nextState, entityId, 'on_lethal_hp_threshold', {
    onSpawnedEffect: ({ state: s, actorId: targetId, effect, triggerRelease }) => {
      let updated = s;
      const cl = Math.max(1, effect.casterLevel ?? 1);
      if (triggerRelease.releasePowerId) {
        const power = relSysContent?.psionicPowers?.[triggerRelease.releasePowerId];
        if (power) {
          if (power.healDice || power.baseHealDiceCount > 0) {
            const expr = power.healDice ?? `${power.baseHealDiceCount}d${power.healDieSides}`;
            const healTotal = Math.max(1, evaluateDiceExpression(expr).total);
            updated = applyDnD35eHealingToActor(updated, targetId, healTotal, {
              allowHealDead: true,
              sourceKind: 'psionic'
            }).state;
          }
          if (power.modifiers.length > 0) {
            const sourcePath = `psionic:${power.id}`;
            const curTgt = getDnD35EntityData(updated, targetId);
            const cleanedMods = revokeModifiersByPathPrefix(curTgt.statModifiers ?? [], sourcePath);
            const mods = power.modifiers.map((m) => ({
              targetStat: m.target,
              value: m.value,
              bonusType: m.type,
              sourceId: `${sourcePath}:${m.id}`,
              sourcePath: `${sourcePath}/${m.id}`,
              origin: 'su' as const
            }));
            updated = setDnD35EntityData(updated, targetId, { ...curTgt, statModifiers: [...cleanedMods, ...mods] });
          }
          updated = addMessage(
            updated,
            `[Contingency] ${targetName}'s contingent ${power.name} manifests!`,
            MessageLogCategory.CombatHit
          );
        }
      }
      if (triggerRelease.releaseSpellId) {
        const spell = relSysContent?.spells?.[triggerRelease.releaseSpellId];
        if (spell) {
          const tgtPos = getComponent(updated, targetId, ComponentType.Position) as PositionComponent | undefined;
          const pos = tgtPos ? { x: tgtPos.x, y: tgtPos.y } : { x: 0, y: 0 };
          const units = evaluateSpellEffectUnitsForTarget(spell, {
            casterLevel: cl,
            metamagic: summarizeMetamagic(undefined, relSysContent).flags
          });
          updated = applyResolvedSpellEffectsToTarget({
            state: updated,
            casterId: effect.sourceEntityId ?? targetId,
            targetId,
            targetPos: pos,
            spell,
            units,
            casterLevel: cl,
            castId: `contingency_release_${updated.globalTurn}_${spell.id}`,
            metamagic: summarizeMetamagic(undefined, relSysContent).flags,
            casterAbilityMod: 0,
            totalBab: 0,
            saveResultByUnitId: {},
            sysContent: relSysContent
          });
          updated = addMessage(
            updated,
            `[Contingency] ${targetName}'s contingent ${spell.name} discharges!`,
            MessageLogCategory.CombatHit
          );
        }
      }
      return updated;
    }
  });
  nextState = relRes.state;
  const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const contingencyStatus = statuses?.activeEffects.find(
    (eff) => eff.contingency?.trigger === 'on_lethal_hp_threshold' && (eff.duration > 0 || eff.isPermanent === true)
  );

  if (contingencyStatus?.contingency) {
    const spec = contingencyStatus.contingency;
    const cl = contingencyStatus.casterLevel ?? 1;
    const healAmount =
      spec.flatHeal ??
      Math.min(spec.healCap ?? DEFAULT_CONTINGENCY_HEAL_CAP, (spec.healPerCl ?? DEFAULT_CONTINGENCY_HEAL_PER_CL) * cl);

    const curedIds = new Set(spec.cureConditionIds ?? []);
    if (curedIds.size > 0 || spec.consumesStatus) {
      const latestDnd = getDnD35EntityData(nextState, entityId);
      let nextModifiers = latestDnd.statModifiers ?? [];
      if (spec.consumesStatus && contingencyStatus.sourcePath) {
        nextModifiers = revokeModifiersByPathPrefix(nextModifiers, contingencyStatus.sourcePath);
      }

      const latestStatuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      if (latestStatuses) {
        const remainingEffects = latestStatuses.activeEffects.filter((eff) => {
          if (spec.consumesStatus && eff.effectId === contingencyStatus.effectId) return false;
          if (eff.linkedConditionId && curedIds.has(eff.linkedConditionId)) {
            if (eff.sourcePath) {
              nextModifiers = revokeModifiersByPathPrefix(nextModifiers, eff.sourcePath);
            }
            return false;
          }
          if (curedIds.has(eff.effectId)) return false;
          return true;
        });
        if (remainingEffects.length === 0) {
          nextState = removeComponent(nextState, entityId, ComponentType.StatusEffects);
        } else {
          nextState = addComponent(nextState, entityId, { ...latestStatuses, activeEffects: remainingEffects });
        }
      }

      const nextConditions = latestDnd.conditions.filter((cond) => !curedIds.has(cond));
      nextState = setDnD35EntityData(nextState, entityId, {
        ...latestDnd,
        conditions: nextConditions,
        statModifiers: nextModifiers
      });
    }

    const healRes = applyDnD35eHealingToActor(nextState, entityId, healAmount, {
      allowHealDead: true,
      sourceKind: 'spell',
      spellSubschool: 'healing'
    });
    nextState = healRes.state;
    const contingencyBanner = `${(contingencyStatus.displayName ?? 'CONTINGENCY').toUpperCase()}!`;
    nextState = addFloatingText(nextState, entityId, contingencyBanner, '#facc15');
    nextState = addMessage(
      nextState,
      `[Contingency] ${contingencyStatus.displayName ?? contingencyStatus.effectId} triggers for ${targetName} (+${healAmount} HP)!`,
      MessageLogCategory.CombatHit
    );

    const postHealFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    const resultingHp = postHealFighter?.hp ?? params.newHp;
    const postDag = evaluateDnD35eEntityDAG(nextState, entityId);
    const postSuppress =
      postDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true) ??
      false;
    const postDiehard =
      postDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true) ??
      false;
    const postVitality = evaluateVitalityStatus(
      resultingHp,
      getDnD35EntityData(nextState, entityId).nonlethalDamage,
      getDnD35EntityData(nextState, entityId).isStable,
      conIsNull,
      postDag?.dagResult.deathHpThreshold ?? deathThreshold,
      { suppressDeathThreshold: postSuppress, hasDiehard: postDiehard }
    );
    const isPlayer = isPlayerEntity(nextState, entityId);
    const survived = postVitality.status !== 'dead' && (isPlayer || resultingHp > 0 || postSuppress);
    if (survived) {
      return {
        state: nextState,
        deathPrevented: true,
        promptedForReaction: false,
        resultingHp
      };
    }
  }

  // 2. Active Death-Threshold Suppression (e.g. Delay Death)
  const latestFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const currentHp = latestFighter?.hp ?? params.newHp;
  const liveDag = evaluateDnD35eEntityDAG(nextState, entityId) ?? initialDag;
  const activeSuppress =
    liveDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true) ??
    false;
  if (activeSuppress) {
    nextState = addFloatingText(nextState, entityId, 'DEATH DELAYED', '#facc15');
    nextState = addMessage(
      nextState,
      `${targetName} cheats death while death-delaying magic persists (${currentHp} HP)!`,
      MessageLogCategory.System
    );
    return {
      state: nextState,
      deathPrevented: true,
      promptedForReaction: false,
      resultingHp: currentHp
    };
  }

  // 2.5. Defensive Roll (Rogue special ability / class selection) — once per day/pool charge when blow would drop HP <= 0
  const incomingDamage = params.incomingDamage ?? 0;
  const hasDefensiveRoll =
    liveDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.DefensiveRollInterception && r.value === true) ??
    false;
  const poolComp = getComponent(nextState, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const defensivePool = poolComp?.pools['defensive_roll'];
  if (hasDefensiveRoll && incomingDamage > 0 && defensivePool && defensivePool.current > 0 && latestFighter) {
    const spent = consumeResourcePool(nextState, entityId, 'defensive_roll', 1);
    if (spent.allowed) {
      nextState = spent.state;
      const refMod = liveDag?.dagResult.saves.ref ?? 0;
      const saveOutcome = resolveSavingThrow({
        saveType: 'ref',
        baseSave: refMod,
        abilityModifier: 0,
        dc: incomingDamage,
        ...(params.forcedDefensiveSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedDefensiveSaveRoll } : {})
      });
      if (saveOutcome.success) {
        const reducedAmount = Math.floor(incomingDamage / 2);
        const realHpRestoreCap =
          params.realHpDamageApplied !== undefined
            ? Math.min(reducedAmount, params.realHpDamageApplied)
            : reducedAmount;
        const restoredHp = Math.min(latestFighter.maxHp, latestFighter.hp + realHpRestoreCap);
        nextState = addComponent(nextState, entityId, { ...latestFighter, hp: restoredHp });
        const tempHpRefund =
          params.tempHpAbsorbed !== undefined
            ? Math.min(params.tempHpAbsorbed, Math.max(0, reducedAmount - realHpRestoreCap))
            : 0;
        if (tempHpRefund > 0) {
          const curDnd = getDnD35EntityData(nextState, entityId);
          nextState = setDnD35EntityData(nextState, entityId, {
            ...curDnd,
            tempHp: (curDnd.tempHp ?? 0) + tempHpRefund
          });
        }
        nextState = addFloatingText(nextState, entityId, 'DEFENSIVE ROLL!', '#38bdf8');
        nextState = addMessage(
          nextState,
          `${targetName} executes a Defensive Roll (Reflex ${saveOutcome.total} vs DC ${incomingDamage}), halving the blow (${reducedAmount} damage prevented)!`,
          MessageLogCategory.CombatHit
        );
        const postDefVitality = evaluateVitalityStatus(
          restoredHp,
          getDnD35EntityData(nextState, entityId).nonlethalDamage,
          getDnD35EntityData(nextState, entityId).isStable,
          conIsNull,
          liveDag?.dagResult.deathHpThreshold ?? deathThreshold,
          { suppressDeathThreshold: activeSuppress, hasDiehard: false }
        );
        if (postDefVitality.status !== 'dead' && (isPlayerEntity(nextState, entityId) || restoredHp > 0)) {
          return {
            state: nextState,
            deathPrevented: true,
            promptedForReaction: false,
            resultingHp: restoredHp
          };
        }
      } else {
        nextState = addMessage(
          nextState,
          `${targetName} fails a Defensive Roll (Reflex ${saveOutcome.total} vs DC ${incomingDamage}).`,
          MessageLogCategory.CombatHit
        );
      }
    }
  }

  // 2.6. Immortal Fortitude / lethal_save_survive_at_1hp rule override
  const fighterForSurvive = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const surviveSys = getDnD35SystemContent(nextState.campaign);
  const surviveStanceDef = resolveActiveMartialStanceDefinitions(nextState, entityId, surviveSys).find(
    (s) => s.stanceProfile?.lethalSaveSurviveConfig !== undefined
  );
  const surviveCfg = surviveStanceDef?.stanceProfile?.lethalSaveSurviveConfig;
  const hasLethalSurviveSave =
    surviveCfg !== undefined ||
    (liveDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.LethalSaveSurviveAt1Hp && r.value === true) ??
      false);
  const triggerHpThreshold = surviveCfg?.triggerAtHpOrBelow ?? deathThreshold;
  if (hasLethalSurviveSave && fighterForSurvive && params.newHp <= triggerHpThreshold) {
    const surviveDc =
      surviveCfg?.dcMode === 'negative_hp'
        ? Math.max(1, -params.newHp)
        : Math.max(10, params.realHpDamageApplied ?? params.incomingDamage ?? 10);
    const fortMod = liveDag?.dagResult.saves.fort ?? 0;
    const fortOutcome = resolveSavingThrow({
      saveType: 'fort',
      baseSave: fortMod,
      abilityModifier: 0,
      dc: surviveDc,
      ...(params.forcedDefensiveSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedDefensiveSaveRoll } : {})
    });
    if (surviveStanceDef && surviveCfg?.maxAttemptsBeforeEndStance !== undefined) {
      const curDnd = getDnD35EntityData(nextState, entityId);
      const prevAttempts = curDnd.stanceLethalSaveAttempts?.[surviveStanceDef.id] ?? 0;
      const nextAttempts = prevAttempts + 1;
      nextState = setDnD35EntityData(nextState, entityId, {
        ...curDnd,
        stanceLethalSaveAttempts: {
          ...(curDnd.stanceLethalSaveAttempts ?? {}),
          [surviveStanceDef.id]: nextAttempts
        }
      });
      if (nextAttempts >= surviveCfg.maxAttemptsBeforeEndStance) {
        nextState = deactivateMartialStanceById(nextState, entityId, surviveStanceDef.id);
        const afterDnd = getDnD35EntityData(nextState, entityId);
        if (afterDnd.stanceLethalSaveAttempts && afterDnd.stanceLethalSaveAttempts[surviveStanceDef.id] !== undefined) {
          const clearedAttempts: Record<string, number> = { ...afterDnd.stanceLethalSaveAttempts };
          delete clearedAttempts[surviveStanceDef.id];
          if (Object.keys(clearedAttempts).length === 0) {
            const { stanceLethalSaveAttempts: _cleared, ...rest } = afterDnd;
            nextState = setDnD35EntityData(nextState, entityId, rest);
          } else {
            nextState = setDnD35EntityData(nextState, entityId, {
              ...afterDnd,
              stanceLethalSaveAttempts: clearedAttempts
            });
          }
        }
        nextState = addMessage(
          nextState,
          `[Stance Ended] ${targetName}'s ${surviveStanceDef.name} ends after ${nextAttempts} death-defying saving throws.`,
          MessageLogCategory.System
        );
      }
    }
    if (fortOutcome.success) {
      nextState = addComponent(nextState, entityId, { ...fighterForSurvive, hp: 1 });
      nextState = addFloatingText(nextState, entityId, 'UNDYING!', '#fbbf24');
      nextState = addMessage(
        nextState,
        `${targetName} refuses death (Fortitude ${fortOutcome.total} vs DC ${surviveDc}), surviving at 1 HP!`,
        MessageLogCategory.System
      );
      return {
        state: nextState,
        deathPrevented: true,
        promptedForReaction: false,
        resultingHp: 1
      };
    }
    nextState = addMessage(
      nextState,
      `${targetName} fails to resist the lethal blow (Fortitude ${fortOutcome.total} vs DC ${surviveDc}).`,
      MessageLogCategory.CombatHit
    );
  }

  // 2.75. Declarative lethal_stabilize_intercept resource pool reactions (e.g. Tempting Fate)
  const interceptSys = getDnD35SystemContent(nextState.campaign) ?? undefined;
  const currentFighterForPool = getComponent(nextState, entityId, ComponentType.Fighter) as
    FighterComponent | undefined;
  const currentPoolComp = getComponent(nextState, entityId, ComponentType.ResourcePool) as
    ResourcePoolComponent | undefined;
  if (currentFighterForPool && currentPoolComp && interceptSys) {
    const currentDndForPool = getDnD35EntityData(nextState, entityId);
    const currentStatusForPool = getComponent(nextState, entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const preHitHp = params.previousHp ?? currentFighterForPool.hp + (params.realHpDamageApplied ?? 0);
    for (const [poolId, poolEntry] of Object.entries(currentPoolComp.pools)) {
      if (poolEntry.current <= 0) continue;
      const poolDesc = findActorResourcePoolDescriptor(currentDndForPool, poolId, interceptSys, currentStatusForPool);
      const poolAction = poolDesc?.poolDesc.poolAction;
      if (
        getPoolActionDescriptor(poolAction)?.reactionFamily !== 'lethal_stabilize_intercept' ||
        poolAction?.kind !== 'lethal_stabilize_intercept'
      )
        continue;
      if (preHitHp < poolAction.minPreviousHp) continue;

      const immCheck = validateImmediateOrSwiftAction(
        nextState,
        entityId,
        poolAction.actionCost === 'immediate' ? 'immediate' : 'free'
      );
      if (!immCheck.allowed) continue;

      const spentPool = consumeResourcePool(nextState, entityId, poolId, 1);
      if (!spentPool.allowed) continue;
      nextState = spentPool.state;

      const clampedHp = Math.max(currentFighterForPool.hp, poolAction.clampHp);
      nextState = addComponent(nextState, entityId, {
        ...currentFighterForPool,
        hp: clampedHp
      });
      const updatedDnd = getDnD35EntityData(nextState, entityId);
      nextState = setDnD35EntityData(nextState, entityId, {
        ...updatedDnd,
        ...(immCheck.nextBudget !== undefined ? { actionBudget: immCheck.nextBudget } : {}),
        ...(poolAction.autoStabilize ? { isStable: true } : {})
      });
      const poolLabel = poolEntry.label ?? poolDesc?.label ?? poolId.replace(/_/g, ' ');
      nextState = addFloatingText(nextState, entityId, poolLabel.toUpperCase(), '#fbbf24');
      nextState = addMessage(
        nextState,
        `[${poolLabel}] ${targetName} defies death, dropping only to ${clampedHp} HP${poolAction.autoStabilize ? ' (stable)' : ''}!`,
        MessageLogCategory.CombatHit
      );
      return {
        state: nextState,
        deathPrevented: true,
        promptedForReaction: false,
        resultingHp: clampedHp,
        ...(poolAction.autoStabilize ? { autoStabilized: true } : {})
      };
    }
  }

  // 3. Armed Immediate Reaction Spells (victim first, then nearby living allies)
  const sysContent = interceptSys ?? getDnD35SystemContent(nextState.campaign);
  if (!sysContent?.spells) {
    return { state: nextState, deathPrevented: false, promptedForReaction: false, resultingHp: currentHp };
  }

  const candidateReactors: EntityId[] = [entityId];
  for (const candId of nextState.entities) {
    if (candId === entityId) continue;
    const candFighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!candFighter || candFighter.hp <= 0) continue;
    if (isHostile(nextState, entityId, candId)) continue;
    candidateReactors.push(candId);
  }

  const victimPos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
  const promptOptions: Array<
    PendingReactionOption & {
      readonly reactorId: EntityId;
      readonly policyMode: 'auto_trigger' | 'auto_pause_prompt' | 'pre_arm_next_roll';
    }
  > = [];

  for (const reactorId of candidateReactors) {
    const doctrine = getComponent(nextState, reactorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const policies = doctrine?.reactionPolicies;
    if (!policies) continue;

    const reactorDag = evaluateDnD35eEntityDAG(nextState, reactorId);
    if (!reactorDag) continue;
    const reactorOnTurn = isEntityCurrentlyOnTurn(nextState, reactorId);
    if (
      !validateImmediateOrSwiftAction(nextState, reactorId, 'immediate', {
        isOnTurn: reactorOnTurn,
        enforceMode: 'always'
      }).allowed
    ) {
      continue;
    }

    const reactorPos = getComponent(nextState, reactorId, ComponentType.Position) as PositionComponent | undefined;

    for (const [policyKey, policy] of Object.entries(policies)) {
      if (!policy.enabled || policy.trigger !== 'on_lethal_hp_threshold') continue;
      const spellId = parseSpellIdFromPolicyKey(policyKey);
      const spell = sysContent.spells[spellId];
      if (!spell || spell.castingTime !== 'immediate') continue;
      if (!spell.immediateReaction?.triggerWindows.includes('on_lethal_hp_threshold')) continue;
      if (reactorId !== entityId && !spell.immediateReaction.allowProtectAlly) continue;

      const { eligible, mode } = resolveReactionPolicyMode(policy, 'auto_trigger');
      if (!eligible) continue;

      const slotCandidate = findCastableClassForSpell(nextState, reactorId, spell, sysContent);
      if (!slotCandidate) continue;

      const casterMods = reactorDag.statModifiers ?? reactorDag.dndData.statModifiers ?? [];
      const chassis = aggregateProgressionChassis(reactorDag.dndData.tracks, 0);
      const effectiveCl = resolveSpellEffectiveCasterLevel(spell, slotCandidate.book.effectiveCasterLevel, casterMods, {
        casterSelfTags: reactorDag.selfTags,
        metamagic: summarizeMetamagic(undefined, sysContent).flags,
        actorTotalHd: chassis.totalHD,
        castingClassId: slotCandidate.classId
      });

      if (reactorId !== entityId && victimPos && reactorPos) {
        const maxRangeFt =
          spell.immediateReaction.maxRangeFtOverride ??
          computeSpellRangeTiles(spell.range, effectiveCl) * FEET_PER_GRID_SQUARE;
        const distFt = measureFootprintToFootprintDistanceFt(
          reactorPos.x,
          reactorPos.y,
          Math.max(1, reactorPos.footprintWidth ?? 1),
          Math.max(1, reactorPos.footprintHeight ?? 1),
          victimPos.x,
          victimPos.y,
          Math.max(1, victimPos.footprintWidth ?? 1),
          Math.max(1, victimPos.footprintHeight ?? 1)
        );
        if (distFt > maxRangeFt) continue;
      }

      if (mode !== 'auto_pause_prompt') {
        const execRes = executeArmedImmediateSpellOption({
          state: nextState,
          reactorId,
          targetId: entityId,
          spellId: spell.id,
          preferredClassId: slotCandidate.classId,
          policyKey,
          isOnTurn: reactorOnTurn
        });
        if (execRes.success) {
          return {
            state: execRes.state,
            deathPrevented: true,
            promptedForReaction: false,
            resultingHp: currentHp
          };
        }
      } else if (isPlayerOrCompanionReactor(nextState, reactorId)) {
        const reactorName = resolveEntityDisplayName(nextState, reactorId, 'Caster');
        promptOptions.push({
          ...buildDnD35ReactionOption(
            {
              optionId: `spell:${reactorId}:${spell.id}`,
              reactionKey: policyKey,
              label: `Cast ${spell.name}${reactorId === entityId ? '' : ` (${reactorName})`}`,
              detail: `Immediate Action — Prevent lethal death for ${targetName} (${currentHp} HP)`,
              actionCost: 'immediate',
              reactorId
            },
            {
              kind: 'spell',
              spellId: spell.id,
              classId: slotCandidate.classId
            }
          ),
          reactorId,
          policyMode: mode
        });
      }
    }
  }

  if (promptOptions.length > 0 && nextState.pendingReactionPrompt === undefined) {
    const first = promptOptions[0]!;
    const cleanOptions: PendingReactionOption[] = promptOptions.map(({ policyMode: _m, ...rest }) => rest);
    const pausedState = raisePendingReactionPrompt(nextState, {
      reactorId: first.reactorId,
      trigger: 'on_lethal_hp_threshold',
      title: `Lethal Damage Opportunity (${targetName})`,
      summary: `${targetName} dropped to ${currentHp} HP! Cast an immediate rescue reaction before death resolves?`,
      options: cleanOptions,
      deferredContext: buildDnD35DeferredContext({
        kind: 'lethal_damage',
        victimId: entityId,
        newHp: currentHp,
        ...(params.killerId !== undefined ? { killerId: params.killerId } : {}),
        ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
      }),
      logDetail: `${first.label} to save ${targetName}!`
    });
    return {
      state: pausedState,
      deathPrevented: true,
      promptedForReaction: true,
      resultingHp: currentHp
    };
  }

  return { state: nextState, deathPrevented: false, promptedForReaction: false, resultingHp: currentHp };
}
