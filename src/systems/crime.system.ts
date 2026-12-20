import { RelationshipAxisKey } from '../constants/personality.constants.ts';
import {
  BRIBE_CRITICAL_RESENTMENT_DELTA,
  BRIBE_HONESTY_PENALTY_FACTOR,
  BRIBE_RESENTMENT_DELTA,
  DEFAULT_BOUNTY_CAP_UNITS,
  DEFAULT_BRIBE_BASE_DC,
  DEFAULT_BRIBE_CRITICAL_FAILURE_MARGIN,
  DEFAULT_BRIBE_MULTIPLIER,
  DEFAULT_JAIL_TURNS_PER_FINE_UNIT,
  DEFAULT_MIN_JAIL_TURNS,
  OPINION_MOD_BRIBE_ATTEMPT_ID,
  OPINION_MOD_BRIBE_ATTEMPT_LABEL,
  OPINION_MOD_BRIBE_BASE_PENALTY,
  OPINION_MOD_BRIBE_CRITICAL_PENALTY,
  OPINION_MOD_BRIBE_DECAY_PER_DAY,
  OPINION_MOD_BRIBE_DURATION_TURNS,
  WANTED_TIER_MARKED_FOR_CAPTURE_THRESHOLD,
  WANTED_TIER_NOTORIOUS_THRESHOLD,
  WANTED_TIER_PETTY_THRESHOLD,
  WANTED_TIER_WANTED_THRESHOLD
} from '../constants/reputation.constants.ts';
import { CONSOLE_CONCEALMENT_TAG, CONSOLE_INSPECTION_SENSE_TAG } from '../constants/protocol_keys.constants.ts';
import { DEED_TAG } from '../constants/social.constants.ts';
import { addComponent, getComponent, removeEntity } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { rng } from '../core/rng.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import type { ItemDefinition } from '../types/campaign.types.ts';
import type { LawProfileDefinition } from '../types/campaign/social.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FactionComponent,
  type IdentityMaskComponent,
  type InventoryComponent,
  type ItemComponent,
  type LaborProfileComponent,
  type MemoryComponent,
  type PropertyOverlayComponent,
  type StatusEffectsComponent,
  type TagsComponent,
  type TemplateComponent
} from '../types/components.types.ts';
import type { BountyOffenseEntry, BountyRecord, EntityId, GameState, WantedTier } from '../types/game-state.types.ts';
import { provokeActorHostility } from '../utils/faction.ts';
import {
  addEntityCurrency,
  formatCurrency,
  getEntityCurrencyBalance,
  resolveCurrencyConfig
} from './currency.system.ts';
import { processUnequipItemIntent } from './inventory/equipment_slots.ts';
import { addMessage, MessageLogCategory } from './message.system.ts';
import { evaluateDeedReactionRules, projectDeedTargetTags } from './social/deed_reaction.ts';
import { resolveEffectiveActorAttitude } from './social/opinion_calculator.ts';
import { addOpinionModifier, adjustDirectedSocialAxis } from './social/social_graph.system.ts';
import { advanceWorldTimeBulk } from './world_time_skip.ts';

const STOLEN_ITEM_TAG = 'stolen';
const GUARD_ROLE_TAG_SET: ReadonlySet<string> = new Set([
  'role:guard',
  'guard',
  'watch',
  'militia',
  'constable',
  'law'
]);
const GUARD_OCCUPATION_ID_SET: ReadonlySet<string> = new Set(['guard', 'watch', 'constable', 'militia']);
const D20_SIDES = 20;
const HONESTY_DC_DIVISOR = 10;
const MIN_HONESTY_DC_ADJUST = -5;
const MAX_HONESTY_DC_ADJUST = 5;
const BRIBE_MAX_OPINION_STACKS = 2;
const MAX_CLEARED_BOUNTY_HISTORY = 50;

/** Input payload passed when filing or stacking a witnessed criminal offense onto a jurisdictional warrant. */
export interface RecordCrimeBountyInput {
  readonly jurisdictionId?: string | undefined;
  readonly factionId?: string | undefined;
  readonly areaId?: string | undefined;
  readonly offenderEntityId?: EntityId | undefined;
  readonly aliasId?: string | undefined;
  readonly aliasDisplayName?: string | undefined;
  readonly deedTags: ReadonlyArray<string>;
  readonly targetTags?: ReadonlyArray<string> | undefined;
}

/** Result returned by `recordCrimeBounty`. */
export interface RecordCrimeBountyResult {
  readonly state: GameState;
  readonly recorded: boolean;
  readonly bounty?: BountyRecord | undefined;
  readonly infamyGain: number;
}

/** Settlement mode supported by Guards confronting a wanted actor. */
export type GuardBountySettlementMode = 'pay_fine' | 'bribe' | 'serve_jail';

/** Structured result returned by `resolveGuardBountySettlement`. */
export interface GuardBountySettlementResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly mode: GuardBountySettlementMode;
  readonly finePaid?: number | undefined;
  readonly jailTurnsServed?: number | undefined;
  readonly confiscatedCount?: number | undefined;
  readonly turnedHostile?: boolean | undefined;
  readonly reason?: string | undefined;
}

function assertNeverMode(mode: never): never {
  throw new Error(`Unhandled guard bounty settlement mode: ${String(mode)}`);
}

/**
 * Computes canonical `GameState.bounties` record key (`jurisdictionId::identityKey`).
 */
export function computeBountyRecordKey(jurisdictionId: string, identityKey: string): string {
  return `${jurisdictionId}::${identityKey}`;
}

/**
 * Classifies total active jurisdictional fine units into a qualitative Wanted tier.
 */
export function classifyActorWantedTier(totalFineUnits: number): WantedTier {
  if (totalFineUnits >= WANTED_TIER_MARKED_FOR_CAPTURE_THRESHOLD) return 'marked_for_capture';
  if (totalFineUnits >= WANTED_TIER_NOTORIOUS_THRESHOLD) return 'notorious';
  if (totalFineUnits >= WANTED_TIER_WANTED_THRESHOLD) return 'wanted';
  if (totalFineUnits >= WANTED_TIER_PETTY_THRESHOLD) return 'petty';
  return 'none';
}

/**
 * Resolves the authoritative `LawProfileDefinition` governing `factionId` and/or `areaId`.
 */
export function resolveJurisdictionLawProfile(
  state: Readonly<GameState>,
  factionId?: string,
  areaId?: string
): LawProfileDefinition | undefined {
  const profiles = Object.values(state.campaign.lawProfiles);
  if (profiles.length === 0) return undefined;

  const targetArea = areaId ?? state.currentAreaId;
  if (factionId) {
    const areaSpecific = profiles.find(
      (lp) => lp.factionId === factionId && lp.areaIds.length > 0 && lp.areaIds.includes(targetArea)
    );
    if (areaSpecific) return areaSpecific;

    const factionWide = profiles.find((lp) => lp.factionId === factionId && lp.areaIds.length === 0);
    if (factionWide) return factionWide;

    const anyForFaction = profiles.find((lp) => lp.factionId === factionId);
    if (anyForFaction) return anyForFaction;
  }

  return profiles.find((lp) => lp.areaIds.includes(targetArea));
}

/**
 * Checks whether an entity acts as a jurisdictional Guard (via matching `LawProfileDefinition.guardTagsAny`,
 * standard guard/watch role tags on entity/template, or guard/watch/constable `LaborProfileComponent.occupationId`).
 */
export function isActorGuard(state: Readonly<GameState>, entityId: EntityId): boolean {
  const instanceTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const templateTags = templateComp ? (state.campaign.entities[templateComp.templateId]?.tags ?? []) : [];
  const combinedTags = new Set<string>([...instanceTags, ...templateTags]);

  const factionId = (getComponent(state, entityId, ComponentType.Faction) as FactionComponent | undefined)?.factionId;
  const lawProfile = resolveJurisdictionLawProfile(state, factionId, state.currentAreaId);
  if (lawProfile && lawProfile.guardTagsAny.some((tag) => combinedTags.has(tag))) {
    return true;
  }

  for (const tag of combinedTags) {
    if (GUARD_ROLE_TAG_SET.has(tag)) return true;
  }

  const labor = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  return Boolean(labor?.occupationId && GUARD_OCCUPATION_ID_SET.has(labor.occupationId));
}

/**
 * Files or merges criminal offenses matching `LawProfileDefinition.offenses` into `GameState.bounties`.
 * When `aliasId` is supplied, the warrant is isolated strictly under the alias identity (`offenderEntityId` omitted)
 * until the disguise is blown or exposed.
 */
export function recordCrimeBounty(state: GameState, input: RecordCrimeBountyInput): RecordCrimeBountyResult {
  const areaId = input.areaId ?? state.currentAreaId;
  const lawProfile = input.jurisdictionId
    ? state.campaign.lawProfiles[input.jurisdictionId]
    : resolveJurisdictionLawProfile(state, input.factionId, areaId);
  if (!lawProfile || lawProfile.offenses.length === 0) {
    return { state, recorded: false, infamyGain: 0 };
  }

  const deedSet = new Set(input.deedTags);
  const targetSet = new Set(input.targetTags ?? []);
  const matchedOffenses = lawProfile.offenses.filter(
    (rule) => rule.deedTagsAny.some((tag) => deedSet.has(tag)) && !rule.targetTagsNone.some((tag) => targetSet.has(tag))
  );
  if (matchedOffenses.length === 0) {
    return { state, recorded: false, infamyGain: 0 };
  }

  const hasAlias = Boolean(input.aliasId);
  if (!hasAlias && input.offenderEntityId === undefined) {
    return { state, recorded: false, infamyGain: 0 };
  }

  const identityKey = hasAlias ? input.aliasId! : String(input.offenderEntityId!);
  const bountyId = computeBountyRecordKey(lawProfile.id, identityKey);
  const existingMap = state.bounties ?? {};
  const existing = existingMap[bountyId];
  const baseActive = existing?.status === 'active' ? existing : undefined;
  const turn = state.globalTurn ?? 0;

  let addedFine = 0;
  let infamyGain = 0;
  let arrestable = baseActive?.arrestable ?? false;
  let confiscateStolen = baseActive?.confiscateStolen ?? false;
  let allowFineSettlement = baseActive?.allowFineSettlement ?? true;
  let allowBribe = baseActive?.allowBribe ?? true;
  const addedEntries: BountyOffenseEntry[] = [];

  for (const rule of matchedOffenses) {
    addedFine += rule.baseFineUnits;
    infamyGain += rule.infamyDelta;
    arrestable = arrestable || rule.arrestable;
    confiscateStolen = confiscateStolen || rule.confiscateStolen;
    allowFineSettlement = allowFineSettlement && rule.allowFineSettlement;
    allowBribe = allowBribe && rule.allowBribe;
    addedEntries.push({
      offenseId: rule.id,
      label: rule.label,
      deedTags: [...input.deedTags],
      fineUnits: rule.baseFineUnits,
      recordedTurn: turn,
      areaId
    });
  }

  const nextTotalFine = Math.min(DEFAULT_BOUNTY_CAP_UNITS, (baseActive?.totalFineUnits ?? 0) + addedFine);

  const nextBounty: BountyRecord = {
    bountyId,
    jurisdictionId: lawProfile.id,
    factionId: lawProfile.factionId,
    ...(!hasAlias && input.offenderEntityId !== undefined ? { offenderEntityId: input.offenderEntityId } : {}),
    ...(hasAlias ? { aliasId: input.aliasId } : {}),
    ...(input.aliasDisplayName !== undefined
      ? { aliasDisplayName: input.aliasDisplayName }
      : baseActive?.aliasDisplayName !== undefined
        ? { aliasDisplayName: baseActive.aliasDisplayName }
        : {}),
    totalFineUnits: nextTotalFine,
    arrestable,
    confiscateStolen,
    allowFineSettlement,
    allowBribe,
    offenses: [...(baseActive?.offenses ?? []), ...addedEntries],
    lastUpdatedTurn: turn,
    status: 'active'
  };

  return {
    state: {
      ...state,
      bounties: {
        ...existingMap,
        [bountyId]: nextBounty
      }
    },
    recorded: true,
    bounty: nextBounty,
    infamyGain
  };
}

/**
 * Merges any active alias `BountyRecord`s created under `aliasId` onto `trueEntityId`
 * when a disguise blows or a secret is exposed (`expose_secret`).
 */
export function linkAliasBountiesToTrueActor(state: GameState, aliasId: string, trueEntityId: EntityId): GameState {
  const existingMap = state.bounties;
  if (!existingMap || !aliasId) return state;

  const aliasEntries = Object.entries(existingMap).filter(
    ([, record]) => record.status === 'active' && record.aliasId === aliasId && record.offenderEntityId === undefined
  );
  if (aliasEntries.length === 0) return state;

  const nextBounties: Record<string, BountyRecord> = { ...existingMap };
  const turn = state.globalTurn ?? 0;

  for (const [oldKey, aliasRecord] of aliasEntries) {
    delete nextBounties[oldKey];
    const targetKey = computeBountyRecordKey(aliasRecord.jurisdictionId, String(trueEntityId));
    const existingTarget = nextBounties[targetKey];

    if (existingTarget && existingTarget.status === 'active') {
      nextBounties[targetKey] = {
        ...existingTarget,
        offenderEntityId: trueEntityId,
        totalFineUnits: Math.min(DEFAULT_BOUNTY_CAP_UNITS, existingTarget.totalFineUnits + aliasRecord.totalFineUnits),
        arrestable: existingTarget.arrestable || aliasRecord.arrestable,
        confiscateStolen: existingTarget.confiscateStolen || aliasRecord.confiscateStolen,
        allowFineSettlement: existingTarget.allowFineSettlement && aliasRecord.allowFineSettlement,
        allowBribe: existingTarget.allowBribe && aliasRecord.allowBribe,
        offenses: [...existingTarget.offenses, ...aliasRecord.offenses],
        lastUpdatedTurn: Math.max(existingTarget.lastUpdatedTurn, aliasRecord.lastUpdatedTurn, turn)
      };
    } else {
      nextBounties[targetKey] = {
        ...aliasRecord,
        bountyId: targetKey,
        offenderEntityId: trueEntityId,
        lastUpdatedTurn: Math.max(aliasRecord.lastUpdatedTurn, turn)
      };
    }
  }

  return {
    ...state,
    bounties: nextBounties
  };
}

/**
 * Returns active warrants belonging to `actorId` (including warrants filed under an active unblown mask alias).
 */
export function getActiveBountiesForActor(state: Readonly<GameState>, actorId: EntityId): ReadonlyArray<BountyRecord> {
  const bounties = state.bounties;
  if (!bounties) return [];

  const mask = getComponent(state, actorId, ComponentType.IdentityMask) as IdentityMaskComponent | undefined;
  const activeAliasId = mask && mask.suspicion < mask.maxSuspicion ? mask.aliasId : undefined;

  return Object.values(bounties).filter((record) => {
    if (record.status !== 'active') return false;
    if (record.offenderEntityId === actorId) return true;
    return activeAliasId !== undefined && record.offenderEntityId === undefined && record.aliasId === activeAliasId;
  });
}

/**
 * Returns active warrants visible to `guardId` in the guard's jurisdiction:
 * - While `actorId` wears an unblown disguise mask, guards only see warrants accrued under `mask.aliasId`.
 * - Otherwise guards see all active warrants under `actorId` in their jurisdiction.
 */
export function getEffectiveActorBountiesForGuard(
  state: Readonly<GameState>,
  actorId: EntityId,
  guardId: EntityId
): ReadonlyArray<BountyRecord> {
  const bounties = state.bounties;
  if (!bounties) return [];

  const guardFaction = (getComponent(state, guardId, ComponentType.Faction) as FactionComponent | undefined)?.factionId;
  const matchingProfiles = Object.values(state.campaign.lawProfiles).filter((lp) => {
    if (guardFaction && lp.factionId !== guardFaction) return false;
    return lp.areaIds.length === 0 || lp.areaIds.includes(state.currentAreaId);
  });
  const matchingJurisdictionIds = new Set(matchingProfiles.map((lp) => lp.id));

  const mask = getComponent(state, actorId, ComponentType.IdentityMask) as IdentityMaskComponent | undefined;
  const isUnblownMasked = mask !== undefined && mask.suspicion < mask.maxSuspicion;

  return Object.values(bounties).filter((record) => {
    if (record.status !== 'active') return false;
    if (matchingJurisdictionIds.size > 0 && !matchingJurisdictionIds.has(record.jurisdictionId)) {
      if (!guardFaction || record.factionId !== guardFaction) return false;
    } else if (matchingJurisdictionIds.size === 0 && guardFaction && record.factionId !== guardFaction) {
      return false;
    }

    if (isUnblownMasked) {
      return mask.aliasId !== undefined && record.offenderEntityId === undefined && record.aliasId === mask.aliasId;
    }
    return record.offenderEntityId === actorId;
  });
}

/**
 * Summarizes an actor's highest active `WantedTier` and total active bounty fines across jurisdictions.
 */
export function computeActorWantedSummary(
  state: Readonly<GameState>,
  actorId: EntityId
): { readonly wantedTier: WantedTier; readonly maxFineUnits: number; readonly totalActiveFineUnits: number } {
  const active = getActiveBountiesForActor(state, actorId);
  let maxFineUnits = 0;
  let totalActiveFineUnits = 0;
  for (const record of active) {
    totalActiveFineUnits += record.totalFineUnits;
    if (record.totalFineUnits > maxFineUnits) {
      maxFineUnits = record.totalFineUnits;
    }
  }
  return {
    wantedTier: classifyActorWantedTier(maxFineUnits),
    maxFineUnits,
    totalActiveFineUnits
  };
}

/**
 * Collects effective semantic tags for an item entity by unioning template tags, instance
 * `TagsComponent.tags`, `ItemComponent.itemOverlays[].grantedTags`, and `PropertyOverlayComponent.grantedTags`,
 * then removing any tags suppressed by `PropertyOverlayComponent.suppressedTags`.
 */
export function collectEffectiveItemTags(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  itemDef?: Pick<ItemDefinition, 'tags'>
): ReadonlySet<string> {
  const tags = new Set<string>();
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const resolvedDef = itemDef ?? (itemComp ? state.campaign.items[itemComp.itemId] : undefined);
  for (const tag of resolvedDef?.tags ?? []) {
    tags.add(tag);
  }
  const itemTags = getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
  for (const tag of itemTags?.tags ?? []) {
    tags.add(tag);
  }
  for (const overlay of itemComp?.itemOverlays ?? []) {
    for (const tag of overlay.grantedTags ?? []) {
      tags.add(tag);
    }
  }
  const propOverlay = getComponent(state, itemEntityId, ComponentType.PropertyOverlay) as
    PropertyOverlayComponent | undefined;
  for (const tag of propOverlay?.grantedTags ?? []) {
    tags.add(tag);
  }
  for (const tag of propOverlay?.suppressedTags ?? []) {
    tags.delete(tag);
  }
  return tags;
}

function collectInspectorSenseTags(
  state: Readonly<GameState>,
  inspectorEntityId: EntityId | undefined
): ReadonlySet<string> {
  const senses = new Set<string>();
  if (inspectorEntityId === undefined) return senses;

  const instanceTags = getComponent(state, inspectorEntityId, ComponentType.Tags) as TagsComponent | undefined;
  for (const tag of instanceTags?.tags ?? []) {
    senses.add(tag);
  }
  const templateComp = getComponent(state, inspectorEntityId, ComponentType.Template) as TemplateComponent | undefined;
  if (templateComp) {
    for (const tag of state.campaign.entities[templateComp.templateId]?.tags ?? []) {
      senses.add(tag);
    }
  }
  const statusComp = getComponent(state, inspectorEntityId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  for (const eff of statusComp?.activeEffects ?? []) {
    for (const tag of eff.grantedTags ?? []) {
      senses.add(tag);
    }
  }
  const propOverlay = getComponent(state, inspectorEntityId, ComponentType.PropertyOverlay) as
    PropertyOverlayComponent | undefined;
  for (const tag of propOverlay?.grantedTags ?? []) {
    senses.add(tag);
  }
  const ruleset = getActiveRuleset(state as GameState);
  const effectiveTags = ruleset?.resolveActorEffectiveTags?.(state, inspectorEntityId) ?? [];
  for (const tag of effectiveTags) {
    senses.add(tag);
  }
  const projectedTags = ruleset?.projectActorSemanticTags?.(state, inspectorEntityId) ?? [];
  for (const tag of projectedTags) {
    senses.add(tag);
  }
  return senses;
}

/**
 * Checks whether an item carrying `effectiveTags` is concealed from `inspectorEntityId`
 * during `'inspect'` (customs pat-down) or `'confiscate'` (fine/jail seizure).
 * Visual invisibility blocks inspection unless the inspector has `senses:see_invisibility` or `senses:true_seeing`,
 * while physical/extradimensional wards block unless pierced by `senses:detect_magic` or `senses:true_seeing`.
 * `concealed:absolute` blocks both inspection and confiscation unconditionally.
 */
export function isItemConcealedFromInspector(
  state: Readonly<GameState>,
  effectiveTags: ReadonlySet<string>,
  inspectorEntityId: EntityId | undefined,
  mode: 'inspect' | 'confiscate'
): boolean {
  if (effectiveTags.has(CONSOLE_CONCEALMENT_TAG.Absolute)) {
    return true;
  }
  const senses = collectInspectorSenseTags(state, inspectorEntityId);
  if (senses.has(CONSOLE_INSPECTION_SENSE_TAG.TrueSeeing)) {
    return false;
  }

  if (effectiveTags.has(CONSOLE_CONCEALMENT_TAG.Extradimensional)) {
    if (!senses.has(CONSOLE_INSPECTION_SENSE_TAG.DetectMagic)) {
      return true;
    }
  }

  if (mode === 'inspect') {
    if (effectiveTags.has(CONSOLE_CONCEALMENT_TAG.Physical)) {
      if (!senses.has(CONSOLE_INSPECTION_SENSE_TAG.DetectMagic)) {
        return true;
      }
    }
    if (effectiveTags.has(CONSOLE_CONCEALMENT_TAG.Invisible) || effectiveTags.has(CONSOLE_CONCEALMENT_TAG.Visual)) {
      if (!senses.has(CONSOLE_INSPECTION_SENSE_TAG.SeeInvisibility)) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Returns contraband tags on an item that match `lawProfile.contrabandItemTags`.
 * When `itemEntityId` is provided, honors live overlay `grantedTags` and `suppressedTags` masking.
 */
export function getMatchedContrabandTags(
  state: Readonly<GameState>,
  itemDef: Pick<ItemDefinition, 'tags'>,
  lawProfile: LawProfileDefinition | undefined,
  itemEntityId?: EntityId
): ReadonlyArray<string> {
  const contrabandTags = lawProfile?.contrabandItemTags;
  if (!contrabandTags || contrabandTags.length === 0) return [];
  const effectiveTags =
    itemEntityId !== undefined
      ? collectEffectiveItemTags(state, itemEntityId, itemDef)
      : new Set<string>(itemDef.tags ?? []);
  return contrabandTags.filter((tag) => effectiveTags.has(tag));
}

function isJurisdictionConfiscatableItem(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  lawProfile: LawProfileDefinition | undefined,
  inspectorEntityId: EntityId | undefined
): boolean {
  const effectiveTags = collectEffectiveItemTags(state, itemEntityId);
  const matchesStolen = effectiveTags.has(STOLEN_ITEM_TAG);
  const matchesContraband = Boolean(lawProfile?.contrabandItemTags?.some((tag) => effectiveTags.has(tag)));
  if (!matchesStolen && !matchesContraband) return false;
  return !isItemConcealedFromInspector(state, effectiveTags, inspectorEntityId, 'confiscate');
}

function removeConfiscatedItemsFromActor(
  state: GameState,
  actorId: EntityId,
  itemIds: ReadonlyArray<EntityId>
): GameState {
  if (itemIds.length === 0) return state;
  const itemSet = new Set(itemIds);
  let nextState = state;

  const equip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip) {
    for (const slot of equip.slots) {
      if (slot.equippedItem !== null && itemSet.has(slot.equippedItem)) {
        nextState = processUnequipItemIntent(nextState, actorId, slot.id).state;
      }
    }
  }

  const latestInv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (latestInv) {
    nextState = addComponent(nextState, actorId, {
      ...latestInv,
      items: latestInv.items.filter((id) => !itemSet.has(id))
    });
  }

  for (const itemId of itemIds) {
    nextState = removeEntity(nextState, itemId);
  }
  return nextState;
}

/**
 * Confiscates all unconcealed stolen and jurisdiction-contraband items from `actorId`.
 */
export function confiscateJurisdictionItems(
  state: GameState,
  actorId: EntityId,
  lawProfile: LawProfileDefinition | undefined,
  inspectorEntityId?: EntityId
): {
  readonly state: GameState;
  readonly confiscatedCount: number;
  readonly confiscatedItemIds: ReadonlyArray<EntityId>;
} {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || inv.items.length === 0) {
    return { state, confiscatedCount: 0, confiscatedItemIds: [] };
  }

  const confiscated: EntityId[] = [];
  for (const itemId of inv.items) {
    if (isJurisdictionConfiscatableItem(state, itemId, lawProfile, inspectorEntityId)) {
      confiscated.push(itemId);
    }
  }
  if (confiscated.length === 0) {
    return { state, confiscatedCount: 0, confiscatedItemIds: [] };
  }

  const nextState = removeConfiscatedItemsFromActor(state, actorId, confiscated);
  return { state: nextState, confiscatedCount: confiscated.length, confiscatedItemIds: confiscated };
}

/** Result returned by `inspectActorForContraband`. */
export interface ContrabandInspectionResult {
  readonly state: GameState;
  readonly foundCount: number;
  readonly foundItemIds: ReadonlyArray<EntityId>;
  readonly concealedSkippedCount: number;
  readonly confiscatedCount: number;
  readonly bountyRecorded: boolean;
  readonly evadedBySkillCheck: boolean;
  readonly actorCheckTotal?: number | undefined;
  readonly inspectorCheckTotal?: number | undefined;
}

/**
 * Inspects `actorId`'s inventory for unconcealed items matching `lawProfile.contrabandItemTags`.
 * Skips items concealed from `inspectorId` (e.g. via `invisible`, `concealed:visual`, `concealed:extradimensional`,
 * or `concealed:absolute` unless pierced by inspector sense tags).
 * When `options.allowConcealmentCheck` is enabled and an inspector is present, resolves an opposed
 * Sleight of Hand / Bluff vs. Spot / Search check before logging a bounty (honoring active disguise mask alias isolation).
 */
export function inspectActorForContraband(
  state: GameState,
  actorId: EntityId,
  inspectorId: EntityId | undefined,
  lawProfile: LawProfileDefinition | undefined,
  options?: {
    readonly confiscate?: boolean | undefined;
    readonly allowConcealmentCheck?: boolean | undefined;
    readonly forcedActorRoll?: number | undefined;
    readonly forcedGuardRoll?: number | undefined;
  }
): ContrabandInspectionResult {
  if (!lawProfile || lawProfile.contrabandItemTags.length === 0) {
    return {
      state,
      foundCount: 0,
      foundItemIds: [],
      concealedSkippedCount: 0,
      confiscatedCount: 0,
      bountyRecorded: false,
      evadedBySkillCheck: false
    };
  }

  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || inv.items.length === 0) {
    return {
      state,
      foundCount: 0,
      foundItemIds: [],
      concealedSkippedCount: 0,
      confiscatedCount: 0,
      bountyRecorded: false,
      evadedBySkillCheck: false
    };
  }

  const foundItemIds: EntityId[] = [];
  let concealedSkippedCount = 0;

  for (const itemId of inv.items) {
    const effectiveTags = collectEffectiveItemTags(state, itemId);
    const hasContraband = lawProfile.contrabandItemTags.some((tag) => effectiveTags.has(tag));
    if (!hasContraband) continue;

    if (isItemConcealedFromInspector(state, effectiveTags, inspectorId, 'inspect')) {
      concealedSkippedCount += 1;
      continue;
    }
    foundItemIds.push(itemId);
  }

  if (foundItemIds.length === 0) {
    return {
      state,
      foundCount: 0,
      foundItemIds: [],
      concealedSkippedCount,
      confiscatedCount: 0,
      bountyRecorded: false,
      evadedBySkillCheck: false
    };
  }

  let actorCheckTotal: number | undefined;
  let inspectorCheckTotal: number | undefined;
  const shouldRollSkillCheck =
    inspectorId !== undefined &&
    (options?.allowConcealmentCheck === true ||
      options?.forcedActorRoll !== undefined ||
      options?.forcedGuardRoll !== undefined);

  if (shouldRollSkillCheck && inspectorId !== undefined) {
    const ruleset = getActiveRuleset(state);
    const sleightMod = ruleset.getActorSkillModifier?.(state, actorId, 'sleight_of_hand') ?? 0;
    const bluffMod = ruleset.getActorSkillModifier?.(state, actorId, 'bluff') ?? 0;
    const actorMod = Math.max(sleightMod, bluffMod);

    const spotMod = ruleset.getActorSkillModifier?.(state, inspectorId, 'spot') ?? 0;
    const searchMod = ruleset.getActorSkillModifier?.(state, inspectorId, 'search') ?? 0;
    const guardMod = Math.max(spotMod, searchMod);

    const actorRoll = options?.forcedActorRoll ?? rng.getUniformInt(1, D20_SIDES);
    const guardRoll = options?.forcedGuardRoll ?? rng.getUniformInt(1, D20_SIDES);
    actorCheckTotal = actorRoll + actorMod;
    inspectorCheckTotal = guardRoll + guardMod;

    if (actorCheckTotal >= inspectorCheckTotal) {
      const inspectorName = resolveEntityDisplayName(state, inspectorId, 'The inspector');
      const evadedState = addMessage(
        state,
        `${inspectorName} glances over your packs without spotting your hidden contraband (${actorCheckTotal} vs ${inspectorCheckTotal}).`,
        MessageLogCategory.System
      );
      return {
        state: evadedState,
        foundCount: 0,
        foundItemIds: [],
        concealedSkippedCount,
        confiscatedCount: 0,
        bountyRecorded: false,
        evadedBySkillCheck: true,
        actorCheckTotal,
        inspectorCheckTotal
      };
    }
  }

  let nextState = state;
  const mask = getComponent(nextState, actorId, ComponentType.IdentityMask) as IdentityMaskComponent | undefined;
  const isUnblownMasked = mask !== undefined && mask.suspicion < mask.maxSuspicion && Boolean(mask.aliasId);
  const bountyRes = recordCrimeBounty(nextState, {
    jurisdictionId: lawProfile.id,
    factionId: lawProfile.factionId,
    ...(isUnblownMasked && mask?.aliasId
      ? {
          aliasId: mask.aliasId,
          ...(mask.aliasDisplayName !== undefined ? { aliasDisplayName: mask.aliasDisplayName } : {})
        }
      : { offenderEntityId: actorId }),
    deedTags: [DEED_TAG.Contraband]
  });
  nextState = bountyRes.state;

  let confiscatedCount = 0;
  if (options?.confiscate !== false) {
    nextState = removeConfiscatedItemsFromActor(nextState, actorId, foundItemIds);
    confiscatedCount = foundItemIds.length;
  }

  const inspectorName =
    inspectorId !== undefined ? resolveEntityDisplayName(nextState, inspectorId, 'The inspector') : 'The inspector';
  nextState = addMessage(
    nextState,
    confiscatedCount > 0
      ? `${inspectorName} uncovers and confiscates ${confiscatedCount} contraband item(s) under ${lawProfile.name}!`
      : `${inspectorName} uncovers ${foundItemIds.length} contraband item(s) under ${lawProfile.name}!`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    foundCount: foundItemIds.length,
    foundItemIds,
    concealedSkippedCount,
    confiscatedCount,
    bountyRecorded: bountyRes.recorded,
    evadedBySkillCheck: false,
    ...(actorCheckTotal !== undefined ? { actorCheckTotal } : {}),
    ...(inspectorCheckTotal !== undefined ? { inspectorCheckTotal } : {})
  };
}

/**
 * Computes the gold/currency cost required to attempt a bribe for `warrant` under `lawProfile`.
 */
export function computeBribeCostUnits(
  warrant: Pick<BountyRecord, 'totalFineUnits'>,
  lawProfile: LawProfileDefinition | undefined
): number {
  const bribeMult = lawProfile?.bribeMultiplier ?? DEFAULT_BRIBE_MULTIPLIER;
  return Math.max(1, Math.round(warrant.totalFineUnits * bribeMult));
}

/**
 * Computes the sentence duration in turns for `warrant` under `lawProfile` (honoring `jailTurnsOverride`).
 */
export function computeJailDurationTurns(warrant: BountyRecord, lawProfile: LawProfileDefinition | undefined): number {
  let overrideMax = 0;
  if (lawProfile) {
    for (const entry of warrant.offenses) {
      const rule = lawProfile.offenses.find((o) => o.id === entry.offenseId);
      if (rule?.jailTurnsOverride && rule.jailTurnsOverride > overrideMax) {
        overrideMax = rule.jailTurnsOverride;
      }
    }
  }
  const minTurns = lawProfile?.minJailTurns ?? DEFAULT_MIN_JAIL_TURNS;
  const turnsPerFine = lawProfile?.jailTurnsPerFineUnit ?? DEFAULT_JAIL_TURNS_PER_FINE_UNIT;
  const scaled = Math.round(warrant.totalFineUnits * turnsPerFine);
  return Math.max(minTurns, scaled, overrideMax);
}

/**
 * Resolves a Guard warrant settlement action (`pay_fine`, `bribe`, or `serve_jail`):
 * - `'pay_fine'`: `100%` fine cost, confiscates stolen goods, leaves `infamy` & witness grudges intact.
 * - `'bribe'`: `bribeMultiplier` (`0.65` default) cost, preserves stolen goods, bypasses fine restrictions on corruptible guards; on failure applies a timed opinion penalty + `Resentment` delta (+ optional `act:bribery` deed) so `resolveEffectiveActorAttitude` determines hostility contextually.
 * - `'serve_jail'`: advances time via `advanceWorldTimeBulk` + confiscates stolen goods, leaves `infamy` & grudges intact.
 */
export function resolveGuardBountySettlement(
  state: GameState,
  actorId: EntityId,
  guardId: EntityId,
  jurisdictionId: string,
  mode: GuardBountySettlementMode,
  options?: { readonly forcedRoll?: number | undefined }
): GuardBountySettlementResult {
  const visible = getEffectiveActorBountiesForGuard(state, actorId, guardId);
  const warrant =
    visible.find((b) => b.jurisdictionId === jurisdictionId) ??
    getActiveBountiesForActor(state, actorId).find((b) => b.jurisdictionId === jurisdictionId);
  if (!warrant) {
    return { state, success: false, mode, reason: 'No active warrant found for this jurisdiction.' };
  }

  const lawProfile =
    state.campaign.lawProfiles[warrant.jurisdictionId] ??
    resolveJurisdictionLawProfile(state, warrant.factionId, state.currentAreaId);
  const guardName = resolveEntityDisplayName(state, guardId, 'The guard');
  let nextState = state;

  switch (mode) {
    case 'pay_fine': {
      if (!warrant.allowFineSettlement) {
        return { state, success: false, mode, reason: 'This capital warrant cannot be settled by paying a fine.' };
      }
      const currencyCfg = resolveCurrencyConfig(nextState);
      const formattedFine = formatCurrency(warrant.totalFineUnits, currencyCfg, true);
      const balance = getEntityCurrencyBalance(nextState, actorId);
      if (balance < warrant.totalFineUnits) {
        nextState = addMessage(
          nextState,
          `${guardName} demands ${formattedFine} to clear your warrant.`,
          MessageLogCategory.System
        );
        return { state: nextState, success: false, mode, reason: 'Insufficient funds to pay the fine.' };
      }
      const debit = addEntityCurrency(nextState, actorId, -warrant.totalFineUnits);
      nextState = debit.state;

      let confiscatedCount = 0;
      if (warrant.confiscateStolen) {
        const confiscateRes = confiscateJurisdictionItems(nextState, actorId, lawProfile, guardId);
        nextState = confiscateRes.state;
        confiscatedCount = confiscateRes.confiscatedCount;
      }

      const nextBounties = {
        ...(nextState.bounties ?? {}),
        [warrant.bountyId]: {
          ...warrant,
          status: 'cleared_fine' as const,
          lastUpdatedTurn: nextState.globalTurn ?? 0
        }
      };
      nextState = { ...nextState, bounties: nextBounties };
      nextState = addMessage(
        nextState,
        `${guardName} clears your warrant in ${lawProfile?.name ?? warrant.jurisdictionId} for ${formattedFine}.`,
        MessageLogCategory.System
      );
      return {
        state: nextState,
        success: true,
        mode,
        finePaid: warrant.totalFineUnits,
        confiscatedCount
      };
    }

    case 'bribe': {
      if (!warrant.allowBribe) {
        return { state, success: false, mode, reason: `${guardName} refuses bribes on capital charges.` };
      }
      const currencyCfg = resolveCurrencyConfig(nextState);
      const bribeCost = computeBribeCostUnits(warrant, lawProfile);
      const formattedBribe = formatCurrency(bribeCost, currencyCfg, true);
      const balance = getEntityCurrencyBalance(nextState, actorId);
      if (balance < bribeCost) {
        return { state, success: false, mode, reason: 'Insufficient funds to offer a bribe.' };
      }

      const activeRuleset = getActiveRuleset(nextState);
      const diplomacyMod = activeRuleset.getActorSkillModifier?.(nextState, actorId, 'diplomacy') ?? 0;
      const bluffMod = activeRuleset.getActorSkillModifier?.(nextState, actorId, 'bluff') ?? 0;
      const skillMod = Math.max(diplomacyMod, bluffMod);

      const guardMemory = getComponent(nextState, guardId, ComponentType.Memory) as MemoryComponent | undefined;
      const guardHonesty = guardMemory?.values?.['honesty'] ?? guardMemory?.values?.['law'] ?? 0;
      const honestyDcAdj = Math.max(
        MIN_HONESTY_DC_ADJUST,
        Math.min(MAX_HONESTY_DC_ADJUST, Math.round(guardHonesty / HONESTY_DC_DIVISOR))
      );
      const dc = Math.max(1, (lawProfile?.bribeBaseDc ?? DEFAULT_BRIBE_BASE_DC) + honestyDcAdj);
      const roll = options?.forcedRoll ?? rng.getUniformInt(1, D20_SIDES);
      const total = roll + skillMod;

      if (total >= dc) {
        const debit = addEntityCurrency(nextState, actorId, -bribeCost);
        nextState = debit.state;
        const nextBounties = {
          ...(nextState.bounties ?? {}),
          [warrant.bountyId]: {
            ...warrant,
            status: 'cleared_bribe' as const,
            lastUpdatedTurn: nextState.globalTurn ?? 0
          }
        };
        nextState = { ...nextState, bounties: nextBounties };
        nextState = addMessage(
          nextState,
          `${guardName} pockets ${formattedBribe} quietly and tears up your warrant (${total} vs DC ${dc}).`,
          MessageLogCategory.System
        );
        return {
          state: nextState,
          success: true,
          mode,
          finePaid: bribeCost,
          confiscatedCount: 0
        };
      }

      // Failed bribe: contextual opinion/axis/deed shift; never hardcodes instant hostility.
      const failMargin = dc - total;
      const isCritFail = failMargin >= DEFAULT_BRIBE_CRITICAL_FAILURE_MARGIN;
      const positiveHonesty = Math.max(0, guardHonesty);
      const basePenalty = isCritFail ? OPINION_MOD_BRIBE_CRITICAL_PENALTY : OPINION_MOD_BRIBE_BASE_PENALTY;
      const penaltyValue = basePenalty - Math.round(positiveHonesty * BRIBE_HONESTY_PENALTY_FACTOR);
      const resentmentDelta = isCritFail ? BRIBE_CRITICAL_RESENTMENT_DELTA : BRIBE_RESENTMENT_DELTA;

      nextState = adjustDirectedSocialAxis(
        nextState,
        guardId,
        actorId,
        RelationshipAxisKey.Resentment,
        resentmentDelta
      );
      nextState = addOpinionModifier(nextState, guardId, actorId, {
        modifierId: OPINION_MOD_BRIBE_ATTEMPT_ID,
        label: OPINION_MOD_BRIBE_ATTEMPT_LABEL,
        value: penaltyValue,
        decayPerDay: OPINION_MOD_BRIBE_DECAY_PER_DAY,
        durationTurns: OPINION_MOD_BRIBE_DURATION_TURNS,
        maxStacks: BRIBE_MAX_OPINION_STACKS,
        sourceTags: ['bribery']
      });

      const targetTags = projectDeedTargetTags(nextState, guardId, lawProfile?.factionId);

      if (lawProfile && lawProfile.deedReactionRules.length > 0) {
        const agg = evaluateDeedReactionRules(lawProfile.deedReactionRules, [DEED_TAG.Bribery], [], targetTags);
        for (const [axis, delta] of Object.entries(agg.axisDeltas)) {
          nextState = adjustDirectedSocialAxis(nextState, guardId, actorId, axis, delta);
        }
        if (agg.opinionDelta !== 0) {
          nextState = addOpinionModifier(nextState, guardId, actorId, {
            modifierId: OPINION_MOD_BRIBE_ATTEMPT_ID,
            label: OPINION_MOD_BRIBE_ATTEMPT_LABEL,
            value: agg.opinionDelta,
            decayPerDay: OPINION_MOD_BRIBE_DECAY_PER_DAY,
            durationTurns: OPINION_MOD_BRIBE_DURATION_TURNS,
            maxStacks: BRIBE_MAX_OPINION_STACKS,
            sourceTags: ['bribery']
          });
        }
      }

      if (lawProfile) {
        nextState = recordCrimeBounty(nextState, {
          jurisdictionId: lawProfile.id,
          factionId: lawProfile.factionId,
          ...(warrant.offenderEntityId !== undefined ? { offenderEntityId: warrant.offenderEntityId } : {}),
          ...(warrant.aliasId !== undefined ? { aliasId: warrant.aliasId } : {}),
          ...(warrant.aliasDisplayName !== undefined ? { aliasDisplayName: warrant.aliasDisplayName } : {}),
          deedTags: [DEED_TAG.Bribery],
          targetTags
        }).state;
      }

      const attitudeResult = resolveEffectiveActorAttitude(nextState, guardId, actorId);
      const turnedHostile = attitudeResult.attitude === 'hostile';
      if (turnedHostile) {
        nextState = provokeActorHostility(nextState, guardId, actorId);
        nextState = addMessage(
          nextState,
          `${guardName} snaps at your bribe (${total} vs DC ${dc}) and attacks!`,
          MessageLogCategory.System
        );
      } else {
        nextState = addMessage(
          nextState,
          `${guardName} rejects your bribe coldly (${total} vs DC ${dc}).`,
          MessageLogCategory.System
        );
      }

      return {
        state: nextState,
        success: false,
        mode,
        turnedHostile,
        reason: turnedHostile
          ? `${guardName} took offense at the bribe and turned hostile.`
          : `${guardName} rejected the bribe.`
      };
    }

    case 'serve_jail': {
      const jailTurns = computeJailDurationTurns(warrant, lawProfile);
      const advanceRes = advanceWorldTimeBulk(nextState, jailTurns, actorId);
      nextState = advanceRes.state;
      if (advanceRes.interruptedReason) {
        return {
          state: nextState,
          success: false,
          mode,
          jailTurnsServed: advanceRes.turnsAdvanced,
          reason: advanceRes.interruptedReason
        };
      }

      let confiscatedCount = 0;
      if (warrant.confiscateStolen) {
        const confiscateRes = confiscateJurisdictionItems(nextState, actorId, lawProfile, guardId);
        nextState = confiscateRes.state;
        confiscatedCount = confiscateRes.confiscatedCount;
      }

      const latestWarrant = nextState.bounties?.[warrant.bountyId] ?? warrant;
      nextState = {
        ...nextState,
        bounties: {
          ...(nextState.bounties ?? {}),
          [warrant.bountyId]: {
            ...latestWarrant,
            status: 'cleared_jail' as const,
            lastUpdatedTurn: nextState.globalTurn ?? 0
          }
        }
      };
      nextState = addMessage(
        nextState,
        `You serve ${advanceRes.turnsAdvanced} turns in custody; your warrant in ${lawProfile?.name ?? warrant.jurisdictionId} is cleared.`,
        MessageLogCategory.System
      );

      return {
        state: nextState,
        success: true,
        mode,
        jailTurnsServed: advanceRes.turnsAdvanced,
        confiscatedCount
      };
    }

    default:
      return assertNeverMode(mode);
  }
}

/**
 * Collects all referenced entity IDs from `GameState.bounties` for `computeSafeNextEntityId`.
 */
export function collectBountyEntityIds(
  bounties: Readonly<Record<string, BountyRecord>> | undefined
): ReadonlyArray<EntityId> {
  if (!bounties) return [];
  const ids: EntityId[] = [];
  for (const record of Object.values(bounties)) {
    if (record.offenderEntityId !== undefined) {
      ids.push(record.offenderEntityId);
    }
  }
  return ids;
}

/**
 * Prunes cleared `BountyRecord` history above `MAX_CLEARED_BOUNTY_HISTORY` (keeping all active warrants intact).
 */
export function pruneBountiesOnSave(
  bounties: Readonly<Record<string, BountyRecord>> | undefined
): Readonly<Record<string, BountyRecord>> | undefined {
  if (!bounties) return undefined;
  const entries = Object.entries(bounties);
  if (entries.length === 0) return undefined;

  const active = entries.filter(([, b]) => b.status === 'active');
  const cleared = entries
    .filter(([, b]) => b.status !== 'active')
    .sort((a, b) => b[1].lastUpdatedTurn - a[1].lastUpdatedTurn)
    .slice(0, MAX_CLEARED_BOUNTY_HISTORY);

  const kept: Record<string, BountyRecord> = {};
  for (const [k, v] of [...active, ...cleared]) {
    kept[k] = v;
  }
  return kept;
}
