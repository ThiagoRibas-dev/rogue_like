import { addComponent, getComponent } from '../core/ecs/ecs_core.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import { TacticalDoctrineComponentSchema } from '../types/campaign/vocabularies.ts';
import { ComponentType, type TacticalDoctrineComponent, type WeaponGripMode } from '../types/components.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { pruneStatusEffectsMissingRequiredStance } from './status-effect.system.ts';

/**
 * Descriptor for a mutually exclusive stance option in a Tier 1 Console Stance Group.
 */
export interface ConsoleStanceGroupOption {
  readonly groupId: string;
  readonly stanceId: string;
  readonly label: string;
  readonly grantsSelfTag?: string | undefined;
  readonly grantsSelfTags?: ReadonlyArray<string> | undefined;
  readonly isDefaultInGroup?: boolean | undefined;
  readonly tooltipText?: string | undefined;
}

/**
 * Toggles a stance within a mutually exclusive `groupId` on `TacticalDoctrineComponent`.
 * If `stanceId` is already active and `allowDeselect` is true, clears the group; otherwise sets
 * `activeStanceGroups[groupId] = stanceId` while deactivating any sibling stance in that group.
 *
 * @param doctrine Existing `TacticalDoctrineComponent` (or undefined).
 * @param groupId Mutually exclusive stance group identifier.
 * @param stanceId Selected stance option identifier.
 * @param allowDeselect Whether clicking an already-active stance clears the group selection.
 * @returns Updated `TacticalDoctrineComponent`.
 */
export function toggleConsoleStanceGroup(
  doctrine: TacticalDoctrineComponent | undefined,
  groupId: string,
  stanceId: string,
  allowDeselect = false
): TacticalDoctrineComponent {
  const currentGroups = doctrine?.activeStanceGroups ?? {};
  const isAlreadyActive = currentGroups[groupId] === stanceId;
  const nextGroups: Record<string, string> = { ...currentGroups };

  if (isAlreadyActive && allowDeselect) {
    delete nextGroups[groupId];
  } else {
    nextGroups[groupId] = stanceId;
  }

  return {
    type: ComponentType.TacticalDoctrine,
    ...(doctrine ?? {}),
    activeStanceGroups: nextGroups
  };
}

/**
 * Resolves the currently active stance ID for a given `groupId` from `TacticalDoctrineComponent`,
 * falling back to the option marked `isDefaultInGroup: true` (or the first option in `options` if
 * `fallbackToFirst` is true).
 *
 * @param doctrine Actor's `TacticalDoctrineComponent`.
 * @param groupId Stance group identifier.
 * @param options Available options in that stance group.
 * @param fallbackToFirst Whether to default to the first option when no explicit selection exists.
 * @returns Active stance ID or undefined.
 */
export function resolveActiveStanceInGroup(
  doctrine: TacticalDoctrineComponent | undefined,
  groupId: string,
  options: ReadonlyArray<ConsoleStanceGroupOption> = [],
  fallbackToFirst = false
): string | undefined {
  const explicit = doctrine?.activeStanceGroups?.[groupId];
  if (explicit !== undefined) {
    return explicit;
  }
  const defaultOpt = options.find((o) => o.groupId === groupId && o.isDefaultInGroup === true);
  if (defaultOpt) {
    return defaultOpt.stanceId;
  }
  if (fallbackToFirst) {
    return options.find((o) => o.groupId === groupId)?.stanceId;
  }
  return undefined;
}

/**
 * Projects canonical semantic self-tags (`stance:<groupId>:<stanceId>` plus any explicit `grantsSelfTag`
 * on the active option) from an actor's `TacticalDoctrineComponent` and available `ConsoleStanceGroupOption`s.
 *
 * @param doctrine Actor's `TacticalDoctrineComponent`.
 * @param availableOptions Optional list of available stance group options to resolve `grantsSelfTag` and defaults.
 * @returns Deduplicated array of projected stance semantic self-tags.
 */
export function projectConsoleStanceSelfTags(
  doctrine: TacticalDoctrineComponent | undefined,
  availableOptions: ReadonlyArray<ConsoleStanceGroupOption> = []
): ReadonlyArray<string> {
  const tags = new Set<string>();
  const explicitGroups = doctrine?.activeStanceGroups ?? {};

  for (const [groupId, stanceId] of Object.entries(explicitGroups)) {
    tags.add(`stance:${groupId}:${stanceId}`);
    const matchingOpt = availableOptions.find((o) => o.groupId === groupId && o.stanceId === stanceId);
    if (matchingOpt?.grantsSelfTag) {
      tags.add(matchingOpt.grantsSelfTag);
    }
    for (const extraTag of matchingOpt?.grantsSelfTags ?? []) {
      tags.add(extraTag);
    }
  }

  for (const opt of availableOptions) {
    if (explicitGroups[opt.groupId] === undefined && opt.isDefaultInGroup === true) {
      tags.add(`stance:${opt.groupId}:${opt.stanceId}`);
      if (opt.grantsSelfTag) {
        tags.add(opt.grantsSelfTag);
      }
      for (const extraTag of opt.grantsSelfTags ?? []) {
        tags.add(extraTag);
      }
    }
  }

  return Array.from(tags);
}

/**
 * Checks whether a triggered or retaliatory reaction (`triggerKey`) has remaining uses this round.
 *
 * @param doctrine Actor's `TacticalDoctrineComponent`.
 * @param triggerKey Unique identifier for the triggered reaction unit.
 * @param maxUsesPerRound Maximum allowed triggers per round.
 * @returns True if current uses this round are strictly less than `maxUsesPerRound`.
 */
export function canUseTriggeredReactionThisRound(
  doctrine: TacticalDoctrineComponent | undefined,
  triggerKey: string,
  maxUsesPerRound: number
): boolean {
  const used = doctrine?.triggeredUsesThisRound?.[triggerKey] ?? 0;
  return used < maxUsesPerRound;
}

/**
 * Increments the per-round usage counter for a triggered or retaliatory reaction (`triggerKey`).
 *
 * @param doctrine Actor's `TacticalDoctrineComponent`.
 * @param triggerKey Unique identifier for the triggered reaction unit.
 * @returns Updated `TacticalDoctrineComponent` with incremented usage count.
 */
export function incrementTriggeredReactionUse(
  doctrine: TacticalDoctrineComponent | undefined,
  triggerKey: string
): TacticalDoctrineComponent {
  const currentMap = doctrine?.triggeredUsesThisRound ?? {};
  const nextCount = (currentMap[triggerKey] ?? 0) + 1;
  return {
    type: ComponentType.TacticalDoctrine,
    ...(doctrine ?? {}),
    triggeredUsesThisRound: {
      ...currentMap,
      [triggerKey]: nextCount
    }
  };
}

/**
 * Updates or initializes an actor's `TacticalDoctrineComponent` immutably.
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @param updates Partial doctrine settings to merge.
 * @returns Updated GameState.
 */
export function updateActorTacticalDoctrine(
  state: GameState,
  entityId: EntityId,
  updates: Partial<Omit<TacticalDoctrineComponent, 'type'>>
): GameState {
  const current = (getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined) ?? {
    type: ComponentType.TacticalDoctrine,
    powerAttackAmount: 0,
    combatExpertiseAmount: 0,
    fightingDefensively: false,
    totalDefense: false,
    gripMode: 'one_handed' as WeaponGripMode
  };

  const nextComp: TacticalDoctrineComponent = {
    ...current,
    ...updates,
    type: ComponentType.TacticalDoctrine
  };

  return addComponent(state, entityId, nextComp);
}

/**
 * Resets all per-round triggered reaction counters on `TacticalDoctrineComponent` at the start of a new round.
 *
 * @param doctrine Actor's `TacticalDoctrineComponent`.
 * @returns Updated `TacticalDoctrineComponent` with cleared `triggeredUsesThisRound`.
 */
export function resetTriggeredReactionsForNewRound(
  doctrine: TacticalDoctrineComponent | undefined
): TacticalDoctrineComponent {
  return {
    type: ComponentType.TacticalDoctrine,
    ...(doctrine ?? {}),
    triggeredUsesThisRound: {}
  };
}

/**
 * Resolves declarative `ConsoleStanceGroupOption` descriptors for `groupId` from `campaign.stanceGroups`.
 *
 * @param campaign CampaignData declaring `stanceGroups`.
 * @param groupId Stance group identifier.
 * @returns Array of normalized `ConsoleStanceGroupOption` entries.
 */
export function resolveCampaignStanceGroupOptions(
  campaign: Readonly<CampaignData> | undefined,
  groupId: string
): ReadonlyArray<ConsoleStanceGroupOption> {
  const groupDef = campaign?.stanceGroups?.[groupId];
  if (!groupDef) return [];
  return groupDef.options.map((opt) => ({
    groupId,
    stanceId: opt.id,
    label: opt.label,
    ...(opt.grantsSelfTag !== undefined ? { grantsSelfTag: opt.grantsSelfTag } : {}),
    ...(opt.grantsSelfTags !== undefined ? { grantsSelfTags: opt.grantsSelfTags } : {}),
    ...(opt.isDefaultInGroup !== undefined ? { isDefaultInGroup: opt.isDefaultInGroup } : {}),
    ...(opt.tooltipText !== undefined ? { tooltipText: opt.tooltipText } : {})
  }));
}

/**
 * Projects all active/default stance self-tags for `entityId` across every `campaign.stanceGroups` entry.
 *
 * @param state Readonly GameState.
 * @param entityId Target actor EntityId.
 * @returns Array of projected semantic self-tags.
 */
export function projectActorStanceSelfTags(state: Readonly<GameState>, entityId: EntityId): ReadonlyArray<string> {
  const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const groups = state.campaign?.stanceGroups ?? {};
  const allOptions: ConsoleStanceGroupOption[] = [];
  for (const groupId of Object.keys(groups)) {
    allOptions.push(...resolveCampaignStanceGroupOptions(state.campaign, groupId));
  }
  return projectConsoleStanceSelfTags(doctrine, allOptions);
}

/**
 * Toggles a campaign-declared exclusive stance on `actorId`'s `TacticalDoctrineComponent`.
 * Rejects undeclared groups or stance IDs without mutating `state`.
 *
 * @param state Current immutable GameState.
 * @param actorId Actor toggling the stance.
 * @param groupId Declared stance group ID in `campaign.stanceGroups`.
 * @param stanceId Option ID within `groupId`.
 * @returns Updated GameState, or original `state` if the group or stance ID is undeclared.
 */
export function toggleActorCampaignStance(
  state: GameState,
  actorId: EntityId,
  groupId: string,
  stanceId: string
): GameState {
  const groupDef = state.campaign?.stanceGroups?.[groupId];
  if (!groupDef) return state;
  const optionExists = groupDef.options.some((opt) => opt.id === stanceId);
  if (!optionExists) return state;

  const current = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const updated = toggleConsoleStanceGroup(current, groupId, stanceId, groupDef.allowDeselect);
  const nextState = addComponent(state, actorId, updated);
  return pruneStatusEffectsMissingRequiredStance(nextState, actorId).state;
}

/** Validation outcome for persisted `TacticalDoctrineComponent` records. */
export interface TacticalDoctrineValidationResult {
  readonly valid: boolean;
  readonly errors: ReadonlyArray<string>;
}

/**
 * Validates a persisted `TacticalDoctrineComponent` against `TacticalDoctrineComponentSchema`
 * and optional `campaign.stanceGroups` or ruleset built-in stance groups at save-load or editor boundaries.
 *
 * @param raw Unknown component payload to validate.
 * @param campaign Optional CampaignData to verify active stance group IDs/options.
 * @param extraBuiltInStanceGroups Optional ruleset-native stance group options keyed by group ID.
 * @returns Validation result with structured error messages.
 */
export function validateTacticalDoctrineComponent(
  raw: unknown,
  campaign?: Readonly<CampaignData>,
  extraBuiltInStanceGroups?: Readonly<Record<string, ReadonlyArray<string>>>
): TacticalDoctrineValidationResult {
  const parsed = TacticalDoctrineComponentSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    };
  }

  const errors: string[] = [];
  const activeGroups = parsed.data.activeStanceGroups ?? {};
  const declaredGroups = campaign?.stanceGroups;
  if (declaredGroups || extraBuiltInStanceGroups) {
    for (const [groupId, stanceId] of Object.entries(activeGroups)) {
      const builtInOpts = extraBuiltInStanceGroups?.[groupId];
      if (builtInOpts) {
        if (!builtInOpts.includes(stanceId)) {
          errors.push(`activeStanceGroups.${groupId}: undeclared stance option '${stanceId}' in group '${groupId}'`);
        }
        continue;
      }
      if (!declaredGroups) continue;
      const groupDef = declaredGroups[groupId];
      if (!groupDef) {
        errors.push(`activeStanceGroups.${groupId}: undeclared stance group '${groupId}'`);
        continue;
      }
      if (!groupDef.options.some((opt) => opt.id === stanceId)) {
        errors.push(`activeStanceGroups.${groupId}: undeclared stance option '${stanceId}' in group '${groupId}'`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors
  };
}
