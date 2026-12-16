/**
 * @file Declarative D&D 3.5e Invariant / Vow / Oath Enforcement, HD-Tiered Feat Scaling,
 * and Proximity Aura Resolution (BoED Vows, Sanctified Creature Aura of Menace, Ex-Righteous Cohorts).
 */

import { addComponent, getComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  atoneInvariantTrack,
  getActorInvariantTracks,
  isInvariantTrackActive,
  markInvariantTrackViolated,
  pruneInvariantTracks,
  upsertInvariantTrack
} from '../../../systems/invariant_track.system.ts';
import { DEITY_OFFERING_ABHORRED_FAVOR_PENALTY } from '../../../constants/social.constants.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { classifyDeityFavorTier } from '../../../systems/religion.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FighterComponent,
  type InvariantConditionRule,
  type InvariantTrackEntry,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type ReligionComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { syncActorCompanionsAndFamiliars } from '../companions.ts';
import { DND35E_CREATURE_TYPE_TAG, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { collectActiveClassFeaturesAndPools } from '../progression/ledger_features_spells.ts';
import { syncActorResourcePoolsComponent } from '../progression/ledger_resource_pools.ts';
import { projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData, SaveType } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';
import {
  type CollectedInvariantProfile,
  collectActorInvariantProfiles,
  computeInvariantProfileSuppressionTokens,
  DEFAULT_VOW_ABILITY_ENHANCEMENT_ORDER,
  ENERGY_RESISTANCE_STAT_PREFIX,
  getActorTotalHitDice,
  getOpposedAlignmentDescriptors,
  isAlignmentWithinOneStep,
  isClassCastingSuppressed,
  normalizeDnD35AlignmentCode,
  resolveActorSaveDcBonusFromModifiers,
  resolveEffectiveEnergyResistance,
  SUPPRESSED_CASTING_PREFIX,
  type SyncedHdTieredFeatGrants,
  syncFeatHdTieredGrantsAndModifiers
} from './invariant_scaling.ts';

export {
  type CollectedInvariantProfile,
  collectActorInvariantProfiles,
  computeInvariantProfileSuppressionTokens,
  DEFAULT_VOW_ABILITY_ENHANCEMENT_ORDER,
  ENERGY_RESISTANCE_STAT_PREFIX,
  getActorTotalHitDice,
  getOpposedAlignmentDescriptors,
  isAlignmentWithinOneStep,
  isClassCastingSuppressed,
  resolveActorSaveDcBonusFromModifiers,
  resolveEffectiveEnergyResistance,
  SUPPRESSED_CASTING_PREFIX,
  type SyncedHdTieredFeatGrants,
  syncFeatHdTieredGrantsAndModifiers
};

/** Duration of 24 hours expressed in 6-second combat rounds (`14400`). */
export const AURA_IMMUNITY_DURATION_TURNS = 14400;

/** Default Aura of Calm radius in feet when a passiveAura lacks an explicit status save (`20` ft). */
const DEFAULT_PEACE_CALM_AURA_RADIUS_FT = 20;

/** Base Will DC offset for Save effects (`10`). */
const BASE_SAVE_DC = 10;

/** Magical / masterwork item categories forbidden under voluntary poverty vows. */
const MAGIC_ONLY_ITEM_CATEGORIES: ReadonlySet<string> = new Set([
  'potion',
  'scroll',
  'wand',
  'staff',
  'rod',
  'ring',
  'wondrous_item'
]);

/** Creature types considered non-living for `no_lethal_harm_on_living` enforcement. */
const NON_LIVING_CREATURE_TYPES: ReadonlySet<string> = new Set(['undead', 'construct']);

/** Humanoid creature types covered by `no_lethal_harm_on_humanoids_or_helpless`. */
const HUMANOID_CREATURE_TYPES: ReadonlySet<string> = new Set(['humanoid', 'monstrous_humanoid']);

/** Helpless conditions covered by `no_lethal_harm_on_humanoids_or_helpless`. */
const HELPLESS_CONDITIONS: ReadonlySet<string> = new Set(['helpless', 'paralyzed', 'unconscious']);

/** Canonical effect tags for Vow of Peace *Aura of Calm* (receives Vow of Nonviolence `+4` DC). */
const AURA_OF_CALM_EFFECT_TAGS: ReadonlyArray<string> = [
  'aura:calm',
  'mind_affecting',
  'compulsion',
  'damage_mode:nonlethal',
  'nonlethal',
  'save_or_disable'
];

function resolveTargetSaveModifier(
  state: GameState,
  targetId: EntityId,
  saveType: SaveType,
  fallbackDnd: DnD35EntityData
): number {
  const dag = evaluateDnD35eEntityDAG(state, targetId);
  if (dag) return dag.dagResult.saves[saveType];
  const chassis = aggregateProgressionChassis(fallbackDnd.tracks, 0, fallbackDnd.levelAdjustment ?? 0);
  const ab = saveType === 'fort' ? 'con' : saveType === 'ref' ? 'dex' : 'wis';
  const score = computeEffectiveAbilityScore(fallbackDnd.abilityScores[ab]);
  return chassis.baseSaves[saveType] + (score === null ? 0 : computeAbilityModifier(score));
}

function isExaltedFeatId(featId: string, sysContent: Readonly<DnD35SystemContent> | undefined): boolean {
  if (!sysContent?.feats) return false;
  const { baseFeatId } = parseParameterizedFeatId(featId);
  return (sysContent.feats[featId] ?? sysContent.feats[baseFeatId])?.featCategory === 'exalted';
}

/**
 * Synchronizes an entity's `InvariantTrackComponent` entries from its declarative `invariantProfile` sources,
 * preserving any existing `'violated'` status and metadata while pruning removed tracks.
 */
export function syncActorInvariantTracksFromEntityData(state: GameState, actorId: EntityId): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return state;

  const dndData = getDnD35EntityData(state, actorId);
  const profiles = collectActorInvariantProfiles(dndData, sysContent);
  const existingTracks = getActorInvariantTracks(state, actorId);

  if (profiles.length === 0 && existingTracks.length === 0) return state;

  const existingById = new Map<string, InvariantTrackEntry>();
  for (const entry of existingTracks) {
    existingById.set(entry.trackId, entry);
  }

  let nextState = state;
  const activeTrackIds: string[] = [];

  const religionComp = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const effectivePatronId = religionComp?.deityOrPatronId ?? dndData.deityId;
  const totalHd = getActorTotalHitDice(dndData);
  for (const { profile, sourcePath, displayName } of profiles) {
    activeTrackIds.push(profile.trackId);
    const prev = existingById.get(profile.trackId);
    const boundPatronId = profile.watchedRules.includes('patron_deity_unchanged')
      ? (prev?.boundPatronId ?? effectivePatronId)
      : prev?.boundPatronId;
    nextState = upsertInvariantTrack(nextState, actorId, {
      trackId: profile.trackId,
      label: displayName,
      sourcePathPrefix: sourcePath,
      acquiredAtCharacterLevel: prev?.acquiredAtCharacterLevel ?? totalHd,
      status: prev?.status ?? 'active',
      atoneable: profile.atoneable,
      requiresAtonement: prev?.requiresAtonement ?? profile.requiresAtonement,
      watchedRules: profile.watchedRules,
      ...(profile.allowedAlignments !== undefined ? { allowedAlignments: profile.allowedAlignments } : {}),
      ...(profile.gearViolationCooldownHours !== undefined
        ? { gearViolationCooldownHours: profile.gearViolationCooldownHours }
        : {}),
      ...(profile.forbiddenDeedTags !== undefined && profile.forbiddenDeedTags.length > 0
        ? { forbiddenDeedTags: profile.forbiddenDeedTags }
        : {}),
      ...(profile.forbiddenEffectTags !== undefined && profile.forbiddenEffectTags.length > 0
        ? { forbiddenEffectTags: profile.forbiddenEffectTags }
        : {}),
      ...(profile.suppressCastingClassId !== undefined
        ? { suppressCastingClassId: profile.suppressCastingClassId }
        : {}),
      ...(profile.suppressFeatureClassId !== undefined
        ? { suppressFeatureClassId: profile.suppressFeatureClassId }
        : {}),
      ...(profile.suppressFeatureCategories !== undefined && profile.suppressFeatureCategories.length > 0
        ? { suppressFeatureCategories: profile.suppressFeatureCategories }
        : {}),
      ...(profile.suppressDomains !== undefined ? { suppressDomains: profile.suppressDomains } : {}),
      ...(profile.blocksClassProgressionId !== undefined
        ? { blocksClassProgressionId: profile.blocksClassProgressionId }
        : {}),
      ...(boundPatronId !== undefined ? { boundPatronId } : {}),
      ...(profile.forfeitCompanionTags !== undefined && profile.forfeitCompanionTags.length > 0
        ? { forfeitCompanionTags: profile.forfeitCompanionTags }
        : {}),
      ...(profile.onBreakApplyStatusId !== undefined ? { onBreakApplyStatusId: profile.onBreakApplyStatusId } : {}),
      ...(profile.breakDurationTurns !== undefined ? { breakDurationTurns: profile.breakDurationTurns } : {}),
      ...(prev?.violationScope !== undefined ? { violationScope: prev.violationScope } : {}),
      ...(prev?.violationReason !== undefined ? { violationReason: prev.violationReason } : {}),
      ...(prev?.violatedAtTurn !== undefined ? { violatedAtTurn: prev.violatedAtTurn } : {}),
      ...(prev?.lockedUntilTurn !== undefined ? { lockedUntilTurn: prev.lockedUntilTurn } : {})
    });
  }

  for (const existingEntry of existingTracks) {
    if (
      existingEntry.sourcePathPrefix.startsWith('spell:') &&
      (existingEntry.lockedUntilTurn === undefined || existingEntry.lockedUntilTurn > state.globalTurn)
    ) {
      activeTrackIds.push(existingEntry.trackId);
    }
  }

  return pruneInvariantTracks(nextState, actorId, new Set(activeTrackIds));
}

function evaluateItemAgainstInvariantRuleHit(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  watchedRules: ReadonlyArray<string>,
  isEquipped: boolean
): { readonly rule: InvariantConditionRule; readonly reason: string } | undefined {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return undefined;
  const itemDef = state.campaign.items[itemComp.itemId];
  if (!itemDef) return undefined;
  const dndItemDef = itemDef as {
    readonly category?: string | undefined;
    readonly tags?: ReadonlyArray<string> | undefined;
    readonly armorStats?:
      { readonly armorBonus?: number | undefined; readonly isMetal?: boolean | undefined } | undefined;
    readonly weaponStats?: { readonly weaponClass?: string | undefined } | undefined;
    readonly specialMaterial?: string | undefined;
    readonly magicalProperties?:
      | {
          readonly enhancementBonus?: number | undefined;
          readonly isMasterwork?: boolean | undefined;
          readonly keen?: boolean | undefined;
          readonly ghostTouch?: boolean | undefined;
          readonly animated?: boolean | undefined;
          readonly baneCreatureType?: string | undefined;
          readonly enhancements?: ReadonlyArray<string> | undefined;
          readonly energyRiders?: ReadonlyArray<unknown> | undefined;
          readonly onHitEffectIds?: ReadonlyArray<string> | undefined;
        }
      | undefined;
    readonly enhancements?: ReadonlyArray<string> | undefined;
    readonly effectBundle?: { readonly modifiers?: ReadonlyArray<unknown> | undefined } | undefined;
    readonly equippable?:
      | {
          readonly armorClassBonus?: number | undefined;
          readonly defenseBonus?: number | undefined;
          readonly attackBonus?: number | undefined;
        }
      | undefined;
  };

  const itemName = itemDef.name ?? itemComp.itemId;
  const isMagicOrMw =
    (itemComp.enhancementBonus ?? 0) > 0 ||
    (itemComp.enhancements?.length ?? 0) > 0 ||
    itemComp.specialMaterial !== undefined ||
    (itemComp.attachedSockets?.length ?? 0) > 0 ||
    (itemComp.itemOverlays?.length ?? 0) > 0 ||
    (dndItemDef.magicalProperties?.enhancementBonus ?? 0) > 0 ||
    dndItemDef.magicalProperties?.isMasterwork === true ||
    dndItemDef.magicalProperties?.keen === true ||
    dndItemDef.magicalProperties?.ghostTouch === true ||
    dndItemDef.magicalProperties?.animated === true ||
    dndItemDef.magicalProperties?.baneCreatureType !== undefined ||
    (dndItemDef.magicalProperties?.enhancements?.length ?? 0) > 0 ||
    (dndItemDef.magicalProperties?.energyRiders?.length ?? 0) > 0 ||
    (dndItemDef.magicalProperties?.onHitEffectIds?.length ?? 0) > 0 ||
    (dndItemDef.enhancements?.length ?? 0) > 0 ||
    dndItemDef.specialMaterial !== undefined ||
    (dndItemDef.effectBundle?.modifiers?.length ?? 0) > 0 ||
    (dndItemDef.category !== undefined && MAGIC_ONLY_ITEM_CATEGORIES.has(dndItemDef.category));

  if (watchedRules.includes('no_magic_or_masterwork_gear') && isMagicOrMw) {
    return {
      rule: 'no_magic_or_masterwork_gear',
      reason: `Possesses forbidden magic, special-material, or masterwork item (${itemName}).`
    };
  }

  const isArmorOrShield =
    dndItemDef.armorStats !== undefined ||
    (dndItemDef.equippable?.armorClassBonus ?? 0) > 0 ||
    (dndItemDef.equippable?.defenseBonus ?? 0) > 0;
  if (
    watchedRules.includes('no_armor_or_shield') &&
    isArmorOrShield &&
    (isEquipped || watchedRules.includes('no_magic_or_masterwork_gear'))
  ) {
    return {
      rule: 'no_armor_or_shield',
      reason: `Carries or wears forbidden armor or shield (${itemName}).`
    };
  }

  const effectiveMaterial = itemComp.specialMaterial ?? dndItemDef.specialMaterial;
  const isNonMetalSpecialMaterial = effectiveMaterial === 'darkwood' || effectiveMaterial === 'dragonhide';
  const itemTags = dndItemDef.tags ?? itemDef.tags ?? [];
  const isMetalArmorOrShield =
    isArmorOrShield &&
    !isNonMetalSpecialMaterial &&
    (dndItemDef.armorStats?.isMetal === true ||
      itemTags.includes('metal') ||
      itemTags.includes('armor_material:metal'));

  if (watchedRules.includes('no_metal_armor_or_shield') && isEquipped && isMetalArmorOrShield) {
    return {
      rule: 'no_metal_armor_or_shield',
      reason: `Wears or carries forbidden metal armor or shield (${itemName}).`
    };
  }

  if (watchedRules.includes('no_weapon_use') && isEquipped && dndItemDef.weaponStats !== undefined) {
    return {
      rule: 'no_weapon_use',
      reason: `Wields forbidden manufactured weapon (${itemName}).`
    };
  }

  return undefined;
}

/**
 * Inspects an item entity against declarative gear invariant rules (`no_magic_or_masterwork_gear`,
 * `no_armor_or_shield`, `no_metal_armor_or_shield`, `no_weapon_use`) and returns the first breach reason if forbidden.
 */
export function evaluateItemAgainstInvariantRule(
  state: Readonly<GameState>,
  itemEntityId: EntityId,
  watchedRules: ReadonlyArray<string>,
  isEquipped: boolean
): string | undefined {
  return evaluateItemAgainstInvariantRuleHit(state, itemEntityId, watchedRules, isEquipped)?.reason;
}

function findActorLiveConditionBreach(
  state: Readonly<GameState>,
  actorId: EntityId,
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent>,
  profile: CollectedInvariantProfile['profile'],
  track?: InvariantTrackEntry
): string | undefined {
  const watched = profile.watchedRules;
  const normalizedActorAlignment = normalizeDnD35AlignmentCode(dndData.alignment) ?? dndData.alignment;
  if (
    watched.includes('alignment_must_match_allowed') &&
    profile.allowedAlignments &&
    profile.allowedAlignments.length > 0 &&
    normalizedActorAlignment &&
    !profile.allowedAlignments.includes(normalizedActorAlignment)
  ) {
    return `Alignment shifted to ${normalizedActorAlignment} outside permitted code (${profile.allowedAlignments.join(', ')}).`;
  }

  const religion = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
  const effectiveDeityId = religion?.deityOrPatronId ?? dndData.deityId;

  if (watched.includes('patron_deity_unchanged') && track?.boundPatronId !== undefined) {
    if (effectiveDeityId !== track.boundPatronId) {
      return `Patron deity shifted from ${track.boundPatronId} to ${effectiveDeityId ?? 'none'} (apostasy).`;
    }
  }

  if (watched.includes('deity_alignment_within_one_step') && effectiveDeityId && normalizedActorAlignment) {
    const deityDef = sysContent.deities?.[effectiveDeityId];
    if (deityDef) {
      const owningClassId = profile.suppressCastingClassId ?? profile.suppressFeatureClassId;
      const owningClassDef = owningClassId ? sysContent.classes?.[owningClassId] : undefined;
      const disallowTrueNeutral = owningClassDef?.disallowTrueNeutralForNonNeutralDeity === true;
      if (deityDef.allowedAlignments && deityDef.allowedAlignments.length > 0) {
        if (!deityDef.allowedAlignments.includes(normalizedActorAlignment)) {
          return `Alignment ${normalizedActorAlignment} is outside ${deityDef.name}'s permitted cleric alignments (${deityDef.allowedAlignments.join(', ')}).`;
        }
      } else if (
        deityDef.oneStepAlignmentRule !== false &&
        !isAlignmentWithinOneStep(normalizedActorAlignment, deityDef.deityAlignment, disallowTrueNeutral)
      ) {
        return `Alignment ${normalizedActorAlignment} is more than one step from patron ${deityDef.name} (${deityDef.deityAlignment}).`;
      }
    }
  }

  if (
    watched.includes('deity_not_anathema') &&
    religion &&
    (classifyDeityFavorTier(religion) === 'anathema' ||
      religion.favorScore <= DEITY_OFFERING_ABHORRED_FAVOR_PENALTY ||
      religion.penanceDebt > 0)
  ) {
    return `Fell into disfavor or anathema with patron ${religion.deityOrPatronId}.`;
  }

  if (watched.includes('no_evil_association') || (profile.requiredSubordinateAlignments?.length ?? 0) > 0) {
    const companionIds = new Set<EntityId>();
    const companionEntryByEntityId = new Map<EntityId, NonNullable<DnD35EntityData['companions']>[number]>();
    for (const comp of dndData.companions ?? []) {
      if (comp.entityId !== undefined) {
        companionIds.add(comp.entityId as EntityId);
        companionEntryByEntityId.set(comp.entityId as EntityId, comp);
      }
    }
    for (const entId of state.entities) {
      if (entId === actorId) continue;
      const compComp = getComponent(state, entId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      if (compComp?.controllerEntityId === actorId) companionIds.add(entId);
    }

    for (const compId of companionIds) {
      const compFighter = getComponent(state, compId, ComponentType.Fighter) as FighterComponent | undefined;
      if (compFighter && compFighter.hp <= 0) continue;
      const compDnd = getDnD35EntityData(state as GameState, compId);
      const compTags = (getComponent(state, compId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      const link = getComponent(state, compId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      const compEntry = companionEntryByEntityId.get(compId);
      const compName = resolveEntityDisplayName(state, compId, `Companion #${compId}`);

      if (watched.includes('no_evil_association')) {
        const isEvilComp =
          compDnd.alignment?.endsWith('E') === true ||
          (compDnd.subtypes ?? []).includes('evil') ||
          compTags.includes('alignment:evil');
        if (isEvilComp) {
          return `Associates with an evil companion or cohort (${compName}).`;
        }
      }

      if (profile.requiredSubordinateAlignments && profile.requiredSubordinateAlignments.length > 0) {
        const hasRoleFilter = (profile.subordinateRoles?.length ?? 0) > 0;
        const hasTagFilter = (profile.subordinateTags?.length ?? 0) > 0;
        const roleMatches = hasRoleFilter && link?.role !== undefined && profile.subordinateRoles!.includes(link.role);
        const tagsMatch =
          hasTagFilter &&
          profile.subordinateTags!.some(
            (t) => (link?.tags ?? []).includes(t) || (compEntry?.tags ?? []).includes(t) || compTags.includes(t)
          );
        const isMatchingSubordinate = !hasRoleFilter && !hasTagFilter ? true : roleMatches || tagsMatch;
        const normalizedCompAlignment = normalizeDnD35AlignmentCode(compDnd.alignment) ?? compDnd.alignment;
        if (
          isMatchingSubordinate &&
          normalizedCompAlignment !== undefined &&
          !profile.requiredSubordinateAlignments.includes(normalizedCompAlignment)
        ) {
          return `Retains a subordinate (${compName}, ${normalizedCompAlignment}) outside permitted alignments (${profile.requiredSubordinateAlignments.join(', ')}).`;
        }
      }
    }
  }

  return undefined;
}

/**
 * Evaluates all carried inventory and equipped gear on `actorId` against every active
 * invariant track's gear rules, automatically breaking violated tracks, updating timed
 * post-removal cooldowns (such as the Druid 24-hour metal armor penalty), and cascading suppression.
 */
export function evaluateActorGearInvariants(
  state: GameState,
  actorId: EntityId,
  options?: { readonly onGearChanged?: boolean | undefined }
): GameState {
  let nextState = syncActorInvariantTracksFromEntityData(state, actorId);
  const sysContent = getDnD35SystemContent(nextState.campaign);
  if (!sysContent) return nextState;

  const dndData = getDnD35EntityData(nextState, actorId);
  const profiles = collectActorInvariantProfiles(dndData, sysContent);
  if (profiles.length === 0) return nextState;

  const inventory = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equipment = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const inspectedIds = new Set<EntityId>();
  const equippedIds = new Set<EntityId>();

  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem !== null && slot.suppressed !== true) {
      equippedIds.add(slot.equippedItem);
      inspectedIds.add(slot.equippedItem);
    }
  }
  for (const itemId of inventory?.items ?? []) {
    inspectedIds.add(itemId);
  }

  for (const { profile } of profiles) {
    let hit: { readonly rule: InvariantConditionRule; readonly reason: string } | undefined;
    for (const itemEntityId of inspectedIds) {
      hit = evaluateItemAgainstInvariantRuleHit(
        nextState,
        itemEntityId,
        profile.watchedRules,
        equippedIds.has(itemEntityId)
      );
      if (hit) break;
    }

    if (hit) {
      const isTemporaryScope =
        profile.temporaryScopeRules?.includes(hit.rule) === true && profile.fullScopeRules?.includes(hit.rule) !== true;
      let newlyViolatedFromGear = false;
      if (isInvariantTrackActive(nextState, actorId, profile.trackId)) {
        const violRes = markInvariantTrackViolated(nextState, actorId, profile.trackId, hit.reason, {
          requiresAtonement: !isTemporaryScope,
          violationScope: isTemporaryScope ? 'temporary' : 'full'
        });
        nextState = violRes.state;
        newlyViolatedFromGear = violRes.newlyViolated;
      }
      if (
        profile.gearViolationCooldownHours !== undefined &&
        profile.watchedRules.includes('no_metal_armor_or_shield')
      ) {
        const currentTrack = getActorInvariantTracks(nextState, actorId).find((t) => t.trackId === profile.trackId);
        if (currentTrack && (newlyViolatedFromGear || currentTrack.requiresAtonement !== true)) {
          const lockTurns = Math.round(TURNS_PER_HOUR * profile.gearViolationCooldownHours);
          nextState = upsertInvariantTrack(nextState, actorId, {
            ...currentTrack,
            requiresAtonement: false,
            lockedUntilTurn: nextState.globalTurn + lockTurns
          });
        }
      }
    } else if (
      options?.onGearChanged === true &&
      profile.gearViolationCooldownHours !== undefined &&
      profile.watchedRules.includes('no_metal_armor_or_shield')
    ) {
      const currentTrack = getActorInvariantTracks(nextState, actorId).find((t) => t.trackId === profile.trackId);
      if (currentTrack && currentTrack.status === 'violated' && currentTrack.requiresAtonement === false) {
        const lockTurns = Math.round(TURNS_PER_HOUR * profile.gearViolationCooldownHours);
        nextState = upsertInvariantTrack(nextState, actorId, {
          ...currentTrack,
          lockedUntilTurn: nextState.globalTurn + lockTurns
        });
      }
    }
  }

  return reconcileTimedInvariantTrackRecoveries(nextState, actorId);
}

/**
 * Evaluates alignment, patron 1-step alignment, patron apostasy, patron anathema,
 * and subordinate/evil-companion association invariant rules against `actorId`'s current state.
 */
export function evaluateActorAlignmentInvariants(state: GameState, actorId: EntityId): GameState {
  let nextState = syncActorInvariantTracksFromEntityData(state, actorId);
  const sysContent = getDnD35SystemContent(nextState.campaign);
  if (!sysContent) return nextState;

  const dndData = getDnD35EntityData(nextState, actorId);
  const profiles = collectActorInvariantProfiles(dndData, sysContent);
  if (profiles.length === 0) return nextState;

  const tracks = getActorInvariantTracks(nextState, actorId);
  for (const { profile } of profiles) {
    const track = tracks.find((t) => t.trackId === profile.trackId);
    if (!track) continue;
    if (track.status === 'violated' && track.violationScope !== 'temporary') continue;
    const breach = findActorLiveConditionBreach(nextState, actorId, dndData, sysContent, profile, track);
    if (breach) {
      nextState = markInvariantTrackViolated(nextState, actorId, profile.trackId, breach, {
        requiresAtonement: true,
        violationScope: 'full'
      }).state;
    }
  }

  return nextState;
}

/**
 * Automatically restores any violated invariant track whose timed gear cooldown (`lockedUntilTurn`
 * with `requiresAtonement === false`, such as the Druid 24-hour metal armor lockout) has elapsed
 * once the offending gear has been removed and no alignment breach remains.
 */
export function reconcileTimedInvariantTrackRecoveries(state: GameState, actorId: EntityId): GameState {
  let nextState = state;
  const tracks = getActorInvariantTracks(nextState, actorId);
  for (const track of tracks) {
    if (track.status !== 'violated') continue;
    if (track.requiresAtonement !== false || track.lockedUntilTurn === undefined) continue;
    if (nextState.globalTurn < track.lockedUntilTurn) continue;
    nextState = atoneActorInvariantTrack(nextState, actorId, track.trackId).state;
  }
  return nextState;
}

/**
 * Evaluates combat action invariant rules (`no_lethal_harm_on_humanoids_or_helpless`, `no_lethal_harm_on_living`)
 * after `attackerId` resolves an offensive strike or damaging action against `defenderId`.
 */
export function evaluateActorCombatActionInvariants(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  options: { readonly isLethal: boolean }
): GameState {
  if (!options.isLethal) return state;
  let nextState = syncActorInvariantTracksFromEntityData(state, attackerId);
  const sysContent = getDnD35SystemContent(nextState.campaign);
  if (!sysContent) return nextState;

  const attackerData = getDnD35EntityData(nextState, attackerId);
  const defenderData = getDnD35EntityData(nextState, defenderId);
  const profiles = collectActorInvariantProfiles(attackerData, sysContent);
  if (profiles.length === 0) return nextState;

  const defenderType = defenderData.creatureType ?? 'humanoid';
  const defenderIsHumanoid = HUMANOID_CREATURE_TYPES.has(defenderType);
  const defenderIsHelpless = (defenderData.conditions ?? []).some((c) => HELPLESS_CONDITIONS.has(c));
  const defenderIsLiving = !NON_LIVING_CREATURE_TYPES.has(defenderType);
  const defenderName = resolveEntityDisplayName(nextState, defenderId, `Creature #${defenderId}`);

  for (const { profile } of profiles) {
    if (!isInvariantTrackActive(nextState, attackerId, profile.trackId)) continue;
    if (
      profile.watchedRules.includes('no_lethal_harm_on_humanoids_or_helpless') &&
      (defenderIsHumanoid || defenderIsHelpless)
    ) {
      nextState = markInvariantTrackViolated(
        nextState,
        attackerId,
        profile.trackId,
        `Dealt lethal harm to ${defenderName} (${defenderIsHelpless ? 'helpless' : defenderType}).`
      ).state;
      continue;
    }
    if (profile.watchedRules.includes('no_lethal_harm_on_living') && defenderIsLiving) {
      nextState = markInvariantTrackViolated(
        nextState,
        attackerId,
        profile.trackId,
        `Dealt lethal harm to living creature ${defenderName}.`
      ).state;
    }
  }

  return nextState;
}

/**
 * Applies cascading suppression/restoration effects whenever an actor's `InvariantTrackComponent`
 * transitions between `'active'` and `'violated'`:
 * - Adds/removes matching `trackId`, `ownerId`, class features, domains, pools, and casting tokens in `suppressedBundleIds`.
 * - Rebuilds feat/HD-tiered modifiers and resource pools cleanly so bonuses/pools immediately vanish or return.
 * - Cascades Ex-Righteous Cohort status onto bonded cohorts when an exalted vow breaks.
 */
export function onActorInvariantStateChangedHandler(
  state: GameState,
  actorId: EntityId,
  trackId: string,
  newStatus: 'active' | 'violated'
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const dndData = getDnD35EntityData(state, actorId);
  if (trackId === 'religion_switch' || trackId === 'religion_taboo') {
    const religion = getComponent(state, actorId, ComponentType.Religion) as ReligionComponent | undefined;
    let nextState = state;
    if (trackId === 'religion_switch' && religion?.deityOrPatronId && dndData.deityId !== religion.deityOrPatronId) {
      nextState = setDnD35EntityData(nextState, actorId, {
        ...dndData,
        deityId: religion.deityOrPatronId
      });
    }
    return evaluateActorAlignmentInvariants(nextState, actorId);
  }
  const track = getActorInvariantTracks(state, actorId).find((t) => t.trackId === trackId);
  const matchedProfile = collectActorInvariantProfiles(dndData, sysContent).find((p) => p.profile.trackId === trackId);
  const effectiveScope: 'temporary' | 'full' = track?.violationScope === 'temporary' ? 'temporary' : 'full';

  const tokens = new Set<string>(
    computeInvariantProfileSuppressionTokens(
      dndData,
      sysContent,
      matchedProfile?.profile,
      trackId,
      matchedProfile?.ownerId,
      track?.sourcePathPrefix,
      effectiveScope
    )
  );

  // When restoring a track, preserve tokens that are still suppressed by another violated track on the actor.
  const tokensStillViolatedElsewhere = new Set<string>();
  const allProfiles = collectActorInvariantProfiles(dndData, sysContent);
  for (const otherTrack of getActorInvariantTracks(state, actorId)) {
    if (otherTrack.trackId === trackId || otherTrack.status !== 'violated') continue;
    const otherProfile = allProfiles.find((p) => p.profile.trackId === otherTrack.trackId);
    const otherScope: 'temporary' | 'full' = otherTrack.violationScope === 'temporary' ? 'temporary' : 'full';
    for (const tok of computeInvariantProfileSuppressionTokens(
      dndData,
      sysContent,
      otherProfile?.profile,
      otherTrack.trackId,
      otherProfile?.ownerId,
      otherTrack.sourcePathPrefix,
      otherScope
    )) {
      tokensStillViolatedElsewhere.add(tok);
    }
  }

  const prevSuppressed = dndData.suppressedBundleIds ?? [];
  const nextSuppressed =
    newStatus === 'violated'
      ? Array.from(
          new Set([
            ...prevSuppressed.filter((id) => !tokens.has(id) || tokensStillViolatedElsewhere.has(id)),
            ...tokens
          ])
        )
      : prevSuppressed.filter((id) => !tokens.has(id) || tokensStillViolatedElsewhere.has(id));

  let nextData: DnD35EntityData = {
    ...dndData,
    suppressedBundleIds: nextSuppressed
  };

  if (sysContent) {
    const featurePoolSummary = collectActiveClassFeaturesAndPools(
      nextData.tracks,
      nextData.selectedAcfs ?? [],
      sysContent.classes,
      nextData.spentLiteracySkillPoints ?? false,
      nextSuppressed,
      nextData.feats ?? [],
      sysContent.feats,
      getActorTotalHitDice(nextData)
    );
    const hdGrants = syncFeatHdTieredGrantsAndModifiers(nextData, sysContent);
    nextData = {
      ...nextData,
      activeClassFeatures: featurePoolSummary.activeFeatureIds,
      scalingPools: featurePoolSummary.scalingPools,
      temporaryDamageReductions: hdGrants.temporaryDamageReductions
    };
  }

  let nextState = setDnD35EntityData(state, actorId, nextData);
  if (sysContent) {
    nextState = syncActorResourcePoolsComponent(nextState, actorId, nextData, sysContent);
  }
  const actorName = resolveEntityDisplayName(nextState, actorId, `Actor #${actorId}`);
  const label = track?.label ?? matchedProfile?.displayName ?? trackId;

  if (newStatus === 'violated') {
    const forfeitTags = track?.forfeitCompanionTags ?? matchedProfile?.profile.forfeitCompanionTags ?? [];
    if (effectiveScope !== 'temporary' && forfeitTags.length > 0) {
      const forfeitedCompEntityIds: EntityId[] = [];
      for (const comp of nextData.companions ?? []) {
        if (comp.entityId !== undefined && comp.tags.some((t) => forfeitTags.includes(t))) {
          forfeitedCompEntityIds.push(comp.entityId as EntityId);
        }
      }
      for (const eid of nextState.entities) {
        if (eid === actorId) continue;
        const link = getComponent(nextState, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
        if (link?.controllerEntityId === actorId && (link.tags ?? []).some((t) => forfeitTags.includes(t))) {
          if (!forfeitedCompEntityIds.includes(eid)) forfeitedCompEntityIds.push(eid);
        }
      }
      if (forfeitedCompEntityIds.length > 0) {
        const forfeitedSet = new Set(forfeitedCompEntityIds);
        for (const eid of forfeitedCompEntityIds) {
          const compName = resolveEntityDisplayName(nextState, eid, `Companion #${eid}`);
          nextState = removeEntity(nextState, eid);
          nextState = addMessage(
            nextState,
            `${compName} departs because ${actorName} violated ${label}.`,
            MessageLogCategory.System
          );
        }
        const latestMaster = getDnD35EntityData(nextState, actorId);
        nextState = setDnD35EntityData(nextState, actorId, {
          ...latestMaster,
          companions: (latestMaster.companions ?? []).map((c) => {
            if (c.entityId === undefined || !forfeitedSet.has(c.entityId as EntityId)) return c;
            const { entityId: _unlinked, ...rest } = c;
            return rest;
          })
        });
      }
    }

    // Ex-Righteous Cohort cascade: remove exalted feat benefits / mark cohorts when master breaks a vow
    if (matchedProfile?.ownerKind === 'feat') {
      for (const comp of nextData.companions ?? []) {
        if (!comp.entityId || !comp.tags.includes('cohort')) continue;
        const compEntityId = comp.entityId as EntityId;
        const compDnd = getDnD35EntityData(nextState, compEntityId);
        const compExaltedIds = (compDnd.feats ?? []).filter((fid) => isExaltedFeatId(fid, sysContent));
        if (compExaltedIds.length > 0) {
          nextState = setDnD35EntityData(nextState, compEntityId, {
            ...compDnd,
            suppressedBundleIds: Array.from(
              new Set([...(compDnd.suppressedBundleIds ?? []), ...compExaltedIds, 'ex_righteous_cohort'])
            )
          });
          const compName = resolveEntityDisplayName(nextState, compEntityId, 'Cohort');
          nextState = addMessage(
            nextState,
            `${compName} becomes an Ex-Righteous Cohort while ${actorName}'s ${label} remains broken.`,
            MessageLogCategory.System
          );
        }
      }
    }
  } else {
    for (const comp of nextData.companions ?? []) {
      if (!comp.entityId || !comp.tags.includes('cohort')) continue;
      const compEntityId = comp.entityId as EntityId;
      const compDnd = getDnD35EntityData(nextState, compEntityId);
      const compSuppressed = compDnd.suppressedBundleIds ?? [];
      if (compSuppressed.includes('ex_righteous_cohort')) {
        const ownViolatedTokens = new Set<string>();
        const ownProfiles = collectActorInvariantProfiles(compDnd, sysContent);
        for (const ownTrack of getActorInvariantTracks(nextState, compEntityId)) {
          if (ownTrack.status !== 'violated') continue;
          const matchedOwn = ownProfiles.find((p) => p.profile.trackId === ownTrack.trackId);
          for (const tok of computeInvariantProfileSuppressionTokens(
            compDnd,
            sysContent,
            matchedOwn?.profile,
            ownTrack.trackId,
            matchedOwn?.ownerId,
            ownTrack.sourcePathPrefix,
            ownTrack.violationScope === 'temporary' ? 'temporary' : 'full'
          )) {
            ownViolatedTokens.add(tok);
          }
        }
        nextState = setDnD35EntityData(nextState, compEntityId, {
          ...compDnd,
          suppressedBundleIds: compSuppressed.filter((id) => {
            if (id === 'ex_righteous_cohort') return false;
            if (ownViolatedTokens.has(id) || ownViolatedTokens.has(parseParameterizedFeatId(id).baseFeatId)) {
              return true;
            }
            return !isExaltedFeatId(id, sysContent);
          })
        });
      }
    }
    // Re-verify live conditions so raw atoneInvariantTrack calls cannot leave a track active while a live breach persists.
    nextState = evaluateActorAlignmentInvariants(nextState, actorId);
    nextState = evaluateActorGearInvariants(nextState, actorId);
    if ((track?.forfeitCompanionTags?.length ?? matchedProfile?.profile.forfeitCompanionTags?.length ?? 0) > 0) {
      nextState = syncActorCompanionsAndFamiliars(nextState, actorId);
    }
  }

  return nextState;
}

/**
 * Attempts atonement for a violated invariant track after verifying all current gear, alignment,
 * patron, and companion breaches have been rectified.
 */
export function atoneActorInvariantTrack(
  state: GameState,
  actorId: EntityId,
  trackId: string
): { readonly state: GameState; readonly atoned: boolean; readonly blockerReason?: string } {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const dndData = getDnD35EntityData(state, actorId);
  const track = getActorInvariantTracks(state, actorId).find((t) => t.trackId === trackId);
  if (!track || track.status !== 'violated') {
    return { state, atoned: false, blockerReason: 'Track is not currently violated.' };
  }
  if (!track.atoneable) {
    return { state, atoned: false, blockerReason: `${track.label} cannot be restored through atonement.` };
  }

  const profileEntry = collectActorInvariantProfiles(dndData, sysContent).find((p) => p.profile.trackId === trackId);
  if (profileEntry && sysContent) {
    const liveBreach = findActorLiveConditionBreach(state, actorId, dndData, sysContent, profileEntry.profile, track);
    if (liveBreach) {
      return {
        state,
        atoned: false,
        blockerReason: `Must first rectify ongoing violation: ${liveBreach}`
      };
    }

    const inventory = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    const equipment = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const equippedIds = new Set<EntityId>();
    const inspectedIds = new Set<EntityId>();
    for (const slot of equipment?.slots ?? []) {
      if (slot.equippedItem !== null && slot.suppressed !== true) {
        equippedIds.add(slot.equippedItem);
        inspectedIds.add(slot.equippedItem);
      }
    }
    for (const id of inventory?.items ?? []) inspectedIds.add(id);

    for (const itemId of inspectedIds) {
      const breach = evaluateItemAgainstInvariantRule(
        state,
        itemId,
        profileEntry.profile.watchedRules,
        equippedIds.has(itemId)
      );
      if (breach) {
        return { state, atoned: false, blockerReason: `Must discard offending gear first: ${breach}` };
      }
    }
  }

  let preState = state;
  if (track.lockedUntilTurn !== undefined) {
    const { lockedUntilTurn: _clearLock, ...unlockedTrack } = track;
    preState = upsertInvariantTrack(preState, actorId, unlockedTrack);
  }
  const res = atoneInvariantTrack(preState, actorId, trackId);
  return {
    state: res.state,
    atoned: res.restored,
    ...(res.reason !== undefined ? { blockerReason: res.reason } : {})
  };
}

/**
 * Evaluates proximity-based *Aura of Menace* (Sanctified Creature) and *Aura of Calm* (Vow of Peace)
 * around `subjectId` whenever turns start or actors step within `20 ft`.
 */
export function evaluatePeaceAndMenaceAuras(
  state: GameState,
  subjectId: EntityId,
  options?: { readonly forcedSaveRoll?: number | undefined }
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return state;

  const subjectFighter = getComponent(state, subjectId, ComponentType.Fighter) as FighterComponent | undefined;
  const subjectPos = getComponent(state, subjectId, ComponentType.Position) as PositionComponent | undefined;
  if (!subjectFighter || subjectFighter.hp <= 0 || !subjectPos) return state;

  let nextState = state;

  // Evaluate both: subject entering another source's aura, AND subject projecting an aura onto neighbors.
  for (const sourceId of nextState.entities) {
    if (sourceId === subjectId) continue;
    const sourceFighter = getComponent(nextState, sourceId, ComponentType.Fighter) as FighterComponent | undefined;
    const sourcePos = getComponent(nextState, sourceId, ComponentType.Position) as PositionComponent | undefined;
    if (!sourceFighter || sourceFighter.hp <= 0 || !sourcePos) continue;

    nextState = evaluateSourceAuraPairAgainstTarget(nextState, sourceId, subjectId, sysContent, options);
    nextState = evaluateSourceAuraPairAgainstTarget(nextState, subjectId, sourceId, sysContent, options);
  }

  return nextState;
}

/** Turns per in-game hour at 6 seconds per round (`600`). */
const TURNS_PER_HOUR = 600;

/**
 * Resolves melee-hit Exalted and Aura triggers in one clean helper invoked by `combat_exchange_pipeline.ts`:
 * 1. Breaks any active `breakOnHitSourceEntityId === defenderId` Aura of Menace penalty & grants 24h immunity.
 * 2. Triggers Vow of Peace weapon shattering on manufactured weapons striking the defender.
 * 3. Triggers Touch of Golden Ice ravage on Evil creatures struck by unarmed/natural attacks.
 * 4. Checks combat action invariants (`no_lethal_harm_on_*`) on the attacker.
 */
export function resolveMeleeHitExaltedAndAuraTriggers(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly isUnarmed: boolean;
  readonly isNaturalWeapon: boolean;
  readonly weaponEntityId?: EntityId | undefined;
  readonly totalDamageDealt: number;
  readonly isLethalDamage: boolean;
  readonly forcedSaveRoll?: number | undefined;
}): GameState {
  let nextState = clearBreakOnHitAurasAndGrantImmunity(params.state, params.attackerId, params.defenderId);
  const sysContent = getDnD35SystemContent(nextState.campaign);
  if (!sysContent) return nextState;

  const attackerDnd = getDnD35EntityData(nextState, params.attackerId);
  const defenderDnd = getDnD35EntityData(nextState, params.defenderId);
  const attackerSuppressed = attackerDnd.suppressedBundleIds ?? [];
  const defenderSuppressed = defenderDnd.suppressedBundleIds ?? [];

  // 2. Vow of Peace: Shatter Weapons striking the vowed defender
  const isManufacturedWeaponStrike =
    !params.isNaturalWeapon && !params.isUnarmed && params.weaponEntityId !== undefined;
  if (isManufacturedWeaponStrike && params.weaponEntityId !== undefined) {
    for (const rawFeatId of defenderDnd.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
      const shatterSpec = featDef?.shatterAttackingWeapons;
      if (!shatterSpec || !featDef) continue;
      if (
        defenderSuppressed.includes(featDef.id) ||
        (featDef.invariantProfile && defenderSuppressed.includes(featDef.invariantProfile.trackId))
      ) {
        continue;
      }

      const defHd = getActorTotalHitDice(defenderDnd);
      const abMod = computeAbilityModifier(
        computeEffectiveAbilityScore(defenderDnd.abilityScores[shatterSpec.abilityMod])
      );
      const dc = shatterSpec.dcBase + (shatterSpec.hdHalfScaling ? Math.floor(defHd / 2) : 0) + abMod;

      const attEquip = getComponent(nextState, params.attackerId, ComponentType.Equipment) as
        EquipmentComponent | undefined;
      const itemComp = getComponent(nextState, params.weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
      const enhancementSaveBonus = itemComp?.enhancementBonus ?? 0;
      const saveMod =
        resolveTargetSaveModifier(nextState, params.attackerId, shatterSpec.saveType, attackerDnd) +
        enhancementSaveBonus;

      const saveRes = resolveActorSavingThrow({
        state: nextState,
        entityId: params.attackerId,
        saveType: shatterSpec.saveType,
        saveModifier: saveMod,
        dc,
        saveEffect: 'negates',
        effectId: 'vow_shatter_weapons',
        effectTags: ['su', 'shatter_weapon'],
        sourceEntityId: params.defenderId,
        ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
      });
      nextState = saveRes.state;
      const weaponName =
        (itemComp ? nextState.campaign.items[itemComp.itemId]?.name : undefined) ??
        resolveEntityDisplayName(nextState, params.weaponEntityId, 'weapon');
      const defenderName = resolveEntityDisplayName(nextState, params.defenderId, `Creature #${params.defenderId}`);

      if (!saveRes.success) {
        if (attEquip) {
          nextState = addComponent(nextState, params.attackerId, {
            ...attEquip,
            slots: attEquip.slots.map((s) =>
              s.equippedItem === params.weaponEntityId ? { ...s, equippedItem: null } : s
            )
          });
        }
        const attInv = getComponent(nextState, params.attackerId, ComponentType.Inventory) as
          InventoryComponent | undefined;
        if (attInv) {
          nextState = addComponent(nextState, params.attackerId, {
            ...attInv,
            items: attInv.items.filter((id) => id !== params.weaponEntityId)
          });
        }
        nextState = addMessage(
          nextState,
          `${weaponName} shatters upon striking ${defenderName}'s Vow of Peace aura (Fort DC ${dc})!`,
          MessageLogCategory.CombatHit
        );
      } else {
        nextState = addMessage(
          nextState,
          `${weaponName} resists shattering against ${defenderName}'s Vow of Peace (Fort DC ${dc}).`,
          MessageLogCategory.CombatMiss
        );
      }
      break;
    }
  }

  // 3. Touch of Golden Ice (Ravage against Evil creatures struck unarmed/natural)
  const isUnarmedOrNatural = params.isUnarmed || params.isNaturalWeapon;
  const defenderSelfTags = projectDnD35ActorSemanticTags(
    defenderDnd,
    [],
    undefined,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats
  );
  for (const rawFeatId of attackerDnd.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
    const ravage = featDef?.ravageEffect;
    if (!ravage || !featDef) continue;
    if (
      attackerSuppressed.includes(featDef.id) ||
      (featDef.invariantProfile && attackerSuppressed.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }
    if (ravage.delivery === 'unarmed_or_natural_hit' && !isUnarmedOrNatural) continue;
    if (!ravage.requiredTargetTagsAny.some((tag) => defenderSelfTags.includes(tag))) continue;

    const latestDefenderDnd = getDnD35EntityData(nextState, params.defenderId);
    const isImmune =
      (!ravage.bypassPoisonImmunity && latestDefenderDnd.immunities.includes('poison')) ||
      latestDefenderDnd.abilityScores.con.base === null ||
      latestDefenderDnd.abilityScores[ravage.abilityDamageStat]?.base === null;
    if (isImmune) continue;

    const defSaveMod = resolveTargetSaveModifier(nextState, params.defenderId, ravage.saveType, latestDefenderDnd);
    const saveRes = resolveActorSavingThrow({
      state: nextState,
      entityId: params.defenderId,
      saveType: ravage.saveType,
      saveModifier: defSaveMod,
      dc: ravage.dc,
      saveEffect: 'negates',
      effectId: `feat:${featDef.id}/ravage`,
      effectTags: ['ravage', 'exalted', 'good'],
      sourceEntityId: params.attackerId,
      ...(params.forcedSaveRoll !== undefined ? { forcedNaturalRoll: params.forcedSaveRoll } : {})
    });
    nextState = saveRes.state;
    const defenderName = resolveEntityDisplayName(nextState, params.defenderId, `Creature #${params.defenderId}`);

    if (!saveRes.success) {
      const chaBonus = ravage.addSourceCharismaBonus
        ? Math.max(0, computeAbilityModifier(computeEffectiveAbilityScore(attackerDnd.abilityScores.cha)))
        : 0;
      const evilTierBonus =
        defenderSelfTags.includes(DND35E_CREATURE_TYPE_TAG.Outsider) ||
        defenderSelfTags.includes(DND35E_CREATURE_TYPE_TAG.Undead)
          ? ravage.extraEvilTierBonusDamage * 2
          : ravage.extraEvilTierBonusDamage;
      const initialRoll = Math.max(1, evaluateDiceExpression(ravage.initialDice).total);
      const totalAbilityDmg = initialRoll + chaBonus + evilTierBonus;
      const curAb = latestDefenderDnd.abilityScores[ravage.abilityDamageStat];
      if (curAb && curAb.base !== null) {
        nextState = setDnD35EntityData(nextState, params.defenderId, {
          ...latestDefenderDnd,
          abilityScores: {
            ...latestDefenderDnd.abilityScores,
            [ravage.abilityDamageStat]: { ...curAb, damage: curAb.damage + totalAbilityDmg }
          }
        });
      }
      nextState = applyStatusEffect(
        nextState,
        params.defenderId,
        ravage.conditionId,
        ravage.secondaryDelayRounds,
        params.attackerId,
        undefined,
        {
          displayName: featDef.name,
          sourcePath: `feat:${featDef.id}/ravage`,
          casterLevel: chaBonus,
          polarity: 'debuff'
        }
      );
      nextState = addMessage(
        nextState,
        `${defenderName} fails save vs ${featDef.name} (DC ${ravage.dc}), taking ${totalAbilityDmg} ${ravage.abilityDamageStat.toUpperCase()} damage!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  // 4. Check combat action invariants on attacker
  if (params.totalDamageDealt > 0) {
    nextState = evaluateActorCombatActionInvariants(nextState, params.attackerId, params.defenderId, {
      isLethal: params.isLethalDamage
    });
  }

  return nextState;
}

function evaluateSourceAuraPairAgainstTarget(
  state: GameState,
  sourceId: EntityId,
  targetId: EntityId,
  sysContent: Readonly<DnD35SystemContent>,
  options?: { readonly forcedSaveRoll?: number | undefined }
): GameState {
  if (!isHostile(state, sourceId, targetId)) return state;
  const sourcePos = getComponent(state, sourceId, ComponentType.Position) as PositionComponent | undefined;
  const targetPos = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
  if (!sourcePos || !targetPos) return state;
  const distFt = measureFootprintToFootprintDistanceFt(
    sourcePos.x,
    sourcePos.y,
    sourcePos.footprintWidth ?? 1,
    sourcePos.footprintHeight ?? 1,
    targetPos.x,
    targetPos.y,
    targetPos.footprintWidth ?? 1,
    targetPos.footprintHeight ?? 1
  );
  const sourceDnd = getDnD35EntityData(state, sourceId);
  const targetDnd = getDnD35EntityData(state, targetId);
  const suppressed = sourceDnd.suppressedBundleIds ?? [];

  let nextState = state;
  const sourceSelfTags = projectDnD35ActorSemanticTags(
    sourceDnd,
    [],
    undefined,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats
  );

  // 1. Declarative Aura of Menace from templates (e.g. Sanctified Creature)
  for (const tplId of sourceDnd.appliedTemplateIds ?? []) {
    if (suppressed.includes(tplId)) continue;
    const menace = sysContent.templates?.[tplId]?.auraOfMenace;
    if (!menace || distFt > menace.radiusFt) continue;

    const immunityKey = `${menace.auraId}:${sourceId}`;
    const immuneUntil = targetDnd.auraImmunityUntilTurnBySource?.[immunityKey] ?? -1;
    if (immuneUntil > nextState.globalTurn) continue;

    const targetStatuses = getComponent(nextState, targetId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (
      targetStatuses?.activeEffects.some(
        (e) => e.effectId === menace.auraId && e.sourceEntityId === sourceId && e.duration > 0
      )
    ) {
      continue;
    }

    const totalHd = getActorTotalHitDice(sourceDnd);
    const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(sourceDnd.abilityScores.cha));
    const dc = BASE_SAVE_DC + Math.floor(totalHd / 2) + chaMod;
    const saveMod = resolveTargetSaveModifier(nextState, targetId, menace.saveType, targetDnd);

    const saveRes = resolveActorSavingThrow({
      state: nextState,
      entityId: targetId,
      saveType: menace.saveType,
      saveModifier: saveMod,
      dc,
      saveEffect: 'negates',
      effectId: menace.auraId,
      effectTags: ['aura', 'su', 'mind_affecting'],
      sourceEntityId: sourceId,
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    nextState = saveRes.state;
    const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);
    const sourceName = resolveEntityDisplayName(nextState, sourceId, `Creature #${sourceId}`);
    const immunityTurns = menace.immunityCooldownHours * TURNS_PER_HOUR;
    const durationTurns = menace.durationHours * TURNS_PER_HOUR;

    if (saveRes.success) {
      const latestTgt = getDnD35EntityData(nextState, targetId);
      nextState = setDnD35EntityData(nextState, targetId, {
        ...latestTgt,
        auraImmunityUntilTurnBySource: {
          ...(latestTgt.auraImmunityUntilTurnBySource ?? {}),
          [immunityKey]: nextState.globalTurn + immunityTurns
        }
      });
      nextState = addMessage(
        nextState,
        `${targetName} resists ${sourceName}'s ${menace.name} (DC ${dc})!`,
        MessageLogCategory.CombatMiss
      );
    } else {
      nextState = applyStatusEffect(nextState, targetId, menace.auraId, durationTurns, sourceId, undefined, {
        displayName: menace.name,
        sourcePath: `template:${tplId}/${menace.auraId}`,
        polarity: 'debuff',
        ...(menace.breakOnTargetHit ? { breakOnHitSourceEntityId: sourceId } : {})
      });
      nextState = addMessage(
        nextState,
        `${targetName} falters under ${sourceName}'s ${menace.name} (-2 attack, AC, saves)!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  // 2. Declarative Aura of Calm from active Feats (`aura:peace_calm` / `trait:aura_of_calm`)
  if (sourceSelfTags.includes(DND35E_TRAIT_TAG.AuraOfCalm) && distFt <= DEFAULT_PEACE_CALM_AURA_RADIUS_FT) {
    const immunityKey = `calm_emotions:${sourceId}`;
    const latestTgt = getDnD35EntityData(nextState, targetId);
    const immuneUntil = latestTgt.auraImmunityUntilTurnBySource?.[immunityKey] ?? -1;
    const alreadyCalmed = latestTgt.conditions.includes('calmed');
    const isMindAffectingImmune = latestTgt.immunities.includes('mind_affecting');
    if (immuneUntil <= nextState.globalTurn && !alreadyCalmed && !isMindAffectingImmune) {
      const totalHd = getActorTotalHitDice(sourceDnd);
      const chaMod = computeAbilityModifier(computeEffectiveAbilityScore(sourceDnd.abilityScores.cha));
      const targetSelfTags = projectDnD35ActorSemanticTags(
        latestTgt,
        [],
        undefined,
        sysContent.classes,
        sysContent.skills,
        sysContent.domains,
        sysContent.feats
      );
      const featDcBonus = resolveActorSaveDcBonusFromModifiers(
        sourceDnd,
        sysContent,
        sourceSelfTags,
        targetSelfTags,
        AURA_OF_CALM_EFFECT_TAGS
      );
      const dc = BASE_SAVE_DC + Math.floor(totalHd / 2) + chaMod + featDcBonus;
      const willMod = resolveTargetSaveModifier(nextState, targetId, 'will', latestTgt);
      const saveRes = resolveActorSavingThrow({
        state: nextState,
        entityId: targetId,
        saveType: 'will',
        saveModifier: willMod,
        dc,
        saveEffect: 'negates',
        effectId: 'aura:calm',
        effectTags: AURA_OF_CALM_EFFECT_TAGS,
        sourceEntityId: sourceId,
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      nextState = saveRes.state;
      const targetName = resolveEntityDisplayName(nextState, targetId, `Creature #${targetId}`);
      const sourceName = resolveEntityDisplayName(nextState, sourceId, `Creature #${sourceId}`);

      if (saveRes.success) {
        const refreshedTgt = getDnD35EntityData(nextState, targetId);
        nextState = setDnD35EntityData(nextState, targetId, {
          ...refreshedTgt,
          auraImmunityUntilTurnBySource: {
            ...(refreshedTgt.auraImmunityUntilTurnBySource ?? {}),
            [immunityKey]: nextState.globalTurn + AURA_IMMUNITY_DURATION_TURNS
          }
        });
      } else {
        const refreshedTgt = getDnD35EntityData(nextState, targetId);
        nextState = setDnD35EntityData(nextState, targetId, {
          ...refreshedTgt,
          conditions: applyConditionWithEscalation(refreshedTgt.conditions, 'calmed')
        });
        nextState = applyStatusEffect(nextState, targetId, 'calmed', 10, sourceId, undefined, {
          displayName: 'Aura of Calm',
          linkedConditionId: 'calmed',
          polarity: 'debuff',
          replaceExisting: true,
          sourcePath: `aura:calm/${sourceId}`
        });
        nextState = addMessage(
          nextState,
          `${targetName} is pacified by ${sourceName}'s Aura of Calm (DC ${dc})!`,
          MessageLogCategory.CombatHit
        );
      }
    }
  }

  return nextState;
}

/**
 * Resolves the secondary ability-damage saving throw when a declarative Exalted Ravage status
 * (e.g., *Touch of Golden Ice* after `secondaryDelayRounds`) expires on `entityId`.
 */
export function resolveExpiredRavageSecondarySave(
  state: GameState,
  entityId: EntityId,
  expiredEffect: ActiveStatusEffect,
  options?: { readonly forcedSaveRoll?: number | undefined }
): GameState {
  const match = /^feat:([^/]+)\/ravage$/.exec(expiredEffect.sourcePath ?? '');
  if (!match) return state;
  const featId = match[1]!;
  const sysContent = getDnD35SystemContent(state.campaign);
  const featDef = sysContent?.feats?.[featId];
  const ravage = featDef?.ravageEffect;
  if (!featDef || !ravage || !ravage.secondaryDice) return state;

  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter || fighter.hp <= 0) return state;

  const targetDnd = getDnD35EntityData(state, entityId);
  const targetDag = evaluateDnD35eEntityDAG(state, entityId);
  const effectiveImmunities = targetDag?.dndData.immunities ?? targetDnd.immunities;
  const isImmune =
    (!ravage.bypassPoisonImmunity && effectiveImmunities.includes('poison')) ||
    targetDnd.abilityScores.con.base === null ||
    targetDnd.abilityScores[ravage.abilityDamageStat]?.base === null;
  if (isImmune) return state;

  const saveMod = resolveTargetSaveModifier(state, entityId, ravage.saveType, targetDnd);
  const saveRes = resolveActorSavingThrow({
    state,
    entityId,
    saveType: ravage.saveType,
    saveModifier: saveMod,
    dc: ravage.dc,
    saveEffect: 'negates',
    effectId: `feat:${featDef.id}/ravage_secondary`,
    effectTags: ['ravage', 'exalted', 'good'],
    ...(expiredEffect.sourceEntityId !== undefined ? { sourceEntityId: expiredEffect.sourceEntityId } : {}),
    ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
  });
  let nextState = saveRes.state;
  const targetName = resolveEntityDisplayName(nextState, entityId, `Creature #${entityId}`);
  if (saveRes.success) {
    return addMessage(
      nextState,
      `${targetName} resists secondary ${featDef.name} ravage (DC ${ravage.dc}).`,
      MessageLogCategory.CombatMiss
    );
  }

  let chaBonus = expiredEffect.casterLevel ?? 0;
  if (ravage.addSourceCharismaBonus && expiredEffect.sourceEntityId !== undefined) {
    const srcDnd = getDnD35EntityData(nextState, expiredEffect.sourceEntityId);
    if (srcDnd.abilityScores.cha.base !== null) {
      chaBonus = Math.max(0, computeAbilityModifier(computeEffectiveAbilityScore(srcDnd.abilityScores.cha)));
    }
  }
  const targetSelfTags = projectDnD35ActorSemanticTags(
    targetDnd,
    [],
    undefined,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats
  );
  const evilTierBonus =
    targetSelfTags.includes('type:outsider') || targetSelfTags.includes('type:undead')
      ? ravage.extraEvilTierBonusDamage * 2
      : ravage.extraEvilTierBonusDamage;
  const secondaryRoll = Math.max(1, evaluateDiceExpression(ravage.secondaryDice).total);
  const totalAbilityDmg = secondaryRoll + chaBonus + evilTierBonus;
  const latestTgt = getDnD35EntityData(nextState, entityId);
  const curAb = latestTgt.abilityScores[ravage.abilityDamageStat];
  if (curAb && curAb.base !== null) {
    nextState = setDnD35EntityData(nextState, entityId, {
      ...latestTgt,
      abilityScores: {
        ...latestTgt.abilityScores,
        [ravage.abilityDamageStat]: { ...curAb, damage: curAb.damage + totalAbilityDmg }
      }
    });
  }
  return addMessage(
    nextState,
    `[Ravage Secondary] ${targetName} fails secondary save vs ${featDef.name} (DC ${ravage.dc}), taking ${totalAbilityDmg} ${ravage.abilityDamageStat.toUpperCase()} damage!`,
    MessageLogCategory.CombatHit
  );
}

/**
 * When `attackerId` lands a hit on `defenderId`, breaks any active aura penalties tied to
 * `breakOnHitSourceEntityId === defenderId` (e.g. Aura of Menace) and grants 24h immunity.
 */
export function clearBreakOnHitAurasAndGrantImmunity(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId
): GameState {
  const statuses = getComponent(state, attackerId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) return state;

  const broken = statuses.activeEffects.filter((e) => e.breakOnHitSourceEntityId === defenderId);
  if (broken.length === 0) return state;

  const remaining = statuses.activeEffects.filter((e) => e.breakOnHitSourceEntityId !== defenderId);
  let nextState = addComponent(state, attackerId, { ...statuses, activeEffects: remaining });

  const dndData = getDnD35EntityData(nextState, attackerId);
  const nextImmunity = { ...(dndData.auraImmunityUntilTurnBySource ?? {}) };
  for (const eff of broken) {
    nextImmunity[`${eff.effectId}:${defenderId}`] = nextState.globalTurn + AURA_IMMUNITY_DURATION_TURNS;
  }
  nextState = setDnD35EntityData(nextState, attackerId, {
    ...dndData,
    auraImmunityUntilTurnBySource: nextImmunity
  });
  const attackerName = resolveEntityDisplayName(nextState, attackerId, `Creature #${attackerId}`);
  const defenderName = resolveEntityDisplayName(nextState, defenderId, `Creature #${defenderId}`);
  nextState = addMessage(
    nextState,
    `${attackerName} breaks ${defenderName}'s Aura of Menace by landing a blow (immune for 24 hours).`,
    MessageLogCategory.System
  );
  return nextState;
}
