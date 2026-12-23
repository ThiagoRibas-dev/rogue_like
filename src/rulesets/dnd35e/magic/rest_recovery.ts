/**
 * @file D&D 3.5e 8-Hour Rest Recovery Simulation.
 * Applies D&D 3.5e rest recovery rules (1 pt ability damage healing, 1 HP/HD natural healing
 * for living actors — doubled to 2x with DC 15 Long-Term Care from a medical kit — Vancian/spontaneous
 * spellbook refresh honoring the 8-hour recent-cast rule, fatigue downgrade/removal, resource pool refresh,
 * and round action budget reset) symmetrically across the player and controlled companions, building atop
 * Tier 1 Console watch-chunked rest primitives.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { computeCalendarDayFromState, refreshResourcePools } from '../../../core/ecs/ecs_lifecycle.ts';
import { getPlayerCompanions } from '../../../systems/companion_commands.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  evaluateActorRestSafety,
  executeWatchChunkedBulkRest,
  finalizeBulkTimeEventsAndRespawn
} from '../../../systems/rest.system.ts';
import { resetTriggeredReactionsForNewRound } from '../../../systems/stance.system.ts';
import { recoverActorTacticalDecks } from '../../../systems/tactical_deck.system.ts';
import { resetPointAllocationRestLocks } from '../../../systems/point_allocation.system.ts';
import { collectSuspendedStatusSets, isStatusEffectSuspended } from '../../../systems/status-effect.system.ts';
import { formatWorldClockShort, readWorldClock } from '../../../systems/world_clock.system.ts';
import type { BulkTimeAdvanceResult } from '../../../systems/world_time_skip.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { syncActorIncarnumState } from './incarnum.ts';
import { clearPsionicFocusOnZeroPpOrSleep } from './psionic_focus.ts';
import { processPendingDawnCompanionRespawns } from '../companions.ts';
import {
  DND35E_ARMOR_TAG,
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_TRAIT_TAG
} from '../constants/protocol_keys.constants.ts';
import { evaluateEffectBundle } from '../effect_bundle.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveTypedModifiers } from '../modifiers.ts';
import {
  buildActorResourcePoolsComponent,
  collectActorItemPoolModifiers
} from '../progression/ledger_resource_pools.ts';
import { HEAL_SKILL_STANDARD_DC, TAKE_10_VALUE } from '../skills.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  resolveDnD35eRulesetOptions,
  setDnD35EntityData
} from '../srd_registry.ts';
import {
  ALL_ABILITY_IDS,
  type AbilityId,
  type DnD35ClassSpellbookState,
  type DnD35ConditionId,
  type DnD35EntityData,
  type StatModifier
} from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35ItemDefinition } from '../types/dnd35e_system.types.ts';
import { EIGHT_HOURS_IN_ROUNDS, resolveSpellbookEightHourRest } from './aoe_rest.ts';

/** Declarative tag identifying medical / healer kits in inventory (`healers_kit`). */
export const MEDICAL_KIT_ITEM_TAG = 'medical_kit';

/** Recovery multiplier granted by successful DC 15 Long-Term Care (`2x` per PHB p. 75). */
export const LONG_TERM_CARE_RECOVERY_MULTIPLIER = 2;

/** Status effect IDs cured upon completing an 8-hour rest (`limping`, `caltrop_wound`). */
const REST_CURED_STATUS_IDS: ReadonlySet<string> = new Set(['limping', 'caltrop_wound']);

const STANDARD_REST_HOURS = 8;
const FAST_REST_HOURS = 2;
const FAST_REST_DIVISOR = 4;
const TWO_HOURS_IN_ROUNDS = Math.max(1, Math.floor(EIGHT_HOURS_IN_ROUNDS / FAST_REST_DIVISOR));
const FAST_REST_TAG = DND35E_TRAIT_TAG.Sleep2hFullRest;
const NO_ARMOR_SLEEP_FATIGUE_TAG = DND35E_TRAIT_TAG.SleepWithoutArmorFatigue;
const NO_MEDIUM_ARMOR_SLEEP_FATIGUE_TAG = DND35E_TRAIT_TAG.SleepInMediumArmorNoFatigue;
const MEDIUM_ARMOR_TAG = DND35E_ARMOR_TAG.Medium;
const HEAVY_ARMOR_TAG = DND35E_ARMOR_TAG.Heavy;
const FATIGUE_IMMUNITY_ID = DND35E_IMMUNITY_KEY.Fatigue;

/**
 * Collects passive `skill:heal` StatModifiers from any carried item in `actorId`'s inventory
 * that bears the declarative `'medical_kit'` tag (e.g. `healers_kit.json`), without hardcoding item IDs.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor EntityId.
 * @returns Array of `StatModifier`s targeting `'skill:heal'` and whether a medical kit is present.
 */
export function collectInventoryMedicalKitHealModifiers(
  state: GameState,
  actorId: EntityId
): { readonly hasMedicalKit: boolean; readonly modifiers: ReadonlyArray<StatModifier> } {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const dndData = getDnD35EntityData(state, actorId);
  const suppressed = dndData.suppressedBundleIds ?? [];

  const allItemEntIds: EntityId[] = [...(inv?.items ?? [])];
  for (const slot of eq?.slots ?? []) {
    if (slot.equippedItem !== null) {
      allItemEntIds.push(slot.equippedItem);
    }
  }

  let hasMedicalKit = false;
  const modifiers: StatModifier[] = [];

  for (const itemEntId of allItemEntIds) {
    const itemComp = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawDef = state.campaign.items[itemComp.itemId] as DnD35ItemDefinition | undefined;
    if (!rawDef) continue;
    const itemDef = resolveEffectiveItemDefinition(rawDef, state.campaign.items, itemComp);
    if (!(itemDef.tags ?? []).includes(MEDICAL_KIT_ITEM_TAG)) continue;

    hasMedicalKit = true;
    if (itemDef.effectBundle) {
      const evalRes = evaluateEffectBundle(itemDef.effectBundle, `item:${itemDef.id}`, suppressed, []);
      for (const mod of evalRes.statModifiers) {
        if (mod.targetStat === 'skill:heal') {
          modifiers.push(mod);
        }
      }
    }
  }

  return { hasMedicalKit, modifiers };
}

/**
 * Evaluates whether any party member carrying a `'medical_kit'` item succeeds on a Take-10
 * Long-Term Care check (`Heal DC 15`, PHB p. 75), returning `2` (`2x` natural HP and ability-damage
 * recovery) on success or `1` otherwise.
 *
 * @param state Current immutable GameState.
 * @param partyIds Array of party EntityIds.
 * @returns `2` if Long-Term Care succeeded, else `1`.
 */
export function evaluateLongTermCareMultiplier(state: GameState, partyIds: ReadonlyArray<EntityId>): number {
  for (const caregiverId of partyIds) {
    const kitInfo = collectInventoryMedicalKitHealModifiers(state, caregiverId);
    if (!kitInfo.hasMedicalKit) continue;

    const dag = evaluateDnD35eEntityDAG(state, caregiverId);
    const baseHealMod = dag?.resolvedSkills['heal']?.totalModifier ?? 0;
    const existingHealMods = dag?.resolvedSkills['heal']?.modifierBreakdown.activeModifiers ?? [];
    const combinedHealBonus = resolveTypedModifiers([...existingHealMods, ...kitInfo.modifiers]);
    const existingTypedSum = resolveTypedModifiers(existingHealMods);
    const kitDelta = combinedHealBonus - existingTypedSum;
    const totalHealTake10 = TAKE_10_VALUE + baseHealMod + kitDelta;

    if (totalHealTake10 >= HEAL_SKILL_STANDARD_DC) {
      return LONG_TERM_CARE_RECOVERY_MULTIPLIER;
    }
  }
  return 1;
}

/**
 * Recovers `1 * recoveryMultiplier` points of ability damage on each damaged ability score,
 * heals `1 * recoveryMultiplier` lethal HP per total HD (for living actors with non-null CON),
 * refreshes all eligible spellbook slots honoring the 8-hour recent-cast rule, downgrades
 * `exhausted -> fatigued` or removes `fatigued`, clears `limping` foot wounds, syncs & refreshes
 * all resource pools, and resets round action budgets & reaction counters for a single actor.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor EntityId receiving 8-hour rest recovery.
 * @param recoveryMultiplier Natural healing multiplier (`1` normal, `2` with Long-Term Care).
 * @returns Updated GameState and count of retained recent-cast slots.
 */
export function applyEightHourRestToActor(
  state: GameState,
  actorId: EntityId,
  recoveryMultiplier = 1
): { readonly state: GameState; readonly retainedRecentCastCount: number } {
  const fighter = getComponent(state, actorId, ComponentType.Fighter);
  if (!fighter) {
    return { state, retainedRecentCastCount: 0 };
  }

  let nextState = state;
  const mult = Math.max(1, Math.floor(recoveryMultiplier));
  const dndData = getDnD35EntityData(nextState, actorId);
  const abilities = dndData.abilityScores;

  const preRestDag = evaluateDnD35eEntityDAG(nextState, actorId);
  const preRestStatusComp = getComponent(nextState, actorId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const sysContent = getDnD35SystemContent(nextState.campaign);
  const suspendedSets = preRestStatusComp ? collectSuspendedStatusSets(preRestStatusComp.activeEffects) : undefined;
  const blockedByAffliction =
    preRestStatusComp !== undefined &&
    suspendedSets !== undefined &&
    preRestStatusComp.activeEffects.some((eff) => {
      if (eff.progressionState?.stage === 'recovered') return false;
      const statusDef = nextState.campaign.status[eff.baseStatusId ?? eff.effectId];
      if (isStatusEffectSuspended(eff, statusDef, suspendedSets)) return false;
      if (eff.grantedTags?.includes('prevent_natural_ability_healing')) return true;
      const payloadId = eff.progressionState?.payloadId;
      if (!payloadId) return false;
      const affDef = sysContent?.diseases?.[payloadId] ?? sysContent?.poisons?.[payloadId];
      return affDef?.periodicEffects.payload.preventNaturalAbilityHealing === true;
    });
  const blockedByRule =
    preRestDag?.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.PreventNaturalAbilityHealing && r.value === true
    ) ?? false;
  const preventNaturalAbilityHealing = blockedByAffliction || blockedByRule;

  const healedAbilities = { ...abilities } as Record<AbilityId, (typeof abilities)[AbilityId]>;
  let hadAnyAbilityDamage = false;
  for (const ab of ALL_ABILITY_IDS) {
    const entry = abilities[ab];
    if (entry.damage > 0) {
      hadAnyAbilityDamage = true;
      healedAbilities[ab] = preventNaturalAbilityHealing
        ? entry
        : { ...entry, damage: Math.max(0, entry.damage - mult) };
    } else {
      healedAbilities[ab] = entry;
    }
  }
  if (preventNaturalAbilityHealing && hadAnyAbilityDamage) {
    nextState = addMessage(
      nextState,
      'An active affliction prevents natural ability damage recovery during rest.',
      MessageLogCategory.System
    );
  }

  const totalTrackLevels = dndData.tracks.reduce((sum, t) => sum + t.levels, 0);
  const effectiveHd = Math.max(1, totalTrackLevels > 0 ? totalTrackLevels : fighter.level || 1);

  const classBooks = dndData.spellbooksByClass ?? {};
  const refreshedBooks: Record<string, DnD35ClassSpellbookState> = {};
  let booksChanged = false;
  let retainedRecentCastCount = 0;

  for (const [cid, book] of Object.entries(classBooks)) {
    const restRes = resolveSpellbookEightHourRest({
      book,
      restCompletionTurn: nextState.globalTurn,
      characterLevel: effectiveHd,
      isThreatened: false
    });
    refreshedBooks[cid] = restRes.updatedBook;
    retainedRecentCastCount += restRes.retainedRecentCastCount;
    booksChanged = true;
  }

  const currentConditions = dndData.conditions ?? [];
  let nextConditions: ReadonlyArray<DnD35ConditionId> = currentConditions;
  if (currentConditions.includes('exhausted')) {
    const filtered = currentConditions.filter((c) => c !== 'exhausted');
    nextConditions = filtered.includes('fatigued') ? filtered : [...filtered, 'fatigued'];
  } else if (currentConditions.includes('fatigued')) {
    nextConditions = currentConditions.filter((c) => c !== 'fatigued');
  }

  const preRestTags = preRestDag?.selfTags ?? [];
  const preRestImmunities = preRestDag?.dndData.immunities ?? [];
  const wearingMediumArmor = preRestTags.includes(MEDIUM_ARMOR_TAG);
  const wearingHeavyArmor = preRestTags.includes(HEAVY_ARMOR_TAG);
  const exemptAllArmorFatigue = preRestTags.includes(NO_ARMOR_SLEEP_FATIGUE_TAG);
  const exemptMediumArmorFatigue = preRestTags.includes(NO_MEDIUM_ARMOR_SLEEP_FATIGUE_TAG);
  const suffersArmorSleepFatigue =
    !preRestImmunities.includes(FATIGUE_IMMUNITY_ID) &&
    !exemptAllArmorFatigue &&
    (wearingHeavyArmor || (wearingMediumArmor && !exemptMediumArmorFatigue));
  if (suffersArmorSleepFatigue && !nextConditions.includes('fatigued')) {
    nextConditions = [...nextConditions, 'fatigued'];
  }

  const { rapidShapedSoulmeldIds: _clearedRapid, ...dndWithoutRapid } = dndData;
  const activeVestiges = (dndData.boundVestiges ?? []).filter((b) => b.expiresAtTurn > nextState.globalTurn);
  let updatedDndData: DnD35EntityData = {
    ...dndWithoutRapid,
    abilityScores: healedAbilities,
    conditions: nextConditions,
    ...(dndData.boundVestiges !== undefined ? { boundVestiges: activeVestiges } : {}),
    ...(dndData.lawOfResistanceCountByUtteranceId !== undefined ? { lawOfResistanceCountByUtteranceId: {} } : {}),
    ...(booksChanged ? { spellbooksByClass: refreshedBooks } : {})
  };
  nextState = setDnD35EntityData(nextState, actorId, updatedDndData);

  const statusComp = getComponent(nextState, actorId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (
    statusComp &&
    statusComp.activeEffects.some(
      (e) => REST_CURED_STATUS_IDS.has(e.effectId) || e.effectId.startsWith('item_energy_absorption:')
    )
  ) {
    const remainingStatuses = statusComp.activeEffects.filter(
      (e) => !REST_CURED_STATUS_IDS.has(e.effectId) && !e.effectId.startsWith('item_energy_absorption:')
    );
    nextState = addComponent(nextState, actorId, { ...statusComp, activeEffects: remainingStatuses });
  }

  const dag = evaluateDnD35eEntityDAG(nextState, actorId);
  const isLiving = healedAbilities.con.base !== null && dag?.dagResult.abilityBreakdowns?.con?.effectiveScore !== null;
  if (isLiving) {
    const effectiveMaxHp = Math.max(fighter.maxHp, dag?.dagResult.maxHp ?? fighter.maxHp);
    if (fighter.maxHp !== effectiveMaxHp) {
      nextState = addComponent(nextState, actorId, { ...fighter, maxHp: effectiveMaxHp });
    }
    const restTags = dag?.selfTags ?? [];
    const restMods = dag?.statModifiers ?? [];
    const healMultMod = resolveTypedModifiers(
      restMods.filter((m) => m.targetStat === 'natural_healing_multiplier'),
      { selfTags: restTags }
    );
    const hasDoubleHealTag = restTags.includes(DND35E_TRAIT_TAG.DoubleNaturalHealing);
    const effectiveHealMult = Math.max(1, healMultMod, hasDoubleHealTag ? 2 : 1);
    const flatRestHealBonus = Math.max(
      0,
      resolveTypedModifiers(
        restMods.filter((m) => m.targetStat === 'natural_healing_rest_bonus'),
        { selfTags: restTags }
      )
    );
    const totalNaturalRestHeal = Math.max(1, effectiveHd * mult * effectiveHealMult + flatRestHealBonus);
    nextState = applyDnD35eHealingToActor(nextState, actorId, totalNaturalRestHeal, {
      sourceKind: 'natural_rest',
      maxHpOverride: effectiveMaxHp
    }).state;
  }

  const currentDay = computeCalendarDayFromState(nextState);
  if (sysContent) {
    const existingPools = getComponent(nextState, actorId, ComponentType.ResourcePool) as
      ResourcePoolComponent | undefined;
    const rebuiltPools = buildActorResourcePoolsComponent(
      updatedDndData,
      sysContent,
      existingPools,
      resolveDnD35eRulesetOptions(nextState.campaign),
      collectActorItemPoolModifiers(nextState, actorId, updatedDndData, sysContent),
      statusComp,
      currentDay
    );
    if (existingPools || rebuiltPools) {
      nextState = addComponent(nextState, actorId, {
        type: ComponentType.ResourcePool,
        pools: {
          ...(existingPools?.pools ?? {}),
          ...(rebuiltPools?.pools ?? {})
        }
      });
    }
    nextState = resetPointAllocationRestLocks(nextState, actorId);
    nextState = syncActorIncarnumState(nextState, actorId, updatedDndData, sysContent);
  }
  nextState = refreshResourcePools(nextState, actorId, 'rest_8h', currentDay);
  nextState = refreshResourcePools(nextState, actorId, 'daily', currentDay);
  nextState = clearPsionicFocusOnZeroPpOrSleep(nextState, actorId, 'sleep');
  nextState = recoverActorTacticalDecks(nextState, actorId);

  const actorInv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const actorEquip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const ownedItemIds = new Set<EntityId>([
    ...(actorInv?.items ?? []),
    ...(actorEquip?.slots.map((s) => s.equippedItem).filter((id): id is EntityId => id !== null) ?? [])
  ]);
  for (const itemEntityId of ownedItemIds) {
    nextState = refreshResourcePools(nextState, itemEntityId, 'rest_8h', currentDay);
    nextState = refreshResourcePools(nextState, itemEntityId, 'daily', currentDay);
    const itemComp = getComponent(nextState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    const rawDef = itemComp ? getDnD35ItemDefinition(nextState.campaign, itemComp.itemId) : undefined;
    const effDef = rawDef
      ? resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(nextState.campaign), itemComp)
      : undefined;
    const rodDesc = effDef?.metamagicRodDescriptor;
    if (itemComp && rodDesc && itemComp.charges !== rodDesc.usesPerDay) {
      nextState = addComponent(nextState, itemEntityId, { ...itemComp, charges: rodDesc.usesPerDay });
    }
  }

  updatedDndData = {
    ...getDnD35EntityData(nextState, actorId),
    actionBudget: hydrateEntityRoundActionBudget(nextState, actorId)
  };
  nextState = setDnD35EntityData(nextState, actorId, updatedDndData);

  const doctrine = getComponent(nextState, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (doctrine) {
    nextState = addComponent(nextState, actorId, resetTriggeredReactionsForNewRound(doctrine));
  }

  return { state: nextState, retainedRecentCastCount };
}

/**
 * Applies post-bulk-time-advance rest recovery (natural healing — doubled with Long-Term Care —
 * ability damage healing, spell slot refresh with 8h retention, `rest_8h` pool recharge, fatigue removal,
 * companion recovery, active-area respawn, and world event digest), or reports interruption when aborted mid-rest.
 *
 * @param bulkRes Completed or interrupted bulk time progression result.
 * @param playerId Player EntityId.
 * @returns Updated GameState.
 */
export function finalizeEightHourRestRecovery(
  bulkRes: BulkTimeAdvanceResult,
  playerId: EntityId,
  restHours = STANDARD_REST_HOURS
): GameState {
  if (bulkRes.interruptedReason !== undefined) {
    const respawnedState = finalizeBulkTimeEventsAndRespawn(bulkRes.state, bulkRes.summaryEvents, 'rested');
    return addMessage(
      respawnedState,
      `Rest interrupted at ${formatWorldClockShort(readWorldClock(respawnedState))}: ${bulkRes.interruptedReason}`,
      MessageLogCategory.System
    );
  }

  let nextState = bulkRes.state;
  const partyIds = Array.from(new Set<EntityId>([playerId, ...getPlayerCompanions(nextState, playerId)]));
  const recoveryMultiplier = evaluateLongTermCareMultiplier(nextState, partyIds);
  let totalRetainedRecentCasts = 0;

  for (const actorId of partyIds) {
    const recovered = applyEightHourRestToActor(nextState, actorId, recoveryMultiplier);
    nextState = recovered.state;
    totalRetainedRecentCasts += recovered.retainedRecentCastCount;
  }

  nextState = finalizeBulkTimeEventsAndRespawn(nextState, bulkRes.summaryEvents, 'rested');
  nextState = processPendingDawnCompanionRespawns(nextState);

  const careNote = recoveryMultiplier > 1 ? ' Long-Term Care doubled natural healing (2x).' : '';
  const retentionNote =
    totalRetainedRecentCasts > 0
      ? ` (${totalRetainedRecentCasts} slot(s) cast within the last 8 hours remained expended.)`
      : '';
  return addMessage(
    nextState,
    `Rest completed (${restHours} hours). It is now ${formatWorldClockShort(readWorldClock(nextState))}. All eligible daily spell slots and abilities refreshed.${careNote}${retentionNote}`,
    MessageLogCategory.System
  );
}

/**
 * Performs an 8-hour rest (or 2-hour fast rest when `trait:sleep_2h_full_rest` is active) synchronously
 * when safe, evaluating watch-chunk camp ambushes in non-safe areas and interrupting cleanly if an ambush
 * or environmental hazard emerges mid-rest.
 *
 * @param state Current immutable GameState.
 * @param playerId Player EntityId.
 * @param forcedAmbushRollPerWatch Optional deterministic `[0, 1)` roll override for watch ambush tests.
 * @param forcedWatchD20 Optional deterministic `1..20` d20 roll override for watch perception tests.
 * @returns Updated GameState.
 */
export function executeEightHourRest(
  state: GameState,
  playerId: EntityId,
  forcedAmbushRollPerWatch?: number,
  forcedWatchD20?: number
): GameState {
  const safety = evaluateActorRestSafety(state, playerId);
  if (!safety.safe) {
    return addMessage(state, safety.reason ?? 'You cannot rest right now!', MessageLogCategory.System);
  }
  const playerDag = evaluateDnD35eEntityDAG(state, playerId);
  const hasFastRest = playerDag?.selfTags.includes(FAST_REST_TAG) ?? false;
  const restRounds = hasFastRest ? TWO_HOURS_IN_ROUNDS : EIGHT_HOURS_IN_ROUNDS;
  const restHours = hasFastRest ? FAST_REST_HOURS : STANDARD_REST_HOURS;
  const bulkRes = executeWatchChunkedBulkRest(
    state,
    playerId,
    restRounds,
    (current) => {
      const check = evaluateActorRestSafety(current, playerId);
      return check.safe ? undefined : check.reason;
    },
    forcedAmbushRollPerWatch,
    forcedWatchD20
  );
  return finalizeEightHourRestRecovery(bulkRes, playerId, restHours);
}
