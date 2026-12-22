import { MAX_NEED_VALUE } from '../constants/personality.constants.ts';
import { MAX_FACTION_STANDING, MIN_FACTION_STANDING } from '../constants/reputation.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../core/ecs/ecs_display.ts';
import { refreshActorAndEquipmentResourcePools } from '../core/ecs/ecs_lifecycle.ts';
import { collectOwnedEntityIds } from '../core/ecs/ecs_ownership.ts';
import { removeEntityFromWorld } from '../core/ecs/ecs_world_removal.ts';
import { removeActor } from '../core/scheduler.ts';
import { getRuleset } from '../rulesets/registry.ts';
import { addEntityCurrency, resolveCurrencyConfig, toBaseUnits } from '../systems/currency.system.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { satisfyActorNeed } from '../systems/psychology/needs.system.ts';
import { evaluateEntityPsychologyMood } from '../systems/psychology/thoughts.system.ts';
import { recordDeityFavorDelta, upsertActorReligion } from '../systems/religion.system.ts';
import { applyStatusEffect } from '../systems/status/status_apply.ts';
import { removeStatusEffect } from '../systems/status/status_mutation_helpers.ts';
import {
  ComponentType,
  type FighterComponent,
  type MemoryComponent,
  type NeedsComponent,
  type ReligionComponent,
  type StatusEffectsComponent
} from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import type {
  DebugAdjustFactionStandingIntent,
  DebugAdjustPietyIntent,
  DebugClearBountiesIntent,
  DebugDespawnEntityIntent,
  DebugGrantCurrencyIntent,
  DebugGrantXpIntent,
  DebugHealAndRestoreIntent,
  DebugManageStatusIntent,
  DebugResetNeedsMoodIntent
} from '../types/intents/debug.intents.ts';

const DEFAULT_DEBUG_STATUS_DURATION = 20;

function resolveTarget(intentTarget: EntityId | undefined, actorId: EntityId): EntityId {
  return intentTarget ?? actorId;
}

function sysMsg(state: GameState, msg: string): { state: GameState; success: boolean } {
  return { state: addMessage(state, msg, MessageLogCategory.System), success: false };
}

/** Fully restores HP, refreshes resource pools, and invokes optional ruleset debug resource restore. */
export function processDebugHealAndRestore(
  state: GameState,
  intent: DebugHealAndRestoreIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return sysMsg(state, `[DEBUG] Entity #${targetId} has no Fighter component.`);

  let nextState = refreshActorAndEquipmentResourcePools(state, targetId, 'daily');
  const ruleset = getRuleset(nextState.campaign.manifest.rulesetId);
  if (ruleset.restoreActorResourcesForDebug) {
    nextState = ruleset.restoreActorResourcesForDebug(nextState, targetId);
  }
  const latestFighter = getComponent(nextState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (latestFighter && latestFighter.hp !== latestFighter.maxHp) {
    nextState = addComponent(nextState, targetId, { ...latestFighter, hp: latestFighter.maxHp });
  }
  return sysMsg(nextState, `[DEBUG] Fully healed and restored resources for #${targetId}.`);
}

/** Awards XP through the active ruleset progression engine (honoring ruleset XP curves for `triggerLevelUp`). */
export function processDebugGrantXp(
  state: GameState,
  intent: DebugGrantXpIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  const fighter = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return sysMsg(state, `[DEBUG] Entity #${targetId} has no Fighter component.`);

  const ruleset = getRuleset(state.campaign.manifest.rulesetId);
  let award = Math.max(0, Math.trunc(intent.amount));
  let nextThreshold: number | undefined;
  if (intent.triggerLevelUp) {
    nextThreshold =
      ruleset.getXpThresholdForLevel?.(state, targetId, fighter.level + 1) ??
      (state.campaign.advancement ?? []).find((row) => row.level === fighter.level + 1)?.requiredXp;
    if (nextThreshold !== undefined) {
      award = Math.max(award, Math.max(0, nextThreshold - fighter.xp));
    }
  }

  let nextState = ruleset.grantActorXp(state, targetId, award);
  if (intent.triggerLevelUp && nextThreshold !== undefined) {
    const postFighter = getComponent(nextState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
    if (postFighter && postFighter.level === fighter.level && postFighter.xp < nextThreshold) {
      nextState = addComponent(nextState, targetId, { ...postFighter, xp: nextThreshold });
    }
  }
  return sysMsg(nextState, `[DEBUG] Granted ${award} XP to #${targetId}.`);
}

/** Grants currency in base units or a campaign denomination. */
export function processDebugGrantCurrency(
  state: GameState,
  intent: DebugGrantCurrencyIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  const config = resolveCurrencyConfig(state);
  const amount = Math.max(0, Math.trunc(intent.amount));
  const deltaBaseUnits = intent.denominationId ? toBaseUnits(amount, intent.denominationId, config) : amount;
  const res = addEntityCurrency(state, targetId, deltaBaseUnits);
  const msg = res.success
    ? `[DEBUG] Granted ${deltaBaseUnits} base currency unit(s) to #${targetId} (balance=${res.balance}).`
    : `[DEBUG] Could not grant currency to #${targetId} (missing Inventory).`;
  return sysMsg(res.state, msg);
}

/** Applies, clears, or purges status effects on an actor. */
export function processDebugManageStatus(
  state: GameState,
  intent: DebugManageStatusIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  let nextState = state;
  if (intent.action === 'clear_all') {
    const existing = getComponent(nextState, targetId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const ids = Array.from(new Set((existing?.activeEffects ?? []).map((e) => e.effectId)));
    for (const effId of ids) nextState = removeStatusEffect(nextState, targetId, effId, 'removed');
    return sysMsg(nextState, `[DEBUG] Cleared ${ids.length} status effect(s) from #${targetId}.`);
  }
  const statusId = intent.statusId?.trim();
  if (!statusId) return sysMsg(state, '[DEBUG] Status effect ID is required.');
  if (intent.action === 'clear') {
    return sysMsg(
      removeStatusEffect(nextState, targetId, statusId, 'removed'),
      `[DEBUG] Cleared status '${statusId}' from #${targetId}.`
    );
  }
  nextState = applyStatusEffect(
    nextState,
    targetId,
    statusId,
    Math.max(1, Math.trunc(intent.duration ?? DEFAULT_DEBUG_STATUS_DURATION))
  );
  return sysMsg(nextState, `[DEBUG] Applied status '${statusId}' to #${targetId}.`);
}

/** Satisfies all active needs, clears negative thoughts, stress, and active mental breaks, and recomputes mood. */
export function processDebugResetNeedsMood(
  state: GameState,
  intent: DebugResetNeedsMoodIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  let nextState = state;
  const needs = getComponent(nextState, targetId, ComponentType.Needs) as NeedsComponent | undefined;
  if (needs) {
    for (const needId of Object.keys(needs.needs)) {
      nextState = satisfyActorNeed(nextState, targetId, needId, MAX_NEED_VALUE);
    }
  }
  const memory = getComponent(nextState, targetId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memory) {
    const { activeMentalBreak: _clearedBreak, ...restMem } = memory;
    const positiveThoughts = (memory.thoughts ?? []).filter((t) => (t.moodDelta ?? 0) >= 0);
    nextState = addComponent(nextState, targetId, {
      ...restMem,
      thoughts: positiveThoughts,
      ...(memory.stress !== undefined ? { stress: 0 } : {})
    });
  }
  return sysMsg(evaluateEntityPsychologyMood(nextState, targetId), `[DEBUG] Reset needs & mood for #${targetId}.`);
}

/** Adjusts faction standing on an actor's `MemoryComponent`, clamped to canonical standing bounds. */
export function processDebugAdjustFactionStanding(
  state: GameState,
  intent: DebugAdjustFactionStandingIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  const existing = getComponent(state, targetId, ComponentType.Memory) as MemoryComponent | undefined;
  const baseMem: MemoryComponent = existing ?? createDefaultMemoryComponent();
  const current = baseMem.factionStandings?.[intent.factionId] ?? 0;
  const nextVal = Math.max(MIN_FACTION_STANDING, Math.min(MAX_FACTION_STANDING, current + Math.trunc(intent.delta)));
  const nextState = addComponent(state, targetId, {
    ...baseMem,
    factionStandings: { ...(baseMem.factionStandings ?? {}), [intent.factionId]: nextVal }
  });
  return sysMsg(
    nextState,
    `[DEBUG] Faction '${intent.factionId}' standing for #${targetId}: ${current} -> ${nextVal}.`
  );
}

/** Switches patron deity, adjusts favor score, and optionally clears penance debt or wrath. */
export function processDebugAdjustPiety(
  state: GameState,
  intent: DebugAdjustPietyIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  let nextState = state;
  const deityId = intent.deityId?.trim();
  if (deityId) nextState = upsertActorReligion(nextState, targetId, deityId);
  if (intent.favorDelta && intent.favorDelta !== 0) {
    nextState = recordDeityFavorDelta(nextState, targetId, Math.trunc(intent.favorDelta), deityId).state;
  }
  const rel = getComponent(nextState, targetId, ComponentType.Religion) as ReligionComponent | undefined;
  if (rel && (intent.clearPenance || intent.clearWrath)) {
    nextState = addComponent(nextState, targetId, {
      ...rel,
      ...(intent.clearPenance ? { penanceDebt: 0, taboosViolated: [] } : {}),
      ...(intent.clearWrath ? { wrathUntilTurnByDeity: {} } : {})
    });
  }
  return sysMsg(nextState, `[DEBUG] Updated piety/religion state for #${targetId}.`);
}

/** Clears active bounties and warrants for an actor (optionally scoped to one jurisdiction). */
export function processDebugClearBounties(
  state: GameState,
  intent: DebugClearBountiesIntent
): { state: GameState; success: boolean } {
  const targetId = resolveTarget(intent.targetEntityId, intent.entityId);
  const existing = state.bounties ?? {};
  const nextBounties: Record<string, (typeof existing)[string]> = {};
  let removed = 0;
  for (const [bountyId, rec] of Object.entries(existing)) {
    const matchesActor = rec.offenderEntityId === targetId;
    const matchesJur = !intent.jurisdictionId || rec.jurisdictionId === intent.jurisdictionId;
    if (matchesActor && matchesJur) {
      removed += 1;
      continue;
    }
    nextBounties[bountyId] = rec;
  }
  return sysMsg({ ...state, bounties: nextBounties }, `[DEBUG] Cleared ${removed} bounty record(s) for #${targetId}.`);
}

/** Safely despawns a non-player entity and its owned child entities across all world buckets and scheduler. */
export function processDebugDespawnEntity(
  state: GameState,
  intent: DebugDespawnEntityIntent
): { state: GameState; success: boolean } {
  if (isPlayerEntity(state, intent.targetEntityId)) {
    return sysMsg(state, '[DEBUG] Refusing to despawn the player entity.');
  }
  if (!state.entities.includes(intent.targetEntityId)) {
    return sysMsg(state, `[DEBUG] Entity #${intent.targetEntityId} is not active.`);
  }
  const ownedIds = collectOwnedEntityIds(state, intent.targetEntityId);
  for (const id of ownedIds) {
    if (getComponent(state, id, ComponentType.Actor)) {
      removeActor(id);
    }
  }
  const { state: nextState } = removeEntityFromWorld(state, ownedIds);
  return sysMsg(
    nextState,
    `[DEBUG] Despawned entity #${intent.targetEntityId} (${ownedIds.length} total entity record(s)).`
  );
}
