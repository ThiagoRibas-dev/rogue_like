import { getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import type { StatusEffectDefinition, StatusStackingMode } from '../../types/campaign/entity.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type ExpiredStatusEffectRecord,
  type InteractionChain,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { rollDeterministicDice } from '../../utils/dice.ts';
import { getEffectiveStats } from '../../utils/stats.ts';
import { addMessage, MessageLogCategory } from '../message.system.ts';
import type { ActiveStatusEffectMetadata } from './status_condition_semantics.ts';
import { appendExpiredStatusHistory, commitStatusEffectsComponent } from './status_mutation_helpers.ts';

/** Standard d20 expression used by Console default secondary-stage saving throws. */
const CONSOLE_SECONDARY_SAVE_DICE = '1d20';

type ActiveStatusPayloadMetadata = Omit<
  ActiveStatusEffectMetadata,
  'replaceExisting' | 'allowMultipleInstances' | 'stackingMode'
>;

/** Compile-time exhaustive key registry preventing create-vs-refresh metadata field drift (`B1`). */
const ACTIVE_STATUS_PAYLOAD_KEYS = {
  displayName: true,
  summary: true,
  polarity: true,
  color: true,
  sourcePath: true,
  casterLevel: true,
  linkedConditionId: true,
  grantedTags: true,
  isPermanent: true,
  breakOnHitSourceEntityId: true,
  contingency: true,
  dischargePayload: true,
  dynamicEnergyResistances: true,
  energyAbsorptionRemaining: true,
  remainingTurnLevels: true,
  modalRequiredStanceTag: true,
  expireTurningWhenDepleted: true,
  modalSpellId: true,
  activeModeId: true,
  grantedBreathModes: true,
  ongoingBurn: true,
  declaredRollBonus: true,
  dismissible: true,
  remainingCharges: true,
  maxCharges: true,
  chargeRefreshCycle: true,
  triggerRelease: true,
  sightAnchoredToEntityId: true,
  afterSightLostRounds: true,
  sightLostRemainingRounds: true,
  progressionState: true,
  baseStatusId: true,
  onExpireConditionId: true,
  onExpireDurationRounds: true,
  onExpireSuppressedByTags: true,
  saveReplacementRoll: true,
  saveReplacementEffectTagsAny: true,
  auraAnchor: true,
  grantedModifiers: true,
  ageYearsDelta: true,
  ageStageOffset: true,
  grantedTempHpAmount: true,
  abilityDamageAbsorptionRemaining: true,
  breaksOnHostileAction: true,
  decoyPool: true,
  onMovementStepDamage: true,
  illusionMask: true,
  clearOnFullHp: true,
  sharedSquareAnchorEntityId: true,
  grantedNaturalWeapons: true,
  freeMetamagicNextSpell: true,
  immuneCapabilityIds: true,
  onExpireStoredPhaseAbilityLoss: true
} as const satisfies Record<keyof ActiveStatusPayloadMetadata, true>;

const ACTIVE_STATUS_PAYLOAD_KEY_LIST = Object.keys(ACTIVE_STATUS_PAYLOAD_KEYS) as ReadonlyArray<
  keyof ActiveStatusPayloadMetadata
>;

function buildStatusMetadataPatch(
  metadata: ActiveStatusEffectMetadata | undefined
): Partial<ActiveStatusPayloadMetadata> {
  if (!metadata) return {};
  const patch: Record<string, unknown> = {};
  for (const key of ACTIVE_STATUS_PAYLOAD_KEY_LIST) {
    const value = metadata[key];
    if (value !== undefined) {
      patch[key] = value;
    }
  }
  return patch as Partial<ActiveStatusPayloadMetadata>;
}

/**
 * Resolves the effective `StatusStackingMode` for a status application.
 * Precedence: explicit `metadata.stackingMode` → legacy `allowMultipleInstances` / `replaceExisting`
 * → declarative `def.stackingMode` → `'refresh_max'`.
 */
export function resolveStatusStackingMode(
  def: StatusEffectDefinition | undefined,
  metadata: ActiveStatusEffectMetadata | undefined
): StatusStackingMode {
  if (metadata?.stackingMode !== undefined) return metadata.stackingMode;
  if (metadata?.allowMultipleInstances === true) return 'stack_instances';
  if (metadata?.replaceExisting === true) return 'replace';
  return def?.stackingMode ?? 'refresh_max';
}

interface StatusStackingContext {
  readonly existing: ActiveStatusEffect;
  readonly incoming: ActiveStatusEffect;
  readonly metadataPatch: Partial<ActiveStatusPayloadMetadata>;
  readonly duration: number;
  readonly resolvedSourceId?: EntityId | undefined;
  readonly hasSecondaryStage: boolean;
  readonly interaction?: InteractionChain | undefined;
  readonly globalTurn: number;
  readonly history: ReadonlyArray<ExpiredStatusEffectRecord>;
}

interface StatusStackingResult {
  readonly entry: ActiveStatusEffect;
  readonly history: ReadonlyArray<ExpiredStatusEffectRecord>;
}

type StatusStackingStrategyFn = (ctx: StatusStackingContext) => StatusStackingResult;

function mergeRefreshedStatusEntry(ctx: StatusStackingContext, nextDuration: number): ActiveStatusEffect {
  const nextInteraction = ctx.interaction ?? ctx.existing.interaction;
  return {
    ...ctx.existing,
    ...ctx.metadataPatch,
    duration: nextDuration,
    ...(ctx.resolvedSourceId !== undefined ? { sourceEntityId: ctx.resolvedSourceId } : {}),
    ...(ctx.hasSecondaryStage ? { elapsedTurns: 0, secondaryResolved: false } : {}),
    ...(nextInteraction !== undefined ? { interaction: nextInteraction } : {})
  };
}

const STATUS_STACKING_STRATEGIES: Readonly<Record<StatusStackingMode, StatusStackingStrategyFn>> = {
  refresh_max: (ctx) => ({
    entry: mergeRefreshedStatusEntry(ctx, Math.max(ctx.existing.duration, ctx.duration)),
    history: ctx.history
  }),
  extend: (ctx) => ({
    entry: mergeRefreshedStatusEntry(
      ctx,
      ctx.existing.isPermanent === true || ctx.incoming.isPermanent === true
        ? Math.max(ctx.existing.duration, ctx.duration)
        : ctx.existing.duration + ctx.duration
    ),
    history: ctx.history
  }),
  replace: (ctx) => {
    const nextInteraction = ctx.interaction ?? ctx.existing.interaction;
    return {
      entry: {
        ...ctx.incoming,
        ...(nextInteraction !== undefined ? { interaction: nextInteraction } : {})
      },
      history: appendExpiredStatusHistory(ctx.history, [ctx.existing], ctx.globalTurn, 'replaced')
    };
  },
  stack_instances: (ctx) => ({
    entry: ctx.incoming,
    history: ctx.history
  })
};

/**
 * Evaluates a Console-default secondary stage for a multi-stage status effect (e.g., delayed poison)
 * when the active ruleset cartridge does not implement `resolveStatusSecondaryStage`.
 */
export function resolveConsoleSecondaryStatusStage(
  state: GameState,
  entityId: EntityId,
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string]
): { readonly state: GameState; readonly resisted: boolean; readonly damage: number } {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const activeIds = new Set((statuses?.activeEffects ?? []).map((e) => e.effectId));

  if (def.resistedByStatusIds && def.resistedByStatusIds.some((id) => activeIds.has(id))) {
    const actorName = resolveEntityDisplayName(state, entityId, 'Creature');
    const nextState = addMessage(
      state,
      `${actorName} resists the secondary stage of ${active.displayName ?? def.name}.`,
      MessageLogCategory.System
    );
    return { state: nextState, resisted: true, damage: 0 };
  }

  if (def.secondarySaveDc !== undefined) {
    const stats = getEffectiveStats(state, entityId);
    const saveBonus = Math.floor(stats.defense / 2);
    const roll = rollDeterministicDice(CONSOLE_SECONDARY_SAVE_DICE);
    if (roll + saveBonus >= def.secondarySaveDc) {
      const actorName = resolveEntityDisplayName(state, entityId, 'Creature');
      const nextState = addMessage(
        state,
        `${actorName} saves against the secondary stage of ${active.displayName ?? def.name} (${roll + saveBonus} vs DC ${def.secondarySaveDc}).`,
        MessageLogCategory.System
      );
      return { state: nextState, resisted: true, damage: 0 };
    }
  }

  let damage = 0;
  if (def.secondaryDamageFormula !== undefined && def.secondaryDamageFormula.trim().length > 0) {
    damage = rollDeterministicDice(def.secondaryDamageFormula);
  } else if (def.secondaryDamage !== undefined && def.secondaryDamage > 0) {
    damage = def.secondaryDamage;
  }

  return { state, resisted: false, damage };
}

/** Resolves ruleset-specific or Console-default secondary stage triggers during a turn tick. */
export function evaluateStatusSecondaryStageTick(
  state: GameState,
  entityId: EntityId,
  active: ActiveStatusEffect,
  def: GameState['campaign']['status'][string]
): { readonly state: GameState; readonly damage: number } {
  let nextState = state;
  const ruleset = getRuleset(nextState.campaign?.manifest?.rulesetId);
  if (ruleset.resolveStatusSecondaryStage) {
    const stageRes = ruleset.resolveStatusSecondaryStage(nextState, entityId, active, def);
    nextState = stageRes.state;
    if (stageRes.resisted) {
      return { state: nextState, damage: 0 };
    }
    const secDmg =
      def.secondaryDamageFormula !== undefined && def.secondaryDamageFormula.trim().length > 0
        ? rollDeterministicDice(def.secondaryDamageFormula)
        : (def.secondaryDamage ?? 0);
    return { state: nextState, damage: Math.max(0, secDmg) };
  }
  const stageRes = resolveConsoleSecondaryStatusStage(nextState, entityId, active, def);
  return {
    state: stageRes.state,
    damage: !stageRes.resisted && stageRes.damage > 0 ? stageRes.damage : 0
  };
}

function allocateStackedEffectId(statuses: StatusEffectsComponent | undefined, baseEffectId: string): string {
  if (!statuses) return baseEffectId;
  const existingIds = new Set(statuses.activeEffects.map((e) => e.effectId));
  if (!existingIds.has(baseEffectId)) return baseEffectId;
  let seq = 2;
  while (existingIds.has(`${baseEffectId}#${seq}`)) {
    seq += 1;
  }
  return `${baseEffectId}#${seq}`;
}

/**
 * Helper to apply a status effect to an entity.
 * Dispatches re-applications via `resolveStatusStackingMode` and `STATUS_STACKING_STRATEGIES`
 * (`refresh_max`, `extend`, `replace`, `stack_instances`) using a single exhaustive metadata patch.
 */
export function applyStatusEffect(
  state: GameState,
  entityId: EntityId,
  effectId: string,
  duration: number,
  sourceEntityId?: EntityId,
  interaction?: InteractionChain,
  metadata?: ActiveStatusEffectMetadata
): GameState {
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects);
  const resolvedBaseId = metadata?.baseStatusId ?? effectId;
  const def = state.campaign.status[resolvedBaseId];
  const stackingMode = resolveStatusStackingMode(def, metadata);
  const hasSecondaryStage = metadata?.progressionState === undefined && def?.secondaryTriggerAfterTurns !== undefined;
  const resolvedSourceId = sourceEntityId ?? interaction?.originatorEntityId;
  const metadataPatch = buildStatusMetadataPatch(metadata);

  const resolvedEffectId = stackingMode === 'stack_instances' ? allocateStackedEffectId(statuses, effectId) : effectId;
  const nextActive: ActiveStatusEffect = {
    ...metadataPatch,
    effectId: resolvedEffectId,
    ...(metadata?.baseStatusId !== undefined || resolvedEffectId !== effectId ? { baseStatusId: resolvedBaseId } : {}),
    duration,
    ...(resolvedSourceId !== undefined ? { sourceEntityId: resolvedSourceId } : {}),
    ...(hasSecondaryStage ? { elapsedTurns: 0, secondaryResolved: false } : {}),
    ...(interaction !== undefined ? { interaction } : {})
  };

  let nextState = state;

  if (statuses) {
    const existingIndex =
      stackingMode === 'stack_instances'
        ? -1
        : statuses.activeEffects.findIndex((e) => e.effectId === resolvedEffectId);
    const nextEffects = [...statuses.activeEffects];
    let nextHistory = statuses.expiredHistory ?? [];

    if (existingIndex >= 0) {
      const strategy = STATUS_STACKING_STRATEGIES[stackingMode];
      const result = strategy({
        existing: nextEffects[existingIndex]!,
        incoming: nextActive,
        metadataPatch,
        duration,
        resolvedSourceId,
        hasSecondaryStage,
        interaction,
        globalTurn: state.globalTurn || 0,
        history: nextHistory
      });
      nextEffects[existingIndex] = result.entry;
      nextHistory = result.history;
    } else {
      nextEffects.push(nextActive);
    }

    nextState = commitStatusEffectsComponent(nextState, entityId, nextEffects, nextHistory);
  } else {
    nextState = commitStatusEffectsComponent(nextState, entityId, [nextActive], []);
  }

  const isPlayer = isPlayerEntity(state, entityId);

  if (isPlayer && def) {
    nextState = addMessage(nextState, `You are now ${def.name}.`, MessageLogCategory.System);
  }

  return nextState;
}
