/**
 * @file Shared types and leaf initiation helpers for Tome of Battle `MANEUVER_TYPE_UNITS`
 * (`maneuver_type_units.ts` and `maneuver_strike_unit.ts`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import type { MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType, type TacticalDeckComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { validateCapabilityActionCost, type CapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import type { DnD35EntityDAGResult } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ManeuverDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { computeClassInitiatorLevel } from './initiator.ts';

/** Optional runtime parameters when initiating a martial maneuver or stance. */
export interface ManeuverInitiationOptions {
  readonly forcedAttackRoll?: number | undefined;
  readonly forcedPreAttackSkillRoll?: number | undefined;
  readonly preferredHealRecipientId?: EntityId | undefined;
  readonly skipActionBudgetCheck?: boolean | undefined;
  readonly skipOffTurnReactions?: boolean | undefined;
  readonly defenseAcFloor?: number | undefined;
  readonly extraDefenderAcBonus?: number | undefined;
  readonly incomingDamageMultiplier?: number | undefined;
  readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly switchToStanceId?: string | undefined;
  readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
  readonly chargeWaypointPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  readonly skipChargeMovementOnReplay?: boolean | undefined;
  readonly voluntaryConSacrificePoints?: number | undefined;
}

/** Result returned by every `ManeuverTypeUnit` and `executeDnD35eManeuverInitiation`. */
export interface ManeuverInitiationResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly deferred?: boolean | undefined;
  readonly reason?: string | undefined;
}

/** Normalized execution context shared by all polymorphic `MANEUVER_TYPE_UNITS`. */
export interface ManeuverTypeExecutionContext {
  readonly state: GameState;
  readonly actorId: EntityId;
  readonly maneuverDef: DnD35ManeuverDefinition;
  readonly rawDnd: DnD35EntityData;
  readonly selfTags: ReadonlyArray<string>;
  readonly sysContent: DnD35SystemContent;
  readonly targetEntityId?: EntityId | undefined;
  readonly options?: ManeuverInitiationOptions | undefined;
}

/** Self-contained polymorphic handler unit for one Tome of Battle `maneuverType`. */
export interface ManeuverTypeUnit {
  readonly execute: (ctx: ManeuverTypeExecutionContext) => ManeuverInitiationResult;
}

/** Reports a blocked maneuver initiation without mutating decks or action budgets. */
export function blockManeuverInitiation(
  state: GameState,
  actorId: EntityId,
  headText: string,
  reason: string,
  logCategory?: MessageLogCategory
): ManeuverInitiationResult {
  return {
    state: reportActorActionBlocked(state, actorId, {
      headText,
      logMessage: reason,
      ...(logCategory !== undefined ? { logCategory } : {})
    }),
    success: false,
    reason
  };
}

/** Resolves the granted deck owning `maneuverId` and its per-class Initiator Level. */
export function resolveOwningDeckAndIl(
  state: Readonly<GameState>,
  actorId: EntityId,
  maneuverId: string,
  rawDnd: DnD35EntityData,
  sysContent: DnD35SystemContent
): { readonly deckId: string | undefined; readonly initiatorLevel: number } {
  const deckComp = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
  const owningDeck = deckComp
    ? Object.values(deckComp.decks).find((d) => d.grantedIds.includes(maneuverId))
    : undefined;
  const ilClassId = owningDeck?.ownerSourceId ?? 'martial_study';
  const initiatorLevel = computeClassInitiatorLevel(rawDnd.tracks, ilClassId, sysContent);
  return { deckId: owningDeck?.deckId, initiatorLevel };
}

/** Validates maneuver initiation action cost against `capability_action_economy.ts`. */
export function checkInitiationActionCost(
  ctx: ManeuverTypeExecutionContext,
  effectTags: ReadonlyArray<string>
):
  { readonly allowed: true; readonly consumedDualBoostLatch: boolean } | { readonly result: ManeuverInitiationResult } {
  const actionCost = ctx.maneuverDef.actionCost as CapabilityActionCost;
  const check = validateCapabilityActionCost(ctx.state, ctx.actorId, actionCost, {
    skipActionBudgetCheck: ctx.options?.skipActionBudgetCheck,
    effectTags,
    sysContent: ctx.sysContent
  });
  if (!check.allowed) {
    return { result: blockManeuverInitiation(ctx.state, ctx.actorId, check.shortLabel, check.reason) };
  }
  return { allowed: true, consumedDualBoostLatch: check.consumedDualBoostLatch };
}

/** Resolves the initiating actor's governing mental ability modifier for maneuver save DCs. */
export function resolveMentalSaveAbilityMod(actorEval: DnD35EntityDAGResult | null | undefined): number {
  const mods = actorEval?.dagResult.effectiveAbilityModifiers;
  if (!mods) return 0;
  return mods.wis ?? Math.max(mods.int ?? 0, mods.cha ?? 0);
}

/** Resolves the initiating actor's governing ability modifier for a maneuver save DC (`saveDcAbility` override or default mental stat). */
export function resolveManeuverSaveAbilityMod(
  actorEval: DnD35EntityDAGResult | null | undefined,
  saveDcAbility?: DnD35ManeuverDefinition['saveDcAbility']
): number {
  const mods = actorEval?.dagResult.effectiveAbilityModifiers;
  if (!mods) return 0;
  if (saveDcAbility === 'highest_str_dex') {
    return Math.max(mods.str ?? 0, mods.dex ?? 0);
  }
  if (saveDcAbility !== undefined) {
    return mods[saveDcAbility] ?? 0;
  }
  return resolveMentalSaveAbilityMod(actorEval);
}

/** Resolves a maneuver's effective range in feet from `rangeFt`, `range`, and initiator level. */
export function resolveManeuverRangeFt(
  maneuverDef: DnD35ManeuverDefinition,
  initiatorLevel: number,
  meleeReachFt = 5
): number {
  if (maneuverDef.rangeFt !== undefined) return maneuverDef.rangeFt;
  switch (maneuverDef.range) {
    case 'personal':
      return 0;
    case 'touch':
    case 'melee_attack':
      return meleeReachFt;
    case 'close':
      return 25 + Math.floor(Math.max(1, initiatorLevel) / 2) * 5;
    case 'ranged_attack':
      return 60;
    case 'fixed':
      return maneuverDef.aoeRadiusFt ?? 30;
  }
}

/** Resolves typed maneuver stat bonuses (`maneuver_save_dc`, `maneuver_strike_attack`, `maneuver_strike_damage`). */
export function resolveManeuverStatBonus(
  actorEval: DnD35EntityDAGResult | null | undefined,
  targetStat: string,
  effectTags: ReadonlyArray<string>
): number {
  if (!actorEval) return 0;
  return resolveTypedModifiers(
    (actorEval.statModifiers ?? []).filter((m) => m.targetStat === targetStat),
    { selfTags: actorEval.selfTags, effectTags }
  );
}
