import { addComponent, getComponent, removeComponent, removeEntity } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { hasPropertyOverlaySource } from '../../../../core/ecs/property_overlay.ts';
import { addFloatingText } from '../../../../systems/damage.system.ts';
import { reportActorActionBlocked } from '../../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../../systems/reaction.system.ts';
import { setFeaturePhaseState } from '../../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../../systems/status-effect.system.ts';
import { getTurnsPerDay } from '../../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type CorpseComponent,
  type DelayedDamageBufferComponent,
  type FactionComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../../types/components.types.ts';
import type { EntityId } from '../../../../types/game-state.types.ts';
import { isHostile } from '../../../../utils/faction.ts';
import { getTileDefAt, isInMapBounds } from '../../../../map/map_accessor.ts';
import { checkMagicalAbilityHealingAllowed, cureOrTreatDnD35eAfflictions } from '../../afflictions/affliction_cure.ts';
import { evaluateDnD35eEntityDAG } from '../../cartridge/dnd35e_dag_adapter.ts';
import {
  syncActorHpForEffectiveMaxHpDelta,
  syncDnD35eVitalityAfterHpChange
} from '../../cartridge/dnd35e_downed_state.ts';
import { enforceSummonControlBudget, spawnSummonedRaceActor } from '../../companions/companion_spawning.ts';
import { DND35E_IMMUNITY_KEY } from '../../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../../effect_bundle.ts';
import { applyNegativeLevelsToActor } from '../../level_ledger.ts';
import { suppressBoundVestige } from '../../magic/pact_magic.ts';
import { evaluateDiceExpression, rollD20 } from '../../math/dice.ts';
import { resolveDynamicModifierValues } from '../../modifiers/dynamic_formulas.ts';
import { revokeModifiersByPathPrefix } from '../../modifiers/provenance.ts';
import { hasActorImmunity, projectDnD35ActorSemanticTags } from '../../semantic_tags.ts';
import { resolveActorSkillCheckWithReactions } from '../../skills/skill_verb_helpers.ts';
import { evaluateSpatialCoverInState } from '../../spatial/cover_senses.ts';
import {
  measureFootprintToFootprintDistanceFt,
  syncDnD35eActorSpatialFootprint
} from '../../spatial/footprint_resolver.ts';
import { getDnD35EntityData, getDnD35Race, setDnD35EntityData } from '../../srd_registry.ts';
import type { AbilityId, StatModifier, TemporaryDamageReductionEntry } from '../../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35PerformanceDurationModifier,
  type DnD35PerformanceEligibilityOverride
} from '../../types/dnd35e_system.types.ts';
import { executeWildShapePoolActivation } from '../../wild_shape.ts';
import { applyDnD35eHealingToActor } from '../maneuver_healing.ts';
import { armDeclaredRollBonusStatus } from '../roll_intervention.ts';
import { resolveActorSavingThrow } from '../saving_throw_resolver.ts';
import {
  DEFAULT_ANIMATED_CORPSE_RACE_ID,
  computeTurnCheckMaxHdDelta,
  evaluateReserveFormulaLevel,
  findReservePoolTarget,
  getEffectiveActorLevel,
  getEffectiveTurningLevel,
  planAndConsumeSpellSlotSacrifice,
  resolveBonusTypeByAlignment,
  resolveEffectivePoolActionRangeFt,
  resolvePoolRecipientTarget,
  type PoolActionUnit
} from './pool_action_unit.types.ts';

export const aoeAllyBuffUnit: PoolActionUnit<'aoe_ally_buff'> = {
  kind: 'aoe_ally_buff',
  execute: ({ state, actorId, poolId, label, action, options }) => {
    let nextState = state;
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    const isBardic = action.effectTags.includes('bardic_music') || action.performanceTag === 'bardic_music';
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
      'pool_action:aoe_ally_buff',
      ...action.effectTags,
      ...(isBardic ? ['pool_action:bardic_music'] : [])
    ]);

    const actorSuppressed = dndData.suppressedBundleIds ?? [];
    const eligibilityOverrides: DnD35PerformanceEligibilityOverride[] = [];
    const durationModifiers: DnD35PerformanceDurationModifier[] = [];
    if (sysContent) {
      for (const rawFeatId of dndData.feats ?? []) {
        const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
        if (actorSuppressed.includes(rawFeatId) || actorSuppressed.includes(baseFeatId)) continue;
        const fDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
        if (!fDef) continue;
        if (fDef.invariantProfile && actorSuppressed.includes(fDef.invariantProfile.trackId)) continue;
        eligibilityOverrides.push(
          ...(fDef.performanceEligibilityOverrides ?? []),
          ...(fDef.effectBundle?.performanceEligibilityOverrides ?? [])
        );
        durationModifiers.push(
          ...(fDef.performanceDurationModifiers ?? []),
          ...(fDef.effectBundle?.performanceDurationModifiers ?? [])
        );
      }
      for (const domId of dndData.domains ?? []) {
        if ((dndData.tradedDomainPowers ?? []).includes(domId) || actorSuppressed.includes(domId)) continue;
        const domDef = sysContent.domains[domId];
        if (domDef?.grantedPowerBundle && !actorSuppressed.includes(domDef.grantedPowerBundle.bundleId)) {
          eligibilityOverrides.push(...(domDef.grantedPowerBundle.performanceEligibilityOverrides ?? []));
          durationModifiers.push(...(domDef.grantedPowerBundle.performanceDurationModifiers ?? []));
        }
      }
    }

    const sourcePath = `pool:${poolId}/${action.statusId}`;
    const rawStatusMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
      targetStat: m.target,
      value: m.value,
      ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
      ...(m.capByActorMetric !== undefined ? { capByActorMetric: m.capByActorMetric } : {}),
      ...(m.sameSourceStackKey !== undefined ? { sameSourceStackKey: m.sameSourceStackKey } : {}),
      ...(m.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: m.stackWithSameTypeGroup } : {}),
      bonusType: resolveBonusTypeByAlignment(dndData.alignment, m.bonusTypeByAlignment, m.type),
      sourceId: `${poolId}:${m.id}`,
      sourcePath: `${sourcePath}/${m.id}`,
      origin: 'su',
      ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
      ...(m.condition !== undefined ? { condition: m.condition } : {})
    }));
    const statusMods = resolveDynamicModifierValues(rawStatusMods, dndData, sysContent).map(
      ({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod
    );

    let saveReplacementRoll: number | undefined;
    if (action.saveReplacementSkillId !== undefined) {
      const repCheck = resolveActorSkillCheckWithReactions(
        nextState,
        actorId,
        action.saveReplacementSkillId,
        0,
        'roll',
        undefined,
        options?.forcedAttackerRoll
      );
      nextState = repCheck.state;
      saveReplacementRoll = repCheck.check.totalRoll;
    }

    let maxTargetsLimit: number | undefined;
    if (action.maxTargetsFormula !== undefined) {
      const resolvedCap = evaluateReserveFormulaLevel(poolId, action.maxTargetsFormula, dndData, sysContent);
      maxTargetsLimit = Math.max(1, resolvedCap);
    }

    const eligibleCandidates: Array<{
      readonly candId: EntityId;
      readonly distFt: number;
      readonly candDag: ReturnType<typeof evaluateDnD35eEntityDAG>;
      readonly candSelfTags: ReadonlyArray<string>;
    }> = [];

    for (const candId of nextState.entities) {
      const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !candPos) continue;
      if (candId !== actorId && isHostile(nextState, actorId, candId)) continue;
      if (candId === actorId && !action.includeSelf) continue;

      let distFt = 0;
      if (actorPos && candId !== actorId) {
        distFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          candPos.x,
          candPos.y,
          candPos.footprintWidth ?? 1,
          candPos.footprintHeight ?? 1
        );
        if (distFt > effectiveRangeFt) continue;
      }

      const candDag = evaluateDnD35eEntityDAG(nextState, candId);
      const candDnd = candDag?.dndData ?? getDnD35EntityData(nextState, candId);
      const candSelfTags =
        candDag?.selfTags ??
        projectDnD35ActorSemanticTags(
          candDnd,
          [],
          undefined,
          sysContent?.classes,
          sysContent?.skills,
          sysContent?.domains,
          sysContent?.feats,
          sysContent?.conditionEffects
        );

      if (
        action.targetCondition &&
        !matchesEntityTagCondition(action.targetCondition, candSelfTags, action.effectTags, dag?.selfTags)
      ) {
        continue;
      }

      const isMindImmune =
        action.isMindAffecting && hasActorImmunity(candDnd.immunities, candSelfTags, DND35E_IMMUNITY_KEY.MindAffecting);
      if (isMindImmune) {
        const bypassed = eligibilityOverrides.some(
          (ov) =>
            ov.bypassMindAffectingImmunity &&
            (!ov.performanceTag || ov.performanceTag === action.performanceTag) &&
            (ov.allowTargetTagsAny.length === 0 || ov.allowTargetTagsAny.some((t) => candSelfTags.includes(t)))
        );
        if (!bypassed) continue;
      }

      eligibleCandidates.push({ candId, distFt, candDag, candSelfTags });
    }

    if (maxTargetsLimit !== undefined && eligibleCandidates.length > maxTargetsLimit) {
      eligibleCandidates.sort((a, b) => {
        if (options?.targetEntityId !== undefined) {
          if (a.candId === options.targetEntityId && b.candId !== options.targetEntityId) return -1;
          if (b.candId === options.targetEntityId && a.candId !== options.targetEntityId) return 1;
        }
        if (a.candId === actorId && b.candId !== actorId) return -1;
        if (b.candId === actorId && a.candId !== actorId) return 1;
        return a.distFt - b.distFt;
      });
    }
    const selectedCandidates =
      maxTargetsLimit !== undefined ? eligibleCandidates.slice(0, maxTargetsLimit) : eligibleCandidates;

    let affected = 0;
    for (const { candId, candDag, candSelfTags } of selectedCandidates) {
      let effectiveDuration = action.durationRounds;
      for (const durMod of durationModifiers) {
        if (durMod.performanceTag && durMod.performanceTag !== action.performanceTag) continue;
        if (durMod.targetTagsAny.length > 0 && !durMod.targetTagsAny.some((t) => candSelfTags.includes(t))) {
          continue;
        }
        effectiveDuration = Math.max(
          durMod.minDurationRounds,
          Math.floor(effectiveDuration * durMod.durationMultiplier) + durMod.bonusRounds
        );
      }

      const targetStatusMods: StatModifier[] = [...statusMods];
      if (action.bonusHpDicePerTarget !== undefined) {
        const rolledHp = evaluateDiceExpression(action.bonusHpDicePerTarget).total;
        const conModBonus =
          (action.bonusHpConMultiplier ?? 0) * (candDag?.dagResult.effectiveAbilityModifiers.con ?? 0);
        const bonusHpValue = Math.max(1, rolledHp + conModBonus);
        targetStatusMods.push({
          targetStat: 'max_hp',
          value: bonusHpValue,
          bonusType: 'untyped',
          sourceId: `${poolId}:bonus_hp`,
          sourcePath: `${sourcePath}/bonus_hp`,
          origin: 'su'
        });
      }

      const preEffectiveMaxHp = candDag?.dagResult.maxHp;
      const rawCandDnd = getDnD35EntityData(nextState, candId);
      const cleanedMods = revokeModifiersByPathPrefix(rawCandDnd.statModifiers ?? [], sourcePath);
      nextState = setDnD35EntityData(nextState, candId, {
        ...rawCandDnd,
        statModifiers: [...cleanedMods, ...targetStatusMods]
      });
      const alignmentTags =
        dndData.alignment !== undefined ? (action.grantedTagsByAlignment?.[dndData.alignment] ?? []) : [];
      const resolvedGrantedTags = Array.from(new Set([...(action.grantedTags ?? []), ...alignmentTags]));
      nextState = applyStatusEffect(nextState, candId, action.statusId, effectiveDuration, actorId, undefined, {
        displayName: label,
        sourcePath,
        replaceExisting: true,
        polarity: 'buff',
        ...(resolvedGrantedTags.length > 0 ? { grantedTags: resolvedGrantedTags } : {}),
        ...(saveReplacementRoll !== undefined ? { saveReplacementRoll } : {}),
        ...(action.saveReplacementEffectTagsAny !== undefined
          ? { saveReplacementEffectTagsAny: action.saveReplacementEffectTagsAny }
          : {})
      });
      if (
        targetStatusMods.some(
          (m) => m.targetStat === 'con' || m.targetStat === 'ability:con' || m.targetStat === 'max_hp'
        )
      ) {
        nextState =
          preEffectiveMaxHp !== undefined
            ? syncActorHpForEffectiveMaxHpDelta(nextState, candId, preEffectiveMaxHp)
            : syncDnD35eVitalityAfterHpChange(nextState, candId);
      }
      affected += 1;
    }
    if (action.extraSelfStatusesByTag) {
      const actorSelfTags =
        dag?.selfTags ??
        projectDnD35ActorSemanticTags(
          dndData,
          [],
          undefined,
          sysContent?.classes,
          sysContent?.skills,
          sysContent?.domains,
          sysContent?.feats,
          sysContent?.conditionEffects
        );
      let selfExtraDuration = action.durationRounds;
      for (const durMod of durationModifiers) {
        if (durMod.performanceTag && durMod.performanceTag !== action.performanceTag) continue;
        if (durMod.targetTagsAny.length > 0 && !durMod.targetTagsAny.some((t) => actorSelfTags.includes(t))) {
          continue;
        }
        selfExtraDuration = Math.max(
          durMod.minDurationRounds,
          Math.floor(selfExtraDuration * durMod.durationMultiplier) + durMod.bonusRounds
        );
      }
      for (const [requiredTag, extraStatusId] of Object.entries(action.extraSelfStatusesByTag)) {
        if (actorSelfTags.includes(requiredTag)) {
          nextState = applyStatusEffect(nextState, actorId, extraStatusId, selfExtraDuration, actorId, undefined, {
            displayName: label,
            sourcePath: `${sourcePath}/${extraStatusId}`,
            replaceExisting: true,
            polarity: 'buff'
          });
        }
      }
    }
    return {
      state: addMessage(
        nextState,
        `${label} inspires ${affected} ally(ies) within ${effectiveRangeFt} ft.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const selfHealUnit: PoolActionUnit<'self_heal'> = {
  kind: 'self_heal',
  validate: ({ state, actorId, label, action, options, availableOwnCharges }) => {
    if (action.consumeActualHealedAmount !== true) return { ok: true };
    const healTargetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      action.targetMode,
      action.rangeFt,
      options?.targetEntityId,
      { allowDyingAlly: true }
    );
    if (!healTargetRes.valid) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${healTargetRes.reason ?? 'No valid ally target in range.'}`
        })
      };
    }
    const recId = healTargetRes.recipientId ?? actorId;
    const recFighter = getComponent(state, recId, ComponentType.Fighter) as FighterComponent | undefined;
    const recBuf = getComponent(state, recId, ComponentType.DelayedDamageBuffer) as
      DelayedDamageBufferComponent | undefined;
    const recDag = evaluateDnD35eEntityDAG(state, recId);
    const effectiveRecMaxHp = recFighter ? Math.max(recFighter.maxHp, recDag?.dagResult.maxHp ?? recFighter.maxHp) : 0;
    const missingHp = recFighter ? Math.max(0, effectiveRecMaxHp - recFighter.hp) + (recBuf?.bufferedAmount ?? 0) : 0;
    if (!recFighter || missingHp <= 0) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Full HP',
          logMessage: `${label}: Target is already at full HP.`
        })
      };
    }
    const chargeAmountToSpend = Math.min(availableOwnCharges, missingHp);
    if (chargeAmountToSpend <= 0) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: '0 Uses',
          logMessage: `${label}: No healing points remaining.`
        })
      };
    }
    return { ok: true, chargeAmountToSpend, recipientId: recId };
  },
  execute: ({ state, actorId, label, action, owningClassId, options, consumedChargeAmount }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const targetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      action.targetMode,
      action.rangeFt,
      options?.targetEntityId,
      { allowDyingAlly: true }
    );
    const recipientId = targetRes.recipientId ?? actorId;
    const fighter = getComponent(state, recipientId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter) return { state, success: false };
    let amount = 1;
    if (action.consumeActualHealedAmount === true && consumedChargeAmount !== undefined) {
      amount = Math.max(1, consumedChargeAmount);
    } else if (action.healFormula === 'character_level') {
      amount = getEffectiveActorLevel(dndData);
    } else if (action.healFormula === 'class_level') {
      amount = owningClassId
        ? Math.max(1, dndData.tracks.find((t) => t.trackId === owningClassId)?.levels ?? 1)
        : getEffectiveActorLevel(dndData);
    } else if (action.healFormula === 'ability_modifier_min_one') {
      const abId: AbilityId = action.abilityId ?? 'con';
      const abMod = dag?.dagResult.effectiveAbilityModifiers[abId] ?? 0;
      amount = Math.max(1, abMod);
    } else {
      const abId: AbilityId = action.abilityId ?? 'cha';
      const abMod = Math.max(1, dag?.dagResult.effectiveAbilityModifiers[abId] ?? 1);
      amount = Math.max(1, getEffectiveActorLevel(dndData) * abMod);
    }
    const healRes = applyDnD35eHealingToActor(state, recipientId, amount, { sourceKind: action.healingSourceKind });
    const nextFighter = getComponent(healRes.state, recipientId, ComponentType.Fighter) as FighterComponent | undefined;
    const recName = resolveEntityDisplayName(healRes.state, recipientId, 'Recipient');
    const targetLabel = recipientId === actorId ? '' : ` on ${recName}`;
    return {
      state: addMessage(
        healRes.state,
        `${label}${targetLabel} restores ${healRes.hpRestored} HP${healRes.bufferReduced > 0 ? ` and reduces delayed damage by ${healRes.bufferReduced}` : ''} (${nextFighter?.hp ?? fighter.hp}/${fighter.maxHp}).`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const spellSlotSacrificeBuffUnit: PoolActionUnit<'spell_slot_sacrifice_buff'> = {
  kind: 'spell_slot_sacrifice_buff',
  validate: ({ state, actorId, label, action, dndData, sysContent, options }) => {
    const sacrificePlan = planAndConsumeSpellSlotSacrifice(
      state,
      dndData,
      action.minSlotLevel,
      options?.sacrificedSpellSlotLevel,
      sysContent
    );
    if (!sacrificePlan) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Spell Slots',
          logMessage: `${label}: Requires an unexpended spell slot of level ${action.minSlotLevel}+ to sacrifice.`
        })
      };
    }
    return { ok: true, sacrificePlan };
  },
  execute: ({ state, actorId, poolId, label, action, owningClassId, sacrificePlan }) => {
    const plan = sacrificePlan;
    if (!plan) {
      return {
        state: addMessage(state, `${label}: No spell slot available to sacrifice.`, MessageLogCategory.System),
        success: false
      };
    }
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const durationClassId = action.durationSourceId ?? owningClassId;
    const durationRounds =
      action.durationSource === 'class_level' && durationClassId
        ? Math.max(1, dndData.tracks.find((t) => t.trackId === durationClassId)?.levels ?? 1)
        : (action.fixedDurationRounds ?? 1);
    const magnitude = plan.slotLevel + action.valueBaseOffset;
    const sourcePath = `pool:${poolId}/${action.statusId}`;

    const rawDnd = getDnD35EntityData(state, actorId);
    const nextBooks = { ...(rawDnd.spellbooksByClass ?? {}), [plan.classId]: plan.updatedBook };
    let nextMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
    let nextTempDr: ReadonlyArray<TemporaryDamageReductionEntry> = (rawDnd.temporaryDamageReductions ?? []).filter(
      (d) => d.sourcePath !== sourcePath
    );

    if (action.effectKind === 'damage_reduction') {
      nextTempDr = [
        ...nextTempDr,
        {
          sourcePath,
          amount: magnitude,
          bypassTags: action.drBypassTags
        }
      ];
    } else if (action.effectKind === 'armed_strike_attack_and_dice') {
      const atkVal = action.attackBonus ?? 4;
      const diceCount = plan.slotLevel * (action.bonusDicePerSlotLevel ?? 1);
      const diceSides = action.bonusDiceSides ?? 10;
      const avgBonus = Math.floor(diceCount * ((diceSides + 1) / 2));
      nextMods = [
        ...nextMods,
        {
          targetStat: 'attack',
          value: atkVal,
          bonusType: action.bonusType,
          sourceId: `${poolId}:${action.statusId}:attack`,
          sourcePath,
          origin: 'su',
          condition: {
            effectTagsAny: [
              'attack_source:manufactured_primary',
              'attack_source:manufactured_offhand',
              'attack_source:natural_primary',
              'attack_source:natural_secondary'
            ]
          }
        },
        {
          targetStat: 'strike_damage',
          value: avgBonus,
          bonusType: action.bonusType,
          sourceId: `${poolId}:${action.statusId}:damage`,
          sourcePath,
          origin: 'su',
          condition: {
            effectTagsAny: [
              'attack_source:manufactured_primary',
              'attack_source:manufactured_offhand',
              'attack_source:natural_primary',
              'attack_source:natural_secondary'
            ]
          }
        }
      ];
    } else {
      nextMods = [
        ...nextMods,
        {
          targetStat: 'strike_damage',
          value: magnitude,
          bonusType: action.bonusType,
          sourceId: `${poolId}:${action.statusId}`,
          sourcePath,
          origin: 'sp',
          condition: {
            effectTagsAny: [
              'attack_source:manufactured_primary',
              'attack_source:manufactured_offhand',
              'attack_source:natural_primary',
              'attack_source:natural_secondary'
            ]
          }
        }
      ];
    }

    let nextState = setDnD35EntityData(state, actorId, {
      ...rawDnd,
      spellbooksByClass: nextBooks,
      statModifiers: nextMods,
      ...(nextTempDr.length > 0 ? { temporaryDamageReductions: nextTempDr } : {})
    });
    nextState = applyStatusEffect(nextState, actorId, action.statusId, durationRounds, actorId, undefined, {
      displayName: label,
      sourcePath,
      replaceExisting: true,
      polarity: 'buff'
    });
    const detailText =
      action.effectKind === 'damage_reduction'
        ? `DR ${magnitude}/${action.drBypassTags.join(', ')}`
        : action.effectKind === 'armed_strike_attack_and_dice'
          ? `+${action.attackBonus ?? 4} attack and +${plan.slotLevel * (action.bonusDicePerSlotLevel ?? 1)}d${action.bonusDiceSides ?? 10} damage`
          : `+${magnitude} melee damage`;
    return {
      state: addMessage(
        nextState,
        `${label}: Sacrificed level ${plan.slotLevel} slot for ${detailText} (${durationRounds} rounds).`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const modalAllocationBuffUnit: PoolActionUnit<'modal_allocation_buff'> = {
  kind: 'modal_allocation_buff',
  execute: ({ state, actorId, poolId, label, action }) => {
    const sourcePath = `pool:${poolId}/${action.statusId}`;
    const rawDnd = getDnD35EntityData(state, actorId);
    const cleanedMods = revokeModifiersByPathPrefix(rawDnd.statModifiers ?? [], sourcePath);
    const bonusType = resolveBonusTypeByAlignment(rawDnd.alignment, action.bonusTypeByAlignment, 'sacred');

    const generatedMods: StatModifier[] = action.modes.map((mode) => ({
      targetStat: mode.targetStat as StatModifier['targetStat'],
      value: 0,
      valueFormula: {
        kind: 'level_matrix',
        source: 'character_level',
        valuesByLevel: action.valuesByCharacterLevel
      },
      bonusType,
      sourceId: `${poolId}:${mode.modeId}`,
      sourcePath: `${sourcePath}/${mode.modeId}`,
      origin: 'su',
      condition: {
        selfTagsAll: [`status:${action.statusId}`, `stance:${action.toggleGroup}:${mode.modeId}`]
      }
    }));

    let nextState = setDnD35EntityData(state, actorId, {
      ...rawDnd,
      statModifiers: [...cleanedMods, ...generatedMods]
    });

    const doctrine = getComponent(nextState, actorId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    if ((doctrine?.activeStanceGroups?.[action.toggleGroup]?.length ?? 0) === 0) {
      nextState = addComponent(nextState, actorId, {
        type: ComponentType.TacticalDoctrine,
        powerAttackAmount: doctrine?.powerAttackAmount ?? 0,
        combatExpertiseAmount: doctrine?.combatExpertiseAmount ?? 0,
        fightingDefensively: doctrine?.fightingDefensively ?? false,
        totalDefense: doctrine?.totalDefense ?? false,
        gripMode: doctrine?.gripMode ?? 'one_handed',
        ...(doctrine ?? {}),
        activeStanceGroups: {
          ...(doctrine?.activeStanceGroups ?? {}),
          [action.toggleGroup]: [action.defaultModeId]
        }
      });
    }

    nextState = applyStatusEffect(nextState, actorId, action.statusId, action.durationRounds, actorId, undefined, {
      displayName: label,
      sourcePath,
      replaceExisting: true,
      polarity: 'buff'
    });
    return {
      state: addMessage(
        addFloatingText(nextState, actorId, label.toUpperCase(), '#ffd166'),
        `Activated ${label} for ${action.durationRounds} rounds.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const statusBuffUnit: PoolActionUnit<'status_buff'> = {
  kind: 'status_buff',
  validate: ({ state, actorId, poolId, label, action, dndData, sysContent, options }) => {
    const targetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      action.targetMode,
      action.rangeFt,
      options?.targetEntityId
    );
    if (!targetRes.valid) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${targetRes.reason ?? 'No valid ally target in range.'}`
        })
      };
    }
    const recId = targetRes.recipientId ?? actorId;
    if (action.preventReactivateIfActive === true && action.toggleOffIfActive !== true) {
      const existingStatuses = getComponent(state, recId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      if (existingStatuses?.activeEffects.some((e) => e.effectId === action.statusId)) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Already Active',
            logMessage: `${label}: Already active.`
          })
        };
      }
    }
    if (action.blockedBySelfTagsAny && action.blockedBySelfTagsAny.length > 0) {
      const actorDag = evaluateDnD35eEntityDAG(state, actorId);
      const actorTags = actorDag?.selfTags ?? [];
      const blockingTag = action.blockedBySelfTagsAny.find((t) => actorTags.includes(t));
      if (blockingTag !== undefined) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Blocked',
            logMessage: `${label}: Cannot activate while affected by ${blockingTag.replace(/^[^:]+:/, '')}.`
          })
        };
      }
    }
    if (action.requiredReserveFormula !== undefined) {
      const reserveLevel = evaluateReserveFormulaLevel(poolId, action.requiredReserveFormula, dndData, sysContent);
      const minLvl = action.minSpellLevel ?? 1;
      if (reserveLevel < minLvl) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: `Requires Lv ${minLvl}+`,
            logMessage: `${label}: Requires an available spell level of ${minLvl}+ in reserve.`
          })
        };
      }
    }
    if (action.suppressBoundVestigeRounds !== undefined && action.suppressBoundVestigeRounds > 0) {
      const hasUnsuppressedVestige = (dndData.boundVestiges ?? []).some(
        (b) =>
          (b.isPermanent === true || b.expiresAtTurn > state.globalTurn) &&
          (b.suppressedUntilTurn === undefined || b.suppressedUntilTurn <= state.globalTurn)
      );
      if (!hasUnsuppressedVestige) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Bound Vestige',
            logMessage: `${label}: Requires an active unsuppressed bound vestige.`
          })
        };
      }
    }
    return { ok: true, recipientId: recId };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    const recipientId =
      resolvePoolRecipientTarget(state, actorId, action.targetMode, action.rangeFt, options?.targetEntityId)
        .recipientId ?? actorId;
    const recRawDnd = getDnD35EntityData(state, recipientId);
    const sourcePath = `pool:${poolId}/${action.statusId}`;
    if (action.toggleOffIfActive === true) {
      const existingStatuses = getComponent(state, recipientId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      if (existingStatuses?.activeEffects.some((e) => e.effectId === action.statusId)) {
        const preToggleMaxHp = evaluateDnD35eEntityDAG(state, recipientId)?.dagResult.maxHp;
        const remaining = existingStatuses.activeEffects.filter((e) => e.effectId !== action.statusId);
        let toggledState =
          remaining.length === 0
            ? removeComponent(state, recipientId, ComponentType.StatusEffects)
            : addComponent(state, recipientId, { ...existingStatuses, activeEffects: remaining });
        const cleaned = revokeModifiersByPathPrefix(recRawDnd.statModifiers ?? [], sourcePath);
        if (cleaned.length !== (recRawDnd.statModifiers ?? []).length) {
          toggledState = setDnD35EntityData(toggledState, recipientId, { ...recRawDnd, statModifiers: cleaned });
          if (preToggleMaxHp !== undefined) {
            toggledState = syncActorHpForEffectiveMaxHpDelta(toggledState, recipientId, preToggleMaxHp);
          }
        }
        return { state: addMessage(toggledState, `Deactivated ${label}.`, MessageLogCategory.System), success: true };
      }
    }
    let reserveRangeNote = '';
    if (action.requiredReserveFormula !== undefined) {
      const reserveLevel = evaluateReserveFormulaLevel(poolId, action.requiredReserveFormula, dndData, sysContent);
      const minLvl = action.minSpellLevel ?? 1;
      if (reserveLevel < minLvl) {
        return {
          state: addMessage(
            state,
            `${label}: Requires an available spell level of ${minLvl}+ in reserve.`,
            MessageLogCategory.System
          ),
          success: false
        };
      }
      if (action.rangeFtPerReserveLevel !== undefined) {
        reserveRangeNote = `, ${reserveLevel * action.rangeFtPerReserveLevel} ft range`;
      }
    }
    const preBuffMaxHp = evaluateDnD35eEntityDAG(state, recipientId)?.dagResult.maxHp;
    const cleanedMods = revokeModifiersByPathPrefix(recRawDnd.statModifiers ?? [], sourcePath);
    const abDurMod =
      action.abilityDurationStat !== undefined
        ? (dag?.dagResult.effectiveAbilityModifiers[action.abilityDurationStat] ?? 0)
        : 0;
    let effectiveDuration =
      action.abilityDurationStat !== undefined
        ? Math.max(action.minDurationRounds ?? 1, action.durationRounds + abDurMod)
        : action.durationRounds;

    const rawBuffMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
      targetStat: m.target,
      value: m.value,
      ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
      ...(m.capByActorMetric !== undefined ? { capByActorMetric: m.capByActorMetric } : {}),
      ...(m.sameSourceStackKey !== undefined ? { sameSourceStackKey: m.sameSourceStackKey } : {}),
      ...(m.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: m.stackWithSameTypeGroup } : {}),
      bonusType: resolveBonusTypeByAlignment(
        dndData.alignment,
        m.bonusTypeByAlignment ?? action.bonusTypeByAlignment,
        m.type
      ),
      sourceId: `${poolId}:${m.id}`,
      sourcePath: `${sourcePath}/${m.id}`,
      origin: 'su',
      ...(action.excludeSourceActor === true ? { excludeSourceEntityId: actorId } : {}),
      ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
      ...(m.condition !== undefined ? { condition: m.condition } : {})
    }));
    const buffMods = resolveDynamicModifierValues(rawBuffMods, dndData, sysContent, {
      ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
    }).map(({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod);
    let nextState =
      buffMods.length > 0 || cleanedMods.length !== (recRawDnd.statModifiers ?? []).length
        ? setDnD35EntityData(state, recipientId, { ...recRawDnd, statModifiers: [...cleanedMods, ...buffMods] })
        : state;
    nextState = applyStatusEffect(nextState, recipientId, action.statusId, effectiveDuration, actorId, undefined, {
      displayName: label,
      sourcePath,
      replaceExisting: true,
      polarity: action.targetMode === 'chosen_enemy' ? 'debuff' : 'buff',
      ...(action.isPermanent === true ? { isPermanent: true } : {}),
      ...(action.grantedTags.length > 0 ? { grantedTags: action.grantedTags } : {}),
      ...(action.grantedNaturalWeapons !== undefined && action.grantedNaturalWeapons.length > 0
        ? { grantedNaturalWeapons: action.grantedNaturalWeapons }
        : {}),
      ...(action.freeMetamagicNextSpell !== undefined ? { freeMetamagicNextSpell: action.freeMetamagicNextSpell } : {}),
      ...(action.onExpireStoredPhaseAbilityLoss !== undefined
        ? { onExpireStoredPhaseAbilityLoss: action.onExpireStoredPhaseAbilityLoss }
        : {}),
      ...(action.onExpireConditionId !== undefined ? { onExpireConditionId: action.onExpireConditionId } : {}),
      ...(action.onExpireDurationRounds !== undefined ? { onExpireDurationRounds: action.onExpireDurationRounds } : {}),
      ...(action.onExpireSuppressedByTags !== undefined
        ? { onExpireSuppressedByTags: action.onExpireSuppressedByTags }
        : {})
    });
    if (action.suppressBoundVestigeRounds !== undefined && action.suppressBoundVestigeRounds > 0) {
      const supRes = suppressBoundVestige(nextState, actorId, action.suppressBoundVestigeRounds);
      if (supRes.success) {
        nextState = supRes.state;
      }
    }
    if (action.onExpireStoredPhaseAbilityLoss !== undefined) {
      const existingDoc = getComponent(nextState, recipientId, ComponentType.TacticalDoctrine);
      nextState = addComponent(
        nextState,
        recipientId,
        setFeaturePhaseState(existingDoc, action.onExpireStoredPhaseAbilityLoss.featureId, {
          phase: 'active',
          armedTurn: nextState.globalTurn || 0,
          storedValue: 0
        })
      );
    }
    if (action.includeGrantedAbilityModInDuration === true && action.abilityDurationStat !== undefined) {
      const postDag = evaluateDnD35eEntityDAG(nextState, recipientId);
      const postAbMod = postDag?.dagResult.effectiveAbilityModifiers[action.abilityDurationStat] ?? abDurMod;
      const postDuration = Math.max(action.minDurationRounds ?? 1, action.durationRounds + postAbMod);
      if (postDuration !== effectiveDuration) {
        effectiveDuration = postDuration;
        const postStatuses = getComponent(nextState, recipientId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        if (postStatuses) {
          nextState = addComponent(nextState, recipientId, {
            ...postStatuses,
            activeEffects: postStatuses.activeEffects.map((e) =>
              e.effectId === action.statusId ? { ...e, duration: postDuration } : e
            )
          });
        }
      }
    }
    if (buffMods.some((m) => m.targetStat === 'con' || m.targetStat === 'ability:con' || m.targetStat === 'max_hp')) {
      nextState =
        preBuffMaxHp !== undefined
          ? syncActorHpForEffectiveMaxHpDelta(nextState, recipientId, preBuffMaxHp)
          : syncDnD35eVitalityAfterHpChange(nextState, recipientId);
    }
    const recName = resolveEntityDisplayName(nextState, recipientId, 'Recipient');
    return {
      state: addMessage(
        nextState,
        recipientId === actorId
          ? `Activated ${label} (${effectiveDuration} rounds${reserveRangeNote}).`
          : `Activated ${label} on ${recName} (${effectiveDuration} rounds${reserveRangeNote}).`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const shedNegativeLevelWillUnit: PoolActionUnit<'shed_negative_level_will'> = {
  kind: 'shed_negative_level_will',
  execute: ({ state, actorId, label, action, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const currentNeg = dndData.negativeLevels ?? 0;
    if (currentNeg <= 0) {
      return {
        state: addMessage(state, `${label}: You have no negative levels to shed.`, MessageLogCategory.System),
        success: true
      };
    }
    const willBonus = dag?.dagResult.saves.will ?? 0;
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: actorId,
      saveType: 'will',
      saveModifier: willBonus,
      dc: action.defaultDc,
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    const saveRoll = { total: saveRes.total };
    if (!saveRes.success) {
      return {
        state: addMessage(
          saveRes.state,
          `${label}: Will save ${saveRoll.total} vs DC ${action.defaultDc} failed; negative levels remain (${currentNeg}).`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    const nextState = applyNegativeLevelsToActor(saveRes.state, actorId, currentNeg - 1);
    return {
      state: addMessage(
        addFloatingText(nextState, actorId, '-1 NEG LVL', '#2ecc71'),
        `${label}: Will save ${saveRoll.total} vs DC ${action.defaultDc} succeeded — shed 1 negative level (${currentNeg - 1} remaining)!`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const aoeRemoveNegativeLevelsTurningUnit: PoolActionUnit<'aoe_remove_negative_levels_turning'> = {
  kind: 'aoe_remove_negative_levels_turning',
  execute: ({ state, actorId, label, action, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, ['pool_action:turning']);
    const chaMod = dag?.dagResult.effectiveAbilityModifiers.cha ?? 0;
    const turningLevel = getEffectiveTurningLevel(
      dndData,
      dag?.statModifiers ?? dndData.statModifiers ?? [],
      dag?.selfTags ?? []
    );
    const checkRoll =
      options?.forcedSaveRoll !== undefined
        ? {
            total: options.forcedSaveRoll + chaMod,
            isAutoSuccess: false,
            isAutoFailure: false
          }
        : rollD20('ability_check', chaMod);
    let remainingClearBudget = Math.max(1, turningLevel + computeTurnCheckMaxHdDelta(checkRoll.total));
    let totalCleared = 0;
    let nextState = state;

    for (const candId of nextState.entities) {
      if (remainingClearBudget <= 0) break;
      const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !candPos) continue;
      if (candId !== actorId && isHostile(nextState, actorId, candId)) continue;
      if (actorPos && candId !== actorId) {
        const distFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          candPos.x,
          candPos.y,
          candPos.footprintWidth ?? 1,
          candPos.footprintHeight ?? 1
        );
        if (distFt > effectiveRangeFt) continue;
      }
      const candDnd = getDnD35EntityData(nextState, candId);
      const candNeg = candDnd.negativeLevels ?? 0;
      if (candNeg <= 0) continue;
      const clearHere = Math.min(candNeg, remainingClearBudget);
      nextState = applyNegativeLevelsToActor(nextState, candId, candNeg - clearHere);
      remainingClearBudget -= clearHere;
      totalCleared += clearHere;
    }

    return {
      state: addMessage(
        nextState,
        `${label}: Turning check ${checkRoll.total} clears ${totalCleared} negative level(s) within ${effectiveRangeFt} ft.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const armDeclaredRollBonusUnit: PoolActionUnit<'arm_declared_roll_bonus'> = {
  kind: 'arm_declared_roll_bonus',
  validate: ({ state, actorId, label, action, options }) => {
    const targetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      action.targetMode,
      action.rangeFt,
      options?.targetEntityId
    );
    if (!targetRes.valid) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${targetRes.reason ?? 'No valid ally target in range.'}`
        })
      };
    }
    return {
      ok: true,
      ...(targetRes.recipientId !== undefined ? { recipientId: targetRes.recipientId } : {})
    };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const targetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      action.targetMode,
      action.rangeFt,
      options?.targetEntityId
    );
    if (!targetRes.valid || targetRes.recipientId === undefined) {
      return {
        state: addMessage(
          state,
          `${label}: ${targetRes.reason ?? 'No valid ally target in range.'}`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    return {
      state: armDeclaredRollBonusStatus({
        state,
        sourceEntityId: actorId,
        targetEntityId: targetRes.recipientId,
        poolId,
        label,
        action
      }).state,
      success: true
    };
  }
};

export const wildShapeUnit: PoolActionUnit<'wild_shape'> = {
  kind: 'wild_shape',
  validate: ({ state, actorId }) => {
    if (hasPropertyOverlaySource(state, actorId, 'wild_shape:')) {
      return { ok: true, chargeAmountToSpend: 0 };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, owningClassId }) => {
    const dndData = getDnD35EntityData(state, actorId);
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    const wsLevel = Math.max(
      1,
      dndData.scalingPools?.[action.levelSourceId] ??
        (owningClassId ? dndData.tracks.find((t) => t.trackId === owningClassId)?.levels : undefined) ??
        getEffectiveActorLevel(dndData)
    );
    const hadWildOverlay = hasPropertyOverlaySource(state, actorId, 'wild_shape:');
    const wsResult = executeWildShapePoolActivation({
      state,
      actorId,
      druidLevel: wsLevel,
      races: sysContent?.races ?? {},
      label,
      allowedCreatureTypes: action.allowedCreatureTypes,
      consumeActionAndCharge: (s) => ({ state: s, allowed: true })
    });
    if (!wsResult.success) return wsResult;
    let finalState = syncDnD35eActorSpatialFootprint(wsResult.state, actorId);
    if (!hadWildOverlay && action.healPerRestoredHd > 0) {
      const hdHeal = getEffectiveActorLevel(dndData) * action.healPerRestoredHd;
      finalState = applyDnD35eHealingToActor(finalState, actorId, hdHeal, { sourceKind: 'pool' }).state;
    }
    return { state: finalState, success: true };
  }
};

export const reserveSaveOrConditionUnit: PoolActionUnit<'reserve_save_or_condition'> = {
  kind: 'reserve_save_or_condition',
  validate: ({ state, actorId, poolId, label, action, dndData, sysContent }) => {
    const reserveLevel = evaluateReserveFormulaLevel(poolId, action.requiredReserveFormula, dndData, sysContent);
    if (reserveLevel < action.minSpellLevel) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: `Requires Lv ${action.minSpellLevel}+`,
          logMessage: `${label}: Requires an available spell level of ${action.minSpellLevel}+ in reserve.`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    const reserveLevel = evaluateReserveFormulaLevel(poolId, action.requiredReserveFormula, dndData, sysContent);
    if (reserveLevel < action.minSpellLevel) {
      return {
        state: addMessage(
          state,
          `${label}: Requires an available spell slot/level of ${action.minSpellLevel}+ in reserve.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
      'pool_action:reserve_save_or_condition'
    ]);
    const targetId = findReservePoolTarget(
      state,
      actorId,
      effectiveRangeFt,
      action.targetCondition,
      dag?.selfTags,
      options?.targetEntityId
    );
    if (targetId === undefined) {
      return {
        state: addMessage(
          state,
          `${label}: No eligible hostile target within ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    const dcAbMod = action.saveDcAbility ? (dag?.dagResult.effectiveAbilityModifiers[action.saveDcAbility] ?? 0) : 0;
    const dc = 10 + reserveLevel + dcAbMod;
    const targetDag = evaluateDnD35eEntityDAG(state, targetId);
    const targetSaveBonus = targetDag?.dagResult.saves[action.saveType] ?? 0;
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: targetId,
      saveType: action.saveType,
      saveModifier: targetSaveBonus,
      dc,
      saveEffect: 'negates',
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    let nextState = saveRes.state;
    const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);
    if (saveRes.success) {
      return {
        state: addMessage(
          nextState,
          `${label}: ${targetName} succeeds on a ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc}) and resists ${action.statusId.replace(/_/g, ' ')}.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    const sourcePath = `pool:${poolId}/${action.statusId}`;
    const rawMods: ReadonlyArray<StatModifier> = action.modifiers.map((m) => ({
      targetStat: m.target,
      value: m.value,
      ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
      bonusType: m.type,
      sourceId: `${poolId}:${m.id}`,
      sourcePath: `${sourcePath}/${m.id}`,
      origin: 'su',
      ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
      ...(m.condition !== undefined ? { condition: m.condition } : {})
    }));
    const resolvedMods = resolveDynamicModifierValues(rawMods, dndData, sysContent).map(
      ({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod
    );
    if (resolvedMods.length > 0) {
      const rawTgtDnd = getDnD35EntityData(nextState, targetId);
      const cleanedMods = revokeModifiersByPathPrefix(rawTgtDnd.statModifiers ?? [], sourcePath);
      nextState = setDnD35EntityData(nextState, targetId, {
        ...rawTgtDnd,
        statModifiers: [...cleanedMods, ...resolvedMods]
      });
    }
    nextState = applyStatusEffect(nextState, targetId, action.statusId, action.durationRounds, actorId, undefined, {
      displayName: label,
      sourcePath,
      replaceExisting: true,
      polarity: 'debuff',
      ...(action.grantedTags.length > 0 ? { grantedTags: action.grantedTags } : {})
    });
    return {
      state: addMessage(
        addFloatingText(nextState, targetId, action.statusId.toUpperCase(), '#a855f7'),
        `${label}: ${targetName} fails ${action.saveType.toUpperCase()} save (${saveRes.total} vs DC ${dc}) and suffers ${action.statusId.replace(/_/g, ' ')} for ${action.durationRounds} round(s)!`,
        MessageLogCategory.CombatHit
      ),
      success: true
    };
  }
};

export const conSacrificeTouchHealUnit: PoolActionUnit<'con_sacrifice_touch_heal'> = {
  kind: 'con_sacrifice_touch_heal',
  validate: ({ state, label, action, dndData, options }) => {
    const stepsRequested = Math.max(1, options?.sacrificeSteps ?? 1);
    const conDamage = Math.min(action.maxConDamagePerUse, stepsRequested * action.stepConDamage);
    const curCon = dndData.abilityScores.con;
    if (curCon.base === null || curCon.base - curCon.damage - conDamage <= 0) {
      return {
        ok: false,
        state: addMessage(
          state,
          `${label}: Insufficient Constitution to bear the sacrifice.`,
          MessageLogCategory.System
        )
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    const dndData = getDnD35EntityData(state, actorId);
    const stepsRequested = Math.max(1, options?.sacrificeSteps ?? 1);
    const conDamage = Math.min(action.maxConDamagePerUse, stepsRequested * action.stepConDamage);
    const effectiveSteps = Math.max(1, Math.floor(conDamage / action.stepConDamage));
    const curCon = dndData.abilityScores.con;
    if (curCon.base === null || curCon.base - curCon.damage - conDamage <= 0) {
      return {
        state: addMessage(
          state,
          `${label}: Insufficient Constitution to bear the sacrifice.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    let nextState = setDnD35EntityData(state, actorId, {
      ...dndData,
      abilityScores: {
        ...dndData.abilityScores,
        con: { ...curCon, damage: curCon.damage + conDamage }
      }
    });
    const recId = options?.targetEntityId ?? actorId;
    const casterHd = getEffectiveActorLevel(dndData);
    const hpHealed = effectiveSteps * casterHd * action.hpPerHdPerStep;
    const healRes = applyDnD35eHealingToActor(nextState, recId, hpHealed);
    nextState = healRes.state;
    if (action.abilityDamageHealPerStep > 0 && recId !== actorId) {
      const abHealCheck = checkMagicalAbilityHealingAllowed({
        state: nextState,
        targetId: recId,
        casterLevel: casterHd
      });
      nextState = abHealCheck.state;
      if (abHealCheck.allowed) {
        const recDnd = getDnD35EntityData(nextState, recId);
        const abRestore = effectiveSteps * action.abilityDamageHealPerStep;
        const abs = { ...recDnd.abilityScores };
        for (const abKey of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
          if (abs[abKey].damage > 0) {
            abs[abKey] = { ...abs[abKey], damage: Math.max(0, abs[abKey].damage - abRestore) };
          }
        }
        nextState = setDnD35EntityData(nextState, recId, { ...recDnd, abilityScores: abs });
      }
    }
    if (action.grantsDiseaseAndPoisonNeutralize) {
      nextState = cureOrTreatDnD35eAfflictions({
        state: nextState,
        targetId: recId,
        cureTags: ['diseased', 'poisoned'],
        casterLevel: casterHd
      }).state;
    }
    const recName = resolveEntityDisplayName(nextState, recId, 'Ally');
    return {
      state: addMessage(
        nextState,
        `${label}: Martyr sacrifices ${conDamage} CON to heal ${recName} for ${hpHealed} HP and purge affliction.`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const animateCorpseZoneUnit: PoolActionUnit<'animate_corpse_zone'> = {
  kind: 'animate_corpse_zone',
  execute: ({ state, actorId, label, action }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    const turningLevel = getEffectiveTurningLevel(
      dndData,
      dag?.statModifiers ?? dndData.statModifiers ?? [],
      dag?.selfTags ?? [],
      action.levelSourceId
    );
    const effectiveRangeFt = resolveEffectivePoolActionRangeFt(state, actorId, action.rangeFt, [
      'pool_action:turning',
      'pool_action:animate_corpse_zone'
    ]);
    const actorFaction = getComponent(state, actorId, ComponentType.Faction) as FactionComponent | undefined;
    const controllerFaction = actorFaction?.factionId ?? 'player';
    const maxAnimatedHd = Math.max(1, turningLevel * action.maxHdMultiplier);
    const turnsPerDay = getTurnsPerDay(state);
    const recentThresholdTurns = action.recentCorpseThresholdDays * turnsPerDay;

    const isWallAt = (x: number, y: number): boolean => {
      if (!isInMapBounds(state.map, x, y)) return true;
      const def = getTileDefAt(state, x, y);
      return def === undefined || !def.transparent;
    };

    interface CorpseCandidate {
      readonly entityId: EntityId;
      readonly corpse: CorpseComponent;
      readonly pos: PositionComponent;
      readonly distFt: number;
    }

    const corpses: CorpseCandidate[] = [];
    for (const eid of state.entities) {
      const corpse = getComponent(state, eid, ComponentType.Corpse) as CorpseComponent | undefined;
      const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
      if (!corpse || !pos) continue;
      if (actorPos) {
        const distFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          pos.x,
          pos.y,
          pos.footprintWidth ?? 1,
          pos.footprintHeight ?? 1
        );
        if (distFt > effectiveRangeFt) continue;
        if (evaluateSpatialCoverInState(state, actorPos, pos, { isWallAt }).blocksLineOfEffect) continue;
        corpses.push({ entityId: eid, corpse, pos, distFt });
      } else {
        corpses.push({ entityId: eid, corpse, pos, distFt: 0 });
      }
    }

    corpses.sort((a, b) => a.distFt - b.distFt || a.entityId - b.entityId);

    let currentlyControlledHd = 0;
    for (const eid of state.entities) {
      const link = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      if (!link || link.controllerEntityId !== actorId || link.controlPoolKey !== action.controlPoolKey) continue;
      const f = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
      if (!f || f.hp <= 0 || getComponent(state, eid, ComponentType.Death)) continue;
      currentlyControlledHd += link.controlCostHd ?? f.level;
    }

    let nextState = state;
    let usedHd = currentlyControlledHd;
    let animatedCount = 0;

    for (const cand of corpses) {
      const raceId = cand.corpse.sourceRaceId ?? DEFAULT_ANIMATED_CORPSE_RACE_ID;
      const raceDef =
        getDnD35Race(nextState.campaign.systemContent, raceId) ??
        getDnD35Race(nextState.campaign.systemContent, DEFAULT_ANIMATED_CORPSE_RACE_ID);
      if (!raceDef) continue;

      const diedAt = cand.corpse.diedAtTurn ?? 0;
      const ageTurns = Math.max(0, nextState.globalTurn - diedAt);
      const templateId = ageTurns <= recentThresholdTurns ? action.recentTemplateId : action.agedTemplateId;
      const tplDef = sysContent?.templates?.[templateId];
      const baseHd = Math.max(1, raceDef.racialHitDice?.count ?? 1);
      const expectedHd = Math.max(1, Math.floor(baseHd * (tplDef?.hdMultiplier ?? 1)) + (tplDef?.bonusHitDice ?? 0));
      if (usedHd + expectedHd > maxAnimatedHd) continue;

      const spawned = spawnSummonedRaceActor({
        state: nextState,
        raceDef,
        x: cand.pos.x,
        y: cand.pos.y,
        ...(cand.pos.z !== undefined ? { z: cand.pos.z } : {}),
        factionId: controllerFaction,
        controllerEntityId: actorId,
        expirationTurn: nextState.globalTurn + action.durationRounds,
        ...(tplDef ? { templateIds: [tplDef.templateId] } : {}),
        controlLinkMeta: {
          controlPoolKey: action.controlPoolKey,
          controlCostHd: expectedHd,
          onControlLost: 'dismiss'
        },
        ...(sysContent ? { sysContent } : {})
      });

      const budgetRes = enforceSummonControlBudget(spawned.state, actorId, spawned.entityId, {
        poolKey: action.controlPoolKey,
        maxTotalHd: maxAnimatedHd,
        overflowPolicy: 'block_new'
      });
      if (!budgetRes.allowed) continue;

      nextState = removeEntity(budgetRes.state, cand.entityId);
      usedHd = budgetRes.totalControlledHd;
      animatedCount += 1;
      nextState = addFloatingText(nextState, spawned.entityId, 'ANIMATED!', '#a855f7');
    }

    if (animatedCount === 0) {
      return {
        state: addMessage(
          nextState,
          `${label}: No eligible corpses within ${effectiveRangeFt} ft could be animated within control capacity (${usedHd}/${maxAnimatedHd} HD).`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    return {
      state: addMessage(
        nextState,
        `${label}: Animated ${animatedCount} corpse(s) within ${effectiveRangeFt} ft (${usedHd}/${maxAnimatedHd} HD controlled).`,
        MessageLogCategory.CombatHit
      ),
      success: true
    };
  }
};
