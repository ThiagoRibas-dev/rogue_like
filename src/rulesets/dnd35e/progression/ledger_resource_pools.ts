import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { computeCalendarDayFromState } from '../../../core/ecs/ecs_lifecycle.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { canUseTriggeredReactionThisRound } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type LightEmitterComponent,
  type ResourcePoolComponent,
  type ResourcePoolEntry,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  DND35E_POOL_TAG,
  DND35E_PSIONICS_KEY,
  DND35E_SHADOW_MAGIC_KEY,
  DND35E_SLA_KEY
} from '../constants/protocol_keys.constants.ts';
import {
  getPoolActionDescriptor,
  resolvePoolFuelSpec as resolvePoolActionFuelSpec
} from '../combat/pool_action_descriptors.ts';
import { buildShadowMysteryPoolDefinitions } from '../magic/shadow_magic.ts';
import {
  collectActorPsiLikeAbilities,
  computeActorPsionicsSummary,
  resolvePlaResourcePoolId
} from '../magic/psionics_scaling.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import {
  BREATH_WEAPON_POOL_PREFIX,
  findActorBreathWeaponPoolDescriptor,
  resolveActiveProgressionTier,
  resolveActorBreathWeaponModes
} from '../families/dragon_tier_effects.ts';
import {
  collectActorSpellLikeAbilities,
  normalizeSpellCastingTimeToActionCost,
  resolveSlaResourcePoolId
} from '../magic/sla_scaling.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import {
  aggregateProgressionChassis,
  collectClassFeaturesUpToLevel,
  resolveEffectiveDomainLevel
} from '../progression.ts';
import { projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { resolveEntitySituationalTagContext } from '../semantic_tags_context.ts';
import { getDnD35EntityData, resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import type { AbilityId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import {
  DEFAULT_DND35E_RULESET_OPTIONS,
  type DnD35ItemDefinition,
  type DnD35PoolActionCostOverride,
  type DnD35ResourcePoolDescriptor,
  type DnD35RulesetOptions,
  type DnD35SystemContent,
  getLastLoadedDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { computeActionPointPoolMax } from './action_points.ts';

/**
 * Looks up the declarative `DnD35ResourcePoolDescriptor` on an actor's active classes, domains, or feats
 * matching `poolId` without hardcoding content IDs.
 */
export function findActorResourcePoolDescriptor(
  dndData: Pick<
    DnD35EntityData,
    | 'tracks'
    | 'domains'
    | 'feats'
    | 'selectedAcfs'
    | 'tradedDomainPowers'
    | 'appliedTemplateIds'
    | 'raceId'
    | 'ageCategoryId'
    | 'subtypes'
    | 'suppressedBundleIds'
    | 'classFeatureSelections'
    | 'rogueSpecialAbilities'
  >,
  poolId: string,
  sysContent?: DnD35SystemContent | null,
  statusComp?: StatusEffectsComponent
):
  | {
      readonly poolDesc: DnD35ResourcePoolDescriptor;
      readonly label: string;
      readonly owningClassId?: string;
    }
  | undefined {
  const effectiveSys = sysContent ?? getLastLoadedDnD35SystemContent();
  if (!effectiveSys) return undefined;
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = effectiveSys.classes?.[track.trackId];
    if (!cls) continue;
    const activeFeats = Array.from(
      new Set([
        ...collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? []),
        ...(dndData.classFeatureSelections ?? []),
        ...(dndData.rogueSpecialAbilities ?? [])
      ])
    );
    for (const detail of Object.values(cls.featureDetails ?? {})) {
      if (detail.resourcePool?.poolId === poolId && activeFeats.includes(detail.id)) {
        return { poolDesc: detail.resourcePool, label: detail.name, owningClassId: cls.id };
      }
    }
  }
  for (const domId of dndData.domains ?? []) {
    if (dndData.tradedDomainPowers?.includes(domId)) continue;
    const dom = effectiveSys.domains?.[domId];
    const rp = dom?.resourcePool ?? dom?.grantedPowerBundle?.resourcePool;
    if (rp?.poolId === poolId && dom) {
      return { poolDesc: rp, label: dom.name };
    }
  }
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = effectiveSys.feats?.[rawFeatId] ?? effectiveSys.feats?.[baseFeatId];
    const rp = featDef?.effectBundle?.resourcePool;
    if (!featDef || rp?.poolId !== poolId) continue;
    if (
      suppressedIds.includes(rawFeatId) ||
      suppressedIds.includes(featDef.id) ||
      suppressedIds.includes(rp.poolId) ||
      (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }
    if (featDef.repeatable?.mode === 'stacking') {
      const matchingCopies = (dndData.feats ?? []).filter((candidateRaw) => {
        const candidateBase = parseParameterizedFeatId(candidateRaw).baseFeatId;
        const candidateDef = effectiveSys.feats?.[candidateRaw] ?? effectiveSys.feats?.[candidateBase];
        return (
          candidateDef?.effectBundle?.resourcePool?.poolId === poolId &&
          !suppressedIds.includes(candidateRaw) &&
          !suppressedIds.includes(candidateDef.id) &&
          !(candidateDef.invariantProfile && suppressedIds.includes(candidateDef.invariantProfile.trackId))
        );
      }).length;
      return {
        poolDesc: { ...rp, maxBase: rp.maxBase * Math.max(1, matchingCopies) },
        label: featDef.name
      };
    }
    return { poolDesc: rp, label: featDef.name };
  }
  for (const tplId of dndData.appliedTemplateIds ?? []) {
    if (suppressedIds.includes(tplId)) continue;
    const tplDef = effectiveSys.templates?.[tplId];
    if (!tplDef) continue;
    const rsa = tplDef.rangedSpecialAttack;
    if (rsa && rsa.abilityId === poolId) {
      return {
        label: rsa.name,
        poolDesc: {
          poolId: rsa.abilityId,
          maxBase: 1,
          refreshCycle: 'rest_8h',
          actionCost: rsa.actionCost,
          unlimitedUses: true,
          poolTags: ['template_special_attack'],
          poolAction: {
            kind: 'ranged_touch_ray',
            rangeFt: rsa.rangeFt,
            dicePerTwoHd: rsa.dicePerTwoHd,
            maxDice: rsa.maxDice,
            dieSides: rsa.dieSides,
            damageType: rsa.damageType,
            targetTagsAll: rsa.targetTagsAll
          }
        }
      };
    }
    for (const sq of tplDef.specialQualityBundles ?? []) {
      if (suppressedIds.includes(sq.bundleId)) continue;
      if (sq.resourcePool?.poolId === poolId) {
        return { poolDesc: sq.resourcePool, label: sq.name ?? tplDef.name };
      }
    }
  }
  if (dndData.raceId) {
    const raceDef = effectiveSys.races?.[dndData.raceId];
    if (raceDef) {
      for (const tb of raceDef.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId) && tb.resourcePool?.poolId === poolId) {
          return { poolDesc: tb.resourcePool, label: tb.name ?? raceDef.name };
        }
      }
      const tiers = raceDef.rhdProgression?.tiers ?? [];
      const curTier = resolveActiveProgressionTier(dndData, raceDef, effectiveSys.classes);
      if (curTier) {
        for (const t of tiers) {
          if (t.tierIndex > curTier.tierIndex) continue;
          for (const ub of t.unlockedBundles ?? []) {
            if (!suppressedIds.includes(ub.bundleId) && ub.resourcePool?.poolId === poolId) {
              return { poolDesc: ub.resourcePool, label: ub.name ?? raceDef.name };
            }
          }
        }
      }
    }
  }
  for (const subId of dndData.subtypes ?? []) {
    if (suppressedIds.includes(subId)) continue;
    const subDef = effectiveSys.subtypes?.[subId];
    for (const tb of subDef?.traitBundles ?? []) {
      if (!suppressedIds.includes(tb.bundleId) && tb.resourcePool?.poolId === poolId) {
        return { poolDesc: tb.resourcePool, label: tb.name ?? subDef?.name ?? subId };
      }
    }
  }
  if (poolId === DND35E_PSIONICS_KEY.PsionicFocusPoolId) {
    return {
      label: 'Psionic Focus',
      poolDesc: {
        poolId: DND35E_PSIONICS_KEY.PsionicFocusPoolId,
        maxBase: 1,
        refreshCycle: 'encounter',
        actionCost: 'full_round',
        poolTags: [DND35E_PSIONICS_KEY.PoolTagPsionic],
        poolAction: { kind: 'gain_psionic_focus', concentrationDc: 20 }
      }
    };
  }
  if (poolId.startsWith(BREATH_WEAPON_POOL_PREFIX)) {
    const actorBw = findActorBreathWeaponPoolDescriptor(dndData, poolId, effectiveSys, statusComp);
    if (actorBw) {
      const mode = actorBw.mode;
      return {
        label: mode.name,
        poolDesc: {
          poolId,
          maxBase: mode.usesPerDay ?? 1,
          refreshCycle: mode.usesPerDay !== undefined ? 'rest_8h' : 'round',
          actionCost: 'standard',
          unlimitedUses: mode.usesPerDay === undefined,
          poolTags: ['breath_weapon'],
          poolAction: {
            kind: 'breath_weapon_mode',
            modeId: mode.modeId
          }
        }
      };
    }
    const modeId = poolId.slice(BREATH_WEAPON_POOL_PREFIX.length);
    for (const raceDef of Object.values(effectiveSys.races ?? {})) {
      const mode = raceDef.breathWeapons?.find((m) => m.modeId === modeId);
      if (mode) {
        return {
          label: mode.name,
          poolDesc: {
            poolId,
            maxBase: mode.usesPerDay ?? 1,
            refreshCycle: mode.usesPerDay !== undefined ? 'rest_8h' : 'round',
            actionCost: 'standard',
            unlimitedUses: mode.usesPerDay === undefined,
            poolTags: ['breath_weapon'],
            poolAction: {
              kind: 'breath_weapon_mode',
              modeId: mode.modeId
            }
          }
        };
      }
    }
  }
  return undefined;
}

/**
 * Looks up a declarative `DnD35ResourcePoolDescriptor` anywhere in `sysContent` (classes, domains, feats)
 * by `poolId` for actors holding an owned `ResourcePoolEntry` in `ResourcePoolComponent`.
 */
export function findSystemResourcePoolDescriptor(
  poolId: string,
  sysContent?: DnD35SystemContent | null
):
  | {
      readonly poolDesc: DnD35ResourcePoolDescriptor;
      readonly label: string;
      readonly owningClassId?: string;
    }
  | undefined {
  const effectiveSys = sysContent ?? getLastLoadedDnD35SystemContent();
  if (!effectiveSys) return undefined;
  for (const cls of Object.values(effectiveSys.classes ?? {})) {
    for (const detail of Object.values(cls.featureDetails ?? {})) {
      if (detail.resourcePool?.poolId === poolId) {
        return { poolDesc: detail.resourcePool, label: detail.name, owningClassId: cls.id };
      }
    }
  }
  for (const dom of Object.values(effectiveSys.domains ?? {})) {
    const rp = dom.resourcePool ?? dom.grantedPowerBundle?.resourcePool;
    if (rp?.poolId === poolId) {
      return { poolDesc: rp, label: dom.name };
    }
  }
  for (const featDef of Object.values(effectiveSys.feats ?? {})) {
    const rp = featDef.effectBundle?.resourcePool;
    if (rp?.poolId === poolId) {
      return { poolDesc: rp, label: featDef.name };
    }
  }
  for (const tplDef of Object.values(effectiveSys.templates ?? {})) {
    const rsa = tplDef.rangedSpecialAttack;
    if (rsa && rsa.abilityId === poolId) {
      return {
        label: rsa.name,
        poolDesc: {
          poolId: rsa.abilityId,
          maxBase: 1,
          refreshCycle: 'rest_8h',
          actionCost: rsa.actionCost,
          unlimitedUses: true,
          poolTags: ['template_special_attack'],
          poolAction: {
            kind: 'ranged_touch_ray',
            rangeFt: rsa.rangeFt,
            dicePerTwoHd: rsa.dicePerTwoHd,
            maxDice: rsa.maxDice,
            dieSides: rsa.dieSides,
            damageType: rsa.damageType,
            targetTagsAll: rsa.targetTagsAll
          }
        }
      };
    }
    for (const sq of tplDef.specialQualityBundles ?? []) {
      if (sq.resourcePool?.poolId === poolId) {
        return { poolDesc: sq.resourcePool, label: sq.name ?? tplDef.name };
      }
    }
  }
  if (poolId === DND35E_PSIONICS_KEY.PsionicFocusPoolId) {
    return {
      label: 'Psionic Focus',
      poolDesc: {
        poolId: DND35E_PSIONICS_KEY.PsionicFocusPoolId,
        maxBase: 1,
        refreshCycle: 'encounter',
        actionCost: 'full_round',
        poolTags: [DND35E_PSIONICS_KEY.PoolTagPsionic],
        poolAction: { kind: 'gain_psionic_focus', concentrationDc: 20 }
      }
    };
  }
  if (poolId.startsWith(BREATH_WEAPON_POOL_PREFIX)) {
    const modeId = poolId.slice(BREATH_WEAPON_POOL_PREFIX.length);
    for (const raceDef of Object.values(effectiveSys.races ?? {})) {
      const mode = raceDef.breathWeapons?.find((m) => m.modeId === modeId);
      if (mode) {
        return {
          label: mode.name,
          poolDesc: {
            poolId,
            maxBase: mode.usesPerDay ?? 1,
            refreshCycle: mode.usesPerDay !== undefined ? 'rest_8h' : 'round',
            actionCost: 'standard',
            unlimitedUses: mode.usesPerDay === undefined,
            poolTags: ['breath_weapon'],
            poolAction: {
              kind: 'breath_weapon_mode',
              modeId: mode.modeId
            }
          }
        };
      }
    }
  }
  return undefined;
}

/**
 * Looks up a declarative `DnD35ResourcePoolDescriptor` anywhere in `sysContent` (classes, domains, feats)

/**
 * Resolves the canonical action cost of a resource pool entry from the entry itself or from
 * loaded class/domain `resourcePool` definitions (defaulting to `'standard'`).
 *
 * @param poolId Resource pool identifier.
 * @param entry Optional `ResourcePoolEntry` on the entity.
 * @param sysContent Optional parsed `DnD35SystemContent` registry.
 * @returns Effective action cost string.
 */
export function resolveResourcePoolActionCost(
  poolId: string,
  entry?: ResourcePoolEntry,
  sysContent?: DnD35SystemContent | null
): NonNullable<ResourcePoolEntry['actionCost']> {
  if (entry?.actionCost !== undefined) return entry.actionCost;
  const effectiveSys = sysContent ?? getLastLoadedDnD35SystemContent();
  if (!effectiveSys) return 'standard';
  for (const cls of Object.values(effectiveSys.classes)) {
    for (const detail of Object.values(cls.featureDetails ?? {})) {
      if (detail.resourcePool?.poolId === poolId && detail.resourcePool.actionCost !== undefined) {
        return detail.resourcePool.actionCost;
      }
    }
  }
  for (const dom of Object.values(effectiveSys.domains)) {
    const rp = dom.resourcePool ?? dom.grantedPowerBundle?.resourcePool;
    if (rp?.poolId === poolId && rp.actionCost !== undefined) {
      return rp.actionCost;
    }
  }
  for (const featDef of Object.values(effectiveSys.feats ?? {})) {
    const rp = featDef.effectBundle?.resourcePool;
    if (rp?.poolId === poolId && rp.actionCost !== undefined) {
      return rp.actionCost;
    }
  }
  for (const tplDef of Object.values(effectiveSys.templates ?? {})) {
    if (tplDef.rangedSpecialAttack?.abilityId === poolId) {
      return tplDef.rangedSpecialAttack.actionCost;
    }
    for (const sq of tplDef.specialQualityBundles ?? []) {
      if (sq.resourcePool?.poolId === poolId && sq.resourcePool.actionCost !== undefined) {
        return sq.resourcePool.actionCost;
      }
    }
  }
  return 'standard';
}

const ACTION_COST_SPEED_RANK: Readonly<Record<NonNullable<ResourcePoolEntry['actionCost']>, number>> = {
  none: 0,
  free: 1,
  swift: 2,
  immediate: 3,
  move: 4,
  standard: 5,
  full_round: 6
};

/** Result of resolving an actor's effective pool action cost after `poolActionCostOverrides`. */
export interface EffectivePoolActionCostResult {
  readonly actionCost: NonNullable<ResourcePoolEntry['actionCost']>;
  readonly appliedOverrideId?: string | undefined;
  readonly appliedOverrideMaxUsesPerRound?: number | undefined;
  readonly appliedOverrideFuelPoolId?: string | undefined;
  readonly appliedOverrideFuelPoolCost?: number | undefined;
}

/**
 * Resolves an actor's effective action cost for activating `poolId`, accounting for active
 * non-suppressed `poolActionCostOverrides` (e.g., *Quicken Turning*, *Rapid Inspiration*)
 * and per-round override limits stored in `TacticalDoctrineComponent.triggeredUsesThisRound`.
 */
export function resolveEffectivePoolActionCost(
  state: Readonly<GameState>,
  actorId: EntityId,
  poolId: string,
  entry?: ResourcePoolEntry,
  sysContent?: DnD35SystemContent | null
): EffectivePoolActionCostResult {
  const effectiveSys = sysContent ?? getLastLoadedDnD35SystemContent();
  const baseCost = resolveResourcePoolActionCost(poolId, entry, effectiveSys);
  if (!effectiveSys) {
    return { actionCost: baseCost };
  }

  const dndData = getDnD35EntityData(state, actorId);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const poolComp = getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const resolvedDesc =
    findActorResourcePoolDescriptor(dndData, poolId, effectiveSys, statusComp) ??
    findSystemResourcePoolDescriptor(poolId, effectiveSys);
  const poolTags = entry?.poolTags ?? resolvedDesc?.poolDesc.poolTags ?? [];
  const actionKind = resolvedDesc?.poolDesc.poolAction?.kind;

  const overrides: DnD35PoolActionCostOverride[] = [];
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    if (suppressedIds.includes(rawFeatId) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = effectiveSys.feats?.[rawFeatId] ?? effectiveSys.feats?.[baseFeatId];
    if (!featDef) continue;
    if (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId)) continue;
    overrides.push(
      ...(featDef.poolActionCostOverrides ?? []),
      ...(featDef.effectBundle?.poolActionCostOverrides ?? [])
    );
  }
  for (const domId of dndData.domains ?? []) {
    if ((dndData.tradedDomainPowers ?? []).includes(domId) || suppressedIds.includes(domId)) continue;
    const dom = effectiveSys.domains?.[domId];
    if (dom?.grantedPowerBundle && !suppressedIds.includes(dom.grantedPowerBundle.bundleId)) {
      overrides.push(...(dom.grantedPowerBundle.poolActionCostOverrides ?? []));
    }
  }
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = effectiveSys.classes?.[track.trackId];
    if (!cls) continue;
    const activeFids = collectClassFeaturesUpToLevel(cls, track.levels, dndData.selectedAcfs ?? []);
    for (const fid of activeFids) {
      if (suppressedIds.includes(fid)) continue;
      const detail = cls.featureDetails?.[fid];
      if (!detail?.poolActionCostOverrides?.length) continue;
      overrides.push(...detail.poolActionCostOverrides);
    }
  }

  if (overrides.length === 0) {
    return { actionCost: baseCost };
  }

  let cachedSelfTags: ReadonlyArray<string> | undefined;
  let bestCost = baseCost;
  let appliedOverrideId: string | undefined;
  let appliedOverrideMaxUsesPerRound: number | undefined;
  let appliedOverrideFuelPoolId: string | undefined;
  let appliedOverrideFuelPoolCost: number | undefined;

  for (const ov of overrides) {
    const hasTagTargets = ov.targetPoolTagsAny.length > 0;
    const hasKindTargets = ov.targetPoolActionKindsAny.length > 0;
    if (!hasTagTargets && !hasKindTargets) continue;
    if (hasTagTargets && !ov.targetPoolTagsAny.some((t) => poolTags.includes(t))) continue;
    if (hasKindTargets && (actionKind === undefined || !ov.targetPoolActionKindsAny.includes(actionKind))) continue;

    if (ov.requiredSelfTagsAll && ov.requiredSelfTagsAll.length > 0) {
      if (cachedSelfTags === undefined) {
        cachedSelfTags = projectDnD35ActorSemanticTags(
          dndData,
          [],
          resolveEntitySituationalTagContext(state as GameState, actorId, dndData),
          effectiveSys.classes,
          effectiveSys.skills,
          effectiveSys.domains,
          effectiveSys.feats,
          effectiveSys.conditionEffects,
          effectiveSys.maneuvers
        );
      }
      if (!ov.requiredSelfTagsAll.every((t) => cachedSelfTags!.includes(t))) continue;
    }

    if (
      ov.maxUsesPerRound !== undefined &&
      !canUseTriggeredReactionThisRound(doctrine, `pool_cost_override:${ov.id}`, ov.maxUsesPerRound)
    ) {
      continue;
    }

    if (ov.fuelPoolId !== undefined && (poolComp?.pools[ov.fuelPoolId]?.current ?? 0) < (ov.fuelPoolCost ?? 1)) {
      continue;
    }

    if (ACTION_COST_SPEED_RANK[ov.overrideActionCost] < ACTION_COST_SPEED_RANK[bestCost]) {
      bestCost = ov.overrideActionCost;
      appliedOverrideId = ov.id;
      appliedOverrideMaxUsesPerRound = ov.maxUsesPerRound;
      appliedOverrideFuelPoolId = ov.fuelPoolId;
      appliedOverrideFuelPoolCost = ov.fuelPoolId !== undefined ? (ov.fuelPoolCost ?? 1) : undefined;
    }
  }

  return {
    actionCost: bestCost,
    ...(appliedOverrideId !== undefined ? { appliedOverrideId } : {}),
    ...(appliedOverrideMaxUsesPerRound !== undefined ? { appliedOverrideMaxUsesPerRound } : {}),
    ...(appliedOverrideFuelPoolId !== undefined ? { appliedOverrideFuelPoolId } : {}),
    ...(appliedOverrideFuelPoolCost !== undefined ? { appliedOverrideFuelPoolCost } : {})
  };
}

/** Canonical legacy statModifier target aliases mapped to `ResourcePoolComponent` pool IDs. */
const POOL_MODIFIER_TARGET_ALIASES: Readonly<Record<string, ReadonlyArray<string>>> = {
  turn_undead: ['turn_attempts_per_day']
};

interface PoolMetaRecord {
  readonly poolTags: Set<string>;
  readonly creatureKind?: string | undefined;
}

function deduplicateSameSourcePoolModifiers(
  modifiers: ReadonlyArray<StatModifier>,
  allowSameSourceStacking: boolean
): ReadonlyArray<StatModifier> {
  if (allowSameSourceStacking) return modifiers;
  const bestByKey = new Map<string, StatModifier>();
  const unkeyed: StatModifier[] = [];
  for (const mod of modifiers) {
    if (!mod.sameSourceStackKey) {
      unkeyed.push(mod);
      continue;
    }
    const existing = bestByKey.get(mod.sameSourceStackKey);
    if (!existing || mod.value > existing.value) {
      bestByKey.set(mod.sameSourceStackKey, mod);
    }
  }
  return [...unkeyed, ...bestByKey.values()];
}

function doesPoolReceiveTagBoost(
  poolId: string,
  tag: string,
  orderedPoolIds: ReadonlyArray<string>,
  poolMeta: Readonly<Record<string, PoolMetaRecord>>,
  distribution: DnD35RulesetOptions['turningPoolBoostDistribution'],
  preferredPoolId?: string
): boolean {
  const matching = orderedPoolIds.filter((id) => poolMeta[id]?.poolTags.has(tag));
  if (matching.length === 0 || !matching.includes(poolId)) return false;
  switch (distribution) {
    case 'per_matching_pool':
      return true;
    case 'single_designated_pool': {
      const designated = preferredPoolId && matching.includes(preferredPoolId) ? preferredPoolId : matching[0];
      return poolId === designated;
    }
    case 'per_creature_kind': {
      const kind = poolMeta[poolId]?.creatureKind ?? poolId;
      const sameKind = matching.filter((id) => (poolMeta[id]?.creatureKind ?? id) === kind);
      const chosen = preferredPoolId && sameKind.includes(preferredPoolId) ? preferredPoolId : sameKind[0];
      return poolId === chosen;
    }
  }
}

function resolvePoolModifierBonus(
  poolId: string,
  statModifiers: ReadonlyArray<StatModifier> | undefined,
  allowSameSourceStacking = false,
  actorSelfTags?: ReadonlyArray<string>,
  orderedPoolIds: ReadonlyArray<string> = [],
  poolMeta: Readonly<Record<string, PoolMetaRecord>> = {},
  distribution: DnD35RulesetOptions['turningPoolBoostDistribution'] = 'per_matching_pool'
): number {
  if (!statModifiers || statModifiers.length === 0) return 0;
  const acceptedTargets = new Set<string>([
    poolId,
    `${poolId}_uses`,
    `${poolId}_per_day`,
    `${poolId}_attempts_per_day`,
    `resource_pool_max:${poolId}`,
    ...(POOL_MODIFIER_TARGET_ALIASES[poolId] ?? [])
  ]);
  const resolvePreferredTargetPool = (targetStat: string): string | undefined => {
    for (const candidateId of orderedPoolIds) {
      if (
        targetStat === candidateId ||
        targetStat === `${candidateId}_uses` ||
        targetStat === `${candidateId}_per_day` ||
        targetStat === `${candidateId}_attempts_per_day` ||
        (POOL_MODIFIER_TARGET_ALIASES[candidateId]?.includes(targetStat) ?? false)
      ) {
        return candidateId;
      }
    }
    return undefined;
  };
  const matching = deduplicateSameSourcePoolModifiers(
    statModifiers.filter((m) => {
      const condOk =
        m.condition === undefined ||
        (actorSelfTags !== undefined && matchesEntityTagCondition(m.condition, undefined, undefined, actorSelfTags));
      if (!condOk) return false;

      if (m.targetPoolTag !== undefined) {
        const preferred = resolvePreferredTargetPool(m.targetStat);
        return doesPoolReceiveTagBoost(poolId, m.targetPoolTag, orderedPoolIds, poolMeta, distribution, preferred);
      }
      if (m.targetStat === 'turn_attempts_per_day') {
        const preferred = resolvePreferredTargetPool(m.targetStat);
        return doesPoolReceiveTagBoost(
          poolId,
          DND35E_POOL_TAG.TurnUndeadEquivalent,
          orderedPoolIds,
          poolMeta,
          distribution,
          preferred
        );
      }
      return acceptedTargets.has(m.targetStat);
    }),
    allowSameSourceStacking
  );
  return matching.length > 0
    ? resolveTypedModifiers(matching, actorSelfTags ? { selfTags: actorSelfTags } : undefined)
    : 0;
}

/** Collects conditional & slotless item resource pool modifiers (e.g., Reliquary Holy Symbol, Nightstick). */
export function collectActorItemPoolModifiers(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): { readonly modifiers: ReadonlyArray<StatModifier>; readonly selfTags: ReadonlyArray<string> } {
  const situ = resolveEntitySituationalTagContext(state, entityId, dndData);
  const selfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
    situ,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats,
    sysContent.conditionEffects
  );
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const inventory = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;

  const candidateItemIds: Array<{ readonly id: EntityId; readonly equipped: boolean }> = [];
  const seen = new Set<EntityId>();
  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem !== null && slot.suppressed !== true && !seen.has(slot.equippedItem)) {
      seen.add(slot.equippedItem);
      candidateItemIds.push({ id: slot.equippedItem, equipped: true });
    }
  }
  for (const itemId of inventory?.items ?? []) {
    if (!seen.has(itemId)) {
      seen.add(itemId);
      candidateItemIds.push({ id: itemId, equipped: false });
    }
  }

  const modifiers: StatModifier[] = [];
  for (const { id: itemEntityId, equipped } of candidateItemIds) {
    const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const itemDef = (sysContent.items[itemComp.itemId] ?? state.campaign.items[itemComp.itemId]) as
      DnD35ItemDefinition | undefined;
    if (!itemDef) continue;
    // Slotted items require equipping; slotless items (equippable === undefined, e.g. Nightstick) work while carried.
    if (itemDef.equippable !== undefined && !equipped) continue;

    for (let idx = 0; idx < (itemDef.conditionalPoolBonuses ?? []).length; idx++) {
      const bonus = itemDef.conditionalPoolBonuses[idx]!;
      modifiers.push({
        targetStat: bonus.poolId as StatModifier['targetStat'],
        value: bonus.value,
        bonusType: 'untyped',
        sourceId: `item:${itemDef.id}:pool:${idx}`,
        sourcePath: `item:${itemDef.id}/pool:${bonus.poolId}:${idx}`,
        origin: 'su',
        ...(bonus.sameSourceStackKey !== undefined ? { sameSourceStackKey: bonus.sameSourceStackKey } : {}),
        ...(bonus.targetPoolTag !== undefined ? { targetPoolTag: bonus.targetPoolTag } : {}),
        ...(bonus.condition !== undefined ? { condition: bonus.condition } : {})
      });
    }
  }

  return { modifiers, selfTags };
}

function resolvePreservedPoolCurrent(prevEntry: ResourcePoolEntry | undefined, nextMax: number): number {
  if (!prevEntry) return nextMax;
  const prevSpent = Math.max(0, prevEntry.max - prevEntry.current);
  return Math.max(0, Math.min(nextMax, nextMax - prevSpent));
}

/**
 * Computes a `ResourcePoolComponent` from active class features, domains, Skill Tricks, and
 * campaign Action Point settings, incorporating unconditional pool modifiers and preserving
 * spent charges across rebuilds/level-ups when `previousPoolComp` is supplied.
 *
 * @param dndData Actor's hydrated D&D 3.5e entity data.
 * @param sysContent Loaded D&D 3.5e system content.
 * @param previousPoolComp Optional existing `ResourcePoolComponent` to preserve spent uses.
 * @param rulesetOptions Optional campaign `DnD35RulesetOptions`.
 * @returns Hydrated `ResourcePoolComponent`, or `undefined` if no pools are active.
 */
export function buildActorResourcePoolsComponent(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent,
  previousPoolComp?: ResourcePoolComponent,
  rulesetOptions: DnD35RulesetOptions = DEFAULT_DND35E_RULESET_OPTIONS,
  itemPoolContext?: {
    readonly modifiers: ReadonlyArray<StatModifier>;
    readonly selfTags?: ReadonlyArray<string> | undefined;
  },
  statusComp?: StatusEffectsComponent,
  currentDay?: number
): ResourcePoolComponent | undefined {
  const pools: Record<string, ResourcePoolEntry> = {};
  const poolMeta: Record<string, PoolMetaRecord> = {};
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const tradedPowers = dndData.tradedDomainPowers ?? [];
  const resolvePoolFuelSpec = (rp: {
    readonly unlimitedUses?: boolean | undefined;
    readonly fuelPoolTag?: string | undefined;
    readonly fuelPoolCost?: number | undefined;
    readonly poolAction?:
      | {
          readonly kind: string;
          readonly smiteProfile?: {
            readonly alternatePoolTag?: string | undefined;
            readonly alternatePoolCost: number;
          };
          readonly extraUsePoolTag?: string | undefined;
          readonly extraUsePoolCost?: number | undefined;
          readonly alternatePoolTag?: string | undefined;
          readonly alternatePoolCost?: number | undefined;
        }
      | undefined;
  }): {
    readonly unlimitedUses: boolean;
    readonly fuelPoolTag?: string | undefined;
    readonly fuelPoolCost?: number | undefined;
  } => {
    const action = rp.poolAction;
    const desc = getPoolActionDescriptor(action as Parameters<typeof getPoolActionDescriptor>[0]);
    const unlimitedUses =
      rp.unlimitedUses === true ||
      (action !== undefined && desc !== undefined && desc.isUnlimitedUsesInLedger(action as never));
    const fuelSpec = resolvePoolActionFuelSpec(action as Parameters<typeof resolvePoolActionFuelSpec>[0], {
      ...(rp.fuelPoolTag !== undefined ? { fuelPoolTag: rp.fuelPoolTag } : {}),
      ...(rp.fuelPoolCost !== undefined ? { fuelPoolCost: rp.fuelPoolCost } : {})
    });
    const fuelPoolTag = rp.fuelPoolTag ?? fuelSpec.fuelPoolTag;
    const fuelPoolCost = rp.fuelPoolCost ?? fuelSpec.fuelPoolCost;
    return {
      unlimitedUses,
      ...(fuelPoolTag !== undefined ? { fuelPoolTag } : {}),
      ...(fuelPoolCost !== undefined ? { fuelPoolCost } : {})
    };
  };

  const registerPoolMeta = (poolId: string, tags: ReadonlyArray<string> | undefined, creatureKind?: string): void => {
    const prev = poolMeta[poolId];
    const mergedTags = new Set<string>(prev?.poolTags ?? []);
    for (const t of tags ?? []) mergedTags.add(t);
    const resolvedKind =
      creatureKind ??
      prev?.creatureKind ??
      (mergedTags.has(DND35E_POOL_TAG.TurnUndeadEquivalent) ? 'undead' : undefined);
    poolMeta[poolId] = {
      poolTags: mergedTags,
      ...(resolvedKind !== undefined ? { creatureKind: resolvedKind } : {})
    };
  };

  const getAbilityMod = (ab: AbilityId): number => {
    const score = computeEffectiveAbilityScore(dndData.abilityScores[ab]);
    return score === null ? 0 : computeAbilityModifier(score);
  };

  const duplicatePoolUpgrades: Array<{ readonly poolId: string; readonly deltaMax: number }> = [];
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const classDef = sysContent.classes[track.trackId];
    if (!classDef) continue;

    const trackFeatures = Array.from(
      new Set([
        ...collectClassFeaturesUpToLevel(classDef, track.levels, dndData.selectedAcfs ?? []),
        ...(dndData.classFeatureSelections ?? []),
        ...(dndData.rogueSpecialAbilities ?? [])
      ])
    );
    for (const featId of trackFeatures) {
      if (suppressedIds.includes(featId)) continue;
      const detail = classDef.featureDetails[featId];
      if (detail?.grantsBonusDomain?.upgradePoolOnDuplicate && detail.grantsBonusDomain.preferredDomainId) {
        const prefId = detail.grantsBonusDomain.preferredDomainId;
        const baseHad = (dndData.baseDomains ?? []).includes(prefId);
        const historyAdded = (dndData.levelHistory ?? []).some((rec) => rec.addedDomains?.includes(prefId));
        if (baseHad || historyAdded) {
          duplicatePoolUpgrades.push(detail.grantsBonusDomain.upgradePoolOnDuplicate);
        }
      }
      const rp = detail?.resourcePool;
      if (!rp) continue;

      const explicitMatrixVal = rp.maxByClassLevel?.[String(track.levels)];
      const levelContrib = rp.perClassLevel !== undefined ? Math.floor(rp.perClassLevel * track.levels) : 0;
      const abilContrib = rp.abilityModStat !== undefined ? Math.max(0, getAbilityMod(rp.abilityModStat)) : 0;
      const max =
        rp.multiplyClassLevelByAbilityMod === true
          ? explicitMatrixVal !== undefined
            ? Math.max(0, explicitMatrixVal * abilContrib)
            : Math.max(0, rp.maxBase + levelContrib * abilContrib)
          : explicitMatrixVal !== undefined
            ? Math.max(0, explicitMatrixVal + abilContrib)
            : Math.max(0, rp.maxBase + levelContrib + abilContrib);
      const fuel = resolvePoolFuelSpec(rp);
      if (max <= 0 && !fuel.unlimitedUses && fuel.fuelPoolTag === undefined) continue;

      registerPoolMeta(rp.poolId, rp.poolTags, rp.creatureKind);
      const existing = pools[rp.poolId];
      const combinedMax = (existing?.max ?? 0) + max;
      pools[rp.poolId] = {
        current: resolvePreservedPoolCurrent(previousPoolComp?.pools[rp.poolId], combinedMax),
        max: combinedMax,
        resetOnRest: rp.refreshCycle === 'rest_8h' || rp.refreshCycle === 'short_rest',
        label: detail.name,
        refreshCycle: rp.refreshCycle,
        ...(rp.actionCost !== undefined ? { actionCost: rp.actionCost } : {}),
        ...(rp.icon !== undefined ? { icon: rp.icon } : {}),
        ...(fuel.unlimitedUses ? { unlimitedUses: true } : {}),
        ...(fuel.fuelPoolTag !== undefined ? { fuelPoolTag: fuel.fuelPoolTag } : {}),
        ...(fuel.fuelPoolCost !== undefined ? { fuelPoolCost: fuel.fuelPoolCost } : {})
      };
    }
  }

  const totalActorHd = Math.max(1, aggregateProgressionChassis(dndData.tracks, 0).totalHD);

  for (const domId of dndData.domains ?? []) {
    if (tradedPowers.includes(domId) || suppressedIds.includes(domId)) continue;
    const domDef = sysContent.domains[domId];
    if (domDef?.grantedPowerBundle && suppressedIds.includes(domDef.grantedPowerBundle.bundleId)) continue;
    const rp = domDef?.resourcePool ?? domDef?.grantedPowerBundle?.resourcePool;
    if (!rp || suppressedIds.includes(rp.poolId)) continue;

    const effectiveDomainLevel = resolveEffectiveDomainLevel(dndData, sysContent, { domainId: domId });
    const explicitMatrixVal = rp.maxByClassLevel?.[String(effectiveDomainLevel)];
    const levelContrib = rp.perClassLevel !== undefined ? Math.floor(rp.perClassLevel * effectiveDomainLevel) : 0;
    const abilContrib = rp.abilityModStat !== undefined ? Math.max(0, getAbilityMod(rp.abilityModStat)) : 0;
    const max =
      rp.multiplyClassLevelByAbilityMod === true
        ? explicitMatrixVal !== undefined
          ? Math.max(0, explicitMatrixVal * abilContrib)
          : Math.max(0, rp.maxBase + levelContrib * abilContrib)
        : explicitMatrixVal !== undefined
          ? Math.max(0, explicitMatrixVal + abilContrib)
          : Math.max(0, rp.maxBase + levelContrib + abilContrib);
    const fuel = resolvePoolFuelSpec(rp);
    if (max <= 0 && !fuel.unlimitedUses && fuel.fuelPoolTag === undefined) continue;

    registerPoolMeta(rp.poolId, rp.poolTags, rp.creatureKind);
    const existing = pools[rp.poolId];
    const combinedMax = (existing?.max ?? 0) + max;
    pools[rp.poolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[rp.poolId], combinedMax),
      max: combinedMax,
      resetOnRest: rp.refreshCycle === 'rest_8h' || rp.refreshCycle === 'short_rest',
      ...(domDef?.name !== undefined ? { label: domDef.name } : {}),
      refreshCycle: rp.refreshCycle,
      ...(rp.actionCost !== undefined ? { actionCost: rp.actionCost } : {}),
      ...(rp.icon !== undefined ? { icon: rp.icon } : {}),
      ...(fuel.unlimitedUses ? { unlimitedUses: true } : {}),
      ...(fuel.fuelPoolTag !== undefined ? { fuelPoolTag: fuel.fuelPoolTag } : {}),
      ...(fuel.fuelPoolCost !== undefined ? { fuelPoolCost: fuel.fuelPoolCost } : {})
    };
  }

  for (const upg of duplicatePoolUpgrades) {
    const existing = pools[upg.poolId];
    if (!existing) continue;
    const nextMax = existing.max + upg.deltaMax;
    pools[upg.poolId] = {
      ...existing,
      max: nextMax,
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[upg.poolId], nextMax)
    };
  }

  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseFeatId];
    if (
      !featDef ||
      suppressedIds.includes(rawFeatId) ||
      suppressedIds.includes(featDef.id) ||
      (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }
    const rp = featDef.effectBundle?.resourcePool;
    if (!rp) continue;

    const abilContrib = rp.abilityModStat !== undefined ? Math.max(0, getAbilityMod(rp.abilityModStat)) : 0;
    const max = Math.max(0, rp.maxBase + abilContrib);
    const fuel = resolvePoolFuelSpec(rp);
    if (max <= 0 && !fuel.unlimitedUses && fuel.fuelPoolTag === undefined) continue;

    registerPoolMeta(rp.poolId, rp.poolTags, rp.creatureKind);
    const existing = pools[rp.poolId];
    const combinedMax = (existing?.max ?? 0) + max;
    pools[rp.poolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[rp.poolId], combinedMax),
      max: combinedMax,
      resetOnRest: rp.refreshCycle === 'rest_8h' || rp.refreshCycle === 'short_rest',
      label: existing?.label ?? featDef.name,
      refreshCycle: rp.refreshCycle,
      ...(rp.actionCost !== undefined ? { actionCost: rp.actionCost } : {}),
      ...(rp.icon !== undefined ? { icon: rp.icon } : {}),
      ...(fuel.unlimitedUses ? { unlimitedUses: true } : {}),
      ...(fuel.fuelPoolTag !== undefined ? { fuelPoolTag: fuel.fuelPoolTag } : {}),
      ...(fuel.fuelPoolCost !== undefined ? { fuelPoolCost: fuel.fuelPoolCost } : {})
    };
  }

  const registerBundleResourcePool = (rp: DnD35ResourcePoolDescriptor | undefined, label: string): void => {
    if (!rp || suppressedIds.includes(rp.poolId)) return;
    const explicitMatrixVal = rp.maxByClassLevel?.[String(totalActorHd)];
    const levelContrib = rp.perClassLevel !== undefined ? Math.floor(rp.perClassLevel * totalActorHd) : 0;
    const abilContrib = rp.abilityModStat !== undefined ? Math.max(0, getAbilityMod(rp.abilityModStat)) : 0;
    const max =
      explicitMatrixVal !== undefined
        ? Math.max(0, explicitMatrixVal + abilContrib)
        : Math.max(0, rp.maxBase + levelContrib + abilContrib);
    const fuel = resolvePoolFuelSpec(rp);
    if (max <= 0 && !fuel.unlimitedUses && fuel.fuelPoolTag === undefined) return;

    registerPoolMeta(rp.poolId, rp.poolTags, rp.creatureKind);
    const existing = pools[rp.poolId];
    const combinedMax = (existing?.max ?? 0) + max;
    pools[rp.poolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[rp.poolId], combinedMax),
      max: combinedMax,
      resetOnRest: rp.refreshCycle === 'rest_8h' || rp.refreshCycle === 'short_rest',
      label,
      refreshCycle: rp.refreshCycle,
      ...(rp.actionCost !== undefined ? { actionCost: rp.actionCost } : {}),
      ...(rp.icon !== undefined ? { icon: rp.icon } : {}),
      ...(fuel.unlimitedUses ? { unlimitedUses: true } : {}),
      ...(fuel.fuelPoolTag !== undefined ? { fuelPoolTag: fuel.fuelPoolTag } : {}),
      ...(fuel.fuelPoolCost !== undefined ? { fuelPoolCost: fuel.fuelPoolCost } : {})
    };
  };

  for (const tplId of dndData.appliedTemplateIds ?? []) {
    if (suppressedIds.includes(tplId)) continue;
    const tplDef = sysContent.templates?.[tplId];
    if (!tplDef) continue;
    if (tplDef.invariantProfile && suppressedIds.includes(tplDef.invariantProfile.trackId)) continue;
    const rsa = tplDef.rangedSpecialAttack;
    if (rsa) {
      registerPoolMeta(rsa.abilityId, ['template_special_attack']);
      pools[rsa.abilityId] = {
        current: 1,
        max: 1,
        resetOnRest: true,
        label: rsa.name,
        refreshCycle: 'rest_8h',
        actionCost: rsa.actionCost,
        unlimitedUses: true,
        icon: '✨'
      };
    }
    for (const sq of tplDef.specialQualityBundles ?? []) {
      if (suppressedIds.includes(sq.bundleId)) continue;
      registerBundleResourcePool(sq.resourcePool, sq.name ?? tplDef.name);
    }
  }

  if (dndData.raceId) {
    const raceDef = sysContent.races?.[dndData.raceId];
    if (raceDef) {
      for (const tb of raceDef.traitBundles ?? []) {
        if (!suppressedIds.includes(tb.bundleId)) {
          registerBundleResourcePool(tb.resourcePool, tb.name ?? raceDef.name);
        }
      }
      const tiers = raceDef.rhdProgression?.tiers ?? [];
      const curTier = resolveActiveProgressionTier(dndData, raceDef, sysContent.classes);
      if (curTier) {
        for (const t of tiers) {
          if (t.tierIndex > curTier.tierIndex) continue;
          for (const ub of t.unlockedBundles ?? []) {
            if (!suppressedIds.includes(ub.bundleId)) {
              registerBundleResourcePool(ub.resourcePool, ub.name ?? raceDef.name);
            }
          }
        }
      }
    }
  }
  for (const subId of dndData.subtypes ?? []) {
    if (suppressedIds.includes(subId)) continue;
    const subDef = sysContent.subtypes?.[subId];
    for (const tb of subDef?.traitBundles ?? []) {
      if (!suppressedIds.includes(tb.bundleId)) {
        registerBundleResourcePool(tb.resourcePool, tb.name ?? subDef?.name ?? subId);
      }
    }
  }

  for (const trickId of dndData.learnedSkillTricks ?? []) {
    const trickDef = sysContent.skillTricks?.[trickId];
    if (!trickDef) continue;
    const rp = trickDef.effectBundle.resourcePool;
    const poolId = rp?.poolId ?? `skill_trick:${trickId}`;
    const max = Math.max(1, rp?.maxBase ?? 1);
    const refreshCycle = rp?.refreshCycle ?? trickDef.refreshCycle;
    pools[poolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[poolId], max),
      max,
      resetOnRest: refreshCycle === 'rest_8h',
      label: trickDef.name,
      refreshCycle,
      actionCost: rp?.actionCost ?? 'free',
      ...(rp?.icon !== undefined ? { icon: rp.icon } : {})
    };
  }

  if (rulesetOptions.actionPointsMode !== 'none') {
    const totalHd = aggregateProgressionChassis(dndData.tracks, 0).totalHD;
    const apMax = computeActionPointPoolMax(totalHd, rulesetOptions.actionPointsMode);
    if (apMax > 0) {
      pools['action_points'] = {
        current: resolvePreservedPoolCurrent(previousPoolComp?.pools['action_points'], apMax),
        max: apMax,
        resetOnRest: false,
        label: 'Action Points',
        refreshCycle: 'on_level_up',
        actionCost: 'free'
      };
    }
  }

  for (const mode of resolveActorBreathWeaponModes(dndData, sysContent, statusComp).modes) {
    const bwPoolId = `${BREATH_WEAPON_POOL_PREFIX}${mode.modeId}`;
    registerPoolMeta(bwPoolId, ['breath_weapon']);
    const maxUses = mode.usesPerDay ?? 1;
    pools[bwPoolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[bwPoolId], maxUses),
      max: maxUses,
      resetOnRest: mode.usesPerDay !== undefined,
      label: mode.name,
      refreshCycle: mode.usesPerDay !== undefined ? 'rest_8h' : 'round',
      actionCost: 'standard',
      ...(mode.usesPerDay === undefined ? { unlimitedUses: true } : {}),
      icon: '🐉'
    };
  }

  for (const pla of collectActorPsiLikeAbilities(dndData, sysContent)) {
    const powerDef = sysContent.psionicPowers?.[pla.powerId];
    if (!powerDef || pla.usesPerDay <= 0) continue;
    const poolId = resolvePlaResourcePoolId(pla);
    registerPoolMeta(poolId, [DND35E_PSIONICS_KEY.PoolTagPsionic, DND35E_PSIONICS_KEY.PoolTagPsiLikeAbility]);
    const existingMax = pools[poolId]?.max ?? 0;
    const effectiveMax = Math.max(existingMax, pla.usesPerDay);
    const labelBase = pla.sharedPoolId
      ? pla.sharedPoolId.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
      : powerDef.name;
    pools[poolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[poolId], effectiveMax),
      max: effectiveMax,
      resetOnRest: true,
      label: `${labelBase} (PLA)`,
      refreshCycle: 'rest_8h',
      actionCost: powerDef.manifestingTime,
      icon: '🧠'
    };
  }

  const tempSlaTotalsBySpellId = new Map<
    string,
    { usesRemaining: number; maxUses: number; readonly sourcePaths: Set<string> }
  >();
  for (const temp of dndData.temporaryGrantedSlas ?? []) {
    if (temp.usesRemaining <= 0) continue;
    const prev = tempSlaTotalsBySpellId.get(temp.spellId);
    if (prev) {
      prev.usesRemaining += temp.usesRemaining;
      prev.maxUses += temp.maxUses;
      prev.sourcePaths.add(temp.sourcePath);
    } else {
      tempSlaTotalsBySpellId.set(temp.spellId, {
        usesRemaining: temp.usesRemaining,
        maxUses: temp.maxUses,
        sourcePaths: new Set([temp.sourcePath])
      });
    }
  }

  for (const sla of collectActorSpellLikeAbilities(dndData, sysContent)) {
    if (sla.usesPerDay <= 0) continue;
    const spellDef = sysContent.spells?.[sla.spellId];
    const poolId = resolveSlaResourcePoolId(sla);
    registerPoolMeta(poolId, [DND35E_POOL_TAG.SpellLikeAbility, DND35E_SLA_KEY.PoolTag]);
    const prevEntry = previousPoolComp?.pools[poolId];
    const preservedDay = prevEntry?.lastRefreshedDay ?? currentDay;
    const existingMax = pools[poolId]?.max ?? 0;
    const tempTotals = tempSlaTotalsBySpellId.get(sla.spellId);
    const isPurelyTemporary = tempTotals !== undefined && tempTotals.sourcePaths.has(sla.sourceId);
    const effectiveMax = isPurelyTemporary ? Math.max(1, tempTotals.maxUses) : Math.max(existingMax, sla.usesPerDay);
    const effectiveCurrent = isPurelyTemporary
      ? Math.max(0, Math.min(effectiveMax, tempTotals.usesRemaining))
      : resolvePreservedPoolCurrent(prevEntry, effectiveMax);
    const labelBase = sla.sharedPoolId
      ? sla.sharedPoolId.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
      : (spellDef?.name ?? sla.spellId.replace(/_/g, ' '));
    pools[poolId] = {
      current: effectiveCurrent,
      max: effectiveMax,
      resetOnRest: false,
      ...(isPurelyTemporary ? { manualRechargeOnly: true } : {}),
      label: `${labelBase} (SLA)`,
      refreshCycle: 'daily',
      actionCost: normalizeSpellCastingTimeToActionCost(spellDef?.castingTime),
      icon: '✨',
      ...(preservedDay !== undefined ? { lastRefreshedDay: preservedDay } : {})
    };
  }

  for (const [poolId, shadowPool] of Object.entries(buildShadowMysteryPoolDefinitions(dndData, sysContent))) {
    const mysteryId = poolId.slice(DND35E_SHADOW_MAGIC_KEY.PoolPrefix.length);
    const mysteryDef = sysContent.shadowMysteries?.[mysteryId];
    registerPoolMeta(poolId, [DND35E_SHADOW_MAGIC_KEY.TagShadowcaster]);
    pools[poolId] = {
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[poolId], shadowPool.max),
      max: shadowPool.max,
      resetOnRest: shadowPool.resetOnRest,
      label: mysteryDef?.name ?? mysteryId.replace(/_/g, ' '),
      refreshCycle: 'rest_8h',
      actionCost: mysteryDef?.castingTime ?? 'standard',
      icon: '🌑'
    };
  }

  const combinedPoolModifiers = [...(dndData.statModifiers ?? []), ...(itemPoolContext?.modifiers ?? [])];
  const psionicsSummary = computeActorPsionicsSummary(dndData, sysContent);
  if (psionicsSummary.totalPowerPoints > 0 && pools[DND35E_PSIONICS_KEY.PowerPointsPoolId] === undefined) {
    registerPoolMeta(DND35E_PSIONICS_KEY.PowerPointsPoolId, [DND35E_PSIONICS_KEY.PoolTagPsionic]);
    pools[DND35E_PSIONICS_KEY.PowerPointsPoolId] = {
      current: resolvePreservedPoolCurrent(
        previousPoolComp?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId],
        psionicsSummary.totalPowerPoints
      ),
      max: psionicsSummary.totalPowerPoints,
      resetOnRest: true,
      label: 'Power Points',
      refreshCycle: 'rest_8h',
      actionCost: 'free',
      icon: '💠'
    };
  }
  const orderedForPp = Array.from(new Set([...Object.keys(pools), DND35E_PSIONICS_KEY.PowerPointsPoolId]));
  const ppBonus = resolvePoolModifierBonus(
    DND35E_PSIONICS_KEY.PowerPointsPoolId,
    combinedPoolModifiers,
    rulesetOptions.stackSameSourceResourceBonus,
    itemPoolContext?.selfTags,
    orderedForPp,
    poolMeta,
    rulesetOptions.turningPoolBoostDistribution
  );
  if (pools[DND35E_PSIONICS_KEY.PowerPointsPoolId] === undefined && ppBonus > 0) {
    registerPoolMeta(DND35E_PSIONICS_KEY.PowerPointsPoolId, [DND35E_PSIONICS_KEY.PoolTagPsionic]);
    pools[DND35E_PSIONICS_KEY.PowerPointsPoolId] = {
      current: 0,
      max: 0,
      resetOnRest: true,
      label: 'Power Points',
      refreshCycle: 'rest_8h',
      actionCost: 'free',
      icon: '💠'
    };
  }

  const orderedPoolIds = Object.keys(pools);
  for (const [poolId, entry] of Object.entries(pools)) {
    const modBonus = resolvePoolModifierBonus(
      poolId,
      combinedPoolModifiers,
      rulesetOptions.stackSameSourceResourceBonus,
      itemPoolContext?.selfTags,
      orderedPoolIds,
      poolMeta,
      rulesetOptions.turningPoolBoostDistribution
    );
    if (modBonus === 0) continue;
    const adjustedMax = Math.max(0, entry.max + modBonus);
    if (adjustedMax <= 0) {
      delete pools[poolId];
      continue;
    }
    pools[poolId] = {
      ...entry,
      max: adjustedMax,
      current: resolvePreservedPoolCurrent(previousPoolComp?.pools[poolId], adjustedMax)
    };
  }

  const hasPsionicReserve =
    pools[DND35E_PSIONICS_KEY.PowerPointsPoolId] !== undefined ||
    collectActorPsiLikeAbilities(dndData, sysContent).length > 0 ||
    (dndData.scalingPools?.[DND35E_PSIONICS_KEY.ManifesterLevelPoolId] ?? 0) > 0 ||
    (dndData.scalingPools?.[DND35E_PSIONICS_KEY.PowerPointsPoolId] ?? 0) > 0;
  if (hasPsionicReserve && pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId] === undefined) {
    const focusCapBonus = resolveTypedModifiers(
      combinedPoolModifiers.filter((m) => m.targetStat === DND35E_PSIONICS_KEY.PsionicFocusMaxStat),
      ...(itemPoolContext?.selfTags !== undefined ? [{ selfTags: itemPoolContext.selfTags }] : [])
    );
    const maxFocus = 1 + Math.max(0, focusCapBonus);
    const prevFocus = previousPoolComp?.pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId];
    registerPoolMeta(DND35E_PSIONICS_KEY.PsionicFocusPoolId, [DND35E_PSIONICS_KEY.PoolTagPsionic]);
    pools[DND35E_PSIONICS_KEY.PsionicFocusPoolId] = {
      current: Math.min(prevFocus?.current ?? 0, maxFocus),
      max: maxFocus,
      resetOnRest: false,
      manualRechargeOnly: true,
      label: 'Psionic Focus',
      refreshCycle: 'encounter',
      actionCost: 'full_round',
      icon: '🔷'
    };
  }

  for (const [poolId, entry] of Object.entries(pools)) {
    const tags = poolMeta[poolId]?.poolTags;
    const isDayTracked = entry.refreshCycle === 'daily' || entry.refreshCycle === 'weekly';
    const preservedDay = isDayTracked
      ? (entry.lastRefreshedDay ?? previousPoolComp?.pools[poolId]?.lastRefreshedDay ?? currentDay)
      : entry.lastRefreshedDay;
    if ((tags && tags.size > 0) || (isDayTracked && preservedDay !== entry.lastRefreshedDay)) {
      pools[poolId] = {
        ...entry,
        ...(tags && tags.size > 0 ? { poolTags: [...tags] } : {}),
        ...(preservedDay !== undefined ? { lastRefreshedDay: preservedDay } : {})
      };
    }
  }

  if (Object.keys(pools).length === 0) {
    return undefined;
  }

  return {
    type: ComponentType.ResourcePool,
    pools
  };
}

const FEAT_LIGHT_AURA_SOURCE_TAG = 'feat_light_aura';
const SHADOWY_LIGHT_RADIUS_MULTIPLIER = 2;

function syncActorFeatLightAura(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): GameState {
  const suppressed = new Set(dndData.suppressedBundleIds ?? []);
  let maxAuraFt = 0;
  for (const rawFeatId of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
    if (!featDef?.lightAuraRadiusFt || featDef.lightAuraRadiusFt <= 0) continue;
    const bundleId = featDef.effectBundle?.bundleId;
    if (
      suppressed.has(rawFeatId) ||
      suppressed.has(featDef.id) ||
      (bundleId !== undefined && suppressed.has(bundleId))
    ) {
      continue;
    }
    if (featDef.lightAuraRadiusFt > maxAuraFt) {
      maxAuraFt = featDef.lightAuraRadiusFt;
    }
  }
  const existing = getComponent(state, entityId, ComponentType.LightEmitter) as LightEmitterComponent | undefined;
  if (maxAuraFt > 0) {
    if (existing !== undefined && existing.sourceTag !== FEAT_LIGHT_AURA_SOURCE_TAG && existing.radiusFt >= maxAuraFt) {
      return state;
    }
    return addComponent(state, entityId, {
      type: ComponentType.LightEmitter,
      radiusFt: maxAuraFt,
      shadowyRadiusFt: maxAuraFt * SHADOWY_LIGHT_RADIUS_MULTIPLIER,
      isLit: existing?.isLit ?? true,
      requiresIgnition: false,
      sourceTag: FEAT_LIGHT_AURA_SOURCE_TAG
    });
  }
  if (existing !== undefined && existing.sourceTag === FEAT_LIGHT_AURA_SOURCE_TAG) {
    return removeComponent(state, entityId, ComponentType.LightEmitter);
  }
  return state;
}

/**
 * Synchronizes an entity's `ComponentType.ResourcePool` in `GameState` from declared class and domain
 * `resourcePool` definitions, removing the component if no pools remain active, and projects passive
 * feat light auras onto `ComponentType.LightEmitter`.
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @param dndData Hydrated D&D 3.5e entity data for the actor.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Updated GameState.
 */
export function syncActorResourcePoolsComponent(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): GameState {
  const stateWithAura = syncActorFeatLightAura(state, entityId, dndData, sysContent);
  const existingComp = getComponent(stateWithAura, entityId, ComponentType.ResourcePool) as
    ResourcePoolComponent | undefined;
  const statusComp = getComponent(stateWithAura, entityId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const rulesetOptions = resolveDnD35eRulesetOptions(stateWithAura.campaign);
  const itemPoolContext = collectActorItemPoolModifiers(stateWithAura, entityId, dndData, sysContent);
  const currentDay = computeCalendarDayFromState(stateWithAura);
  const nextComp = buildActorResourcePoolsComponent(
    dndData,
    sysContent,
    existingComp,
    rulesetOptions,
    itemPoolContext,
    statusComp,
    currentDay
  );
  if (!nextComp) {
    return existingComp ? removeComponent(stateWithAura, entityId, ComponentType.ResourcePool) : stateWithAura;
  }
  return addComponent(stateWithAura, entityId, nextComp);
}
