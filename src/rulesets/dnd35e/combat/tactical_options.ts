import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35TacticalOption } from '../types/system/effect_system.types.ts';

/** Protocol prefix for explicitly enabling/disabling a declarative tactical option in `doctrine.settings`. */
export const TACTICAL_OPTION_SETTING_PREFIX = 'tactical_option:';

/**
 * Collects all declarative `DnD35TacticalOption` definitions granted to an actor via
 * active feats, respecting `suppressedBundleIds`.
 */
export function collectActorTacticalOptions(
  dndData: Pick<DnD35EntityData, 'feats' | 'suppressedBundleIds'>,
  sysContent: DnD35SystemContent | null | undefined
): ReadonlyArray<DnD35TacticalOption> {
  if (!sysContent) return [];
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const collected: DnD35TacticalOption[] = [];
  const seen = new Set<string>();

  const pushOptions = (opts: ReadonlyArray<DnD35TacticalOption> | undefined): void => {
    for (const opt of opts ?? []) {
      if (seen.has(opt.optionId)) continue;
      seen.add(opt.optionId);
      collected.push(opt);
    }
  };

  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    pushOptions(featDef.tacticalOptions);
    pushOptions(featDef.effectBundle?.tacticalOptions);
  }

  return collected;
}

/**
 * Evaluates whether any `dial_penalty_redirect` tactical option (e.g., *Shock Trooper* Heedless Charge)
 * is currently active for `sourceDialId` and redirects its attack penalty to AC penalty instead.
 */
export function resolveDialPenaltyRedirect(params: {
  readonly options: ReadonlyArray<DnD35TacticalOption>;
  readonly sourceDialId: string;
  readonly dialPoints: number;
  readonly selfTags: ReadonlyArray<string>;
  readonly doctrineSettings?: Readonly<Record<string, string | number | boolean>> | undefined;
}): { readonly redirectToAc: boolean } {
  for (const opt of params.options) {
    if (opt.kind !== 'dial_penalty_redirect') continue;
    if (
      opt.sourceDialId &&
      opt.sourceDialId !== params.sourceDialId &&
      opt.sourceDialId !== `${params.sourceDialId}_dial`
    ) {
      continue;
    }
    if (opt.minDialPoints !== undefined && params.dialPoints < opt.minDialPoints) continue;
    if (opt.redirectPenaltyFrom !== 'attack' || opt.redirectPenaltyTo !== 'ac') continue;

    const settingOverride = params.doctrineSettings?.[`${TACTICAL_OPTION_SETTING_PREFIX}${opt.optionId}`];
    if (settingOverride === 0 || settingOverride === false) continue;
    if (opt.requiredCondition) {
      const tagMatched = matchesEntityTagCondition(opt.requiredCondition, params.selfTags, [], params.selfTags);
      if (!tagMatched && settingOverride !== 1 && settingOverride !== true) continue;
    }
    return { redirectToAc: true };
  }
  return { redirectToAc: false };
}

/** Resolved declarative tactical enhancements active for a Bull Rush maneuver. */
export interface BullRushTacticalEnhancements {
  readonly canRedirectDiagonal: boolean;
  readonly maxLateralSquaresPerPushSquare: number;
  readonly dominoCollisionTrip: boolean;
  readonly suppressTripAoO: boolean;
  readonly tripBothTargets: boolean;
}

/**
 * Evaluates declarative Bull Rush tactical options (`bull_rush_vector_redirect` for Shock Trooper
 * Directed Bull Rush, `bull_rush_collision_trip` for Domino Rush) against charge state, self tags,
 * and optional `doctrine.settings` toggles.
 */
export function resolveBullRushTacticalEnhancements(params: {
  readonly options: ReadonlyArray<DnD35TacticalOption>;
  readonly isCharge: boolean;
  readonly selfTags: ReadonlyArray<string>;
  readonly targetTags?: ReadonlyArray<string> | undefined;
  readonly doctrineSettings?: Readonly<Record<string, string | number | boolean>> | undefined;
}): BullRushTacticalEnhancements {
  let canRedirectDiagonal = false;
  let maxLateralSquaresPerPushSquare = 0;
  let dominoCollisionTrip = false;
  let suppressTripAoO = false;
  let tripBothTargets = false;

  for (const opt of params.options) {
    if (opt.kind !== 'bull_rush_vector_redirect' && opt.kind !== 'bull_rush_collision_trip') continue;
    const settingOverride = params.doctrineSettings?.[`${TACTICAL_OPTION_SETTING_PREFIX}${opt.optionId}`];
    if (settingOverride === 0 || settingOverride === false) continue;
    if (opt.requiresCharge === true && !params.isCharge && settingOverride !== 1 && settingOverride !== true) continue;
    if (opt.requiredCondition) {
      const tagMatched = matchesEntityTagCondition(opt.requiredCondition, params.targetTags, [], params.selfTags);
      if (!tagMatched && settingOverride !== 1 && settingOverride !== true) continue;
    }
    if (opt.kind === 'bull_rush_vector_redirect') {
      canRedirectDiagonal = true;
      maxLateralSquaresPerPushSquare = Math.max(
        maxLateralSquaresPerPushSquare,
        opt.maxLateralSquaresPerPushSquare ?? 1
      );
    } else {
      dominoCollisionTrip = true;
      suppressTripAoO = suppressTripAoO || (opt.suppressTripAoO ?? true);
      tripBothTargets = tripBothTargets || (opt.tripBothTargets ?? true);
    }
  }

  return {
    canRedirectDiagonal,
    maxLateralSquaresPerPushSquare,
    dominoCollisionTrip,
    suppressTripAoO,
    tripBothTargets
  };
}

type TacticalLedgerMap = NonNullable<DnD35EntityData['tacticalStateLedger']>;

function pruneExpiredTacticalLedger(
  ledger: TacticalLedgerMap | undefined,
  currentTurn: number
): Record<string, TacticalLedgerMap[string]> {
  const next: Record<string, TacticalLedgerMap[string]> = {};
  for (const [k, entry] of Object.entries(ledger ?? {})) {
    if (entry.expiresAtTurn > currentTurn) {
      next[k] = entry;
    }
  }
  return next;
}

/**
 * Records setup stacks for matching `setup_charge_payoff` tactical options on `actorId`,
 * pruning expired entries against `currentTurn`.
 */
export function recordTacticalOptionSetup(
  state: GameState,
  actorId: EntityId,
  trigger: NonNullable<DnD35TacticalOption['setupTrigger']>,
  options: ReadonlyArray<DnD35TacticalOption>,
  currentTurn: number,
  targetEntityId?: EntityId
): GameState {
  const matching = options.filter((o) => o.kind === 'setup_charge_payoff' && o.setupTrigger === trigger);
  if (matching.length === 0) return state;

  const dndData = getDnD35EntityData(state, actorId);
  const nextLedger = pruneExpiredTacticalLedger(dndData.tacticalStateLedger, currentTurn);

  for (const opt of matching) {
    const existing = nextLedger[opt.optionId];
    const nextStacks = Math.min(opt.maxStacks, (existing?.stacks ?? 0) + 1);
    nextLedger[opt.optionId] = {
      optionId: opt.optionId,
      stacks: nextStacks,
      ...(targetEntityId !== undefined ? { targetEntityId } : {}),
      recordedTurn: currentTurn,
      expiresAtTurn: currentTurn + opt.expiresAfterRounds
    };
  }

  return setDnD35EntityData(state, actorId, {
    ...dndData,
    tacticalStateLedger: nextLedger
  });
}

/**
 * Consumes stored `setup_charge_payoff` ledger stacks matching `payoffTrigger` (when recorded strictly
 * prior to `skipSameTurn` if requested) and returns their accumulated payoff bonus, modifiers, and tags.
 */
export function consumeTacticalOptionPayoff(
  state: GameState,
  actorId: EntityId,
  trigger: NonNullable<DnD35TacticalOption['payoffTrigger']>,
  options: ReadonlyArray<DnD35TacticalOption>,
  currentTurn: number,
  optionsConfig?: { readonly onlyPriorTurns?: boolean | undefined }
): {
  readonly state: GameState;
  readonly payoffBonus: number;
  readonly grantedModifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
} {
  const dndData = getDnD35EntityData(state, actorId);
  const nextLedger = pruneExpiredTacticalLedger(dndData.tacticalStateLedger, currentTurn);
  let changed = Object.keys(nextLedger).length !== Object.keys(dndData.tacticalStateLedger ?? {}).length;
  let payoffBonus = 0;
  const grantedModifiers: StatModifier[] = [];
  const grantedTags: string[] = [];

  for (const opt of options) {
    if (opt.kind !== 'setup_charge_payoff' || opt.payoffTrigger !== trigger) continue;
    const entry = nextLedger[opt.optionId];
    if (!entry || entry.stacks <= 0) continue;
    if (optionsConfig?.onlyPriorTurns === true && entry.recordedTurn >= currentTurn) continue;

    payoffBonus += entry.stacks * opt.payoffBonusPerStep;
    for (const m of opt.grantedModifiers) {
      grantedModifiers.push({
        targetStat: m.target,
        value: m.value * entry.stacks,
        bonusType: m.type,
        sourceId: `tactical_option:${opt.optionId}:${m.id}`,
        sourcePath: `feat:tactical/${opt.optionId}/${m.id}`,
        origin: 'ex',
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
    grantedTags.push(...opt.grantedTags);
    delete nextLedger[opt.optionId];
    changed = true;
  }

  const nextState = changed
    ? setDnD35EntityData(state, actorId, {
        ...dndData,
        tacticalStateLedger: nextLedger
      })
    : state;

  return { state: nextState, payoffBonus, grantedModifiers, grantedTags };
}

/**
 * Projects non-expired `tacticalStateLedger` setup stacks as read-only DAG modifiers
 * (e.g., *Raptor School* Swoop bonus awaiting consumption on next strike).
 */
export function collectActiveTacticalLedgerModifiers(
  dndData: Pick<DnD35EntityData, 'tacticalStateLedger'>,
  options: ReadonlyArray<DnD35TacticalOption>,
  currentTurn: number
): ReadonlyArray<StatModifier> {
  const ledger = dndData.tacticalStateLedger;
  if (!ledger || options.length === 0) return [];
  const mods: StatModifier[] = [];
  for (const opt of options) {
    const entry = ledger[opt.optionId];
    if (!entry || entry.stacks <= 0 || entry.expiresAtTurn <= currentTurn) continue;
    if (opt.grantedModifiers.length > 0) {
      for (const m of opt.grantedModifiers) {
        mods.push({
          targetStat: m.target,
          value: m.value * entry.stacks,
          bonusType: m.type,
          sourceId: `tactical_option:${opt.optionId}:${m.id}`,
          sourcePath: `feat:tactical/${opt.optionId}/${m.id}`,
          origin: 'ex',
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
    } else if (opt.payoffBonusPerStep !== 0) {
      mods.push({
        targetStat: 'damage',
        value: opt.payoffBonusPerStep * entry.stacks,
        bonusType: 'untyped',
        sourceId: `tactical_option:${opt.optionId}:payoff`,
        sourcePath: `feat:tactical/${opt.optionId}/payoff`,
        origin: 'ex'
      });
    }
  }
  return mods;
}

/**
 * Lifecycle hook executed at the end of a combat strike exchange to consume prior `on_attack` payoffs
 * and record new `on_charge` / `on_attack` / `on_hit` tactical setups cleanly.
 */
export function syncTacticalOptionLedgerForStrike(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly hit: boolean;
  readonly isChargeAttack: boolean;
  readonly selfTags: ReadonlyArray<string>;
  readonly sysContent: DnD35SystemContent | null;
}): GameState {
  const dndData = getDnD35EntityData(params.state, params.attackerId);
  const options = collectActorTacticalOptions(dndData, params.sysContent);
  if (options.length === 0) return params.state;

  const turn = params.state.globalTurn;
  let nextState = consumeTacticalOptionPayoff(params.state, params.attackerId, 'on_attack', options, turn, {
    onlyPriorTurns: true
  }).state;
  if (params.isChargeAttack) {
    nextState = consumeTacticalOptionPayoff(nextState, params.attackerId, 'on_charge', options, turn, {
      onlyPriorTurns: true
    }).state;
    nextState = recordTacticalOptionSetup(nextState, params.attackerId, 'on_charge', options, turn, params.defenderId);
  }
  nextState = recordTacticalOptionSetup(nextState, params.attackerId, 'on_attack', options, turn, params.defenderId);
  if (params.hit) {
    nextState = recordTacticalOptionSetup(nextState, params.attackerId, 'on_hit', options, turn, params.defenderId);
  }
  return nextState;
}
