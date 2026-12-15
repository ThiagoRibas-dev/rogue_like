/**
 * @file D&D 3.5e Live Spell Concentration Lifecycle SPOC (`B3.3`).
 * Manages active spell concentration tracking, damage-triggered Concentration checks,
 * turn-start maintenance ticks, voluntary release, and atomic teardown of concentration-bound
 * fields, summons, status effects, and `sourcePath` modifiers.
 */

import { addComponent, getComponent, removeComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type FieldComponent,
  type FighterComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import { type EntityId, type GameState, toEntityId } from '../../../types/game-state.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { handleSummonControlLostByCastId } from '../companions/companion_spawning.ts';
import { DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { dndFloor } from '../math/multipliers.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ActiveConcentrationState, DnD35ConditionId } from '../types/dnd35e.types.ts';
import { maintainOrDisruptConcentration } from './metamagic_dispel.ts';

/** Conditions that automatically break spell concentration at turn start or on infliction. */
const CONCENTRATION_BREAKING_CONDITIONS: ReadonlySet<DnD35ConditionId> = new Set([
  'asleep',
  'dazed',
  'helpless',
  'nauseated',
  'paralyzed',
  'petrified',
  'stunned',
  'unconscious'
]);

/** Input descriptor accepted by `beginSpellConcentration`. */
export interface BeginSpellConcentrationConfig {
  readonly castId: string;
  readonly spellId: string;
  readonly spellLevel: number;
  readonly sourcePath: string;
  readonly startedTurn?: number | undefined;
  readonly spellName?: string | undefined;
  readonly casterLevel?: number | undefined;
  readonly maxDurationTurns?: number | undefined;
  readonly vigorousMotion?: boolean | undefined;
  readonly requiresStandardActionEachRound?: boolean | undefined;
  readonly maintainedFieldIds?: ReadonlyArray<number> | undefined;
  readonly maintainedEntityIds?: ReadonlyArray<number> | undefined;
  readonly maintainedStatusRefs?: ReadonlyArray<{ readonly entityId: number; readonly effectId: string }> | undefined;
}

/** Result returned by `onActorDamagedConcentrationCheck`. */
export interface ConcentrationCheckOutcome {
  readonly state: GameState;
  readonly hadConcentration: boolean;
  readonly maintained: boolean;
  readonly dc?: number | undefined;
  readonly rollTotal?: number | undefined;
}

/**
 * Begins tracking a Concentration-duration spell on `casterId`. If `casterId` was already
 * concentrating on another spell, atomically terminates the previous spell first.
 *
 * @param state Current immutable GameState.
 * @param casterId Concentrating actor EntityId.
 * @param config Concentration spell metadata and maintained effect references.
 * @returns Updated GameState.
 */
export function beginSpellConcentration(
  state: GameState,
  casterId: EntityId,
  config: BeginSpellConcentrationConfig
): GameState {
  if (!state.entities.includes(casterId)) return state;
  let nextState = state;
  const existing = getDnD35EntityData(nextState, casterId).activeConcentration;
  if (existing) {
    nextState = terminateActiveConcentration(nextState, casterId, 'began concentrating on a new spell');
  }

  const dndData = getDnD35EntityData(nextState, casterId);
  const active: DnD35ActiveConcentrationState = {
    castId: config.castId,
    spellId: config.spellId,
    spellLevel: config.spellLevel,
    sourcePath: config.sourcePath,
    startedTurn: config.startedTurn ?? nextState.globalTurn ?? 0,
    ...(config.spellName !== undefined ? { spellName: config.spellName } : {}),
    ...(config.casterLevel !== undefined ? { casterLevel: config.casterLevel } : {}),
    ...(config.maxDurationTurns !== undefined ? { maxDurationTurns: config.maxDurationTurns } : {}),
    ...(config.vigorousMotion !== undefined ? { vigorousMotion: config.vigorousMotion } : {}),
    ...(config.requiresStandardActionEachRound !== undefined
      ? { requiresStandardActionEachRound: config.requiresStandardActionEachRound }
      : {}),
    ...(config.maintainedFieldIds !== undefined ? { maintainedFieldIds: [...config.maintainedFieldIds] } : {}),
    ...(config.maintainedEntityIds !== undefined ? { maintainedEntityIds: [...config.maintainedEntityIds] } : {}),
    ...(config.maintainedStatusRefs !== undefined ? { maintainedStatusRefs: [...config.maintainedStatusRefs] } : {})
  };

  return setDnD35EntityData(nextState, casterId, {
    ...dndData,
    activeConcentration: active
  });
}

/**
 * Atomically terminates `casterId`'s active concentration spell, clearing `activeConcentration`,
 * revoking `sourcePath`-tagged modifiers, removing maintained fields and status effects, and
 * applying summon control-loss policies for matching `castId` summons.
 *
 * @param state Current immutable GameState.
 * @param casterId Concentrating actor EntityId.
 * @param reason Human-readable reason logged to the message feed.
 * @returns Updated GameState.
 */
function terminateActiveConcentration(state: GameState, casterId: EntityId, reason: string): GameState {
  if (!state.entities.includes(casterId)) return state;
  const dndData = getDnD35EntityData(state, casterId);
  const active = dndData.activeConcentration;
  if (!active) return state;

  const { activeConcentration: _cleared, ...restDnd } = dndData;
  let nextState = setDnD35EntityData(state, casterId, restDnd);

  // 1. Remove any FieldComponent entities linked by castId or explicit maintainedFieldIds.
  const fieldIdSet = new Set<number>(active.maintainedFieldIds ?? []);
  const entitySnapshot = [...nextState.entities];
  for (const entId of entitySnapshot) {
    if (!nextState.entities.includes(entId)) continue;
    const field = getComponent(nextState, entId, ComponentType.Field) as FieldComponent | undefined;
    if (field && (field.castId === active.castId || fieldIdSet.has(entId))) {
      nextState = removeEntity(nextState, entId);
    }
  }

  // 2. Apply summon control-loss policies for matching castId and remove explicit maintained entities.
  nextState = handleSummonControlLostByCastId(nextState, casterId, active.castId);
  for (const rawMaintainedId of active.maintainedEntityIds ?? []) {
    const maintainedId = toEntityId(rawMaintainedId);
    if (nextState.entities.includes(maintainedId) && maintainedId !== casterId) {
      nextState = removeEntity(nextState, maintainedId);
    }
  }

  // 3. Revoke concentration-bound status effects and sourcePath stat modifiers across live entities.
  const explicitRefs = new Set<string>((active.maintainedStatusRefs ?? []).map((r) => `${r.entityId}::${r.effectId}`));
  for (const entId of [...nextState.entities]) {
    const statusComp = getComponent(nextState, entId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (statusComp && statusComp.activeEffects.length > 0) {
      const remaining = statusComp.activeEffects.filter((eff) => {
        if (explicitRefs.has(`${entId}::${eff.effectId}`)) return false;
        if (eff.sourcePath && eff.sourcePath.startsWith(active.sourcePath)) return false;
        return true;
      });
      if (remaining.length !== statusComp.activeEffects.length) {
        if (remaining.length === 0) {
          nextState = removeComponent(nextState, entId, ComponentType.StatusEffects);
        } else {
          nextState = addComponent(nextState, entId, { ...statusComp, activeEffects: remaining });
        }
      }
    }

    const entDnd = getDnD35EntityData(nextState, entId);
    if ((entDnd.statModifiers?.length ?? 0) > 0) {
      const cleaned = revokeModifiersByPathPrefix(entDnd.statModifiers ?? [], active.sourcePath);
      if (cleaned.length !== (entDnd.statModifiers?.length ?? 0)) {
        nextState = setDnD35EntityData(nextState, entId, { ...entDnd, statModifiers: cleaned });
      }
    }
  }

  const actorName = resolveEntityDisplayName(nextState, casterId, `Actor #${casterId}`);
  const spellLabel = active.spellName ?? active.spellId;
  return addMessage(
    nextState,
    `${actorName}'s concentration on ${spellLabel} ends (${reason}).`,
    MessageLogCategory.System
  );
}

/**
 * Evaluates a D&D 3.5e Concentration check when `victimId` takes net damage while concentrating
 * (`DC = 10 + damage + spellLevel`, or half damage for continuous damage). Honors
 * `DND35E_RULE_KEY.ImmuneConcentrationLoss` and breaks concentration automatically if the actor
 * becomes incapacitated or drops to `<= 0` HP.
 *
 * @param state Current immutable GameState.
 * @param victimId Damaged actor EntityId.
 * @param netDamage Net HP damage dealt after DR/ER/immunity/delayed-buffer interception.
 * @param options Optional continuous-damage, lethal/incapacitated, and forced-roll overrides.
 * @returns Structured `ConcentrationCheckOutcome`.
 */
export function onActorDamagedConcentrationCheck(
  state: GameState,
  victimId: EntityId,
  netDamage: number,
  options?: {
    readonly isContinuousDamage?: boolean | undefined;
    readonly actorIsLethalOrIncapacitated?: boolean | undefined;
    readonly forcedRoll?: number | undefined;
  }
): ConcentrationCheckOutcome {
  if (!state.entities.includes(victimId)) {
    return { state, hadConcentration: false, maintained: true };
  }
  const dndData = getDnD35EntityData(state, victimId);
  const active = dndData.activeConcentration;
  if (!active) {
    return { state, hadConcentration: false, maintained: true };
  }

  if (options?.actorIsLethalOrIncapacitated === true) {
    return {
      state: terminateActiveConcentration(state, victimId, 'incapacitated'),
      hadConcentration: true,
      maintained: false
    };
  }

  const effectiveDamage = options?.isContinuousDamage === true ? dndFloor(netDamage / 2) : Math.max(0, netDamage);
  if (effectiveDamage <= 0) {
    return { state, hadConcentration: true, maintained: true };
  }

  const dag = evaluateDnD35eEntityDAG(state, victimId);
  const isImmune =
    dag?.ruleOverrides?.some((ro) => ro.ruleKey === DND35E_RULE_KEY.ImmuneConcentrationLoss && ro.value === true) ??
    false;
  if (isImmune) {
    return { state, hadConcentration: true, maintained: true };
  }

  const concModifier =
    dag?.resolvedSkills['concentration']?.totalModifier ??
    (dndData.skillRanks['concentration'] ?? 0) + (dag?.dagResult.effectiveAbilityModifiers.con ?? 0);

  const check = maintainOrDisruptConcentration({
    damageTaken: effectiveDamage,
    spellLevel: active.spellLevel,
    concentrationModifier: concModifier,
    ...(options?.forcedRoll !== undefined ? { forcedRoll: options.forcedRoll } : {})
  });

  const actorName = resolveEntityDisplayName(state, victimId, `Actor #${victimId}`);
  const spellLabel = active.spellName ?? active.spellId;

  if (check.maintained) {
    const logged = addMessage(
      state,
      `${actorName} maintains concentration on ${spellLabel} (Concentration ${check.rollTotal} vs DC ${check.dc}).`,
      MessageLogCategory.System
    );
    return {
      state: logged,
      hadConcentration: true,
      maintained: true,
      dc: check.dc,
      rollTotal: check.rollTotal
    };
  }

  const tornDown = terminateActiveConcentration(state, victimId, `Concentration ${check.rollTotal} < DC ${check.dc}`);
  return {
    state: tornDown,
    hadConcentration: true,
    maintained: false,
    dc: check.dc,
    rollTotal: check.rollTotal
  };
}

/**
 * Evaluates concentration maintenance at the start of `entityId`'s turn: expires the spell
 * when `maxDurationTurns` has elapsed or when the caster is dead, at `<= 0` HP, or afflicted
 * by a concentration-breaking condition.
 *
 * @param state Current immutable GameState.
 * @param entityId Actor whose turn is starting.
 * @returns Updated GameState.
 */
export function tickActorConcentrationOnTurnStart(state: GameState, entityId: EntityId): GameState {
  if (!state.entities.includes(entityId)) return state;
  const dndData = getDnD35EntityData(state, entityId);
  const active = dndData.activeConcentration;
  if (!active) return state;

  const isDead = getComponent(state, entityId, ComponentType.Death) !== undefined;
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (isDead || (fighter !== undefined && fighter.hp <= 0)) {
    return terminateActiveConcentration(state, entityId, 'incapacitated');
  }

  const breakingCondition = (dndData.conditions ?? []).find((c) => CONCENTRATION_BREAKING_CONDITIONS.has(c));
  if (breakingCondition) {
    return terminateActiveConcentration(state, entityId, breakingCondition);
  }

  const currentTurn = state.globalTurn ?? 0;
  if (active.maxDurationTurns !== undefined && currentTurn - active.startedTurn >= active.maxDurationTurns) {
    return terminateActiveConcentration(state, entityId, 'duration expired');
  }

  return state;
}

/**
 * Voluntarily ends `entityId`'s active concentration spell (free action per PHB p. 176).
 *
 * @param state Current immutable GameState.
 * @param entityId Concentrating actor EntityId.
 * @returns Updated GameState.
 */
export function voluntarilyReleaseConcentration(state: GameState, entityId: EntityId): GameState {
  return terminateActiveConcentration(state, entityId, 'voluntarily released');
}
