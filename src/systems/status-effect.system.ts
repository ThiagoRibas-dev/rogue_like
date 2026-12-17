export {
  DEFAULT_CONDITION_FLAGS,
  resolveActorConditionSemantics,
  resolveConditionFlags,
  shouldSkipTurn,
  type ActiveStatusEffectMetadata,
  type ResolvedActorConditionSemantics
} from './status/status_condition_semantics.ts';

export {
  breakStatusEffectsOnHitBySource,
  consumeStatusEffectCharge,
  dismissStatusEffect,
  hasPerTurnStatusActivity,
  neutralizePendingSecondaryStatuses,
  pruneStatusEffectsMissingRequiredStance,
  removeStatusEffect
} from './status/status_mutation_helpers.ts';

export { applyStatusEffect, resolveConsoleSecondaryStatusStage } from './status/status_apply.ts';

export { advanceActorStatusEffectsByTurns, processStatusEffectsTick } from './status/status_tick.ts';
