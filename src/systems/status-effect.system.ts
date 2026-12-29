export {
  collectSuspendedStatusSets,
  DEFAULT_CONDITION_FLAGS,
  isStatusEffectSuspended,
  resolveActorConditionSemantics,
  resolveConditionFlags,
  shouldSkipTurn,
  type ActiveStatusEffectMetadata,
  type ResolvedActorConditionSemantics
} from './status/status_condition_semantics.ts';

export {
  applyTreatmentToStatusEffects,
  breakStatusEffectsOnHitBySource,
  consumeStatusEffectCharge,
  dismissStatusEffect,
  getNextStatusProgressionJumpCap,
  hasPerTurnStatusActivity,
  neutralizePendingSecondaryStatuses,
  pruneStatusEffectsMissingRequiredStance,
  purgeStatusEffectsMatchingTag,
  removeStatusEffect,
  resolveStatusDefForEffect
} from './status/status_mutation_helpers.ts';

export {
  applyStatusEffect,
  resolveConsoleSecondaryStatusStage,
  resolveStatusStackingMode
} from './status/status_apply.ts';

export { isStatusAuraAnchorSatisfied, syncActorAuraAnchoredStatuses } from './status/status_aura_anchor.ts';

export { advanceActorStatusEffectsByTurns, processStatusEffectsTick } from './status/status_tick.ts';
