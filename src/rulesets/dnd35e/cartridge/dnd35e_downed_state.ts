/**
 * @file Canonical D&D 3.5e negative-HP downed, dying, stabilization, and RAW PHB p. 145
 * solo hourly recovery lifecycle wired to Tier 1 `RulesetContract.evaluateActorDownedState`
 * and `evaluateActorStabilizationTick`.
 *
 * Honors all declarative negative-HP modifiers and rule overrides via DAG:
 * - `'death_hp_threshold'` StatModifiers (baseline `-10`, `0` for `CON: null` Undead/Constructs)
 * - `SuppressHpDeathThreshold` (*Delay Death*, *Deathless Frenzy*)
 * - `ActWhileNegativeHp` (*Diehard*, *Boar/Orc Ferocity*, *Remain Conscious*)
 * - `AutoStabilizeNegativeHp` (*Diehard*, *Periapt of Wound Closure*)
 * - `nonlethalDamage` knockout & `consciousWhileStableNegativeHp` (PHB p. 145 hourly wake-up)
 */

import { MINUTES_PER_HOUR, SECONDS_PER_MINUTE } from '../../../constants/world_clock.constants.ts';
import { addComponent, getComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { rng } from '../../../core/rng.ts';
import { getPlayerCompanions } from '../../../systems/companion_commands.system.ts';
import { processDeathSystem } from '../../../systems/death.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getEffectiveWorldClockConfig } from '../../../systems/world_clock.system.ts';
import { advanceWorldTimeBulk } from '../../../systems/world_time_skip.ts';
import { type ActorVitalityState, ComponentType, type FighterComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import {
  DND35E_DEATH_HP_THRESHOLD,
  evaluateVitalityStatus,
  rollDyingStabilization
} from '../combat/damage_vitality.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';

/** RAW PHB p. 145 hourly recovery chance for a stable unconscious character (`10%`). */
const HOURLY_RECOVERY_PERCENT_CHANCE = 10;

/** Safety cap on hourly recovery iterations when `SuppressHpDeathThreshold` prevents lethal bleed. */
const MAX_SUPPRESSED_HOURLY_RECOVERY_HOURS = 24;

/** Resolved declarative negative-HP policy profile for a single actor from its live DAG. */
export interface DnD35eNegativeHpProfile {
  readonly conIsNull: boolean;
  readonly deathHpThreshold: number;
  readonly suppressDeathThreshold: boolean;
  readonly actWhileNegativeHp: boolean;
  readonly autoStabilizeNegativeHp: boolean;
  readonly consciousWhileStableNegativeHp: boolean;
  readonly isPlayerOrCompanion: boolean;
}

/**
 * Resolves an actor's declarative negative-HP behavior profile strictly from DAG rule overrides
 * and `'death_hp_threshold'` StatModifiers (zero hardcoded `-10` or feat-ID checks).
 */
export function resolveDnD35eNegativeHpProfile(
  state: Readonly<GameState>,
  entityId: EntityId
): DnD35eNegativeHpProfile {
  const dag = evaluateDnD35eEntityDAG(state as GameState, entityId);
  const dndData = dag?.dndData ?? getDnD35EntityData(state as GameState, entityId);
  const conIsNull = dndData.abilityScores?.con?.base === null;
  const deathHpThreshold = dag?.dagResult.deathHpThreshold ?? (conIsNull ? 0 : DND35E_DEATH_HP_THRESHOLD);
  const overrides = dag?.ruleOverrides ?? [];
  const suppressDeathThreshold = overrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true
  );
  const actWhileNegativeHp = overrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true
  );
  const autoStabilizeNegativeHp = overrides.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.AutoStabilizeNegativeHp && r.value === true
  );
  const isPlayer = isPlayerEntity(state, entityId);
  const playerId = state.entities.find((id) => isPlayerEntity(state, id));
  const isCompanion =
    !isPlayer && playerId !== undefined && getPlayerCompanions(state as GameState, playerId).includes(entityId);

  return {
    conIsNull,
    deathHpThreshold,
    suppressDeathThreshold,
    actWhileNegativeHp,
    autoStabilizeNegativeHp,
    consciousWhileStableNegativeHp: dndData.consciousWhileStableNegativeHp === true,
    isPlayerOrCompanion: isPlayer || isCompanion
  };
}

/**
 * Returns `true` when `entityId` should use negative-HP downed/dying mechanics instead of instant
 * death at `0 HP` (always true for players, player companions, and any creature with `ActWhileNegativeHp`
 * such as Boar/Orc Ferocity, or `SuppressHpDeathThreshold` such as *Delay Death*).
 */
export function shouldActorUseNegativeHpBuffer(profile: DnD35eNegativeHpProfile): boolean {
  if (profile.conIsNull && !profile.suppressDeathThreshold) return false;
  return (
    profile.isPlayerOrCompanion ||
    profile.actWhileNegativeHp ||
    profile.autoStabilizeNegativeHp ||
    profile.suppressDeathThreshold
  );
}

/**
 * Pure RulesetContract evaluation mapping an actor's post-damage HP to Tier 1 `ActorVitalityState`
 * (`'alive' | 'dying' | 'stable' | 'dead'`), `isDead`, and effective `deathThresholdHp`.
 */
export function evaluateDnD35eActorDownedState(
  state: Readonly<GameState>,
  victimId: EntityId,
  newHp: number
): {
  readonly vitalityState: ActorVitalityState;
  readonly isDead: boolean;
  readonly deathThresholdHp: number;
} {
  const profile = resolveDnD35eNegativeHpProfile(state, victimId);
  const dndData = getDnD35EntityData(state as GameState, victimId);
  const usesNegativeBuffer = shouldActorUseNegativeHpBuffer(profile);

  if (!usesNegativeBuffer) {
    const isDead = newHp <= 0;
    return {
      vitalityState: isDead ? 'dead' : 'alive',
      isDead,
      deathThresholdHp: 0
    };
  }

  const effectiveIsStable = newHp >= 0 ? true : profile.autoStabilizeNegativeHp ? true : dndData.isStable;
  const vitality = evaluateVitalityStatus(
    newHp,
    dndData.nonlethalDamage,
    effectiveIsStable,
    profile.conIsNull,
    profile.deathHpThreshold,
    {
      suppressDeathThreshold: profile.suppressDeathThreshold,
      hasDiehard: profile.actWhileNegativeHp,
      consciousWhileStableNegativeHp: profile.consciousWhileStableNegativeHp
    }
  );

  if (vitality.status === 'dead') {
    return { vitalityState: 'dead', isDead: true, deathThresholdHp: profile.deathHpThreshold };
  }
  if (newHp < 0) {
    // Ferocity (`actWhileNegativeHp` without `autoStabilizeNegativeHp`) remains conscious yet STILL dying/bleeding!
    if (!effectiveIsStable) {
      return { vitalityState: 'dying', isDead: false, deathThresholdHp: profile.deathHpThreshold };
    }
    // Diehard or woken conscious-disabled at negative HP: conscious & stable -> Tier 1 'alive' (can act/rest).
    if (!vitality.isUnconscious) {
      return { vitalityState: 'alive', isDead: false, deathThresholdHp: profile.deathHpThreshold };
    }
    return { vitalityState: 'stable', isDead: false, deathThresholdHp: profile.deathHpThreshold };
  }
  if (vitality.isUnconscious) {
    return { vitalityState: 'stable', isDead: false, deathThresholdHp: profile.deathHpThreshold };
  }
  return { vitalityState: 'alive', isDead: false, deathThresholdHp: profile.deathHpThreshold };
}

function updateDownedConditions(
  conditions: ReadonlyArray<DnD35ConditionId>,
  shouldBeDyingCondition: boolean,
  shouldBeUnconscious: boolean
): ReadonlyArray<DnD35ConditionId> {
  const filtered: DnD35ConditionId[] = conditions.filter((c) => c !== 'dying' && c !== 'unconscious');
  if (shouldBeDyingCondition) filtered.push('dying');
  if (shouldBeUnconscious) filtered.push('unconscious');
  return filtered;
}

/**
 * Synchronizes `FighterComponent.vitalityState`, `deathThresholdHp`, `dndData.isStable`,
 * `dndData.consciousWhileStableNegativeHp`, and `'dying'` / `'unconscious'` conditions after any HP
 * change (damage, healing, or buff expiry).
 */
export function syncDnD35eVitalityAfterHpChange(
  state: GameState,
  entityId: EntityId,
  options?: {
    readonly tookLethalDamage?: boolean | undefined;
    readonly killerId?: EntityId | undefined;
    readonly causeOfDeath?: string | undefined;
  }
): GameState {
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return state;

  const isAlreadyDead = getComponent(state, entityId, ComponentType.Death) !== undefined;
  const profile = resolveDnD35eNegativeHpProfile(state, entityId);
  const dndData = getDnD35EntityData(state, entityId);

  if (isAlreadyDead) {
    return addComponent(state, entityId, {
      ...fighter,
      vitalityState: 'dead',
      deathThresholdHp: profile.deathHpThreshold
    });
  }

  let nextIsStable = dndData.isStable;
  let nextConsciousWhileStable = dndData.consciousWhileStableNegativeHp === true;

  if (fighter.hp >= 0) {
    nextIsStable = true;
    nextConsciousWhileStable = false;
  } else if (options?.tookLethalDamage === true) {
    // Fresh lethal damage while negative resets stability and hourly wake-up unless AutoStabilizeNegativeHp applies.
    nextIsStable = profile.autoStabilizeNegativeHp;
    nextConsciousWhileStable = false;
  } else if (profile.autoStabilizeNegativeHp && !nextIsStable) {
    nextIsStable = true;
  }

  const vitality = evaluateVitalityStatus(
    fighter.hp,
    dndData.nonlethalDamage,
    nextIsStable,
    profile.conIsNull,
    profile.deathHpThreshold,
    {
      suppressDeathThreshold: profile.suppressDeathThreshold,
      hasDiehard: profile.actWhileNegativeHp,
      consciousWhileStableNegativeHp: nextConsciousWhileStable
    }
  );

  const usesNegativeBuffer = shouldActorUseNegativeHpBuffer(profile);
  const isDeadNow = vitality.status === 'dead' || (!usesNegativeBuffer && fighter.hp <= 0);
  const isUnstableNegative = !isDeadNow && fighter.hp < 0 && !nextIsStable;
  const isUnconsciousNow = !isDeadNow && vitality.isUnconscious;

  let nextVitalityState: ActorVitalityState;
  if (isDeadNow) {
    nextVitalityState = 'dead';
  } else if (isUnstableNegative) {
    nextVitalityState = 'dying';
  } else if (isUnconsciousNow) {
    nextVitalityState = 'stable';
  } else {
    nextVitalityState = 'alive';
  }

  // Only add `'dying'` condition (which skips turns!) when unconscious & dying; Ferocity actors
  // stay conscious (`!isUnconsciousNow`) while `fighter.vitalityState === 'dying'` still ticks bleed!
  const nextConditions = updateDownedConditions(
    dndData.conditions ?? [],
    isUnstableNegative && isUnconsciousNow,
    isUnconsciousNow
  );

  const { consciousWhileStableNegativeHp: _prevConscious, ...restDnd } = dndData;
  let nextState = setDnD35EntityData(state, entityId, {
    ...restDnd,
    isStable: nextIsStable,
    ...(nextConsciousWhileStable ? { consciousWhileStableNegativeHp: true } : {}),
    conditions: nextConditions
  });

  const { downedKillerId: _prevKiller, downedCauseOfDeath: _prevCause, ...restFighter } = fighter;
  const keepDownedMeta = nextVitalityState === 'dying' || nextVitalityState === 'stable';
  const resolvedKillerId = options?.killerId ?? fighter.downedKillerId;
  const resolvedCause = options?.causeOfDeath ?? fighter.downedCauseOfDeath;

  nextState = addComponent(nextState, entityId, {
    ...restFighter,
    vitalityState: nextVitalityState,
    deathThresholdHp: profile.deathHpThreshold,
    ...(keepDownedMeta && resolvedKillerId !== undefined ? { downedKillerId: resolvedKillerId } : {}),
    ...(keepDownedMeta && resolvedCause !== undefined ? { downedCauseOfDeath: resolvedCause } : {})
  });

  return nextState;
}

/**
 * Synchronizes an actor's live `fighter.hp` and downed/vitality state when a temporary CON or
 * `max_hp` modifier is gained or lost (e.g. Barbarian Rage, Bear's Endurance, Inspire Greatness).
 * Never mutates permanent base `fighter.maxHp` so DAG `conHpDelta + maxHpBonus` stays single-counted.
 *
 * @param state Current GameState after the modifier change has been committed.
 * @param entityId Target actor EntityId.
 * @param preEffectiveMaxHp Actor's effective DAG `maxHp` immediately prior to the modifier change.
 * @returns Updated GameState with shifted `fighter.hp` and synchronized vitality state.
 */
export function syncActorHpForEffectiveMaxHpDelta(
  state: GameState,
  entityId: EntityId,
  preEffectiveMaxHp: number
): GameState {
  if (getComponent(state, entityId, ComponentType.Death) !== undefined) return state;
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return state;
  const postDag = evaluateDnD35eEntityDAG(state, entityId);
  if (!postDag) return state;
  const postEffectiveMaxHp = postDag.dagResult.maxHp;
  const hpDelta = postEffectiveMaxHp - preEffectiveMaxHp;
  if (hpDelta === 0) return state;

  const shiftedHp = hpDelta > 0 ? Math.min(postEffectiveMaxHp, fighter.hp + hpDelta) : fighter.hp + hpDelta;
  let nextState = addComponent(state, entityId, {
    ...fighter,
    hp: shiftedHp
  });
  nextState = syncDnD35eVitalityAfterHpChange(
    nextState,
    entityId,
    hpDelta < 0 && shiftedHp < 0 ? { tookLethalDamage: true } : undefined
  );
  return nextState;
}

function isActorConsciousAndActive(state: Readonly<GameState>, actorId: EntityId): boolean {
  if (getComponent(state, actorId, ComponentType.Death) !== undefined) return false;
  const fighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return false;
  const dnd = getDnD35EntityData(state as GameState, actorId);
  if ((dnd.conditions ?? []).includes('unconscious')) return false;
  if (fighter.vitalityState === 'dead' || fighter.vitalityState === 'stable') return false;
  if (fighter.vitalityState === 'dying') {
    return fighter.hp >= 0 || !(dnd.conditions ?? []).includes('dying');
  }
  return fighter.vitalityState === 'alive' || fighter.hp > 0;
}

function hasLivingHostileInCurrentArea(state: Readonly<GameState>, actorId: EntityId): boolean {
  for (const otherId of state.entities) {
    if (otherId === actorId) continue;
    if (!isActorConsciousAndActive(state, otherId)) continue;
    if (isHostile(state as GameState, actorId, otherId)) return true;
  }
  return false;
}

function hasConsciousAllyInCurrentArea(state: Readonly<GameState>, playerId: EntityId): boolean {
  for (const compId of getPlayerCompanions(state as GameState, playerId)) {
    if (compId === playerId) continue;
    if (isActorConsciousAndActive(state, compId)) return true;
  }
  return false;
}

/**
 * Resolves D&D 3.5e per-round stabilization / bleed ticks for `'dying'` actors AND RAW PHB p. 145
 * solo hourly 10% recovery checks for stabilized unconscious solo players when no hostiles are nearby.
 */
export function evaluateDnD35eActorStabilizationTick(
  state: GameState,
  entityId: EntityId
): {
  readonly state: GameState;
  readonly outcome?: 'stabilized' | 'bleeding' | 'dead' | undefined;
  readonly stabilized?: boolean | undefined;
  readonly died?: boolean | undefined;
  readonly hpDelta?: number | undefined;
  readonly message?: string | undefined;
} {
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter || getComponent(state, entityId, ComponentType.Death) !== undefined) {
    return { state };
  }

  const profile = resolveDnD35eNegativeHpProfile(state, entityId);
  const dndData = getDnD35EntityData(state, entityId);
  const name = resolveEntityDisplayName(state, entityId, 'Someone');

  // 1. Dying (`!isStable` & `hp < 0`): per-round 10% stabilize or -1 HP bleed.
  if (fighter.vitalityState === 'dying' && fighter.hp < 0 && !dndData.isStable) {
    if (profile.autoStabilizeNegativeHp) {
      let nextState = setDnD35EntityData(state, entityId, { ...dndData, isStable: true });
      nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
      const msg = `${name} automatically stabilizes at ${fighter.hp} HP.`;
      nextState = addMessage(nextState, msg, MessageLogCategory.System);
      return { state: nextState, outcome: 'stabilized', stabilized: true, hpDelta: 0, message: msg };
    }

    const rollRes = rollDyingStabilization(fighter.hp, undefined, profile.deathHpThreshold);
    if (rollRes.isStable) {
      let nextState = setDnD35EntityData(state, entityId, { ...dndData, isStable: true });
      nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
      const msg = `${name} stabilizes at ${fighter.hp} HP and stops bleeding.`;
      nextState = addMessage(nextState, msg, MessageLogCategory.System);
      return { state: nextState, outcome: 'stabilized', stabilized: true, hpDelta: 0, message: msg };
    }

    const nextHp = rollRes.nextHp;
    const isLethalBleed = rollRes.isDead && !profile.suppressDeathThreshold;
    let nextState = addComponent(state, entityId, { ...fighter, hp: nextHp });
    if (isLethalBleed) {
      nextState = addComponent(nextState, entityId, {
        ...fighter,
        hp: nextHp,
        vitalityState: 'dead',
        deathThresholdHp: profile.deathHpThreshold
      });
      nextState = addComponent(nextState, entityId, {
        type: ComponentType.Death,
        ...(fighter.downedKillerId !== undefined ? { killerId: fighter.downedKillerId } : {}),
        causeOfDeath: fighter.downedCauseOfDeath ?? 'bleeding'
      });
      nextState = processDeathSystem(nextState);
      return { state: nextState, outcome: 'dead', died: true, hpDelta: -1 };
    }

    nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
    const msg = `${name} loses 1 HP from bleeding (${nextHp} HP).`;
    nextState = addMessage(nextState, msg, MessageLogCategory.CombatHit);
    return { state: nextState, outcome: 'bleeding', hpDelta: -1, message: msg };
  }

  // 2. RAW PHB p. 145 Solo Stable Unconscious Hourly Recovery (player only, no hostiles/allies).
  const isSoloStableUnconsciousPlayer =
    isPlayerEntity(state, entityId) &&
    fighter.vitalityState === 'stable' &&
    fighter.hp < 0 &&
    dndData.isStable &&
    !profile.actWhileNegativeHp &&
    !profile.consciousWhileStableNegativeHp &&
    !hasLivingHostileInCurrentArea(state, entityId) &&
    !hasConsciousAllyInCurrentArea(state, entityId);

  if (!isSoloStableUnconsciousPlayer) {
    return { state };
  }

  const clock = getEffectiveWorldClockConfig(state);
  const turnsPerHour = Math.max(
    1,
    Math.round((MINUTES_PER_HOUR * SECONDS_PER_MINUTE) / Math.max(1, clock.secondsPerGlobalTurn))
  );
  const maxHours = profile.suppressDeathThreshold
    ? fighter.hp <= profile.deathHpThreshold
      ? 1
      : MAX_SUPPRESSED_HOURLY_RECOVERY_HOURS
    : Math.max(1, fighter.hp - profile.deathHpThreshold + 1);

  let nextState = state;
  let currentHp = fighter.hp;
  let hoursElapsed = 0;

  while (hoursElapsed < maxHours) {
    hoursElapsed += 1;
    const bulkRes = advanceWorldTimeBulk(nextState, turnsPerHour, undefined, (curState) =>
      hasLivingHostileInCurrentArea(curState, entityId) ? 'hostile_arrived' : undefined
    );
    nextState = bulkRes.state;
    if (getComponent(nextState, entityId, ComponentType.Death) !== undefined) {
      return { state: nextState, outcome: 'dead', died: true, hpDelta: currentHp - fighter.hp };
    }
    if (bulkRes.interruptedReason === 'hostile_arrived') {
      nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
      return { state: nextState, outcome: 'bleeding', hpDelta: currentHp - fighter.hp };
    }

    const roll = Math.floor(rng.getUniform() * 100) + 1;
    if (roll <= HOURLY_RECOVERY_PERCENT_CHANCE) {
      const latestDnd = getDnD35EntityData(nextState, entityId);
      const latestFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
      if (latestFighter) {
        nextState = addComponent(nextState, entityId, { ...latestFighter, hp: currentHp });
      }
      nextState = setDnD35EntityData(nextState, entityId, {
        ...latestDnd,
        isStable: true,
        consciousWhileStableNegativeHp: true
      });
      nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
      const msg = `After ${hoursElapsed} hour${hoursElapsed === 1 ? '' : 's'} unconscious, you regain consciousness disabled at ${currentHp} HP.`;
      nextState = addMessage(nextState, msg, MessageLogCategory.System);
      return {
        state: nextState,
        outcome: 'stabilized',
        stabilized: true,
        hpDelta: currentHp - fighter.hp,
        message: msg
      };
    }

    currentHp -= 1;
    const latestFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (latestFighter) {
      nextState = addComponent(nextState, entityId, { ...latestFighter, hp: currentHp });
    }
    if (currentHp <= profile.deathHpThreshold && !profile.suppressDeathThreshold) {
      const deadFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
      if (deadFighter) {
        nextState = addComponent(nextState, entityId, {
          ...deadFighter,
          hp: currentHp,
          vitalityState: 'dead',
          deathThresholdHp: profile.deathHpThreshold
        });
      }
      nextState = addComponent(nextState, entityId, {
        type: ComponentType.Death,
        ...(fighter.downedKillerId !== undefined ? { killerId: fighter.downedKillerId } : {}),
        causeOfDeath: fighter.downedCauseOfDeath ?? 'unattended wounds'
      });
      const msg = `After ${hoursElapsed} hour${hoursElapsed === 1 ? '' : 's'} unconscious without aid, you succumb to your wounds (${currentHp} HP).`;
      nextState = addMessage(nextState, msg, MessageLogCategory.CombatHit);
      nextState = processDeathSystem(nextState);
      return { state: nextState, outcome: 'dead', died: true, hpDelta: currentHp - fighter.hp, message: msg };
    }
  }

  nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId);
  return { state: nextState, outcome: 'bleeding', hpDelta: currentHp - fighter.hp };
}
