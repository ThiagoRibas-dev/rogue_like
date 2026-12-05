import { RelationshipAxisKey, ThoughtSlot } from '../../constants/personality.constants.ts';
import {
  DEFAULT_STRONG_HOOK_COOLDOWN_DAYS,
  DEFAULT_WEAK_HOOK_DURATION_DAYS,
  DEED_OPINION_DECAY_PER_DAY,
  DEED_OPINION_DURATION_TURNS,
  HOOK_BLACKMAIL_STRONG_FEAR_DELTA,
  HOOK_BLACKMAIL_STRONG_RESENTMENT_DELTA,
  HOOK_BLACKMAIL_WEAK_FEAR_DELTA,
  HOOK_BLACKMAIL_WEAK_RESENTMENT_DELTA,
  HOOK_FAVOR_STRONG_DEBT_DELTA,
  HOOK_FAVOR_WEAK_DEBT_DELTA,
  HOOK_STRONG_CONTEST_POWER_BONUS,
  HOOK_STRONG_SEVERITY_THRESHOLD,
  HOOK_STRONG_SOCIAL_DC_BONUS,
  HOOK_WEAK_CONTEST_POWER_BONUS,
  HOOK_WEAK_SOCIAL_DC_BONUS,
  MAX_STORED_HOOKS,
  MAX_STORED_SECRETS,
  OPINION_MOD_BLACKMAILED_ID,
  OPINION_MOD_BLACKMAILED_VALUE
} from '../../constants/social.constants.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { GameEventType } from '../../types/events.types.ts';
import type {
  EntityId,
  GameState,
  HookOrigin,
  HookRecord,
  HookStrength,
  SecretCategory,
  SecretRecord
} from '../../types/game-state.types.ts';
import { addTimedThought, resolveConfiguredThought } from '../psychology/thoughts.system.ts';
import { getTurnsPerDay } from '../world_clock.system.ts';
import { addOpinionModifier, adjustDirectedSocialAxis } from './social_graph.system.ts';

/** Maximum turn window within which duplicate unexposed secrets for the same subject/accomplice/category merge. */
const SECRET_DEDUPE_WINDOW_TURNS = 240;

/** Input payload for recording or updating a normalized `SecretRecord` in `GameState.socialSecrets`. */
export interface RecordSecretInput {
  readonly subjectEntityId: EntityId;
  readonly accompliceEntityId?: EntityId | undefined;
  readonly category: SecretCategory;
  readonly deedTags: ReadonlyArray<string>;
  readonly severity: number;
  readonly summary: string;
  readonly areaId?: string | undefined;
  readonly knowerEntityIds: ReadonlyArray<EntityId>;
  readonly rumorId?: string | undefined;
  readonly linkedAliasId?: string | undefined;
}

/** Input payload for granting or upgrading a weak/strong `HookRecord` in `GameState.socialHooks`. */
export interface GrantHookInput {
  readonly holderEntityId: EntityId;
  readonly targetEntityId: EntityId;
  readonly strength: HookStrength;
  readonly origin: HookOrigin;
  readonly sourceSecretId?: string | undefined;
  readonly label: string;
  readonly applyRelationalAxes?: boolean | undefined;
}

/**
 * Resolves the campaign-configurable weak hook expiry duration in turns (`rules.social.weakHookDurationDays`).
 */
export function resolveWeakHookDurationTurns(state: Readonly<GameState>): number {
  const days = state.campaign.rules.social?.weakHookDurationDays ?? DEFAULT_WEAK_HOOK_DURATION_DAYS;
  return Math.max(1, Math.round(days * getTurnsPerDay(state)));
}

/**
 * Resolves the campaign-configurable strong hook reuse cooldown in turns (`rules.social.strongHookCooldownDays`).
 */
export function resolveStrongHookCooldownTurns(state: Readonly<GameState>): number {
  const days = state.campaign.rules.social?.strongHookCooldownDays ?? DEFAULT_STRONG_HOOK_COOLDOWN_DAYS;
  return Math.max(0, Math.round(days * getTurnsPerDay(state)));
}

/**
 * Computes the blackmail hook strength (`'strong'` vs `'weak'`) for a given secret severity.
 */
export function resolveHookStrengthForSecret(severity: number): HookStrength {
  return severity >= HOOK_STRONG_SEVERITY_THRESHOLD ? 'strong' : 'weak';
}

/**
 * Returns the skill DC reduction and Classic contest power bonus granted when pressing `hook`.
 */
export function getHookSocialCheckBonuses(hook: Readonly<HookRecord>): {
  readonly dcReduction: number;
  readonly contestPowerBonus: number;
} {
  return hook.strength === 'strong'
    ? { dcReduction: HOOK_STRONG_SOCIAL_DC_BONUS, contestPowerBonus: HOOK_STRONG_CONTEST_POWER_BONUS }
    : { dcReduction: HOOK_WEAK_SOCIAL_DC_BONUS, contestPowerBonus: HOOK_WEAK_CONTEST_POWER_BONUS };
}

/**
 * Returns `true` when `hook` has not been consumed, has not expired, and is not currently on cooldown.
 */
export function isHookUsable(hook: Readonly<HookRecord>, currentTurn: number): boolean {
  if (hook.consumed) return false;
  if (hook.expiresAtTurn !== undefined && currentTurn >= hook.expiresAtTurn) return false;
  if (hook.cooldownUntilTurn !== undefined && currentTurn < hook.cooldownUntilTurn) return false;
  return true;
}

function buildDeterministicSecretId(
  existing: Readonly<Record<string, SecretRecord>>,
  category: SecretCategory,
  subjectId: EntityId,
  turn: number
): string {
  const base = `sec_${category}_${subjectId}_${turn}`;
  if (!existing[base]) return base;
  let seq = 2;
  while (existing[`${base}_${seq}`]) {
    seq += 1;
  }
  return `${base}_${seq}`;
}

function buildDeterministicHookId(
  existing: Readonly<Record<string, HookRecord>>,
  holderId: EntityId,
  targetId: EntityId,
  origin: HookOrigin,
  turn: number
): string {
  const base = `hook_${origin}_${holderId}_${targetId}_${turn}`;
  if (!existing[base]) return base;
  let seq = 2;
  while (existing[`${base}_${seq}`]) {
    seq += 1;
  }
  return `${base}_${seq}`;
}

/**
 * Records a new `SecretRecord` in `GameState.socialSecrets` or merges knowers/severity into an
 * existing unexposed matching secret within the deduplication window.
 */
export function recordSecret(
  state: GameState,
  input: Readonly<RecordSecretInput>
): { readonly state: GameState; readonly secret: SecretRecord; readonly newlyCreated: boolean } {
  const existingMap = state.socialSecrets ?? {};
  const currentTurn = state.globalTurn ?? 0;
  const clampedSeverity = Math.max(1, Math.min(100, Math.round(input.severity)));
  const uniqueKnowers = Array.from(new Set<EntityId>(input.knowerEntityIds));

  const match = Object.values(existingMap).find(
    (s) =>
      !s.exposed &&
      s.subjectEntityId === input.subjectEntityId &&
      s.accompliceEntityId === input.accompliceEntityId &&
      s.category === input.category &&
      currentTurn - s.createdTurn <= SECRET_DEDUPE_WINDOW_TURNS
  );

  if (match) {
    const mergedKnowers = Array.from(new Set<EntityId>([...match.knowerEntityIds, ...uniqueKnowers]));
    const mergedTags = Array.from(new Set<string>([...match.deedTags, ...input.deedTags]));
    const updated: SecretRecord = {
      ...match,
      severity: Math.max(match.severity, clampedSeverity),
      deedTags: mergedTags,
      knowerEntityIds: mergedKnowers,
      ...(input.rumorId !== undefined && match.rumorId === undefined ? { rumorId: input.rumorId } : {}),
      ...(input.linkedAliasId !== undefined && match.linkedAliasId === undefined
        ? { linkedAliasId: input.linkedAliasId }
        : {})
    };
    return {
      state: {
        ...state,
        socialSecrets: {
          ...existingMap,
          [updated.secretId]: updated
        }
      },
      secret: updated,
      newlyCreated: false
    };
  }

  const secretId = buildDeterministicSecretId(existingMap, input.category, input.subjectEntityId, currentTurn);
  const created: SecretRecord = {
    secretId,
    subjectEntityId: input.subjectEntityId,
    ...(input.accompliceEntityId !== undefined ? { accompliceEntityId: input.accompliceEntityId } : {}),
    category: input.category,
    deedTags: Array.from(new Set<string>(input.deedTags)),
    severity: clampedSeverity,
    summary: input.summary,
    createdTurn: currentTurn,
    areaId: input.areaId ?? state.currentAreaId,
    knowerEntityIds: uniqueKnowers,
    exposed: false,
    ...(input.rumorId !== undefined ? { rumorId: input.rumorId } : {}),
    ...(input.linkedAliasId !== undefined ? { linkedAliasId: input.linkedAliasId } : {})
  };

  return {
    state: {
      ...state,
      socialSecrets: {
        ...existingMap,
        [secretId]: created
      }
    },
    secret: created,
    newlyCreated: true
  };
}

/**
 * Adds `knowerId` to an existing secret's `knowerEntityIds` set if not already present.
 */
export function addSecretKnower(
  state: GameState,
  secretId: string,
  knowerId: EntityId
): { readonly state: GameState; readonly newlyLearned: boolean } {
  const existingMap = state.socialSecrets;
  const secret = existingMap?.[secretId];
  if (!existingMap || !secret) {
    return { state, newlyLearned: false };
  }
  if (secret.knowerEntityIds.includes(knowerId)) {
    return { state, newlyLearned: false };
  }
  const updated: SecretRecord = {
    ...secret,
    knowerEntityIds: [...secret.knowerEntityIds, knowerId]
  };
  return {
    state: {
      ...state,
      socialSecrets: {
        ...existingMap,
        [secretId]: updated
      }
    },
    newlyLearned: true
  };
}

/**
 * Returns a `SecretRecord` by ID if present in `GameState.socialSecrets`.
 */
export function getSecretById(state: Readonly<GameState>, secretId: string): SecretRecord | undefined {
  return state.socialSecrets?.[secretId];
}

/**
 * Returns all unexposed secrets about `subjectId` currently known by `knowerId` (excluding secrets owned by `knowerId`).
 */
export function getKnownUnexposedSecretsAbout(
  state: Readonly<GameState>,
  knowerId: EntityId,
  subjectId: EntityId
): ReadonlyArray<SecretRecord> {
  if (knowerId === subjectId || !state.socialSecrets) return [];
  return Object.values(state.socialSecrets)
    .filter((s) => !s.exposed && s.subjectEntityId === subjectId && s.knowerEntityIds.includes(knowerId))
    .sort((a, b) => b.severity - a.severity || b.createdTurn - a.createdTurn);
}

/**
 * Returns all secrets (hidden or exposed) where `actorId` is the subject, accomplice, or a knower.
 */
export function getAllSecretsInvolvingActor(
  state: Readonly<GameState>,
  actorId: EntityId
): ReadonlyArray<SecretRecord> {
  if (!state.socialSecrets) return [];
  return Object.values(state.socialSecrets).filter(
    (s) => s.subjectEntityId === actorId || s.accompliceEntityId === actorId || s.knowerEntityIds.includes(actorId)
  );
}

/**
 * Marks `secretId` as publicly exposed, invalidates any active `'blackmail'` hooks backed by it,
 * and emits `GameEventType.SecretExposed` onto `GameState.events`.
 */
export function markSecretExposed(
  state: GameState,
  secretId: string,
  exposerEntityId: EntityId
): { readonly state: GameState; readonly secret?: SecretRecord | undefined; readonly newlyExposed: boolean } {
  const existingSecrets = state.socialSecrets;
  const secret = existingSecrets?.[secretId];
  if (!existingSecrets || !secret || secret.exposed) {
    return { state, secret, newlyExposed: false };
  }

  const currentTurn = state.globalTurn ?? 0;
  const exposedSecret: SecretRecord = {
    ...secret,
    exposed: true,
    exposedAtTurn: currentTurn
  };

  let nextHooks = state.socialHooks;
  if (state.socialHooks) {
    let hooksChanged = false;
    const updatedHooks: Record<string, HookRecord> = { ...state.socialHooks };
    for (const [hookId, hook] of Object.entries(state.socialHooks)) {
      if (!hook.consumed && hook.sourceSecretId === secretId) {
        updatedHooks[hookId] = { ...hook, consumed: true };
        hooksChanged = true;
      }
    }
    if (hooksChanged) {
      nextHooks = updatedHooks;
    }
  }

  const nextState: GameState = {
    ...state,
    socialSecrets: {
      ...existingSecrets,
      [secretId]: exposedSecret
    },
    ...(nextHooks !== undefined ? { socialHooks: nextHooks } : {}),
    events: [
      ...state.events,
      {
        type: GameEventType.SecretExposed,
        secretId,
        subjectEntityId: secret.subjectEntityId,
        exposerEntityId,
        deedTags: secret.deedTags
      }
    ]
  };

  return { state: nextState, secret: exposedSecret, newlyExposed: true };
}

/**
 * Grants a weak or strong `HookRecord` from `holderEntityId` over `targetEntityId`, upgrading an
 * existing unconsumed matching hook if present and optionally projecting passive relational axis pressure
 * (`fear` + `resentment` for blackmail; `debt` for favor/oath/debt hooks).
 */
export function grantHook(
  state: GameState,
  input: Readonly<GrantHookInput>
): { readonly state: GameState; readonly hook: HookRecord; readonly upgraded: boolean } {
  const existingMap = state.socialHooks ?? {};
  const currentTurn = state.globalTurn ?? 0;
  const weakExpiresAtTurn = currentTurn + resolveWeakHookDurationTurns(state);

  const existingMatch = Object.values(existingMap).find(
    (h) =>
      !h.consumed &&
      h.holderEntityId === input.holderEntityId &&
      h.targetEntityId === input.targetEntityId &&
      ((input.sourceSecretId !== undefined && h.sourceSecretId === input.sourceSecretId) ||
        (input.sourceSecretId === undefined && h.origin === input.origin))
  );

  let hook: HookRecord;
  let upgraded = false;
  const wasExpired =
    existingMatch !== undefined &&
    existingMatch.expiresAtTurn !== undefined &&
    currentTurn >= existingMatch.expiresAtTurn;
  let nextHooks: Record<string, HookRecord>;

  if (existingMatch) {
    const nextStrength: HookStrength =
      existingMatch.strength === 'strong' || input.strength === 'strong' ? 'strong' : 'weak';
    upgraded = !wasExpired && existingMatch.strength !== 'strong' && nextStrength === 'strong';
    const { expiresAtTurn: _oldExp, ...restMatch } = existingMatch;
    hook = {
      ...restMatch,
      strength: nextStrength,
      label: input.label,
      ...(nextStrength === 'weak' ? { expiresAtTurn: weakExpiresAtTurn } : {})
    };
    nextHooks = { ...existingMap, [hook.hookId]: hook };
  } else {
    const hookId = buildDeterministicHookId(
      existingMap,
      input.holderEntityId,
      input.targetEntityId,
      input.origin,
      currentTurn
    );
    hook = {
      hookId,
      holderEntityId: input.holderEntityId,
      targetEntityId: input.targetEntityId,
      strength: input.strength,
      origin: input.origin,
      ...(input.sourceSecretId !== undefined ? { sourceSecretId: input.sourceSecretId } : {}),
      label: input.label,
      acquiredTurn: currentTurn,
      ...(input.strength === 'weak' ? { expiresAtTurn: weakExpiresAtTurn } : {}),
      consumed: false
    };
    nextHooks = { ...existingMap, [hookId]: hook };
  }

  let nextState: GameState = {
    ...state,
    socialHooks: nextHooks,
    events: [
      ...state.events,
      {
        type: GameEventType.HookAcquired,
        hookId: hook.hookId,
        holderEntityId: hook.holderEntityId,
        targetEntityId: hook.targetEntityId,
        strength: hook.strength,
        origin: hook.origin
      }
    ]
  };

  const shouldApplyFreshAxes = !existingMatch || wasExpired;
  if (
    input.applyRelationalAxes !== false &&
    input.holderEntityId !== input.targetEntityId &&
    (shouldApplyFreshAxes || upgraded)
  ) {
    if (input.origin === 'blackmail') {
      const fearDelta = shouldApplyFreshAxes
        ? hook.strength === 'strong'
          ? HOOK_BLACKMAIL_STRONG_FEAR_DELTA
          : HOOK_BLACKMAIL_WEAK_FEAR_DELTA
        : HOOK_BLACKMAIL_STRONG_FEAR_DELTA - HOOK_BLACKMAIL_WEAK_FEAR_DELTA;
      const resentmentDelta = shouldApplyFreshAxes
        ? hook.strength === 'strong'
          ? HOOK_BLACKMAIL_STRONG_RESENTMENT_DELTA
          : HOOK_BLACKMAIL_WEAK_RESENTMENT_DELTA
        : HOOK_BLACKMAIL_STRONG_RESENTMENT_DELTA - HOOK_BLACKMAIL_WEAK_RESENTMENT_DELTA;
      if (fearDelta !== 0) {
        nextState = adjustDirectedSocialAxis(
          nextState,
          input.targetEntityId,
          input.holderEntityId,
          RelationshipAxisKey.Fear,
          fearDelta
        );
      }
      if (resentmentDelta !== 0) {
        nextState = adjustDirectedSocialAxis(
          nextState,
          input.targetEntityId,
          input.holderEntityId,
          RelationshipAxisKey.Resentment,
          resentmentDelta
        );
      }
      if (shouldApplyFreshAxes) {
        nextState = addOpinionModifier(nextState, input.targetEntityId, input.holderEntityId, {
          modifierId: OPINION_MOD_BLACKMAILED_ID,
          label: 'Blackmailed over a secret',
          value: OPINION_MOD_BLACKMAILED_VALUE,
          durationTurns: DEED_OPINION_DURATION_TURNS,
          decayPerDay: DEED_OPINION_DECAY_PER_DAY,
          maxStacks: 2,
          sourceTags: ['blackmail']
        });
        const holderName = resolveEntityDisplayName(nextState, input.holderEntityId, 'Someone');
        nextState = addTimedThought(
          nextState,
          input.targetEntityId,
          resolveConfiguredThought(nextState.campaign, ThoughtSlot.Blackmailed, `Blackmailed by ${holderName}`, {
            relatedEntityId: input.holderEntityId
          })
        );
      }
    } else {
      const debtDelta = shouldApplyFreshAxes
        ? hook.strength === 'strong'
          ? HOOK_FAVOR_STRONG_DEBT_DELTA
          : HOOK_FAVOR_WEAK_DEBT_DELTA
        : HOOK_FAVOR_STRONG_DEBT_DELTA - HOOK_FAVOR_WEAK_DEBT_DELTA;
      if (debtDelta !== 0) {
        nextState = adjustDirectedSocialAxis(
          nextState,
          input.targetEntityId,
          input.holderEntityId,
          RelationshipAxisKey.Debt,
          debtDelta
        );
      }
    }
  }

  return { state: nextState, hook, upgraded };
}

/**
 * Returns all currently usable (unconsumed, unexpired, off-cooldown) hooks held by `holderId` over `targetId`,
 * sorted strongest-first.
 */
export function getUsableHooksBetween(
  state: Readonly<GameState>,
  holderId: EntityId,
  targetId: EntityId
): ReadonlyArray<HookRecord> {
  if (!state.socialHooks || holderId === targetId) return [];
  const currentTurn = state.globalTurn ?? 0;
  return Object.values(state.socialHooks)
    .filter((h) => h.holderEntityId === holderId && h.targetEntityId === targetId && isHookUsable(h, currentTurn))
    .sort((a, b) => {
      if (a.strength !== b.strength) return a.strength === 'strong' ? -1 : 1;
      return b.acquiredTurn - a.acquiredTurn;
    });
}

/**
 * Returns the strongest currently usable hook held by `holderId` over `targetId`, or `undefined`.
 */
export function getStrongestUsableHook(
  state: Readonly<GameState>,
  holderId: EntityId,
  targetId: EntityId
): HookRecord | undefined {
  return getUsableHooksBetween(state, holderId, targetId)[0];
}

/**
 * Consumes or places on cooldown `hookId` (weak hooks are marked `consumed: true`; strong hooks
 * enter configurable `strongHookCooldownDays` cooldown while remaining reusable).
 */
export function consumeHook(
  state: GameState,
  hookId: string
): { readonly state: GameState; readonly consumed: boolean; readonly hook?: HookRecord | undefined } {
  const existingMap = state.socialHooks;
  const hook = existingMap?.[hookId];
  const currentTurn = state.globalTurn ?? 0;
  if (!existingMap || !hook || !isHookUsable(hook, currentTurn)) {
    return { state, consumed: false, hook };
  }

  const updated: HookRecord =
    hook.strength === 'strong'
      ? {
          ...hook,
          cooldownUntilTurn: currentTurn + resolveStrongHookCooldownTurns(state)
        }
      : {
          ...hook,
          consumed: true
        };

  return {
    state: {
      ...state,
      socialHooks: {
        ...existingMap,
        [hookId]: updated
      }
    },
    consumed: true,
    hook: updated
  };
}

/**
 * Collects all `EntityId`s referenced by `socialSecrets` and `socialHooks` for `computeSafeNextEntityId`
 * in `src/core/save.ts` so preserved IDs are never recycled onto newly spawned entities.
 */
export function collectSecretsAndHooksEntityIds(
  socialSecrets: Readonly<Record<string, SecretRecord>> | undefined,
  socialHooks: Readonly<Record<string, HookRecord>> | undefined,
  pushRef: (id: EntityId | undefined) => void
): void {
  if (socialSecrets) {
    for (const secret of Object.values(socialSecrets)) {
      pushRef(secret.subjectEntityId);
      pushRef(secret.accompliceEntityId);
      for (const knowerId of secret.knowerEntityIds) {
        pushRef(knowerId);
      }
    }
  }
  if (socialHooks) {
    for (const hook of Object.values(socialHooks)) {
      pushRef(hook.holderEntityId);
      pushRef(hook.targetEntityId);
    }
  }
}

/**
 * Prunes expired/consumed hooks, unreachable entity references (preserving archived deceased IDs),
 * and caps stored secrets/hooks during save serialization (`§N.3 #1` 5 MB save budget).
 */
export function pruneSecretsAndHooksOnSave(state: GameState, reachableEntityIds: ReadonlySet<EntityId>): GameState {
  const currentTurn = state.globalTurn ?? 0;
  const archivedDeceasedIds = new Set<EntityId>(Object.values(state.deceasedActors ?? {}).map((rec) => rec.entityId));
  const isKnownEntity = (id: EntityId): boolean => reachableEntityIds.has(id) || archivedDeceasedIds.has(id);

  let changed = false;
  let nextSecrets: Record<string, SecretRecord> | undefined = state.socialSecrets
    ? { ...state.socialSecrets }
    : undefined;

  if (state.socialSecrets) {
    const keptSecrets: SecretRecord[] = [];
    for (const secret of Object.values(state.socialSecrets)) {
      if (!isKnownEntity(secret.subjectEntityId)) {
        changed = true;
        continue;
      }
      const keptKnowers = secret.knowerEntityIds.filter((id) => isKnownEntity(id));
      if (keptKnowers.length !== secret.knowerEntityIds.length) {
        changed = true;
      }
      const nextAccomplice =
        secret.accompliceEntityId !== undefined && isKnownEntity(secret.accompliceEntityId)
          ? secret.accompliceEntityId
          : undefined;
      if (nextAccomplice !== secret.accompliceEntityId) {
        changed = true;
      }
      const { accompliceEntityId: _oldAcc, ...restSecret } = secret;
      keptSecrets.push({
        ...restSecret,
        ...(nextAccomplice !== undefined ? { accompliceEntityId: nextAccomplice } : {}),
        knowerEntityIds: keptKnowers
      });
    }

    if (keptSecrets.length > MAX_STORED_SECRETS) {
      changed = true;
      keptSecrets.sort((a, b) => {
        if (a.exposed !== b.exposed) return a.exposed ? 1 : -1;
        return b.severity - a.severity || b.createdTurn - a.createdTurn;
      });
      keptSecrets.length = MAX_STORED_SECRETS;
    }

    if (changed) {
      nextSecrets = {};
      for (const s of keptSecrets) {
        nextSecrets[s.secretId] = s;
      }
    }
  }

  let hooksChanged = false;
  let nextHooks: Record<string, HookRecord> | undefined = state.socialHooks ? { ...state.socialHooks } : undefined;
  if (state.socialHooks) {
    const keptHooks: HookRecord[] = [];
    for (const hook of Object.values(state.socialHooks)) {
      const expired = hook.expiresAtTurn !== undefined && currentTurn >= hook.expiresAtTurn;
      if (hook.consumed || expired || !isKnownEntity(hook.holderEntityId) || !isKnownEntity(hook.targetEntityId)) {
        hooksChanged = true;
        continue;
      }
      keptHooks.push(hook);
    }

    if (keptHooks.length > MAX_STORED_HOOKS) {
      hooksChanged = true;
      keptHooks.sort((a, b) => {
        if (a.strength !== b.strength) return a.strength === 'strong' ? -1 : 1;
        return b.acquiredTurn - a.acquiredTurn;
      });
      keptHooks.length = MAX_STORED_HOOKS;
    }

    if (hooksChanged) {
      nextHooks = {};
      for (const h of keptHooks) {
        nextHooks[h.hookId] = h;
      }
    }
  }

  if (!changed && !hooksChanged) return state;

  const { socialSecrets: _prevSec, socialHooks: _prevHook, ...restState } = state;
  return {
    ...restState,
    ...(nextSecrets && Object.keys(nextSecrets).length > 0 ? { socialSecrets: nextSecrets } : {}),
    ...(nextHooks && Object.keys(nextHooks).length > 0 ? { socialHooks: nextHooks } : {})
  };
}
