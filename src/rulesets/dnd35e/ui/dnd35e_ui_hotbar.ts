/**
 * @file Pure hotbar and stance-mode projection helpers for the D&D 3.5e Cartridge UI Adapter.
 * Projects combat stances, activated class/domain abilities, and the 12-slot NWN2-style hotbar from live ECS state.
 */

import { buildItemAbilityEffectId } from '../../../constants/protocol_keys.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  type ConsoleStanceGroupOption,
  canUseTriggeredReactionThisRound,
  projectConsoleStanceSelfTags,
  resolveActiveStancesInGroup
} from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PointAllocationComponent,
  type ResourcePoolComponent,
  type ResourcePoolEntry,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { UIActionEconomyPip, UIHotbarSlot, UIStanceModeEntry } from '../../../types/ui_adapter.types.ts';
import { getPoolActionDescriptor, resolvePoolTargetingMeta } from '../combat/pool_action_descriptors.ts';
import { MARTIAL_RECOVERY_POLICY_UNITS, resolveDeckRecoveryMode } from '../combat/maneuver_recovery.ts';
import { isHandWieldSlot } from '../../../utils/equipment.ts';
import { canAffordActionCost, canMakeAttackOfOpportunity } from '../action_economy.ts';
import { validateCapabilityActionCost } from '../capabilities/capability_action_economy.ts';
import { extractActorTacticalDials, resolveEffectiveTacticalDialEvaluation } from '../combat/tactical_doctrine.ts';
import { DND35E_GAZE_DEFENSE_STANCE_OPTIONS } from '../combat/gaze_defense.ts';
import {
  DND35E_INCARNUM_KEY,
  DND35E_MANEUVER_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_SLA_KEY,
  DND35E_SPECIAL_ATTACK_KEY,
  DND35E_SPELL_KEY
} from '../constants/protocol_keys.constants.ts';
import { collectActorSpecialAttackUnits } from '../effect_bundle.ts';
import { collectActiveSpellActivatedAbilities, collectActiveSpellStanceOptions } from '../magic/spell_effects.ts';
import { BREATH_WEAPON_POOL_PREFIX, resolveActorBreathWeaponModes } from '../families/dragon_tier_effects.ts';
import { resolveSoulmeldTeleportProfile } from '../magic/incarnum.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { collectItemEnhancementIds, resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import {
  buildChannelSpellPickerCandidates,
  findActiveChannelSpellProfile,
  findPrimaryMeleeWeaponEntityId
} from '../magic/channel_spell.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor,
  resolveEffectivePoolActionCost,
  resolveResourcePoolActionCost
} from '../progression/ledger_resource_pools.ts';
import { getDnD35ItemDefinition, getDnD35ItemsRegistry } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import {
  type DnD35ClassDefinition,
  type DnD35EffectBundle,
  type DnD35FeatDefinition,
  type DnD35PsionicMantleDefinition,
  type DnD35SkillDefinition,
  getDnD35SystemContent,
  getLastLoadedDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { mapEntityItemToUI } from './dnd35e_ui_projection.ts';

const HOTBAR_SLOT_COUNT = 12;

const ACTION_COST_LABELS: Readonly<Record<NonNullable<ResourcePoolEntry['actionCost']>, string>> = {
  standard: 'Standard Action',
  move: 'Move Action',
  full_round: 'Full-Round Action',
  swift: 'Swift Action',
  immediate: 'Immediate Action',
  free: 'Free Action',
  none: 'Passive'
};

/** Resolves declaratively from loaded `skills/*.json` definitions whether a skill is actively usable from UI. */
export function isSkillUsableActive(
  skillId: string,
  sysSkills?: Readonly<Record<string, DnD35SkillDefinition>>
): boolean {
  const def = (sysSkills ?? getLastLoadedDnD35SystemContent()?.skills)?.[skillId];
  return def !== undefined && (def.isUsableActive === true || def.activeVerb !== undefined);
}

/** Projects dynamic combat stances and toggle groups (excluding activated daily-use resource pools). */
export function buildActorStanceModes(
  dndData: Partial<DnD35EntityData>,
  bab = 0,
  doctrine?: TacticalDoctrineComponent,
  _resourcePools?: ResourcePoolComponent,
  sysFeats?: Readonly<Record<string, DnD35FeatDefinition>>,
  auraStanceOptions?: ReadonlyArray<ConsoleStanceGroupOption>,
  sysClasses?: Readonly<Record<string, DnD35ClassDefinition>>,
  canToggle2HGrip = false,
  selfTags?: ReadonlyArray<string>,
  sysMantles?: Readonly<Record<string, DnD35PsionicMantleDefinition>>
): ReadonlyArray<UIStanceModeEntry> {
  const modes: UIStanceModeEntry[] = [];
  const addedModeIds = new Set<string>();
  const addMode = (id: string, label: string, isActive: boolean, tooltipText: string, groupId?: string): void => {
    if (addedModeIds.has(id)) return;
    addedModeIds.add(id);
    modes.push({ id, label, isActive, ...(groupId ? { groupId } : {}), tooltipText });
  };

  for (const dial of extractActorTacticalDials(
    dndData.feats ?? [],
    sysFeats,
    dndData.suppressedBundleIds ?? [],
    selfTags
  )) {
    const settingVal = doctrine?.settings?.[dial.abilityId] ?? doctrine?.settings?.[`${dial.abilityId}_dial`];
    let currentVal = typeof settingVal === 'number' ? settingVal : 0;
    if (currentVal === 0 && dial.legacyPropertyKey !== undefined && doctrine) {
      const legacyVal = doctrine[dial.legacyPropertyKey];
      if (typeof legacyVal === 'number') currentVal = legacyVal;
    }
    const evaluated = resolveEffectiveTacticalDialEvaluation(dial, currentVal, bab, selfTags);
    const maxVal = evaluated.maxCap;
    const label = dial.name ?? dial.abilityId.replace(/_/g, ' ');
    const bonusNote = evaluated.extraAcDelta > 0 ? `, +${evaluated.extraAcDelta} Dodge AC synergy` : '';
    addedModeIds.add(dial.abilityId);
    modes.push({
      id: dial.abilityId,
      label,
      isActive: currentVal > 0,
      numericValue: currentVal,
      minNumericValue: dial.min,
      maxNumericValue: maxVal,
      tooltipText: `${label} (Current: ${currentVal}, Max: ${maxVal}${bonusNote})`
    });
  }

  const is2H = doctrine?.gripMode === 'two_handed';
  const fDef = doctrine?.fightingDefensively ?? false;
  const tDef = doctrine?.totalDefense ?? false;
  addMode('fighting_defensively', 'Fighting Def', fDef, 'Fighting Defensively (-4 Atk, +2 AC)');
  addMode('total_defense', 'Total Def', tDef, 'Total Defense (+4 Dodge AC, Standard)');
  if (canToggle2HGrip) {
    addMode('two_handed_grip', is2H ? '2H Grip' : '1H Grip', is2H, 'Toggle Grip Mode (1H vs 2H)');
  }

  const activeGroups = doctrine?.activeStanceGroups ?? {};
  const effectiveSelfTags = selfTags ?? (dndData.activeClassFeatures ?? []).map((f) => `feature:${f}`);
  const effectiveClasses = sysClasses ?? getLastLoadedDnD35SystemContent()?.classes;
  for (const featureId of dndData.activeClassFeatures ?? []) {
    for (const track of dndData.tracks ?? []) {
      const detail = effectiveClasses?.[track.trackId]?.featureDetails?.[featureId];
      if (!detail) continue;
      const classLevel = Math.max(1, track.levels);
      for (const act of detail.activatedAbilities ?? []) {
        if (act.minClassLevel !== undefined && classLevel < act.minClassLevel) continue;
        if (act.requiredSelfTagsAny && !act.requiredSelfTagsAny.some((t) => effectiveSelfTags.includes(t))) continue;
        const label = act.shortLabel ?? act.name;
        const tooltip = act.description ?? act.name;
        if (act.doctrineToggleKey === 'decisiveStrike') {
          addMode(act.abilityId, label, (doctrine?.decisiveStrike ?? false) && !tDef, tooltip);
        } else if (act.doctrineToggleKey === 'whirlingFrenzy') {
          addMode(act.abilityId, label, doctrine?.whirlingFrenzy ?? false, tooltip);
        } else if (act.toggleGroup) {
          const activeList = activeGroups[act.toggleGroup] ?? [];
          const shortKey = act.abilityId.startsWith(`${featureId}_`)
            ? act.abilityId.slice(featureId.length + 1)
            : act.abilityId;
          const isActive =
            activeList.length > 0
              ? activeList.includes(act.abilityId) || activeList.includes(shortKey)
              : act.isDefaultInGroup === true;
          addMode(act.abilityId, label, isActive, tooltip, act.toggleGroup);
        }
      }
    }
  }

  const effectiveFeats = sysFeats ?? getLastLoadedDnD35SystemContent()?.feats;
  for (const featId of dndData.feats ?? []) {
    const featDef = effectiveFeats?.[featId];
    const featAbilities = [
      ...(featDef?.activatedAbilities ?? []),
      ...(featDef?.effectBundle?.activatedAbilities ?? [])
    ];
    for (const act of featAbilities) {
      if (act.requiredSelfTagsAny && !act.requiredSelfTagsAny.some((t) => effectiveSelfTags.includes(t))) continue;
      if (act.toggleGroup) {
        const activeList = activeGroups[act.toggleGroup] ?? [];
        const isActive = activeList.length > 0 ? activeList.includes(act.abilityId) : act.isDefaultInGroup === true;
        addMode(
          act.abilityId,
          act.shortLabel ?? act.name,
          isActive,
          act.description ?? `${act.name} (${act.toggleGroup})`,
          act.toggleGroup
        );
      }
    }
  }

  const effectiveMantles = sysMantles ?? getLastLoadedDnD35SystemContent()?.mantles;
  for (const mantleId of dndData.mantles ?? []) {
    const mantleDef = effectiveMantles?.[mantleId];
    for (const act of mantleDef?.grantedPowerBundle?.activatedAbilities ?? []) {
      if (act.requiredSelfTagsAny && !act.requiredSelfTagsAny.some((t) => effectiveSelfTags.includes(t))) continue;
      if (act.toggleGroup) {
        const activeList = activeGroups[act.toggleGroup] ?? [];
        const isActive = activeList.length > 0 ? activeList.includes(act.abilityId) : act.isDefaultInGroup === true;
        addMode(
          act.abilityId,
          act.shortLabel ?? act.name,
          isActive,
          act.description ?? `${act.name} (${act.toggleGroup})`,
          act.toggleGroup
        );
      }
    }
  }

  const mergedStanceOptions = [...(auraStanceOptions ?? []), ...DND35E_GAZE_DEFENSE_STANCE_OPTIONS];
  for (const opt of mergedStanceOptions) {
    const isActive = resolveActiveStancesInGroup(doctrine, opt.groupId, mergedStanceOptions, true).includes(
      opt.stanceId
    );
    addMode(opt.stanceId, opt.label, isActive, opt.tooltipText ?? `${opt.label} (${opt.groupId})`, opt.groupId);
  }

  const effectiveManeuvers = getLastLoadedDnD35SystemContent()?.maneuvers;
  const activeMartialStanceIds = activeGroups[DND35E_MANEUVER_KEY.StanceGroupMartial] ?? [];
  for (const stanceId of dndData.knownStances ?? []) {
    const mDef = effectiveManeuvers?.[stanceId];
    if (!mDef || mDef.maneuverType !== 'stance') continue;
    addMode(
      stanceId,
      mDef.name,
      activeMartialStanceIds.includes(stanceId),
      `${mDef.name} (${mDef.discipline.replace(/_/g, ' ')} Lv ${mDef.level} Stance): ${mDef.description}`,
      DND35E_MANEUVER_KEY.StanceGroupMartial
    );
  }
  return modes;
}

function getPoolAbilityIcon(poolId: string): string {
  if (poolId.startsWith(DND35E_SLA_KEY.PoolPrefix)) return '✨';
  const n = poolId.toLowerCase();
  if (n.includes('turn') || n.includes('rebuke')) return '☀️';
  if (n.includes('rage')) return '🔥';
  if (n.includes('lay_on_hands') || n.includes('heal')) return '💛';
  return n.includes('smite') ? '⚡' : '🌟';
}

/** Builds the 12-slot NWN2-style hotbar dynamically from equipped weapons, spells, resource abilities, skills, and consumables. */
export function buildActorHotbarSlots(
  dndData: Partial<DnD35EntityData> & { readonly resourcePools?: ResourcePoolComponent | undefined },
  state?: GameState,
  entityId?: EntityId,
  resourcePools?: ResourcePoolComponent
): ReadonlyArray<UIHotbarSlot> {
  const candidates: Array<Omit<UIHotbarSlot, 'slotIndex' | 'keyLabel'>> = [];
  const pushCand = (
    label: string,
    iconUrl: string,
    tooltipTitle: string,
    actionPayload: NonNullable<UIHotbarSlot['actionPayload']>,
    isDisabled?: boolean
  ): void => {
    candidates.push({
      label,
      iconUrl,
      tooltipTitle,
      actionPayload,
      ...(isDisabled !== undefined ? { isDisabled } : {})
    });
  };
  const sys = (state ? getDnD35SystemContent(state.campaign) : null) ?? getLastLoadedDnD35SystemContent() ?? undefined;
  const equip =
    state && entityId !== undefined
      ? (getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined)
      : undefined;
  const seenHandItemIds = new Set<EntityId>();
  for (const slot of equip?.slots ?? []) {
    if (!state || !isHandWieldSlot(slot) || slot.equippedItem === null || seenHandItemIds.has(slot.equippedItem))
      continue;
    seenHandItemIds.add(slot.equippedItem);
    const item = mapEntityItemToUI(state, slot.equippedItem, true);
    if (item) {
      pushCand(item.name, item.iconUrl ?? '⚔️', `${item.name} (${slot.id})`, {
        kind: 'weapon',
        id: item.id,
        entityId: slot.equippedItem
      });
    }
  }

  if (state && entityId !== undefined && getComponent(state, entityId, ComponentType.Fighter) !== undefined) {
    const chargeDisabled = !canAffordActionCost(dndData.actionBudget, 'full_round');
    pushCand(
      'Charge',
      '⚡',
      'Charge (Full-Round Action): Move up to 2x speed in a straight line and strike (+2 Attack, -2 AC until next turn).',
      { kind: 'ability', id: 'charge', verb: 'charge' },
      chargeDisabled
    );
  }

  if (state && entityId !== undefined) {
    const hasActiveHarrier = (dndData.companions ?? []).some((comp) => {
      if (comp.entityId === undefined || !comp.grantedTags?.includes('companion_ability:harry')) return false;
      const cf = getComponent(state, comp.entityId as EntityId, ComponentType.Fighter) as FighterComponent | undefined;
      return cf !== undefined && cf.hp > 0;
    });
    if (hasActiveHarrier) {
      const swiftDisabled = !canAffordActionCost(dndData.actionBudget, 'swift');
      pushCand(
        'Harry (Swift)',
        '🦅',
        'Harrier Harry (Swift Action, 30 ft): Command your harrier to distract a target (-2 AC on failed Will save).',
        { kind: 'ability', id: 'harrier_harry', verb: 'order_harry' },
        swiftDisabled
      );
    }
  }

  if (state && entityId !== undefined) {
    const channelMatch = findActiveChannelSpellProfile(state, entityId, sys);
    if (channelMatch) {
      const primaryMelee = findPrimaryMeleeWeaponEntityId(state, entityId);
      const candidates = buildChannelSpellPickerCandidates(state, entityId, channelMatch.profile, sys);
      const actionLabel = ACTION_COST_LABELS[channelMatch.profile.actionCost] ?? channelMatch.profile.actionCost;
      const actionUnavailable = !canAffordActionCost(dndData.actionBudget, channelMatch.profile.actionCost);
      pushCand(
        channelMatch.profile.name,
        '✨',
        `${channelMatch.profile.name} (${actionLabel}): Store a creature-targeting spell into your equipped melee weapon.`,
        { kind: 'ability', id: 'channel_spell' },
        primaryMelee === undefined || candidates.length === 0 || actionUnavailable
      );
    }
  }

  if (state && entityId !== undefined && sys?.maneuvers) {
    const deckComp = getComponent(state, entityId, ComponentType.TacticalDeck) as TacticalDeckComponent | undefined;
    if (deckComp) {
      const situational = resolveEntitySituationalTagContext(state, entityId, dndData as DnD35EntityData);
      const rawTags = (getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      const selfTags = projectDnD35ActorSemanticTags(
        dndData as DnD35EntityData,
        rawTags,
        situational,
        sys.classes,
        sys.skills,
        sys.domains,
        sys.feats,
        sys.conditionEffects
      );
      const seenGranted = new Set<string>();
      for (const deck of Object.values(deckComp.decks)) {
        for (const mId of deck.grantedIds) {
          if (seenGranted.has(mId)) continue;
          seenGranted.add(mId);
          const mDef = sys.maneuvers[mId];
          if (!mDef) continue;
          const costUnavailable =
            dndData.actionBudget !== undefined &&
            !validateCapabilityActionCost(state, entityId, mDef.actionCost, {
              ...(mDef.maneuverType === 'boost' ? { effectTags: ['maneuver:boost'] } : {}),
              sysContent: sys
            }).allowed;
          const condBlocked =
            mDef.initiationCondition !== undefined &&
            !matchesEntityTagCondition(mDef.initiationCondition, undefined, undefined, selfTags);
          const actionLabel = ACTION_COST_LABELS[mDef.actionCost] ?? mDef.actionCost;
          pushCand(
            mDef.name,
            '⚔️',
            `${mDef.name} [Granted] (${actionLabel}, ${mDef.discipline.replace(/_/g, ' ')} ${mDef.level}): ${mDef.description}`,
            { kind: 'ability', id: `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${mId}` },
            costUnavailable || condBlocked
          );
        }
        if (deck.expendedIds.length > 0) {
          const recoveryUnit = MARTIAL_RECOVERY_POLICY_UNITS[resolveDeckRecoveryMode(deck)];
          const deckLabel = deck.ownerSourceId ?? deck.deckId;
          const recoveryUi = recoveryUnit.buildManualRecoveryUiAction(deck, sys, deckLabel);
          if (recoveryUi) {
            const canRecover =
              dndData.actionBudget === undefined ||
              recoveryUi.requiredCosts.every(
                (cost) => validateCapabilityActionCost(state, entityId, cost, { sysContent: sys }).allowed
              );
            pushCand(
              recoveryUi.label,
              '🔄',
              recoveryUi.tooltip,
              { kind: 'ability', id: recoveryUi.effectId },
              !canRecover
            );
          }
        }
      }
    }
  }

  if (state && entityId !== undefined && sys?.soulmelds && (dndData.shapedSoulmelds?.length ?? 0) > 0) {
    const pointComp = getComponent(state, entityId, ComponentType.PointAllocation) as
      PointAllocationComponent | undefined;
    for (const meldId of dndData.shapedSoulmelds ?? []) {
      const meldDef = sys.soulmelds[meldId];
      if (!meldDef?.teleportAbility) continue;
      const resolvedTp = resolveSoulmeldTeleportProfile(dndData as DnD35EntityData, pointComp, meldDef);
      if (!resolvedTp) continue;
      const actionLabel = ACTION_COST_LABELS[resolvedTp.actionCost] ?? resolvedTp.actionCost;
      const isDisabled = !canAffordActionCost(dndData.actionBudget, resolvedTp.actionCost);
      pushCand(
        `${meldDef.name} (${resolvedTp.maxRangeFt} ft)`,
        '🌀',
        `${meldDef.teleportAbility.name} (${actionLabel}, ${resolvedTp.maxRangeFt} ft): ${meldDef.description}`,
        { kind: 'ability', id: `${DND35E_INCARNUM_KEY.EffectPrefixSoulmeld}${meldId}` },
        isDisabled
      );
    }
  }

  const allPools = (resourcePools ?? dndData.resourcePools)?.pools ?? {};
  for (const [poolId, entry] of Object.entries(allPools)) {
    if (poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId) continue;
    const isUnlimited = entry.unlimitedUses === true;
    const fuelTag = entry.fuelPoolTag;
    const fuelCost = entry.fuelPoolCost ?? 1;
    if (entry.max <= 0 && !isUnlimited && fuelTag === undefined) continue;

    const fuelAvailable =
      fuelTag !== undefined
        ? Object.values(allPools).reduce(
            (sum, other) => (other.poolTags?.includes(fuelTag) ? sum + other.current : sum),
            0
          )
        : 0;
    const displayName = entry.label ?? poolId.replace(/_/g, ' ');
    const effectiveCost =
      state && entityId !== undefined
        ? resolveEffectivePoolActionCost(state, entityId, poolId, entry, sys).actionCost
        : resolveResourcePoolActionCost(poolId, entry, sys);
    const actionType = ACTION_COST_LABELS[effectiveCost] ?? 'Standard Action';
    const statusCompForPool =
      state && entityId !== undefined
        ? (getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        : undefined;
    const poolAction =
      (sys
        ? findActorResourcePoolDescriptor(dndData as DnD35EntityData, poolId, sys, statusCompForPool)?.poolDesc
            .poolAction
        : undefined) ?? findSystemResourcePoolDescriptor(poolId, sys)?.poolDesc.poolAction;
    const poolDescMeta = getPoolActionDescriptor(poolAction);
    const bwCooldown = poolDescMeta?.hasCooldown === true ? Math.max(0, dndData.breathCooldownRemainingRounds ?? 0) : 0;
    const isMetaBreathToggle = poolDescMeta?.isMetaBreathToggle === true;
    const isMetaBreathOn =
      isMetaBreathToggle &&
      poolAction?.kind === 'toggle_meta_breath' &&
      (dndData.activeMetaBreathFeatIds?.includes(poolAction.featId) ?? false);

    const slotLabel =
      bwCooldown > 0
        ? `${displayName} (CD ${bwCooldown}r)`
        : isMetaBreathToggle
          ? `${displayName} (${isMetaBreathOn ? 'ON' : 'OFF'})`
          : isUnlimited
            ? displayName
            : entry.max > 0
              ? `${displayName} (${entry.current}/${entry.max})`
              : `${displayName} (${Math.floor(fuelAvailable / fuelCost)})`;
    const slotTooltip =
      bwCooldown > 0
        ? `${displayName}: Recharging (${bwCooldown} round(s) remaining) (${actionType})`
        : isMetaBreathToggle
          ? `${displayName}: ${isMetaBreathOn ? 'Armed (half damage + entangled/burn)' : 'Disarmed'} (${actionType})`
          : isUnlimited
            ? `${displayName} (${actionType})`
            : entry.max > 0
              ? `${displayName}: ${entry.current}/${entry.max} uses remaining${fuelTag ? ` (or ${fuelCost} ${fuelTag}, ${fuelAvailable} avail.)` : ''} (${actionType})`
              : `${displayName}: fueled by ${fuelTag} (${fuelAvailable} avail., ${fuelCost}/use) (${actionType})`;
    const isDisabled =
      bwCooldown > 0 ||
      (isUnlimited ? false : entry.current <= 0 && (fuelTag === undefined || fuelAvailable < fuelCost));
    const targetingMeta = resolvePoolTargetingMeta(poolAction);
    const actionRangeFt = targetingMeta.rangeFt;
    const requiresTargetKind = targetingMeta.requiresTargetKind;
    pushCand(
      slotLabel,
      entry.icon ?? getPoolAbilityIcon(poolId),
      slotTooltip,
      {
        kind: 'ability',
        id: poolId,
        remainingCount: entry.max > 0 ? entry.current : Math.floor(fuelAvailable / fuelCost),
        ...(requiresTargetKind !== undefined ? { requiresTargetKind } : {}),
        ...(actionRangeFt !== undefined ? { rangeFt: actionRangeFt } : {})
      },
      isDisabled
    );
  }

  if (state && equip) {
    const mergedItems = getDnD35ItemsRegistry(state.campaign);
    const enhReg = sys?.itemEnhancements ?? {};
    const seenEquippedItems = new Set<EntityId>();
    for (const slot of equip.slots) {
      if (slot.equippedItem === null || seenEquippedItems.has(slot.equippedItem)) continue;
      seenEquippedItems.add(slot.equippedItem);
      const itemEntId = slot.equippedItem;
      const itemComp = getComponent(state, itemEntId, ComponentType.Item) as ItemComponent | undefined;
      const rawDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
      if (!itemComp || !rawDef) continue;
      const effDef = resolveEffectiveItemDefinition(rawDef, mergedItems, itemComp);
      const itemPools = getComponent(state, itemEntId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;

      const bundles: DnD35EffectBundle[] = [];
      if (effDef.effectBundle) bundles.push(effDef.effectBundle);
      for (const enhId of collectItemEnhancementIds(effDef, itemComp)) {
        const eb = enhReg[enhId]?.effectBundle;
        if (eb) bundles.push(eb);
      }

      const seenAbilityIds = new Set<string>();
      for (const bundle of bundles) {
        for (const ab of bundle.activatedAbilities) {
          if (seenAbilityIds.has(ab.abilityId)) continue;
          seenAbilityIds.add(ab.abilityId);
          const poolId = ab.usageLimitPoolId ?? bundle.resourcePool?.poolId;
          const livePool = poolId !== undefined ? itemPools?.pools[poolId] : undefined;
          const current = livePool?.current ?? (poolId !== undefined ? bundle.resourcePool?.maxBase : undefined);
          const max = livePool?.max ?? (poolId !== undefined ? bundle.resourcePool?.maxBase : undefined);
          const chargeCost = ab.chargeCost ?? 1;
          const baseName = ab.shortLabel ?? ab.name;
          const label = current !== undefined && max !== undefined ? `${baseName} (${current}/${max})` : baseName;
          const actionLabel = ACTION_COST_LABELS[ab.actionCost] ?? ab.actionCost;
          const isDisabled = current !== undefined && current < chargeCost;
          pushCand(
            label,
            '🔮',
            `${effDef.name}: ${ab.name} (${actionLabel}${chargeCost > 1 ? `, ${chargeCost} charges` : ''})`,
            {
              kind: 'ability',
              id: buildItemAbilityEffectId(itemEntId, ab.abilityId),
              ...(current !== undefined ? { remainingCount: current } : {})
            },
            isDisabled
          );
        }
      }
    }
  }

  if (state && entityId !== undefined && sys?.spells) {
    const statusComp = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const doctrine = getComponent(state, entityId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const activeSpellAbilities = collectActiveSpellActivatedAbilities(statusComp, sys);
    if (activeSpellAbilities.length > 0) {
      const stanceOpts = collectActiveSpellStanceOptions(statusComp, sys);
      const projectedStanceTags = new Set(projectConsoleStanceSelfTags(doctrine, stanceOpts));
      for (const entry of activeSpellAbilities) {
        const ab = entry.ability;
        if (!ab.rangedTouchRay) continue;
        if (ab.rangedTouchRay.requiresStanceTag && !projectedStanceTags.has(ab.rangedTouchRay.requiresStanceTag))
          continue;
        const triggerKey = `${DND35E_SPELL_KEY.EffectPrefixSpellAbility}${entry.spellId}:${ab.abilityId}`;
        const usesOk = canUseTriggeredReactionThisRound(doctrine, triggerKey, ab.rangedTouchRay.maxUsesPerRound);
        const actionOk = canAffordActionCost(dndData.actionBudget, ab.actionCost);
        const actionLabel = ACTION_COST_LABELS[ab.actionCost] ?? ab.actionCost;
        pushCand(
          ab.shortLabel ?? ab.name,
          '🔥',
          `${entry.spellName}: ${ab.name} (${actionLabel}, ${ab.rangedTouchRay.rangeFt} ft ray)`,
          { kind: 'ability', id: triggerKey },
          !usesOk || !actionOk
        );
      }
    }
    const statusBwModes = resolveActorBreathWeaponModes(dndData as DnD35EntityData, sys, statusComp).modes;
    const bwCooldown = Math.max(0, dndData.breathCooldownRemainingRounds ?? 0);
    const stdUnavailable = !canAffordActionCost(dndData.actionBudget, 'standard');
    for (const mode of statusBwModes) {
      const bwPoolId = `${BREATH_WEAPON_POOL_PREFIX}${mode.modeId}`;
      if (allPools[bwPoolId] !== undefined) continue;
      const slotLabel = bwCooldown > 0 ? `${mode.name} (CD ${bwCooldown}r)` : mode.name;
      const slotTooltip =
        bwCooldown > 0
          ? `${mode.name}: Recharging (${bwCooldown} round(s) remaining) (Standard Action)`
          : `${mode.name} (${mode.baseRangeFt}-ft ${mode.shape}, Standard Action)`;
      pushCand(slotLabel, '🐉', slotTooltip, { kind: 'ability', id: bwPoolId }, bwCooldown > 0 || stdUnavailable);
    }
  }

  const specialAttackStatusComp =
    state && entityId !== undefined
      ? (getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
      : undefined;
  for (const unit of collectActorSpecialAttackUnits(dndData as DnD35EntityData, sys)) {
    const cdEffectId = `special_attack_cd:${unit.id}`;
    const cdEff = specialAttackStatusComp?.activeEffects.find((e) => e.effectId === cdEffectId && e.duration > 0);
    const cdTurns = cdEff?.duration ?? 0;
    const cost = unit.actionCost === 'none' ? 'free' : unit.actionCost;
    const costUnavailable = dndData.actionBudget !== undefined && !canAffordActionCost(dndData.actionBudget, cost);
    const slotLabel = cdTurns > 0 ? `${unit.name} (CD ${cdTurns}r)` : unit.name;
    const slotTooltip =
      cdTurns > 0
        ? `${unit.name}: Recharging (${cdTurns} round(s) remaining)`
        : `${unit.name} (${unit.rangeFt}-ft ${unit.shape}, ${cost.replace(/_/g, ' ')} action)`;
    pushCand(
      slotLabel,
      '⚡',
      slotTooltip,
      { kind: 'ability', id: `${DND35E_SPECIAL_ATTACK_KEY.EffectPrefix}${unit.id}` },
      cdTurns > 0 || costUnavailable
    );
  }

  for (const [classId, book] of Object.entries(dndData.spellbooksByClass ?? {})) {
    if (book.castingMode === 'prepared') {
      const groups = new Map<string, { spellId: string; slotId?: string; count: number; level?: number }>();
      if (book.preparedSlots && book.preparedSlots.length > 0) {
        for (const s of book.preparedSlots) {
          if (s.expended || !s.preparedSpellId) continue;
          const casts = s.remainingCasts ?? 1;
          const key = `${s.spellLevel}:${s.preparedSpellId}`;
          const prev = groups.get(key);
          if (prev) prev.count += casts;
          else groups.set(key, { spellId: s.preparedSpellId, slotId: s.slotId, count: casts, level: s.spellLevel });
        }
      } else {
        for (const spId of book.preparedSpellIds) {
          const prev = groups.get(spId);
          if (prev) prev.count += 1;
          else groups.set(spId, { spellId: spId, count: 1 });
        }
      }
      let slotIdx = 0;
      for (const grp of groups.values()) {
        const name = sys?.spells?.[grp.spellId]?.name ?? grp.spellId.replace(/_/g, ' ');
        const payload: NonNullable<UIHotbarSlot['actionPayload']> = {
          kind: 'spell',
          id: grp.spellId,
          classId,
          slotIdx: slotIdx++,
          ...(grp.slotId !== undefined ? { slotId: grp.slotId } : {}),
          ...(grp.level !== undefined ? { spellLevel: grp.level } : {}),
          remainingCount: grp.count
        };
        pushCand(
          grp.count > 1 ? `${name} ×${grp.count}` : name,
          '✨',
          `Cast ${name} (${classId.toUpperCase()}, ${grp.count} left)`,
          payload
        );
      }
    } else {
      const usedMap = book.spontaneousSlotsUsedByLevel ?? {};
      book.knownSpellIds.forEach((spellId, slotIdx) => {
        const spDef = sys?.spells?.[spellId];
        const name = spDef?.name ?? spellId.replace(/_/g, ' ');
        const lvl = spDef?.levelByClass[classId] ?? spDef?.level ?? 0;
        const total = book.spellsPerDay[String(lvl)] ?? 0;
        const isAtWill = (lvl === 0 && total === 0) || book.castingMode === 'innate';
        if (!isAtWill && total <= 0) return;
        const rem = isAtWill ? -1 : Math.max(0, total - (usedMap[String(lvl)] ?? 0));
        const suffix = rem < 0 ? '∞' : `${rem}`;
        pushCand(
          `${name} (${suffix})`,
          '✨',
          `Cast ${name} (${classId.toUpperCase()} Lv ${lvl}, ${suffix} left)`,
          { kind: 'spell', id: spellId, classId, slotIdx, spellLevel: lvl, remainingCount: rem },
          rem === 0
        );
      });
    }
  }
  for (const [skillId, ranks] of Object.entries(dndData.skillRanks ?? {})) {
    if (ranks <= 0 || !isSkillUsableActive(skillId, sys?.skills)) continue;
    const skillDef = sys?.skills?.[skillId];
    const name = skillDef?.name ?? skillId.replace(/_/g, ' ');
    pushCand(name, '🎯', `Use Skill: ${name} (${ranks} ranks)`, {
      kind: 'skill',
      id: skillId,
      ...(skillDef?.activeVerb !== undefined ? { verb: skillDef.activeVerb } : {})
    });
  }
  const inv =
    state && entityId !== undefined
      ? (getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined)
      : undefined;
  const equippedIds = new Set(
    (equip?.slots ?? []).map((s) => s.equippedItem).filter((id): id is EntityId => id !== null)
  );
  for (const itemId of inv?.items ?? []) {
    if (!state || equippedIds.has(itemId)) continue;
    const item = mapEntityItemToUI(state, itemId, false);
    if (item?.category === 'consumable') {
      pushCand(item.name, item.iconUrl ?? '🧪', `Use ${item.name}`, { kind: 'item', id: item.id, entityId: itemId });
    }
  }
  return Array.from({ length: HOTBAR_SLOT_COUNT }, (_, i) => {
    const keyLabel = i === 9 ? '0' : i === 10 ? '-' : i === 11 ? '=' : `${i + 1}`;
    const c = candidates[i];
    return c ? { slotIndex: i, keyLabel, ...c } : { slotIndex: i, keyLabel, label: '' };
  });
}

/** Projects live 5-tier action pips dynamically from an actor's DnD35ActionBudget. */
export function buildActorActionPips(dndData: Partial<DnD35EntityData>): ReadonlyArray<UIActionEconomyPip> {
  const b = dndData.actionBudget;
  if (!b) return DND35E_ACTION_PIPS;
  const movLabel =
    b.movementRemainingFt > 0 ? `MOV ${b.movementRemainingFt}ft` : b.moveRemaining > 0 ? 'MOV' : 'MOV 0ft';
  const movDetail =
    b.movementRemainingFt > 0
      ? `${b.movementRemainingFt} ft of movement remaining`
      : b.moveRemaining > 0
        ? 'Move Action Available'
        : 'Move Action Spent';
  const stdOk = b.standardRemaining > 0;
  const swfOk = b.swiftRemaining > 0;
  return [
    {
      id: 'std',
      label: 'STD',
      available: stdOk,
      detailText: stdOk ? 'Standard Action Available' : 'Standard Action Spent'
    },
    { id: 'mov', label: movLabel, available: b.moveRemaining > 0 || b.movementRemainingFt > 0, detailText: movDetail },
    { id: 'swf', label: 'SWF', available: swfOk, detailText: swfOk ? 'Swift Action Available' : 'Swift Action Spent' },
    {
      id: 'aoo',
      label: b.unlimitedAoO === true ? 'AoO (∞)' : `AoO (${b.aooRemaining})`,
      available: canMakeAttackOfOpportunity(b),
      detailText: b.unlimitedAoO === true ? 'Unlimited AoOs Remaining' : `${b.aooRemaining}/${b.aooMax} AoO Remaining`
    }
  ];
}

export const DND35E_ACTION_PIPS: ReadonlyArray<UIActionEconomyPip> = [
  { id: 'std', label: 'STD', available: true, detailText: 'Standard Action' },
  { id: 'mov', label: 'MOV', available: true, detailText: 'Move Action' },
  { id: 'swf', label: 'SWF', available: true, detailText: 'Swift Action' },
  { id: 'aoo', label: 'AoO', available: true, detailText: 'Attack of Opportunity' }
];
