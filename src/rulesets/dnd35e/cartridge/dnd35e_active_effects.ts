import { addComponent, getComponent, isPlayerEntity, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { schedulePendingReformation } from '../../../systems/reformation.system.ts';
import {
  clearFeaturePhaseState,
  getFeaturePhaseState,
  trimConsoleStanceGroupToCapacity
} from '../../../systems/stance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { getEffectiveWorldClockConfig, getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type DelayedDamageBufferComponent,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type StatusEffectPolarity,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { ActiveEffectDisplayDTO } from '../../../types/ruleset.types.ts';
import { formatTurnDurationCompact } from '../../../utils/duration.ts';
import {
  isAfflictionSuspendedByTags,
  resolveAfflictionBehaviorProfile,
  resolveAfflictionPresetByKind
} from '../afflictions/affliction_profile.ts';
import { formatPoisonQualitiesLabel } from '../afflictions/affliction_qualities.ts';
import { DND35E_MANEUVER_KEY, DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { applyDnD35eAbilityLossToActor } from '../combat/ability_loss_helper.ts';
import { evaluateLethalDamageInterception } from '../combat/lethal_interception.ts';
import { resolveActiveMartialStanceDefinitions } from '../combat/maneuver_stance_helpers.ts';
import { applyConditionWithEscalation, summarizeConditionEffects } from '../combat/maneuvers_conditions.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { hasIncarnumStateOrModifiers, syncActorIncarnumState } from '../magic/incarnum.ts';
import { evaluateActiveSpellAuraContributions } from '../magic/spell_aura_resolver.ts';
import { POLARITY_COLORS } from '../magic/spell_duration.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers/stacking_engine.ts';
import { syncDnD35eActorSpatialFootprint } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import { syncActorHpForEffectiveMaxHpDelta, syncDnD35eVitalityAfterHpChange } from './dnd35e_downed_state.ts';

function resolveStatusPolarity(
  eff: ActiveStatusEffect,
  def: { readonly detrimental?: boolean } | undefined
): StatusEffectPolarity {
  if (eff.polarity !== undefined) return eff.polarity;
  if (def !== undefined) return def.detrimental === true ? 'debuff' : 'buff';
  return 'neutral';
}

function formatOverlayLabel(source: string): string {
  const parts = source.split(':');
  const rawName = parts[1] ?? source;
  return rawName
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function buildConditionSummaryTooltip(cond: string, condSummary: ReturnType<typeof summarizeConditionEffects>): string {
  const parts: string[] = [];
  if (condSummary.meleeAttackPenalty < 0) parts.push(`${condSummary.meleeAttackPenalty} Attack`);
  if (condSummary.acPenalty < 0) parts.push(`${condSummary.acPenalty} AC`);
  if (condSummary.strPenalty > 0) parts.push(`-${condSummary.strPenalty} STR`);
  if (condSummary.dexPenalty > 0) parts.push(`-${condSummary.dexPenalty} DEX`);
  if (condSummary.losesDexToAC) parts.push('Loses DEX to AC');
  if (!condSummary.canTakeActions) parts.push('Incapacitated');
  return parts.length > 0 ? `${cond.toUpperCase()}: ${parts.join(', ')}` : cond.toUpperCase();
}

/**
 * Revokes D&D 3.5e spell `StatModifier`s, spell-linked `dndData.conditions` (unless still sustained
 * by another active effect), and synchronizes spatial footprints when a timed `ActiveStatusEffect` expires.
 *
 * @param state Current immutable GameState (after status expiry update).
 * @param entityId Entity whose status expired.
 * @param expiredEffect The expired `ActiveStatusEffect` entry.
 * @returns Updated GameState.
 */
export function onDnD35eStatusEffectExpired(
  state: GameState,
  entityId: EntityId,
  expiredEffect: ActiveStatusEffect
): GameState {
  const grantedUsagePools = (expiredEffect.grantedBreathModes ?? [])
    .map((m) => m.usagePoolId)
    .filter((id): id is string => id !== undefined && id.length > 0);
  const hasTempHpGrant = (expiredEffect.grantedTempHpAmount ?? 0) > 0;
  const hasModifierOrConditionPayload = Boolean(expiredEffect.sourcePath) || Boolean(expiredEffect.linkedConditionId);
  const hasPostExpireFollowUp =
    Boolean(expiredEffect.onExpireConditionId) || Boolean(expiredEffect.onExpireStoredPhaseAbilityLoss);
  const fighterBefore = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const alreadyDeadBefore = getComponent(state, entityId, ComponentType.Death) !== undefined;
  const needsNegativeHpCheck = fighterBefore !== undefined && !alreadyDeadBefore && fighterBefore.hp <= 0;

  if (
    !hasModifierOrConditionPayload &&
    !hasPostExpireFollowUp &&
    !hasTempHpGrant &&
    grantedUsagePools.length === 0 &&
    !needsNegativeHpCheck
  ) {
    const quickDoctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    if ((quickDoctrine?.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial]?.length ?? 0) <= 1) {
      return state;
    }
  }

  let nextState = state;
  if (hasTempHpGrant && expiredEffect.grantedTempHpAmount !== undefined) {
    const preTempDnd = getDnD35EntityData(nextState, entityId);
    const curTemp = preTempDnd.tempHp ?? 0;
    if (curTemp > 0) {
      nextState = setDnD35EntityData(nextState, entityId, {
        ...preTempDnd,
        tempHp: Math.max(0, curTemp - expiredEffect.grantedTempHpAmount)
      });
    }
  }
  if (grantedUsagePools.length > 0) {
    const poolComp = getComponent(nextState, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    if (poolComp) {
      const remainingPools = { ...poolComp.pools };
      let poolRemoved = false;
      for (const poolId of grantedUsagePools) {
        if (remainingPools[poolId] !== undefined) {
          delete remainingPools[poolId];
          poolRemoved = true;
        }
      }
      if (poolRemoved) {
        nextState =
          Object.keys(remainingPools).length > 0
            ? addComponent(nextState, entityId, { ...poolComp, pools: remainingPools })
            : removeComponent(nextState, entityId, ComponentType.ResourcePool);
      }
    }
  }

  if (hasModifierOrConditionPayload) {
    const dndData = getDnD35EntityData(nextState, entityId);
    let nextModifiers = dndData.statModifiers ?? [];
    let nextTempDr = dndData.temporaryDamageReductions ?? [];
    let changed = false;
    const preEffectiveMaxHp = (() => {
      if (alreadyDeadBefore || fighterBefore === undefined) return undefined;
      const currentStatuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const alreadyPresent =
        currentStatuses?.activeEffects.some(
          (e) => e.effectId === expiredEffect.effectId && e.sourcePath === expiredEffect.sourcePath
        ) ?? false;
      const preExpiryState = alreadyPresent
        ? nextState
        : addComponent(nextState, entityId, {
            type: ComponentType.StatusEffects,
            activeEffects: [...(currentStatuses?.activeEffects ?? []), expiredEffect]
          });
      return evaluateDnD35eEntityDAG(preExpiryState, entityId)?.dagResult.maxHp;
    })();

    if (expiredEffect.sourcePath) {
      const cleaned = revokeModifiersByPathPrefix(nextModifiers, expiredEffect.sourcePath);
      if (cleaned.length !== nextModifiers.length) {
        nextModifiers = cleaned;
        changed = true;
      }
      const cleanedDr = nextTempDr.filter(
        (entry) =>
          entry.sourcePath !== expiredEffect.sourcePath && !entry.sourcePath.startsWith(`${expiredEffect.sourcePath}/`)
      );
      if (cleanedDr.length !== nextTempDr.length) {
        nextTempDr = cleanedDr;
        changed = true;
      }
    }

    let nextConditions = dndData.conditions ?? [];
    if (expiredEffect.linkedConditionId) {
      const remainingStatuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const stillSustained =
        remainingStatuses?.activeEffects.some((eff) => eff.linkedConditionId === expiredEffect.linkedConditionId) ??
        false;
      if (!stillSustained && nextConditions.includes(expiredEffect.linkedConditionId as never)) {
        nextConditions = nextConditions.filter((c) => c !== expiredEffect.linkedConditionId);
        changed = true;
      }
    }

    if (changed) {
      nextState = setDnD35EntityData(nextState, entityId, {
        ...dndData,
        statModifiers: nextModifiers,
        temporaryDamageReductions: nextTempDr.length > 0 ? nextTempDr : undefined,
        conditions: nextConditions
      });
      nextState = syncDnD35eActorSpatialFootprint(nextState, entityId);
      if (hasIncarnumStateOrModifiers(nextState, entityId)) {
        nextState = syncActorIncarnumState(nextState, entityId);
      }
    }
    if (preEffectiveMaxHp !== undefined) {
      nextState = syncActorHpForEffectiveMaxHpDelta(nextState, entityId, preEffectiveMaxHp);
    }
  }

  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const alreadyDead = getComponent(nextState, entityId, ComponentType.Death) !== undefined;
  if (fighter && !alreadyDead) {
    nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
    const syncedFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (syncedFighter?.vitalityState === 'dead') {
      const postDag = evaluateDnD35eEntityDAG(nextState, entityId);
      const interceptRes = evaluateLethalDamageInterception({
        state: nextState,
        entityId,
        newHp: syncedFighter.hp,
        ...(postDag !== undefined ? { entityDag: postDag } : {})
      });
      nextState = interceptRes.state;
      if (!interceptRes.deathPrevented && !interceptRes.promptedForReaction) {
        const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
        nextState = addComponent(nextState, entityId, { type: ComponentType.Death });
        nextState = addMessage(
          nextState,
          `${actorName} succumbs as ${expiredEffect.displayName ?? expiredEffect.effectId} expires (${interceptRes.resultingHp} HP)!`,
          MessageLogCategory.CombatMiss
        );
      } else {
        nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
      }
    }
  }

  const deadAfterExpiry = getComponent(nextState, entityId, ComponentType.Death) !== undefined;
  if (!deadAfterExpiry && expiredEffect.onExpireConditionId) {
    const condId = expiredEffect.onExpireConditionId as DnD35ConditionId;
    const postDag = evaluateDnD35eEntityDAG(nextState, entityId);
    const suppressedByTag =
      expiredEffect.onExpireSuppressedByTags?.some((tag) => postDag?.selfTags.includes(tag) === true) ?? false;
    if (!suppressedByTag) {
      const sysContent = getDnD35SystemContent(nextState.campaign);
      const latestDnd = getDnD35EntityData(nextState, entityId);
      const nextConditions = applyConditionWithEscalation(
        latestDnd.conditions ?? [],
        condId,
        sysContent?.conditionEffects
      );
      nextState = setDnD35EntityData(nextState, entityId, {
        ...latestDnd,
        conditions: nextConditions
      });
      const condDef = sysContent?.conditionEffects?.[condId];
      nextState = applyStatusEffect(
        nextState,
        entityId,
        condId,
        expiredEffect.onExpireDurationRounds ?? 10,
        entityId,
        undefined,
        {
          displayName: condDef?.name ?? condId.charAt(0).toUpperCase() + condId.slice(1),
          linkedConditionId: condId,
          polarity: 'debuff',
          replaceExisting: true
        }
      );
    }
  }

  if (expiredEffect.onExpireStoredPhaseAbilityLoss) {
    const spec = expiredEffect.onExpireStoredPhaseAbilityLoss;
    const doctrine = getComponent(nextState, entityId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const phaseState = getFeaturePhaseState(doctrine, spec.featureId);
    const storedLoss = phaseState?.storedValue ?? 0;
    const clearedDoc = clearFeaturePhaseState(doctrine, spec.featureId);
    if (clearedDoc) {
      nextState = addComponent(nextState, entityId, clearedDoc);
    }
    if (storedLoss > 0 && getComponent(nextState, entityId, ComponentType.Death) === undefined) {
      const sysContent = getDnD35SystemContent(nextState.campaign);
      const lossRes = applyDnD35eAbilityLossToActor(
        nextState,
        entityId,
        [{ ability: spec.ability, kind: spec.harmKind, amount: storedLoss }],
        { ...(sysContent?.conditionEffects ? { conditionEffects: sysContent.conditionEffects } : {}) }
      );
      nextState = lossRes.state;
      const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
      nextState = addMessage(
        nextState,
        `${actorName} suffers ${storedLoss} ${spec.ability.toUpperCase()} ${spec.harmKind} as ${expiredEffect.displayName ?? expiredEffect.effectId} expires.`,
        MessageLogCategory.System
      );

      const diedFromLoss = getComponent(nextState, entityId, ComponentType.Death) !== undefined;
      if (diedFromLoss && !isPlayerEntity(nextState, entityId) && spec.riseTemplateOnZeroId) {
        const pos = getComponent(nextState, entityId, ComponentType.Position) as PositionComponent | undefined;
        const rolledDelay = spec.riseDelayDice ? Math.max(1, evaluateDiceExpression(spec.riseDelayDice).total) : 1;
        const turnsPerUnit = spec.riseDelayUnit === 'days' ? getTurnsPerDay(nextState) : 1;
        const delayTurns = rolledDelay * turnsPerUnit;
        nextState = schedulePendingReformation(nextState, {
          reformationId: `undead_rise:${entityId}:${spec.featureId}`,
          entityId,
          areaId: nextState.currentAreaId,
          x: pos?.x ?? 0,
          y: pos?.y ?? 0,
          ...(pos?.z !== undefined ? { z: pos.z } : {}),
          reformsAtTurn: (nextState.globalTurn ?? 0) + delayTurns,
          kind: 'undead_rise',
          restoreFullHp: true,
          applyTemplateId: spec.riseTemplateOnZeroId,
          ...(spec.suppressRiseTemplateTags !== undefined
            ? { suppressTemplateTags: spec.suppressRiseTemplateTags }
            : {}),
          setFactionId: spec.riseFactionId ?? 'hostile',
          logMessage: `${actorName} rises from death as a ${spec.riseTemplateOnZeroId}!`
        });
      }
    }
  }

  const postDoc = getComponent(nextState, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activeMartialStances = postDoc?.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial] ?? [];
  if (activeMartialStances.length > 1) {
    const postDag = evaluateDnD35eEntityDAG(nextState, entityId);
    const maxStanceMods = (postDag?.statModifiers ?? []).filter(
      (m) => m.targetStat === DND35E_MANEUVER_KEY.MaxConcurrentMartialStancesStat
    );
    const bonusStances =
      maxStanceMods.length > 0
        ? resolveTypedModifiersWithBreakdown(maxStanceMods, { selfTags: postDag?.selfTags ?? [] }).total
        : 0;
    const maxConcurrent = 1 + Math.max(0, Math.floor(bonusStances));
    if (activeMartialStances.length > maxConcurrent) {
      const trimRes = trimConsoleStanceGroupToCapacity(postDoc, DND35E_MANEUVER_KEY.StanceGroupMartial, maxConcurrent);
      if (trimRes.doctrine && trimRes.trimmedIds.length > 0) {
        nextState = addComponent(nextState, entityId, trimRes.doctrine);
        const sysContent = getDnD35SystemContent(nextState.campaign);
        const droppedNames = trimRes.trimmedIds.map((id) => sysContent?.maneuvers?.[id]?.name ?? id).join(', ');
        const actorName = resolveEntityDisplayName(nextState, entityId, `Actor #${entityId}`);
        nextState = addMessage(
          nextState,
          `${actorName} returns to normal stance capacity (dropped ${droppedNames}).`,
          MessageLogCategory.System
        );
      }
    }
  }

  return nextState;
}

/**
 * Projects unified active buffs, debuffs, conditions, form overlays, and spatial emanation auras
 * affecting `entityId` for Tier 1 HUD Vitals, Inspect Tooltips, and D&D 3.5e Character Sheet displays.
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @returns Array of `ActiveEffectDisplayDTO` sorted cleanly for UI presentation.
 */
export function projectDnD35eActiveEffects(
  state: Readonly<GameState>,
  entityId: EntityId
): ReadonlyArray<ActiveEffectDisplayDTO> {
  const results: ActiveEffectDisplayDTO[] = [];
  const dndData = getDnD35EntityData(state, entityId);
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const sysContent = getDnD35SystemContent(state.campaign);
  const linkedConditionIds = new Set<string>();

  const clock = getEffectiveWorldClockConfig(state as GameState);
  const allActiveEffects = statuses?.activeEffects ?? [];

  for (const eff of allActiveEffects) {
    if (eff.linkedConditionId) {
      linkedConditionIds.add(eff.linkedConditionId);
    }
    const prog = eff.progressionState;
    if (prog?.isHiddenUntilOnset === true && prog.diagnosed !== true) {
      continue;
    }
    const def = state.campaign.status[eff.effectId];
    const polarity = resolveStatusPolarity(eff, def);
    const label = eff.displayName ?? def?.name ?? eff.effectId.replace(/_/g, ' ');
    const summary = eff.summary ?? def?.description;

    let stageLabel: string | undefined;
    let nextCheckInTurns: number | undefined;
    let lockLabel: string | undefined;
    let sourceLabel = eff.sourcePath?.startsWith('spell:') ? 'Spell' : 'Status';

    if (prog) {
      const affDef = sysContent?.poisons?.[prog.payloadId] ?? sysContent?.diseases?.[prog.payloadId];
      const profile = affDef ? resolveAfflictionBehaviorProfile(affDef) : resolveAfflictionPresetByKind(prog.kind);
      sourceLabel = profile?.sourceLabel ?? 'Affliction';
      nextCheckInTurns = prog.turnsUntilNextCheck > 0 ? prog.turnsUntilNextCheck : undefined;
      if (prog.asymptomaticCarrier === true && prog.diagnosed === true) {
        stageLabel = 'Asymptomatic Carrier';
        nextCheckInTurns = undefined;
      } else if (prog.stage === 'initial_pending') {
        stageLabel = 'Pending (Delayed)';
      } else if (prog.stage === 'incubating') {
        stageLabel =
          nextCheckInTurns !== undefined
            ? `Incubating (${formatTurnDurationCompact(nextCheckInTurns, false, clock)})`
            : 'Incubating';
      } else if (prog.stage === 'secondary_pending') {
        stageLabel =
          nextCheckInTurns !== undefined
            ? `Secondary in ${formatTurnDurationCompact(nextCheckInTurns, false, clock)}`
            : 'Secondary pending';
      } else if (prog.recoverySavesRequired !== undefined && prog.recoverySavesRequired > 0) {
        stageLabel = `Stage ${prog.stageIndex} • Saves ${prog.consecutiveSuccesses}/${prog.recoverySavesRequired}`;
      } else {
        stageLabel = `Stage ${prog.stageIndex}`;
      }

      const lockAnnotations: string[] = [];
      const locks = prog.lockedByTags ?? [];
      if (locks.length > 0) {
        lockAnnotations.push(
          locks.includes('lock:curse') ? 'Locked (Curse — Remove Curse req.)' : `Locked (${locks.join(', ')})`
        );
      }
      const otherGrantedTags = new Set<string>(
        allActiveEffects.filter((other) => other.effectId !== eff.effectId).flatMap((other) => other.grantedTags ?? [])
      );
      const isSuspended =
        profile !== undefined &&
        isAfflictionSuspendedByTags(profile, otherGrantedTags, affDef?.targetingAndBypass.antimagic === true);
      if (isSuspended) {
        lockAnnotations.push('Delayed (Ward)');
      }
      if (prog.qualities && prog.qualities.length > 0) {
        const qualityText = formatPoisonQualitiesLabel(prog.qualities);
        if (qualityText.length > 0) {
          lockAnnotations.push(qualityText);
        }
      }
      if (prog.grippingDegree !== undefined && prog.grippingDegree > 0) {
        lockAnnotations.push(
          `Gripping ${prog.consecutiveSuccesses}/${Math.max(prog.grippingDegree, prog.recoverySavesRequired ?? prog.grippingDegree)}`
        );
      }
      if ((prog.dcEscalationOffset ?? 0) > 0) {
        lockAnnotations.push(`DC +${prog.dcEscalationOffset}`);
      }
      if ((prog.contagiousChargesRemaining ?? 0) > 0) {
        lockAnnotations.push('Contagious (1 touch)');
      }
      if (lockAnnotations.length > 0) {
        lockLabel = lockAnnotations.join(' • ');
      }
    }

    results.push({
      id: eff.effectId,
      label,
      polarity,
      durationTurns: eff.duration,
      ...(eff.isPermanent === true ? { isPermanent: true } : {}),
      ...(summary ? { summary } : {}),
      ...(stageLabel !== undefined ? { stageLabel } : {}),
      ...(nextCheckInTurns !== undefined ? { nextCheckInTurns } : {}),
      ...(lockLabel !== undefined ? { lockLabel } : {}),
      sourceLabel,
      color: eff.color ?? def?.color ?? POLARITY_COLORS[polarity]
    });
  }

  const unlinkedConditions = (dndData.conditions ?? []).filter((c) => !linkedConditionIds.has(c));
  if (unlinkedConditions.length > 0) {
    const condSummary = summarizeConditionEffects(unlinkedConditions, sysContent?.conditionEffects);
    for (const cond of unlinkedConditions) {
      results.push({
        id: `cond:${cond}`,
        label: cond.toUpperCase().replace(/_/g, ' '),
        polarity: 'debuff',
        summary: buildConditionSummaryTooltip(cond, condSummary),
        sourceLabel: 'Condition',
        color: POLARITY_COLORS.debuff
      });
    }
  }

  const overlay = getComponent(state, entityId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  if (overlay) {
    const formTag = overlay.grantedTags?.find((t) => t.startsWith('form:'))?.slice('form:'.length);
    const isPerm = overlay.durationTurns === undefined;
    results.push({
      id: `overlay:${overlay.source}`,
      label: formatOverlayLabel(overlay.source),
      polarity: 'mixed',
      ...(overlay.durationTurns !== undefined ? { durationTurns: overlay.durationTurns } : {}),
      ...(isPerm ? { isPermanent: true } : {}),
      summary: formTag ? `Form: ${formTag.replace(/_/g, ' ')}` : 'Active form transformation',
      sourceLabel: 'Form',
      color: POLARITY_COLORS.mixed
    });
  }

  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const seenOverlayIds = new Set<string>();
  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem === null || slot.suppressed === true) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp?.itemOverlays || itemComp.itemOverlays.length === 0) continue;
    const itemName = resolveEntityDisplayName(state, slot.equippedItem, itemComp.itemId);
    for (const itemOv of itemComp.itemOverlays) {
      const key = `item_overlay:${slot.equippedItem}:${itemOv.overlayId}`;
      if (seenOverlayIds.has(key)) continue;
      seenOverlayIds.add(key);
      const spellDef = sysContent?.spells?.[itemOv.sourceId];
      const baseName =
        spellDef?.name ??
        itemOv.sourceId
          .split('_')
          .map((w) => (w.length > 0 ? w[0]!.toUpperCase() + w.slice(1) : w))
          .join(' ');
      const bonusNote =
        itemOv.bonusMagnitude !== undefined && itemOv.bonusMagnitude > 0 ? ` (+${itemOv.bonusMagnitude})` : '';
      results.push({
        id: key,
        label: `${baseName}${bonusNote} — ${itemName}`,
        polarity: 'buff',
        durationTurns: itemOv.remainingTurns,
        ...(itemOv.isPermanent === true ? { isPermanent: true } : {}),
        summary: `Active on ${itemName}`,
        sourceLabel: itemOv.sourcePath.startsWith('spell:') ? 'Spell' : 'Item',
        color: POLARITY_COLORS.buff
      });
    }
  }

  const dag = evaluateDnD35eEntityDAG(state as GameState, entityId);
  const auraContrib = evaluateActiveSpellAuraContributions(state as GameState, entityId, dag?.selfTags ?? []);
  for (const aura of auraContrib.activeAuras) {
    if (results.some((r) => r.id === `spell:${aura.spellId}`)) continue;
    results.push({
      id: `aura:${aura.spellId}:${aura.fieldEntityId}`,
      label: aura.spellName,
      polarity: aura.polarity,
      durationTurns: aura.remainingTurns,
      isAura: true,
      summary: `${aura.summary} (Aura)`,
      sourceLabel: 'Aura',
      color: aura.color
    });
  }

  const delayedBuf = getComponent(state, entityId, ComponentType.DelayedDamageBuffer) as
    DelayedDamageBufferComponent | undefined;
  if (delayedBuf && delayedBuf.maxCapacity > 0 && delayedBuf.bufferedAmount > 0) {
    results.push({
      id: 'steely_resolve_buffer',
      label: `Steely Resolve (${delayedBuf.bufferedAmount}/${delayedBuf.maxCapacity})`,
      polarity: 'mixed',
      isPermanent: true,
      summary: `${delayedBuf.bufferedAmount} delayed damage queued to drain at turn end`,
      sourceLabel: 'Martial',
      color: POLARITY_COLORS.mixed
    });
  }

  for (const stanceDef of resolveActiveMartialStanceDefinitions(state, entityId, sysContent)) {
    results.push({
      id: `martial_stance:${stanceDef.id}`,
      label: stanceDef.name,
      polarity: 'buff',
      isPermanent: true,
      summary: stanceDef.description,
      sourceLabel: 'Stance',
      color: POLARITY_COLORS.buff
    });
  }

  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const activePsychicAuras = doctrine?.activeStanceGroups?.[DND35E_PSIONICS_KEY.StanceGroupPsychicAura] ?? [];
  for (const auraStanceId of activePsychicAuras) {
    const entryId = `${DND35E_PSIONICS_KEY.StanceGroupPsychicAura}:${auraStanceId}`;
    if (results.some((r) => r.id === entryId)) continue;
    let label = auraStanceId.replace(/_/g, ' ');
    let summary = 'Active psychic aura';
    for (const track of dndData.tracks ?? []) {
      const cls = sysContent?.classes?.[track.trackId];
      for (const detail of Object.values(cls?.featureDetails ?? {})) {
        const match = (detail.activatedAbilities ?? []).find((a) => a.abilityId === auraStanceId);
        if (match) {
          label = match.name;
          summary = match.description ?? match.name;
        }
      }
    }
    for (const mantleId of dndData.mantles ?? []) {
      const mantle = sysContent?.mantles?.[mantleId];
      const match = (mantle?.grantedPowerBundle?.activatedAbilities ?? []).find((a) => a.abilityId === auraStanceId);
      if (match) {
        label = match.name;
        summary = match.description ?? match.name;
      }
    }
    results.push({
      id: entryId,
      label,
      polarity: 'buff',
      isPermanent: true,
      isAura: true,
      summary,
      sourceLabel: 'Aura',
      color: POLARITY_COLORS.buff
    });
  }

  return results;
}
