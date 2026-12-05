import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { syncActorTacticalDecksAndDelayedBuffer } from '../combat/initiator.ts';
import { syncActorIncarnumState } from '../magic/incarnum.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { collectActiveFeatRuleOverrides } from './ledger_modifiers.ts';
import { aggregateProgressionChassis, computeXpThresholdForLevel } from '../progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35CharacterLevelRecord, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { buildNegativeLevelModifiers, HP_PENALTY_PER_NEGATIVE_LEVEL } from './ledger_features_spells.ts';
import { syncActorResourcePoolsComponent } from './ledger_resource_pools.ts';

/** Standard D&D 3.5e combat rounds per minute (`10`). */
const ROUNDS_PER_MINUTE = 10;

/**
 * Applies permanent level drain to an actor, popping the last `levelsDrained` records
 * from their chronological levelHistory and rebuilding actor state on the fly.
 */
export function applyPermanentLevelDrain(
  state: GameState,
  entityId: EntityId,
  levelsDrained: number,
  rebuildFn: (
    data: DnD35EntityData,
    history: ReadonlyArray<DnD35CharacterLevelRecord>,
    content: DnD35SystemContent
  ) => DnD35EntityData
): { readonly state: GameState; readonly success: boolean; readonly errorReason?: string } {
  const sysContent = state.campaign.systemContent as DnD35SystemContent | undefined;
  if (!sysContent || !sysContent.classes) {
    return { state, success: false, errorReason: 'D&D 3.5e system content not loaded.' };
  }
  const dndData = getDnD35EntityData(state, entityId);
  const history = dndData.levelHistory ?? [];
  if (history.length === 0) {
    return { state, success: false, errorReason: 'Actor has no levelHistory to drain.' };
  }

  const drainCount = Math.max(1, Math.floor(levelsDrained));
  const remainingCount = Math.max(0, history.length - drainCount);
  const updatedHistory = history.slice(0, remainingCount);

  const updatedData = rebuildFn(dndData, updatedHistory, sysContent);
  let nextState = setDnD35EntityData(state, entityId, updatedData);
  nextState = syncActorResourcePoolsComponent(nextState, entityId, updatedData, sysContent);
  nextState = syncActorTacticalDecksAndDelayedBuffer(nextState, entityId, updatedData, sysContent);
  nextState = syncActorIncarnumState(nextState, entityId, updatedData, sysContent);

  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) {
    return { state: nextState, success: true };
  }

  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(updatedData.abilityScores.con));
  const chassis = aggregateProgressionChassis(updatedData.tracks, conMod, updatedData.levelAdjustment ?? 0);

  const newXpFloor = computeXpThresholdForLevel(chassis.ecl);
  return {
    state: addComponent(nextState, entityId, {
      ...fighter,
      level: chassis.ecl,
      maxHp: chassis.maxHp,
      hp: Math.min(fighter.hp, chassis.maxHp),
      attack: chassis.totalBab,
      xp: Math.min(fighter.xp, newXpFloor)
    }),
    success: true
  };
}

/**
 * Applies temporary negative levels to an actor.
 * Honors `DND35E_RULE_KEY.NegativeLevelGraceMinutesPerCon` (e.g., *Enduring Life*): newly gained
 * negative levels do not inflict penalties or spell-slot loss for `max(1, CON mod)` minutes.
 */
export function applyNegativeLevelsToActor(state: GameState, entityId: EntityId, negativeLevels: number): GameState {
  const sysContent = state.campaign.systemContent as DnD35SystemContent | undefined;
  if (!sysContent) return state;
  const dndData = getDnD35EntityData(state, entityId);
  const prevCount = dndData.negativeLevels ?? 0;
  const count = Math.max(0, Math.floor(negativeLevels));

  const featOverrides = collectActiveFeatRuleOverrides(
    dndData.feats ?? [],
    sysContent.feats,
    dndData.suppressedBundleIds ?? []
  );
  const hasEnduringGrace = featOverrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.NegativeLevelGraceMinutesPerCon && r.value === true
  );
  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.con));

  let graceUntilTurn = dndData.negativeLevelGraceUntilTurn;
  if (count === 0) {
    graceUntilTurn = undefined;
  } else if (hasEnduringGrace && count > prevCount) {
    const graceMinutes = Math.max(1, conMod);
    graceUntilTurn = state.globalTurn + graceMinutes * ROUNDS_PER_MINUTE;
  }
  const inGraceWindow = graceUntilTurn !== undefined && state.globalTurn < graceUntilTurn;

  const nonNegMods = (dndData.statModifiers ?? []).filter(
    (m) => !(m.sourcePath ?? '').startsWith('condition:negative_level')
  );
  const negMods = inGraceWindow ? [] : buildNegativeLevelModifiers(count);

  const nextDndBase: DnD35EntityData = {
    ...dndData,
    negativeLevels: count,
    statModifiers: [...nonNegMods, ...negMods]
  };
  const updatedData: DnD35EntityData =
    graceUntilTurn !== undefined && inGraceWindow
      ? { ...nextDndBase, negativeLevelGraceUntilTurn: graceUntilTurn }
      : (({ negativeLevelGraceUntilTurn: _omit, ...rest }) => rest)(nextDndBase);

  const nextState = setDnD35EntityData(state, entityId, updatedData);
  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return nextState;

  const chassis = aggregateProgressionChassis(updatedData.tracks, conMod, updatedData.levelAdjustment ?? 0);
  const effectiveHpLoss = inGraceWindow ? 0 : count * HP_PENALTY_PER_NEGATIVE_LEVEL;
  const effectiveAttackLoss = inGraceWindow ? 0 : count;
  const effectiveMaxHp = Math.max(1, chassis.maxHp - effectiveHpLoss);

  return addComponent(nextState, entityId, {
    ...fighter,
    maxHp: effectiveMaxHp,
    hp: Math.min(fighter.hp, effectiveMaxHp),
    attack: Math.max(0, chassis.totalBab - effectiveAttackLoss)
  });
}

/**
 * Checks whether an actor's Enduring Life negative-level grace window has expired at `state.globalTurn`
 * and materializes pending negative-level penalties once elapsed.
 */
export function expireNegativeLevelGraceIfElapsed(state: GameState, entityId: EntityId): GameState {
  const dndData = getDnD35EntityData(state, entityId);
  if (dndData.negativeLevelGraceUntilTurn === undefined) return state;
  if (state.globalTurn < dndData.negativeLevelGraceUntilTurn) return state;
  return applyNegativeLevelsToActor(state, entityId, dndData.negativeLevels ?? 0);
}
