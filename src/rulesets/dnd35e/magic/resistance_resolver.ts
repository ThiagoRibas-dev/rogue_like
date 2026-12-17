/**
 * @file Single-Point-of-Contact (SPOC) `PR <-> SR` Transparency & Resistance Resolver (`resistance_resolver.ts`).
 * Computes effective Spell Resistance (SR) and Power Resistance (PR) honoring campaign
 * `psionicsMagicTransparency` (`true`: `Math.max(SR, PR)`; `false`: domain-separated).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { ComponentType, type StatusEffectsComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { consumeStandardActionFromBudget, createRoundActionBudget, useImmediateAction } from '../action_economy.ts';
import { DND35E_PSIONICS_KEY, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { rollD20 } from '../math/dice.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData, resolveDnD35eRulesetOptions, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35RulesetOptions } from '../types/dnd35e_system.types.ts';

/** Effect domain checked against target resistance (`'magic'` for spells/SLAs, `'psionic'` for powers/PLAs). */
export type ResistanceEffectDomain = 'magic' | 'psionic';

/** Resolved effective SR / PR breakdown for an actor against a specific effect. */
export interface EffectiveResistanceResult {
  readonly effectiveResistance: number;
  readonly rawSr: number;
  readonly rawPr: number;
  readonly transparencyActive: boolean;
  readonly voluntarilyLowered?: boolean | undefined;
}

/**
 * Pure resistance evaluator computing SR, PR, and `psionicsMagicTransparency` resolution
 * from target `DnD35EntityData` + conditional/active modifiers + campaign ruleset options.
 */
export function resolveActorSpellAndPowerResistance(params: {
  readonly targetDndData: Partial<DnD35EntityData>;
  readonly targetModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly targetSelfTags?: ReadonlyArray<string> | undefined;
  readonly casterSelfTags?: ReadonlyArray<string> | undefined;
  readonly effectTags?: ReadonlyArray<string> | undefined;
  readonly domain: ResistanceEffectDomain;
  readonly rulesetOptions?: Pick<DnD35RulesetOptions, 'psionicsMagicTransparency'> | undefined;
  readonly activeStatuses?:
    ReadonlyArray<{ readonly effectId: string; readonly casterLevel?: number | undefined }> | undefined;
  readonly currentTurn?: number | undefined;
}): EffectiveResistanceResult {
  const transparencyActive = params.rulesetOptions?.psionicsMagicTransparency ?? true;
  const suppressedUntil = params.targetDndData.srSuppressedUntilTurn;
  if (suppressedUntil !== undefined && (params.currentTurn === undefined || params.currentTurn < suppressedUntil)) {
    return {
      effectiveResistance: 0,
      rawSr: 0,
      rawPr: 0,
      transparencyActive,
      voluntarilyLowered: true
    };
  }

  const mods = params.targetModifiers ?? params.targetDndData.statModifiers ?? [];
  const ctx = {
    ...(params.targetSelfTags !== undefined ? { selfTags: params.targetSelfTags } : {}),
    ...(params.casterSelfTags !== undefined ? { targetTags: params.casterSelfTags } : {}),
    ...(params.effectTags !== undefined ? { effectTags: params.effectTags } : {})
  };

  const baseSr = params.targetDndData.spellResistance ?? 0;
  const condSr = resolveTypedModifiers(
    mods.filter((m) => m.targetStat === 'spell_resistance'),
    ctx
  );
  let rawSr = Math.max(baseSr, condSr);

  const basePr = params.targetDndData.powerResistance ?? 0;
  const condPr = resolveTypedModifiers(
    mods.filter((m) => m.targetStat === 'power_resistance'),
    ctx
  );
  let rawPr = Math.max(basePr, condPr);

  for (const st of params.activeStatuses ?? []) {
    if (st.casterLevel !== undefined && st.casterLevel > 0) {
      if (st.effectId.startsWith(DND35E_PSIONICS_KEY.ReactivePrStatusPrefix)) {
        rawPr = Math.max(rawPr, st.casterLevel);
      }
      if (st.effectId.startsWith(DND35E_PSIONICS_KEY.ReactiveSrStatusPrefix)) {
        rawSr = Math.max(rawSr, st.casterLevel);
      }
    }
  }

  for (const mod of mods) {
    if (mod.targetStat !== 'spell_resistance_floor' && mod.targetStat !== 'power_resistance_floor') continue;
    if (mod.condition && !matchesEntityTagCondition(mod.condition, ctx.targetTags, ctx.effectTags, ctx.selfTags)) {
      continue;
    }
    if (mod.targetStat === 'spell_resistance_floor') rawSr = Math.max(rawSr, mod.value);
    if (mod.targetStat === 'power_resistance_floor') rawPr = Math.max(rawPr, mod.value);
  }

  if (rawSr > 0) {
    const srBonus = resolveTypedModifiers(
      mods.filter((m) => m.targetStat === 'spell_resistance_bonus'),
      ctx
    );
    rawSr = Math.max(0, rawSr + srBonus);
  }
  if (rawPr > 0) {
    const prBonus = resolveTypedModifiers(
      mods.filter((m) => m.targetStat === 'power_resistance_bonus'),
      ctx
    );
    rawPr = Math.max(0, rawPr + prBonus);
  }

  const effectiveResistance = transparencyActive ? Math.max(rawSr, rawPr) : params.domain === 'psionic' ? rawPr : rawSr;

  return {
    effectiveResistance,
    rawSr,
    rawPr,
    transparencyActive
  };
}

/**
 * SPOC entry point resolving a target entity's effective SR or PR against an incoming `'magic'` or `'psionic'`
 * effect in live `GameState`, honoring campaign `psionicsMagicTransparency` (`DEFAULT_DND35E_RULESET_OPTIONS.psionicsMagicTransparency`).
 */
export function resolveEffectiveResistanceAgainstEffect(
  state: GameState,
  targetId: EntityId,
  domain: ResistanceEffectDomain,
  options?: {
    readonly targetDndData?: Partial<DnD35EntityData> | undefined;
    readonly targetModifiers?: ReadonlyArray<StatModifier> | undefined;
    readonly targetSelfTags?: ReadonlyArray<string> | undefined;
    readonly casterSelfTags?: ReadonlyArray<string> | undefined;
    readonly effectTags?: ReadonlyArray<string> | undefined;
  }
): EffectiveResistanceResult {
  const targetDndData = options?.targetDndData ?? getDnD35EntityData(state, targetId);
  const statusComp = getComponent(state, targetId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const rulesetOptions = resolveDnD35eRulesetOptions(state.campaign);

  return resolveActorSpellAndPowerResistance({
    targetDndData,
    targetModifiers: options?.targetModifiers ?? targetDndData.statModifiers,
    targetSelfTags: options?.targetSelfTags,
    casterSelfTags: options?.casterSelfTags,
    effectTags: options?.effectTags,
    domain,
    rulesetOptions,
    activeStatuses: statusComp?.activeEffects,
    currentTurn: state.globalTurn
  });
}

/**
 * Voluntarily lowers (or restores) an actor's Spell Resistance until the start of their next turn (`B3.9`, PHB p. 177).
 * Standard action by default, or an Immediate action when `useImmediateAction === true` and backed by
 * `DND35E_RULE_KEY.ImmediateVoluntarySrToggle` (e.g., *Reactive Resistance*).
 */
export function toggleVoluntarySpellResistance(
  state: GameState,
  actorId: EntityId,
  options?: {
    readonly suppressed?: boolean | undefined;
    readonly useImmediateAction?: boolean | undefined;
    readonly ruleOverrides?: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }> | undefined;
  }
): {
  readonly ok: boolean;
  readonly state: GameState;
  readonly actionUsed: 'standard' | 'immediate' | 'none';
  readonly reason?: string | undefined;
} {
  const dndData = getDnD35EntityData(state, actorId);
  const actorName = resolveEntityDisplayName(state, actorId, 'Actor');

  if (options?.suppressed === false) {
    const { srSuppressedUntilTurn: _cleared, ...restDnd } = dndData;
    const nextState = setDnD35EntityData(state, actorId, restDnd);
    return {
      ok: true,
      state: addMessage(nextState, `${actorName} raises Spell Resistance again.`, MessageLogCategory.System),
      actionUsed: 'none'
    };
  }

  const wantsImmediate = options?.useImmediateAction === true;
  if (wantsImmediate) {
    const overrides = options?.ruleOverrides ?? [];
    const canImmediate = overrides.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.ImmediateVoluntarySrToggle && r.value === true
    );
    if (!canImmediate) {
      return {
        ok: false,
        state,
        actionUsed: 'none',
        reason: 'Lowering Spell Resistance as an immediate action requires Reactive Resistance.'
      };
    }
  }

  const budget = dndData.actionBudget ?? createRoundActionBudget({ dexModifier: 0 });
  const isOnTurn = state.activeTurnEntityId === actorId;
  const actionUsed: 'standard' | 'immediate' = wantsImmediate ? 'immediate' : 'standard';
  const budgetRes = wantsImmediate ? useImmediateAction(budget, isOnTurn) : consumeStandardActionFromBudget(budget);

  if (!budgetRes.allowed) {
    return {
      ok: false,
      state,
      actionUsed: 'none',
      reason: wantsImmediate
        ? 'No Swift/Immediate action remaining to lower Spell Resistance.'
        : 'No Standard action remaining to lower Spell Resistance.'
    };
  }

  const suppressedUntil = (state.globalTurn ?? 0) + 1;
  let nextState = setDnD35EntityData(state, actorId, {
    ...dndData,
    srSuppressedUntilTurn: suppressedUntil,
    actionBudget: budgetRes.budget
  });
  nextState = addMessage(
    nextState,
    `${actorName} voluntarily lowers Spell Resistance until next turn (${actionUsed} action).`,
    MessageLogCategory.System
  );
  return { ok: true, state: nextState, actionUsed };
}

/**
 * Executes a `d20 + casterOrManifesterLevel + penetrationBonus >= targetResistance` penetration check.
 */
export function rollResistancePenetrationCheck(params: {
  readonly casterOrManifesterLevel: number;
  readonly penetrationBonus?: number | undefined;
  readonly targetResistance: number;
  readonly forcedRoll?: number | undefined;
  readonly take10?: boolean | undefined;
}): { readonly penetrated: boolean; readonly total: number; readonly naturalRoll: number } {
  if (params.targetResistance <= 0) {
    return { penetrated: true, total: 0, naturalRoll: 0 };
  }
  const modifier = params.casterOrManifesterLevel + (params.penetrationBonus ?? 0);
  if (params.take10 === true && params.forcedRoll === undefined) {
    const total = 10 + modifier;
    return { penetrated: total >= params.targetResistance, total, naturalRoll: 10 };
  }
  const res = rollD20('caster_level_check', modifier, params.forcedRoll);
  return {
    penetrated: res.total >= params.targetResistance,
    total: res.total,
    naturalRoll: res.naturalRoll
  };
}

/**
 * SPOC incoming magic/psionic HP damage mitigation (e.g., *Intellect Fortress* halving damage from spells & powers).
 */
export function applyMagicPsionicDamageMitigation(state: GameState, targetId: EntityId, rawDamage: number): number {
  if (rawDamage <= 0) return 0;
  const statusComp = getComponent(state, targetId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const hasHalfMagicPsionicDefense =
    statusComp?.activeEffects.some(
      (e) => e.effectId === DND35E_PSIONICS_KEY.HalfMagicPsionicDamageStatusId && e.duration > 0
    ) ?? false;
  return hasHalfMagicPsionicDefense ? Math.floor(rawDamage / 2) : rawDamage;
}
