import { addComponent, getComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveAreaVesselContext } from '../../../../systems/environment_tags.ts';
import { addFloatingText } from '../../../../systems/damage.system.ts';
import { reportActorActionBlocked } from '../../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PointAllocationComponent,
  type PositionComponent
} from '../../../../types/components.types.ts';
import type { EntityId } from '../../../../types/game-state.types.ts';
import { isHostile } from '../../../../utils/faction.ts';
import { evaluateDnD35eEntityDAG } from '../../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_INCARNUM_KEY } from '../../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../../effect_bundle.ts';
import { executeSoulmeldReshape, rebindActorChakraSoulmeld } from '../../magic/incarnum.ts';
import {
  armManifestedWeaponAbilityDamageTrade,
  chargeManifestedWeaponPsychicStrike,
  dismissManifestedWeapon,
  materializeManifestedWeapon
} from '../../magic/manifested_weapon.ts';
import { gainPsionicFocus } from '../../magic/psionic_focus.ts';
import { executeDeclarativeRitual } from '../../magic/ritual_resolver.ts';
import { executeDnD35eSpellCast } from '../../magic/spell_cast_resolver.ts';
import { applyTaintDelta } from '../../magic/taint.ts';
import { rollD20 } from '../../math/dice.ts';
import { resolveDynamicModifierValues } from '../../modifiers/dynamic_formulas.ts';
import { revokeModifiersByPathPrefix } from '../../modifiers/provenance.ts';
import { resolveEffectiveDomainLevel } from '../../progression.ts';
import { resolveActorSkillCheckWithReactions } from '../../skills/skill_verb_helpers.ts';
import { measureFootprintToFootprintDistanceFt } from '../../spatial/footprint_resolver.ts';
import { executeProximitySenseSweep, executeSenseOverlayPoolAction } from '../../spatial/sense_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../srd_registry.ts';
import type { DnD35ConditionId, StatModifier } from '../../types/dnd35e.types.ts';
import { type DnD35ChakraId, getDnD35SystemContent } from '../../types/dnd35e_system.types.ts';
import { executeWhirlwindFullAttack } from '../../cartridge/dnd35e_combat_adapter.ts';
import { applyConditionWithEscalation } from '../condition_registry.ts';
import { recoverSingleMartialManeuver } from '../maneuver_resolver.ts';
import { resolveActorSavingThrow } from '../saving_throw_resolver.ts';
import {
  POOL_BUFF_DURATION_ROUNDS,
  getEffectiveActorLevel,
  resolvePoolRecipientTarget,
  type PoolActionUnit
} from './pool_action_unit.types.ts';

export const senseOverlayUnit: PoolActionUnit<'sense_overlay'> = {
  kind: 'sense_overlay',
  execute: ({ state, actorId, action, label }) => ({
    state: executeSenseOverlayPoolAction(state, actorId, action, label),
    success: true
  })
};

export const proximitySenseSweepUnit: PoolActionUnit<'proximity_sense_sweep'> = {
  kind: 'proximity_sense_sweep',
  execute: ({ state, actorId, action, label }) => ({
    state: executeProximitySenseSweep(state, actorId, action, label),
    success: true
  })
};

export const opposedSocialAttackUnit: PoolActionUnit<'opposed_social_attack'> = {
  kind: 'opposed_social_attack',
  execute: ({ state, actorId, label, action, options }) => {
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    const vesselCtx = resolveAreaVesselContext(state);
    const effectiveRangeFt =
      action.useVesselSightingRange && vesselCtx?.sightingRangeFt !== undefined
        ? vesselCtx.sightingRangeFt
        : action.rangeFt;
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    if (!actorPos) {
      return {
        state: addMessage(state, `${label}: Cannot determine position for social attack.`, MessageLogCategory.System),
        success: false
      };
    }

    const candidateIds: EntityId[] = [];
    for (const eid of state.entities) {
      if (eid === actorId) continue;
      if (options?.targetEntityId !== undefined && eid !== options.targetEntityId) continue;
      const fighter = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
      const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !pos || !isHostile(state, actorId, eid)) continue;
      if (
        measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          pos.x,
          pos.y,
          pos.footprintWidth ?? 1,
          pos.footprintHeight ?? 1
        ) <= effectiveRangeFt
      ) {
        candidateIds.push(eid);
      }
    }

    if (candidateIds.length === 0) {
      return {
        state: addMessage(
          state,
          `${label}: No eligible hostile targets within ${effectiveRangeFt} ft.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }

    const atkCheck = resolveActorSkillCheckWithReactions(
      state,
      actorId,
      action.attackerSkillId,
      0,
      'roll',
      undefined,
      options?.forcedAttackerRoll
    );
    let nextState = atkCheck.state;
    const attackerTotal = atkCheck.check.totalRoll;
    let affectedCount = 0;

    for (const targetId of candidateIds) {
      const targetEval = evaluateDnD35eEntityDAG(nextState, targetId);
      const targetTags = targetEval?.selfTags ?? [];
      if (
        action.requiresTargetTagsAny.length > 0 &&
        !action.requiresTargetTagsAny.some((tag) => targetTags.includes(tag))
      ) {
        continue;
      }

      let defenderTotal = 0;
      if (action.defenderResistanceMode === 'skill') {
        const defCheck = resolveActorSkillCheckWithReactions(
          nextState,
          targetId,
          action.defenderSkillId ?? 'sense_motive',
          0,
          'roll',
          undefined,
          options?.forcedDefenderRoll
        );
        nextState = defCheck.state;
        defenderTotal = defCheck.check.totalRoll;
      } else {
        const targetDnd = targetEval?.dndData ?? getDnD35EntityData(nextState, targetId);
        const targetHd = getEffectiveActorLevel(targetDnd);
        const targetWisMod = targetEval?.dagResult.effectiveAbilityModifiers.wis ?? 0;
        const defRoll = rollD20('ability_check', targetHd + targetWisMod, options?.forcedDefenderRoll);
        defenderTotal = defRoll.total;
      }

      const margin = attackerTotal - defenderTotal;
      const matchedTier = action.outcomeTiers.find(
        (t) =>
          (t.minMargin === undefined || margin >= t.minMargin) && (t.maxMargin === undefined || margin <= t.maxMargin)
      );
      if (!matchedTier) continue;

      const targetDndNow = getDnD35EntityData(nextState, targetId);
      let appliedStatusId = matchedTier.statusId;
      if (matchedTier.escalateFear) {
        const updatedConds = applyConditionWithEscalation(
          targetDndNow.conditions,
          matchedTier.statusId as DnD35ConditionId,
          sysContent?.conditionEffects
        );
        const newlyAdded = updatedConds.find((c) => !targetDndNow.conditions.includes(c));
        if (newlyAdded) appliedStatusId = newlyAdded;
        nextState = setDnD35EntityData(nextState, targetId, { ...targetDndNow, conditions: updatedConds });
      }

      nextState = applyStatusEffect(
        nextState,
        targetId,
        appliedStatusId,
        matchedTier.durationRounds,
        actorId,
        undefined,
        {
          linkedConditionId: appliedStatusId,
          replaceExisting: true,
          polarity: 'debuff',
          ...(matchedTier.sightAnchored
            ? { sightAnchoredToEntityId: actorId, afterSightLostRounds: matchedTier.afterSightLostRounds }
            : {})
        }
      );
      affectedCount += 1;
      nextState = addFloatingText(nextState, targetId, appliedStatusId.toUpperCase(), '#f97316');
    }

    return {
      state: addMessage(
        nextState,
        `${label}: Opposed ${action.attackerSkillId} (${attackerTotal}) affected ${affectedCount} target(s) within ${effectiveRangeFt} ft.`,
        affectedCount > 0 ? MessageLogCategory.CombatHit : MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const modifyTaintUnit: PoolActionUnit<'modify_taint'> = {
  kind: 'modify_taint',
  execute: ({ state, actorId, poolId, label, action, options }) => {
    const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
    let targetId: EntityId | undefined = action.targetMode === 'self' ? actorId : options?.targetEntityId;
    if (targetId === undefined && action.targetMode === 'chosen_target') {
      const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
      let bestDist = action.rangeFt + 1;
      for (const eid of state.entities) {
        if (eid === actorId || !isHostile(state, actorId, eid)) continue;
        const fighter = getComponent(state, eid, ComponentType.Fighter) as FighterComponent | undefined;
        const pos = getComponent(state, eid, ComponentType.Position) as PositionComponent | undefined;
        if (!fighter || fighter.hp <= 0 || !pos || !actorPos) continue;
        const dist = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          pos.x,
          pos.y,
          pos.footprintWidth ?? 1,
          pos.footprintHeight ?? 1
        );
        if (dist <= action.rangeFt && dist < bestDist) {
          bestDist = dist;
          targetId = eid;
        }
      }
    }
    if (targetId === undefined) {
      return {
        state: addMessage(state, `${label}: No valid target within ${action.rangeFt} ft.`, MessageLogCategory.System),
        success: false
      };
    }
    let nextState = state;
    if (action.saveType && targetId !== actorId) {
      const atkDag = evaluateDnD35eEntityDAG(nextState, actorId);
      const atkDnd = atkDag?.dndData ?? getDnD35EntityData(nextState, actorId);
      const hd = getEffectiveActorLevel(atkDnd);
      const abMod = atkDag?.dagResult.effectiveAbilityModifiers[action.saveAbility ?? 'cha'] ?? 0;
      const dc = 10 + (action.saveDcFormula === '10_plus_level_plus_ability' ? hd : Math.floor(hd / 2)) + abMod;
      const defDag = evaluateDnD35eEntityDAG(nextState, targetId);
      const baseSave = defDag?.dagResult.saves[action.saveType] ?? 0;
      const saveRes = resolveActorSavingThrow({
        state: nextState,
        entityId: targetId,
        saveType: action.saveType,
        saveModifier: baseSave,
        dc,
        forcedNaturalRoll: options?.forcedSaveRoll,
        allowReroll: true
      });
      nextState = saveRes.state;
      if (saveRes.success) {
        return {
          state: addMessage(
            nextState,
            `${label}: Target succeeded on ${action.saveType.toUpperCase()} save (DC ${dc}).`,
            MessageLogCategory.System
          ),
          success: true
        };
      }
    }
    const taintRes = applyTaintDelta(nextState, targetId, {
      axis: action.axis,
      delta: action.delta,
      reasonLabel: label,
      explicitDndData: getDnD35EntityData(nextState, targetId)
    });
    nextState = taintRes.state;
    if (action.statusId) {
      const sourcePath = `pool:${poolId}`;
      const updatedTarget = getDnD35EntityData(nextState, targetId);
      const rawMods: StatModifier[] = action.modifiers.map((m) => ({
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
      const resolvedMods = resolveDynamicModifierValues(rawMods, updatedTarget, sysContent).map(
        ({ valueFormula: _f, ...staticMod }): StatModifier => staticMod
      );
      const cleaned = revokeModifiersByPathPrefix(updatedTarget.statModifiers ?? [], sourcePath);
      nextState = setDnD35EntityData(nextState, targetId, {
        ...updatedTarget,
        statModifiers: [...cleaned, ...resolvedMods]
      });
      nextState = applyStatusEffect(
        nextState,
        targetId,
        action.statusId,
        action.durationRounds ?? POOL_BUFF_DURATION_ROUNDS,
        actorId,
        undefined,
        { displayName: label, sourcePath, replaceExisting: true, polarity: 'buff' }
      );
    }
    return { state: nextState, success: true };
  }
};

export const essentiaCapacityOverrideUnit: PoolActionUnit<'essentia_capacity_override'> = {
  kind: 'essentia_capacity_override',
  validate: ({ state, actorId, label, action, options }) => {
    const pc = getComponent(state, actorId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
    const essPool = pc?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
    if (!pc || !essPool) {
      return {
        ok: false,
        state: addMessage(state, `${label}: No active Essentia pool to overcharge.`, MessageLogCategory.System)
      };
    }
    if (action.targetReceptacleFilter === 'all_soulmelds') {
      const meldIds = Object.keys(essPool.capacityByReceptacle).filter(
        (id) =>
          !id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix) &&
          !id.startsWith(DND35E_INCARNUM_KEY.ClassReceptaclePrefix)
      );
      if (meldIds.length === 0) {
        return {
          ok: false,
          state: addMessage(state, `${label}: No shaped soulmelds found to overcharge.`, MessageLogCategory.System)
        };
      }
      return { ok: true };
    }
    const targetRec =
      options?.receptacleId ??
      Object.keys(essPool.capacityByReceptacle).find((id) =>
        action.targetReceptacleFilter === 'feat_only'
          ? id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix)
          : action.targetReceptacleFilter === 'soulmeld_only'
            ? !id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix) &&
              !id.startsWith(DND35E_INCARNUM_KEY.ClassReceptaclePrefix)
            : !(essPool.lockedReceptacleIds ?? []).includes(id)
      ) ??
      Object.keys(essPool.capacityByReceptacle)[0];
    if (!targetRec) {
      return {
        ok: false,
        state: addMessage(state, `${label}: No eligible Essentia receptacle found.`, MessageLogCategory.System)
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    const pc = getComponent(state, actorId, ComponentType.PointAllocation) as PointAllocationComponent | undefined;
    const essPool = pc?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
    if (!pc || !essPool) {
      return {
        state: addMessage(state, `${label}: No active Essentia pool to overcharge.`, MessageLogCategory.System),
        success: false
      };
    }
    if (action.targetReceptacleFilter === 'all_soulmelds') {
      const meldIds = Object.keys(essPool.capacityByReceptacle).filter(
        (id) =>
          !id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix) &&
          !id.startsWith(DND35E_INCARNUM_KEY.ClassReceptaclePrefix)
      );
      if (meldIds.length === 0) {
        return {
          state: addMessage(state, `${label}: No shaped soulmelds found to overcharge.`, MessageLogCategory.System),
          success: false
        };
      }
      const nextOverrides: Record<string, { readonly points: number; readonly expiresTurn: number }> = {
        ...(essPool.effectivePointOverrides ?? {})
      };
      const expiresTurn = state.globalTurn + action.durationRounds;
      for (const meldId of meldIds) {
        const cap = essPool.capacityByReceptacle[meldId] ?? essPool.defaultCapacity;
        nextOverrides[meldId] = { points: cap, expiresTurn };
      }
      const updatedPool = { ...essPool, effectivePointOverrides: nextOverrides };
      const nextState = addComponent(state, actorId, {
        ...pc,
        pools: { ...pc.pools, [DND35E_INCARNUM_KEY.EssentiaPoolId]: updatedPool }
      });
      return {
        state: addMessage(
          nextState,
          `${label}: All ${meldIds.length} shaped soulmeld(s) treated at full Essentia capacity for ${action.durationRounds} round(s).`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    const targetRec =
      options?.receptacleId ??
      Object.keys(essPool.capacityByReceptacle).find((id) =>
        action.targetReceptacleFilter === 'feat_only'
          ? id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix)
          : action.targetReceptacleFilter === 'soulmeld_only'
            ? !id.startsWith(DND35E_INCARNUM_KEY.FeatReceptaclePrefix) &&
              !id.startsWith(DND35E_INCARNUM_KEY.ClassReceptaclePrefix)
            : !(essPool.lockedReceptacleIds ?? []).includes(id)
      ) ??
      Object.keys(essPool.capacityByReceptacle)[0];
    if (!targetRec) {
      return {
        state: addMessage(state, `${label}: No eligible Essentia receptacle found.`, MessageLogCategory.System),
        success: false
      };
    }
    const cap = essPool.capacityByReceptacle[targetRec] ?? essPool.defaultCapacity;
    const updatedPool = {
      ...essPool,
      effectivePointOverrides: {
        ...(essPool.effectivePointOverrides ?? {}),
        [targetRec]: { points: cap, expiresTurn: state.globalTurn + action.durationRounds }
      }
    };
    const nextState = addComponent(state, actorId, {
      ...pc,
      pools: { ...pc.pools, [DND35E_INCARNUM_KEY.EssentiaPoolId]: updatedPool }
    });
    return {
      state: addMessage(
        nextState,
        `${label}: ${targetRec} treated at full Essentia capacity (${cap}) for ${action.durationRounds} round(s).`,
        MessageLogCategory.System
      ),
      success: true
    };
  }
};

export const rebindChakraSoulmeldUnit: PoolActionUnit<'rebind_chakra_soulmeld'> = {
  kind: 'rebind_chakra_soulmeld',
  validate: ({ state, actorId, label, action, options }) => {
    const targetMeldId = options?.shapeMeldId ?? options?.receptacleId;
    if (!targetMeldId) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Rebind',
          logMessage: `${label}: Specify a shaped soulmeld ID to bind to ${action.chakraId}.`
        })
      };
    }
    const dryRes = rebindActorChakraSoulmeld(state, actorId, action.chakraId as DnD35ChakraId, targetMeldId, {
      actionCost: action.actionCost,
      consumeAction: false
    });
    if (!dryRes.success) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Rebind Blocked',
          logMessage: dryRes.reason ?? `${label}: Cannot rebind ${action.chakraId} chakra.`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    const targetMeldId = options?.shapeMeldId ?? options?.receptacleId;
    if (!targetMeldId) {
      return {
        state: addMessage(
          state,
          `${label}: Specify a shaped soulmeld ID to bind to ${action.chakraId}.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    const res = rebindActorChakraSoulmeld(state, actorId, action.chakraId as DnD35ChakraId, targetMeldId, {
      actionCost: action.actionCost,
      consumeAction: false
    });
    return { state: res.state, success: res.success };
  }
};

export const manifestWeaponActionUnit: PoolActionUnit<'manifest_weapon_action'> = {
  kind: 'manifest_weapon_action',
  validate: ({ state, actorId, label, action }) => {
    if (action.subAction === 'bladewind') {
      const dnd = getDnD35EntityData(state, actorId);
      if (!dnd.manifestedWeapon) {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Mind Blade',
            logMessage: `${label}: Materialize a manifested weapon before using Bladewind.`
          })
        };
      }
      if (dnd.manifestedWeapon.attackMode !== undefined && dnd.manifestedWeapon.attackMode !== 'melee') {
        return {
          ok: false,
          state: reportActorActionBlocked(state, actorId, {
            headText: 'Melee Only',
            logMessage: `${label}: Bladewind requires a melee Mind Blade form.`
          })
        };
      }
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    if (action.subAction === 'charge_psychic_strike') {
      const res = chargeManifestedWeaponPsychicStrike(state, actorId);
      return { state: res.state, success: res.success };
    }
    if (action.subAction === 'dismiss') {
      return { state: dismissManifestedWeapon(state, actorId), success: true };
    }
    if (action.subAction === 'knife_to_the_soul') {
      const res = armManifestedWeaponAbilityDamageTrade(state, actorId, action.abilityTarget ?? 'int');
      return { state: res.state, success: res.success };
    }
    if (action.subAction === 'bladewind') {
      const res = executeWhirlwindFullAttack(state, actorId, {
        skipActionBudgetCheck: true,
        ...(options?.forcedAttackerRoll !== undefined ? { forcedAttackRoll: options.forcedAttackerRoll } : {})
      });
      return {
        state: addMessage(
          res.state,
          `${label}: Bladewind swept ${res.struckTargetIds.length} adjacent foe(s).`,
          res.struckTargetIds.length > 0 ? MessageLogCategory.CombatHit : MessageLogCategory.System
        ),
        success: res.allowed
      };
    }
    const res = materializeManifestedWeapon(state, actorId, options?.formId ?? action.formId);
    return { state: res.state, success: res.success };
  }
};

export const reshapeSoulmeldUnit: PoolActionUnit<'reshape_soulmeld'> = {
  kind: 'reshape_soulmeld',
  validate: ({ state, actorId, label, options }) => {
    if (!options?.unshapeMeldId || !options?.shapeMeldId) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Reshape',
          logMessage: `${label}: Specify both unshape and target soulmeld IDs before reshaping.`
        })
      };
    }
    const dryRes = executeSoulmeldReshape(state, actorId, options.unshapeMeldId, options.shapeMeldId, {
      consumeAction: false
    });
    if (!dryRes.success) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Reshape Blocked',
          logMessage: dryRes.reason ?? `${label}: Cannot reshape soulmeld.`
        })
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    if (!options?.unshapeMeldId || !options?.shapeMeldId) {
      return {
        state: addMessage(
          state,
          `${label}: Specify unshape and target soulmeld IDs to reshape.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    const res = executeSoulmeldReshape(state, actorId, options.unshapeMeldId, options.shapeMeldId, {
      actionCost: action.actionCost,
      blocksChakraBindUntilRest: action.blocksChakraBindUntilRest,
      consumeAction: false
    });
    return { state: res.state, success: res.success };
  }
};

export const performRitualUnit: PoolActionUnit<'perform_ritual'> = {
  kind: 'perform_ritual',
  validate: ({ state, actorId, label, action }) => {
    const sysContent = getDnD35SystemContent(state.campaign);
    const dnd = getDnD35EntityData(state, actorId);
    let foundProfile = undefined;
    for (const rawFeatId of dnd.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const fDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
      const rp = fDef?.ritualProfile ?? fDef?.effectBundle?.ritualProfile;
      if (rp && rp.ritualId === action.ritualId) {
        foundProfile = rp;
        break;
      }
    }
    if (!foundProfile) {
      return {
        ok: false,
        state: addMessage(
          state,
          `${label}: No active ritual profile found for "${action.ritualId}".`,
          MessageLogCategory.System
        )
      };
    }
    return { ok: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    const sysContent = getDnD35SystemContent(state.campaign);
    const dnd = getDnD35EntityData(state, actorId);
    let foundProfile = undefined;
    for (const rawFeatId of dnd.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const fDef = sysContent?.feats?.[rawFeatId] ?? sysContent?.feats?.[baseFeatId];
      const rp = fDef?.ritualProfile ?? fDef?.effectBundle?.ritualProfile;
      if (rp && rp.ritualId === action.ritualId) {
        foundProfile = rp;
        break;
      }
    }
    if (!foundProfile) {
      return {
        state: addMessage(
          state,
          `${label}: No active ritual profile found for "${action.ritualId}".`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    const res = executeDeclarativeRitual(state, actorId, foundProfile, {
      participantIds: options?.participantIds,
      cooperativeXpContributors: options?.cooperativeXpContributors,
      advanceTime: options?.advanceTime
    });
    return { state: res.state, success: res.success };
  }
};

export const gainPsionicFocusUnit: PoolActionUnit<'gain_psionic_focus'> = {
  kind: 'gain_psionic_focus',
  validate: () => ({ ok: true, skipStandardCostAndCommit: true }),
  execute: ({ state, actorId, action, actionCost, options }) => {
    const gainRes = gainPsionicFocus(state, actorId, {
      concentrationDc: action.concentrationDc,
      actionCost: actionCost as 'standard' | 'move' | 'full_round' | 'swift' | 'immediate' | 'free',
      ...(options?.forcedSaveRoll !== undefined ? { forcedRoll: options.forcedSaveRoll } : {})
    });
    return { state: gainRes.state, success: gainRes.success };
  }
};

export const recoverSingleManeuverUnit: PoolActionUnit<'recover_single_maneuver'> = {
  kind: 'recover_single_maneuver',
  validate: ({ state, actorId, label, options }) => {
    if (!options?.maneuverId) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'No Maneuver',
          logMessage: `${label}: Specify a maneuver ID to recover.`
        })
      };
    }
    return { ok: true, skipStandardCostAndCommit: true };
  },
  execute: ({ state, actorId, label, action, options }) => {
    if (!options?.maneuverId) {
      return {
        state: addMessage(state, `${label}: Specify a maneuver ID to recover.`, MessageLogCategory.System),
        success: false
      };
    }
    const recRes = recoverSingleMartialManeuver(state, actorId, options.maneuverId, {
      focusCost: action.focusCost,
      ppPerManeuverLevel: action.ppPerManeuverLevel
    });
    return { state: recRes.state, success: recRes.success };
  }
};

export const castSlaSpellUnit: PoolActionUnit<'cast_sla_spell'> = {
  kind: 'cast_sla_spell',
  validate: ({ state, actorId, label, action, options }) => {
    if (action.targetMode === undefined || action.targetMode === 'any') return { ok: true };
    const slaTargetRes = resolvePoolRecipientTarget(
      state,
      actorId,
      action.targetMode,
      action.rangeFt ?? 30,
      options?.targetEntityId
    );
    if (!slaTargetRes.valid) {
      return {
        ok: false,
        state: reportActorActionBlocked(state, actorId, {
          headText: 'Invalid Target',
          logMessage: `${label}: ${slaTargetRes.reason ?? 'No valid ally target in range.'}`
        })
      };
    }
    return {
      ok: true,
      ...(slaTargetRes.recipientId !== undefined ? { recipientId: slaTargetRes.recipientId } : {})
    };
  },
  execute: ({ state, actorId, label, action, owningClassId, options }) => {
    const dag = evaluateDnD35eEntityDAG(state, actorId);
    const dndData = dag?.dndData ?? getDnD35EntityData(state, actorId);
    const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
    let targetId = options?.targetEntityId ?? actorId;
    if (action.targetMode !== undefined && action.targetMode !== 'any') {
      const targetCheck = resolvePoolRecipientTarget(
        state,
        actorId,
        action.targetMode,
        action.rangeFt ?? 30,
        options?.targetEntityId
      );
      if (!targetCheck.valid) {
        return {
          state: addMessage(state, `${label}: ${targetCheck.reason ?? 'Invalid target.'}`, MessageLogCategory.System),
          success: false
        };
      }
      targetId = targetCheck.recipientId ?? targetId;
    }
    const expTargetPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
    const effectiveTargetPos = options?.targetPos ?? expTargetPos ?? actorPos ?? { x: 0, y: 0 };
    const sysContent = getDnD35SystemContent(state.campaign);
    const scalingClassId = action.classId ?? owningClassId ?? 'cleric';
    const rawCasterLevel =
      action.casterLevelSource === 'fixed'
        ? Math.max(1, action.fixedCasterLevel ?? 1)
        : action.casterLevelSource === 'domain_level'
          ? resolveEffectiveDomainLevel(dndData, sysContent, {
              ...(action.domainId !== undefined ? { domainId: action.domainId } : {}),
              ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
            })
          : action.casterLevelSource === 'class_level'
            ? Math.max(1, dndData.tracks.find((t) => t.trackId === scalingClassId)?.levels ?? 1)
            : getEffectiveActorLevel(dndData);
    const casterLevel =
      action.casterLevelDivisor !== undefined && action.casterLevelDivisor > 0
        ? Math.max(1, Math.floor(rawCasterLevel / action.casterLevelDivisor))
        : rawCasterLevel;
    const castResult = executeDnD35eSpellCast(state, actorId, effectiveTargetPos, {
      classId: scalingClassId,
      spellId: action.spellId,
      isSpellLikeAbility: true,
      bypassSlotSpend: true,
      bypassActionCost: true,
      casterLevelOverride: casterLevel,
      slaSaveAbilityId: action.scalingAbility
    });
    return { state: castResult.state, success: castResult.success };
  }
};
