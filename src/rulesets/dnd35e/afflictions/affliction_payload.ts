import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { getEffectiveWorldClockConfig } from '../../../systems/world_clock.system.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type DamageComponent,
  type DamageInstance,
  type FighterComponent,
  type InteractionChain
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getTurnsPerDay, getTurnsPerHour, getTurnsPerMinute } from '../../../utils/duration.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { applyDnD35eAbilityLossToActor, type DnD35AbilityLossDelta } from '../combat/ability_loss_helper.ts';
import { applyConditionWithEscalation } from '../combat/condition_registry.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import {
  DND35E_ALIGNMENT_TAG,
  DND35E_CREATURE_TYPE_TAG,
  DND35E_POISON_QUALITY,
  DND35E_POOL_TAG
} from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { syncDnD35eVitalityAfterHpChange } from '../cartridge/dnd35e_downed_state.ts';
import type { AbilityCollapseState, AbilityId, SaveType, StatModifier } from '../types/stats.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35ConditionId } from '../types/system/base_system.types.ts';
import type { DnD35AfflictionDefinition, DnD35AfflictionStagePayload } from './affliction_schemas.ts';
import { buildAfflictionEffectTags } from './affliction_profile.ts';
import {
  evaluateAfflictionValueWithQualities,
  hasPoisonQuality,
  resolveEffectivePoisonQualities
} from './affliction_qualities.ts';

/**
 * Converts a fixed number or dice expression and time unit into deterministic global turns
 * using the active world-clock configuration.
 */
export function resolveAfflictionTurns(
  state: Readonly<GameState>,
  exprOrCount: string | number,
  unit: 'round' | 'minute' | 'hour' | 'day',
  qualities?: ReadonlyArray<string>
): number {
  const numericCount = evaluateAfflictionValueWithQualities(exprOrCount, qualities);
  const scale = getEffectiveWorldClockConfig(state as GameState);
  switch (unit) {
    case 'round':
      return Math.max(1, Math.round(numericCount));
    case 'minute':
      return Math.max(1, Math.round(numericCount * getTurnsPerMinute(scale)));
    case 'hour':
      return Math.max(1, Math.round(numericCount * getTurnsPerHour(scale)));
    case 'day':
      return Math.max(1, Math.round(numericCount * getTurnsPerDay(scale)));
  }
}

/**
 * Parses human-readable interval strings such as `'1 day'`, `'1d3 days'`, `'10 rounds'`, or `'1 hour'`
 * into global turn counts.
 */
export function resolveAfflictionIntervalTurns(
  state: Readonly<GameState>,
  intervalDiceOrFixed: string,
  explicitTurns?: number | undefined
): number {
  if (explicitTurns !== undefined && explicitTurns > 0) return explicitTurns;
  const trimmed = intervalDiceOrFixed.trim().toLowerCase();
  const match = /^([0-9d+\-*/\s]+?)\s*(rounds?|minutes?|mins?|hours?|hrs?|days?)?$/.exec(trimmed);
  if (!match) return resolveAfflictionTurns(state, 1, 'day');
  const expr = match[1]!.trim();
  const rawUnit = match[2] ?? 'day';
  const unit: 'round' | 'minute' | 'hour' | 'day' = rawUnit.startsWith('round')
    ? 'round'
    : rawUnit.startsWith('min')
      ? 'minute'
      : rawUnit.startsWith('h')
        ? 'hour'
        : 'day';
  return resolveAfflictionTurns(state, expr, unit);
}

/**
 * Computes effective saving throw modifier including situational `effectTags` (`Antitoxin`, Dwarven `+2`,
 * `Scavenging Gullet`) plus an optional medical `treatmentSaveBonus` (`+4 competence`) properly stacked
 * via `resolveTypedModifiers`.
 */
export function resolveContextualAfflictionSaveBonus(params: {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly saveType: SaveType;
  readonly effectTags: ReadonlyArray<string>;
  readonly inAntimagicField?: boolean | undefined;
  readonly treatmentBonus?:
    { readonly value: number; readonly bonusType: string; readonly remainingUses: number } | undefined;
}): number {
  const inAntimagicField = params.inAntimagicField === true;
  const dag = evaluateDnD35eEntityDAG(params.state, params.targetId, {
    effectTags: params.effectTags,
    ...(inAntimagicField ? { inAntimagicField: true } : {})
  });
  const baseSave = dag?.dagResult.saves[params.saveType] ?? 0;
  const treat = params.treatmentBonus;
  if (!treat || treat.remainingUses <= 0 || treat.value <= 0) {
    return baseSave;
  }
  const activeSaveMods: ReadonlyArray<StatModifier> =
    dag?.dagResult.saveBreakdowns?.[params.saveType]?.modifierBreakdown.activeModifiers ?? [];
  const existingSum = resolveTypedModifiers(activeSaveMods, {
    selfTags: dag?.selfTags,
    effectTags: params.effectTags,
    ...(inAntimagicField ? { inAntimagicField: true } : {})
  });
  const treatMod: StatModifier = {
    sourceId: 'affliction_treatment',
    targetStat: params.saveType,
    value: treat.value,
    bonusType: treat.bonusType as StatModifier['bonusType'],
    origin: 'mundane'
  };
  const combinedSum = resolveTypedModifiers([...activeSaveMods, treatMod], {
    selfTags: dag?.selfTags,
    effectTags: params.effectTags,
    ...(inAntimagicField ? { inAntimagicField: true } : {})
  });
  return baseSave + Math.max(0, combinedSum - existingSum);
}

/**
 * Applies a D&D 3.5e affliction stage payload (`abilityDeltas`, HP damage, conditions,
 * `drainEscalationSave`, and `thresholdCheck` such as Blinding Sickness) using the canonical
 * `applyDnD35eAbilityLossToActor` SPOC.
 */
export function applyAfflictionStagePayload(params: {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly sourceEntityId?: EntityId | undefined;
  readonly affliction: DnD35AfflictionDefinition;
  readonly payload: DnD35AfflictionStagePayload;
  readonly effectiveDc: number;
  readonly sysContent?: DnD35SystemContent | null | undefined;
  readonly interaction?: InteractionChain | undefined;
  readonly qualities?: ReadonlyArray<string> | undefined;
}): {
  readonly state: GameState;
  readonly collapseState: AbilityCollapseState;
  readonly summaryParts: ReadonlyArray<string>;
} {
  let runningState = params.state;
  const { affliction, payload } = params;
  const effectiveQualities = resolveEffectivePoisonQualities(affliction.qualities, params.qualities);
  const isDestructive = hasPoisonQuality(effectiveQualities, DND35E_POISON_QUALITY.Destructive);
  const targetName = resolveEntityDisplayName(runningState, params.targetId, 'Creature');
  const summaryParts: string[] = [];

  let chaBonus = 0;
  let evilTierBonus = 0;
  if (affliction.targetingAndBypass.addSourceCharismaToDamage && params.sourceEntityId !== undefined) {
    const srcDnd = getDnD35EntityData(runningState, params.sourceEntityId);
    if (srcDnd.abilityScores.cha.base !== null) {
      chaBonus += Math.max(0, computeAbilityModifier(computeEffectiveAbilityScore(srcDnd.abilityScores.cha)));
    }
  }
  if (affliction.targetingAndBypass.addTargetCharismaToDamage) {
    const tgtDnd = getDnD35EntityData(runningState, params.targetId);
    if (tgtDnd.abilityScores.cha.base !== null) {
      chaBonus += Math.max(0, computeAbilityModifier(computeEffectiveAbilityScore(tgtDnd.abilityScores.cha)));
    }
  }
  if (affliction.targetingAndBypass.extraEvilTierBonusDamage > 0) {
    const dag = evaluateDnD35eEntityDAG(runningState, params.targetId);
    const selfTags = dag?.selfTags ?? [];
    const targetDnd = dag?.dndData ?? getDnD35EntityData(runningState, params.targetId);
    const isEvil =
      selfTags.includes(DND35E_ALIGNMENT_TAG.Evil) ||
      targetDnd.alignment === 'LE' ||
      targetDnd.alignment === 'NE' ||
      targetDnd.alignment === 'CE';
    const hasEvilDivineAura =
      selfTags.includes('aura:evil') ||
      selfTags.includes('special_attack:turn_undead') ||
      selfTags.includes(DND35E_POOL_TAG.TurnUndeadEquivalent) ||
      targetDnd.tracks.some((t) => {
        const clsDef = params.sysContent?.classes?.[t.trackId];
        return clsDef?.castingTradition === 'divine' && (clsDef.grantsDomainCount ?? 0) > 0;
      });
    const isTier2Evil = isEvil && (selfTags.includes(DND35E_CREATURE_TYPE_TAG.Outsider) || hasEvilDivineAura);
    const isTier1Evil =
      isEvil &&
      (selfTags.includes(DND35E_CREATURE_TYPE_TAG.Undead) || selfTags.includes(DND35E_CREATURE_TYPE_TAG.Elemental));
    if (isTier2Evil) {
      evilTierBonus = affliction.targetingAndBypass.extraEvilTierBonusDamage * 2;
    } else if (isTier1Evil) {
      evilTierBonus = affliction.targetingAndBypass.extraEvilTierBonusDamage;
    }
  }

  const rolledDeltas: Array<{
    readonly ability: AbilityId;
    readonly kind: 'damage' | 'drain';
    readonly amount: number;
    readonly minimumScore?: number | undefined;
  }> = [];
  for (let i = 0; i < payload.abilityDeltas.length; i++) {
    const term = payload.abilityDeltas[i]!;
    const baseAmt = Math.max(1, evaluateAfflictionValueWithQualities(term.dice, effectiveQualities));
    const extraFlat = i === 0 ? chaBonus + evilTierBonus : 0;
    rolledDeltas.push({
      ability: term.ability,
      kind: term.mode,
      amount: baseAmt + extraFlat,
      ...(term.minimumScore !== undefined ? { minimumScore: term.minimumScore } : {})
    });
  }

  let drainEscalationTriggered = false;
  if (payload.drainEscalationSave && rolledDeltas.some((d) => d.kind === 'damage' && d.amount > 0)) {
    const escDc = params.effectiveDc + payload.drainEscalationSave.dcOffset;
    const escEffectTags = [...buildAfflictionEffectTags(affliction, affliction.magicClass)];
    const escSaveBonus = resolveContextualAfflictionSaveBonus({
      state: runningState,
      targetId: params.targetId,
      saveType: payload.drainEscalationSave.saveType,
      effectTags: escEffectTags
    });
    const escRes = resolveActorSavingThrow({
      state: runningState,
      entityId: params.targetId,
      saveType: payload.drainEscalationSave.saveType,
      saveModifier: escSaveBonus,
      dc: escDc,
      saveEffect: 'negates',
      effectId: `affliction:${affliction.id}:drain_escalation`,
      effectTags: escEffectTags,
      conditionalEffectModsAlreadyApplied: true
    });
    runningState = escRes.state;
    if (!escRes.success) {
      drainEscalationTriggered = true;
    }
  }

  const targetDndBefore = isDestructive ? getDnD35EntityData(runningState, params.targetId) : undefined;
  const finalDeltas: DnD35AbilityLossDelta[] = [];
  for (const r of rolledDeltas) {
    let effectiveKind: 'damage' | 'drain' = r.kind;
    if (isDestructive && effectiveKind === 'damage' && targetDndBefore) {
      const scoreObj = targetDndBefore.abilityScores[r.ability];
      if (scoreObj.base !== null) {
        const effBefore = computeEffectiveAbilityScore(scoreObj);
        if (effBefore !== null && effBefore - r.amount <= 0) {
          effectiveKind = 'drain';
        }
      }
    }

    if (drainEscalationTriggered && effectiveKind === 'damage' && r.amount >= 1) {
      if (r.amount > 1) {
        finalDeltas.push({
          ability: r.ability,
          kind: 'damage',
          amount: r.amount - 1,
          ...(r.minimumScore !== undefined ? { minimumScore: r.minimumScore } : {})
        });
      }
      finalDeltas.push({
        ability: r.ability,
        kind: 'drain',
        amount: 1,
        ...(r.minimumScore !== undefined ? { minimumScore: r.minimumScore } : {})
      });
      drainEscalationTriggered = false;
      summaryParts.push(
        r.amount > 1
          ? `${r.amount - 1} ${r.ability.toUpperCase()} dmg + 1 ${r.ability.toUpperCase()} drain`
          : `1 ${r.ability.toUpperCase()} drain`
      );
    } else {
      finalDeltas.push({
        ability: r.ability,
        kind: effectiveKind,
        amount: r.amount,
        ...(r.minimumScore !== undefined ? { minimumScore: r.minimumScore } : {})
      });
      summaryParts.push(`${r.amount} ${r.ability.toUpperCase()} ${effectiveKind}`);
    }
  }

  const lossRes = applyDnD35eAbilityLossToActor(runningState, params.targetId, finalDeltas, {
    ...(params.sourceEntityId !== undefined ? { killerId: params.sourceEntityId } : {}),
    ...(params.sysContent?.conditionEffects !== undefined
      ? { conditionEffects: params.sysContent.conditionEffects }
      : {})
  });
  runningState = lossRes.state;
  let effectiveCollapseState = lossRes.collapseState;

  const destroyOnZeroAb = affliction.onZeroScoreOrDeath?.destroyTargetOnZeroAbility;
  if (destroyOnZeroAb !== undefined && effectiveCollapseState !== 'dead') {
    const postDnd = getDnD35EntityData(runningState, params.targetId);
    const postScoreObj = postDnd.abilityScores[destroyOnZeroAb];
    const postEffectiveScore = postScoreObj.base !== null ? computeEffectiveAbilityScore(postScoreObj) : null;
    if (postEffectiveScore !== null && postEffectiveScore <= 0) {
      const fighter = getComponent(runningState, params.targetId, ComponentType.Fighter) as
        FighterComponent | undefined;
      if (fighter && fighter.hp > 0) {
        runningState = addComponent(runningState, params.targetId, { ...fighter, hp: 0 });
      }
      runningState = addComponent(runningState, params.targetId, { type: ComponentType.Death });
      const withDeadCond = getDnD35EntityData(runningState, params.targetId);
      if (!withDeadCond.conditions.includes('dead')) {
        runningState = setDnD35EntityData(runningState, params.targetId, {
          ...withDeadCond,
          conditions: [...withDeadCond.conditions, 'dead']
        });
      }
      runningState = syncDnD35eVitalityAfterHpChange(runningState, params.targetId);
      effectiveCollapseState = 'dead';
      runningState = addMessage(
        runningState,
        `${targetName} is destroyed as its ${destroyOnZeroAb.toUpperCase()} drops to 0 from ${affliction.name}!`,
        MessageLogCategory.CombatHit
      );
      summaryParts.push(`destroyed (${destroyOnZeroAb.toUpperCase()} 0)`);
    }
  }

  if (payload.hpDamageDice) {
    const hpDmg = Math.max(1, evaluateAfflictionValueWithQualities(payload.hpDamageDice, effectiveQualities));
    const existingDmg = getComponent(runningState, params.targetId, ComponentType.Damage) as
      DamageComponent | undefined;
    const dmgInst: DamageInstance = {
      amount: hpDmg,
      sourceEntityId: params.sourceEntityId,
      tags: ['affliction', affliction.kind, payload.hpDamageType ?? 'untyped'],
      ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
    };
    runningState = addComponent(runningState, params.targetId, {
      type: ComponentType.Damage,
      instances: existingDmg ? [...existingDmg.instances, dmgInst] : [dmgInst]
    });
    summaryParts.push(`${hpDmg} ${payload.hpDamageType ?? 'damage'}`);
  }

  for (const cond of payload.conditions) {
    if (cond.onlyOnCollapse === true && lossRes.collapseState === 'normal') continue;
    const curDnd = getDnD35EntityData(runningState, params.targetId);
    const condId = cond.conditionId as DnD35ConditionId;
    const updatedConds = applyConditionWithEscalation(curDnd.conditions, condId, params.sysContent?.conditionEffects);
    runningState = setDnD35EntityData(runningState, params.targetId, {
      ...curDnd,
      conditions: updatedConds
    });
    const durTurns = cond.durationDice
      ? resolveAfflictionTurns(runningState, cond.durationDice, cond.durationUnit, effectiveQualities)
      : undefined;
    runningState = applyStatusEffect(
      runningState,
      params.targetId,
      `affliction_cond:${affliction.id}:${condId}`,
      durTurns ?? 1,
      params.sourceEntityId,
      params.interaction,
      {
        displayName: `${condId.replace(/_/g, ' ')} (${affliction.name})`,
        linkedConditionId: condId,
        polarity: 'debuff',
        ...(durTurns === undefined ? { isPermanent: true } : {}),
        replaceExisting: true
      }
    );
    summaryParts.push(condId);
  }

  if (payload.thresholdCheck) {
    const tc = payload.thresholdCheck;
    const matchingRoll = rolledDeltas.find((r) => r.ability === tc.triggerAbility);
    if (matchingRoll && matchingRoll.amount >= tc.minSingleRollDamage) {
      const thEffectTags = [...buildAfflictionEffectTags(affliction, affliction.magicClass)];
      const thSaveBonus = resolveContextualAfflictionSaveBonus({
        state: runningState,
        targetId: params.targetId,
        saveType: tc.saveType,
        effectTags: thEffectTags
      });
      const thRes = resolveActorSavingThrow({
        state: runningState,
        entityId: params.targetId,
        saveType: tc.saveType,
        saveModifier: thSaveBonus,
        dc: params.effectiveDc,
        saveEffect: 'negates',
        effectId: `affliction:${affliction.id}:threshold`,
        effectTags: thEffectTags,
        conditionalEffectModsAlreadyApplied: true
      });
      runningState = thRes.state;
      if (!thRes.success) {
        const curDnd = getDnD35EntityData(runningState, params.targetId);
        const failCond = tc.onFailConditionId as DnD35ConditionId;
        runningState = setDnD35EntityData(runningState, params.targetId, {
          ...curDnd,
          conditions: applyConditionWithEscalation(curDnd.conditions, failCond, params.sysContent?.conditionEffects)
        });
        runningState = applyStatusEffect(
          runningState,
          params.targetId,
          `affliction_cond:${affliction.id}:${failCond}`,
          1,
          params.sourceEntityId,
          params.interaction,
          {
            displayName: `${failCond.replace(/_/g, ' ')} (${affliction.name})`,
            linkedConditionId: failCond,
            polarity: 'debuff',
            isPermanent: tc.permanent,
            replaceExisting: true
          }
        );
        runningState = addMessage(
          runningState,
          `${targetName} suffers permanent ${failCond.replace(/_/g, ' ')} from ${affliction.name}!`,
          MessageLogCategory.CombatHit
        );
        summaryParts.push(`permanent ${failCond}`);
      }
    }
  }

  return {
    state: runningState,
    collapseState: effectiveCollapseState,
    summaryParts
  };
}
