/**
 * @file Typed D&D 3.5e / Tome of Battle reaction prompt option and deferred continuation payloads.
 * Keeps Tier 1 Console `GameState.pendingReactionPrompt` completely ruleset-agnostic while giving
 * Tier 2 producers and consumers strict discriminated-union typing and JSON-serializable storage.
 */

import type { InteractionChain } from '../../../types/components.types.ts';
import type {
  EntityId,
  PendingReactionDeferredContext,
  PendingReactionOption
} from '../../../types/game-state.types.ts';

/** Canonical D&D 3.5e reaction option kind discriminator values. */
export const DND35_REACTION_OPTION_KINDS = [
  'spell',
  'discharge_status',
  'pool_ability',
  'psionic',
  'counterspell',
  'maneuver_counter'
] as const;

export type DnD35PendingReactionOptionKind = (typeof DND35_REACTION_OPTION_KINDS)[number];

/** D&D 3.5e-owned payload stored inside `PendingReactionOption.cartridgeOption`. */
export interface DnD35PendingReactionOptionPayload {
  readonly kind: DnD35PendingReactionOptionKind;
  readonly spellId?: string | undefined;
  readonly classId?: string | undefined;
  readonly statusEffectId?: string | undefined;
  readonly poolId?: string | undefined;
  readonly maneuverId?: string | undefined;
  readonly switchToStanceId?: string | undefined;
}

/** Deferred strike maneuver replay state stored inside `incoming_attack` deferred context. */
export interface DnD35DeferredStrikeManeuver {
  readonly deckId: string;
  readonly maneuverId: string;
  readonly actionCost: 'standard' | 'move' | 'full_round' | 'swift' | 'immediate';
  readonly consumedDualBoostLatch?: boolean | undefined;
  readonly skipActionBudgetCheck?: boolean | undefined;
  readonly skipChargeMovementOnReplay?: boolean | undefined;
  readonly forcedAttackRoll?: number | undefined;
  readonly forcedPreAttackSkillRoll?: number | undefined;
  readonly preferredHealRecipientId?: EntityId | undefined;
}

/** Deferred deck recovery replay state stored inside `incoming_attack` deferred context. */
export interface DnD35DeferredDeckRecovery {
  readonly deckId: string;
  readonly skipActionBudgetCheck?: boolean | undefined;
  readonly forcedAttackRoll?: number | undefined;
}

/** Canonical D&D 3.5e deferred continuation context kind discriminator values. */
export const DND35_REACTION_DEFERRED_KINDS = [
  'lethal_damage',
  'incoming_attack',
  'incoming_save',
  'enemy_spell',
  'skill_check'
] as const;

export type DnD35PendingReactionDeferredKind = (typeof DND35_REACTION_DEFERRED_KINDS)[number];

/** D&D 3.5e discriminated continuation context stored inside `PendingReactionDeferredContext.payload`. */
export type DnD35PendingReactionDeferredPayload =
  | {
      readonly kind: 'lethal_damage';
      readonly victimId: EntityId;
      readonly newHp: number;
      readonly killerId?: EntityId | undefined;
      readonly interaction?: InteractionChain | undefined;
    }
  | {
      readonly kind: 'incoming_attack';
      readonly attackerId: EntityId;
      readonly defenderId: EntityId;
      readonly isChargeAttack?: boolean | undefined;
      readonly skipActionBudgetCheck?: boolean | undefined;
      readonly flatAttackBonus?: number | undefined;
      readonly damageBonus?: number | undefined;
      readonly incomingDamageMultiplier?: number | undefined;
      readonly defenseAcFloor?: number | undefined;
      readonly attackNegated?: boolean | undefined;
      readonly isRangedAttack?: boolean | undefined;
      readonly interaction?: InteractionChain | undefined;
      readonly deferredStrikeManeuver?: DnD35DeferredStrikeManeuver | undefined;
      readonly deferredDeckRecovery?: DnD35DeferredDeckRecovery | undefined;
    }
  | {
      readonly kind: 'incoming_save';
      readonly targetId: EntityId;
      readonly saveType: 'fort' | 'ref' | 'will';
      readonly saveModifier: number;
      readonly dc: number;
      readonly saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' | undefined;
      readonly effectId?: string | undefined;
      readonly effectTags?: ReadonlyArray<string> | undefined;
      readonly sourceEntityId?: number | undefined;
      readonly forcedNaturalRoll?: number | undefined;
      readonly replacementSaveTotal?: number | undefined;
      readonly replacementSaveNaturalRoll?: number | undefined;
      readonly replacementAllowAutoFailOnOne?: boolean | undefined;
    }
  | {
      readonly kind: 'enemy_spell';
      readonly casterId: EntityId;
      readonly spellId: string;
      readonly targetX: number;
      readonly targetY: number;
      readonly targetZ: number;
      readonly effectiveCasterLevel: number;
      readonly govAbScore: number;
      readonly govAbMod: number;
      readonly concMod: number;
      readonly dcBonus: number;
      readonly spellPenetrationBonus: number;
      readonly totalBab: number;
      readonly castId: string;
    }
  | {
      readonly kind: 'skill_check';
      readonly actorId: EntityId;
      readonly skillId: string;
      readonly dc: number;
      readonly takeMode?: 'roll' | 'take10' | 'take20' | undefined;
      readonly effectTags?: ReadonlyArray<string> | undefined;
      readonly forcedD20?: number | undefined;
    };

/** Base Tier 1 fields passed when constructing a D&D 3.5e `PendingReactionOption`. */
export interface DnD35ReactionOptionBase {
  readonly optionId: string;
  readonly reactionKey: string;
  readonly label: string;
  readonly detail: string;
  readonly actionCost: 'immediate' | 'free';
  readonly reactorId?: EntityId | undefined;
}

const OPTION_KIND_SET: ReadonlySet<string> = new Set(DND35_REACTION_OPTION_KINDS);
const DEFERRED_KIND_SET: ReadonlySet<string> = new Set(DND35_REACTION_DEFERRED_KINDS);

/**
 * Builds a JSON-serializable Tier 1 `PendingReactionOption` carrying a typed D&D 3.5e option payload.
 *
 * @param base Ruleset-agnostic option display and identity fields.
 * @param payload D&D 3.5e-owned option metadata stored under `cartridgeOption`.
 */
export function buildDnD35ReactionOption(
  base: DnD35ReactionOptionBase,
  payload: DnD35PendingReactionOptionPayload
): PendingReactionOption {
  const cartridgeOption: Record<string, unknown> = { kind: payload.kind };
  if (payload.spellId !== undefined) cartridgeOption.spellId = payload.spellId;
  if (payload.classId !== undefined) cartridgeOption.classId = payload.classId;
  if (payload.statusEffectId !== undefined) cartridgeOption.statusEffectId = payload.statusEffectId;
  if (payload.poolId !== undefined) cartridgeOption.poolId = payload.poolId;
  if (payload.maneuverId !== undefined) cartridgeOption.maneuverId = payload.maneuverId;
  if (payload.switchToStanceId !== undefined) cartridgeOption.switchToStanceId = payload.switchToStanceId;
  return {
    optionId: base.optionId,
    reactionKey: base.reactionKey,
    label: base.label,
    detail: base.detail,
    actionCost: base.actionCost,
    ...(base.reactorId !== undefined ? { reactorId: base.reactorId } : {}),
    cartridgeOption
  };
}

/**
 * Reads and narrows the D&D 3.5e option payload from an opaque Tier 1 `PendingReactionOption`.
 *
 * @param opt Tier 1 reaction option.
 * @returns Narrowed payload when `cartridgeOption.kind` is a valid D&D 3.5e option kind; otherwise `undefined`.
 */
export function readDnD35ReactionOptionPayload(
  opt: PendingReactionOption | undefined
): DnD35PendingReactionOptionPayload | undefined {
  const raw = opt?.cartridgeOption;
  if (!raw || typeof raw.kind !== 'string' || !OPTION_KIND_SET.has(raw.kind)) {
    return undefined;
  }
  const kind = raw.kind as DnD35PendingReactionOptionKind;
  return {
    kind,
    ...(typeof raw.spellId === 'string' ? { spellId: raw.spellId } : {}),
    ...(typeof raw.classId === 'string' ? { classId: raw.classId } : {}),
    ...(typeof raw.statusEffectId === 'string' ? { statusEffectId: raw.statusEffectId } : {}),
    ...(typeof raw.poolId === 'string' ? { poolId: raw.poolId } : {}),
    ...(typeof raw.maneuverId === 'string' ? { maneuverId: raw.maneuverId } : {}),
    ...(typeof raw.switchToStanceId === 'string' ? { switchToStanceId: raw.switchToStanceId } : {})
  };
}

/**
 * Wraps a D&D 3.5e continuation context in an opaque, JSON-serializable Tier 1 `PendingReactionDeferredContext`.
 *
 * @param payload Typed D&D 3.5e continuation payload.
 */
export function buildDnD35DeferredContext(
  payload: DnD35PendingReactionDeferredPayload
): PendingReactionDeferredContext {
  const { kind, ...rest } = payload;
  const serialized: Record<string, unknown> = { kind };
  for (const [k, v] of Object.entries(rest)) {
    if (v !== undefined) {
      serialized[k] = v;
    }
  }
  return {
    kind,
    payload: serialized
  };
}

/**
 * Narrows an opaque Tier 1 `PendingReactionDeferredContext` back to a typed D&D 3.5e continuation payload.
 *
 * @param ctx Tier 1 deferred context stored on `GameState.pendingReactionPrompt`.
 * @returns Typed D&D 3.5e payload when `ctx.kind` matches a known D&D 3.5e deferred kind; otherwise `undefined`.
 */
export function readDnD35DeferredContext(
  ctx: PendingReactionDeferredContext | undefined
): DnD35PendingReactionDeferredPayload | undefined {
  if (!ctx || !DEFERRED_KIND_SET.has(ctx.kind)) {
    return undefined;
  }
  return ctx.payload as unknown as DnD35PendingReactionDeferredPayload;
}
