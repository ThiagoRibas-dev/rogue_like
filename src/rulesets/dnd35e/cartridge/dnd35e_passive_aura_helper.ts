/**
 * @file Declarative proximity passive-aura aggregation (class features, feats, equipped items)
 * and unconditional save-ability override resolution for the D&D 3.5e Stat DAG adapter.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  ComponentType,
  type AttitudeComponent,
  type EquipmentComponent,
  type FactionComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { collectWeaponDisciplineTags } from '../combat/initiator.ts';
import { resolveActiveMartialStanceDefinitions } from '../combat/maneuver_stance_helpers.ts';
import {
  DND35E_MARTIAL_STANCE_TAG,
  DND35E_RULE_KEY,
  DND35E_STAT_TARGET
} from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveDynamicModifierValues } from '../modifiers/dynamic_formulas.ts';
import { collectClassFeaturesUpToLevel } from '../progression.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import { measureFootprintToFootprintDistance3DFt, SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry } from '../srd_registry.ts';
import type { AbilityId, DnD35EntityData, SaveType, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35PassiveAura, DnD35RuleOverrideEntry, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { TagsComponent } from '../../../types/components.types.ts';

/** Aggregated proximity passive-aura modifiers and tags projected onto a recipient actor. */
export interface PassiveAuraContributions {
  readonly modifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
}

const VALID_ABILITY_IDS: ReadonlySet<string> = new Set<AbilityId>(['str', 'dex', 'con', 'int', 'wis', 'cha']);

function isAbilityId(value: unknown): value is AbilityId {
  return typeof value === 'string' && VALID_ABILITY_IDS.has(value);
}

const UNCONSCIOUS_CONDITION_IDS: ReadonlySet<string> = new Set(['unconscious', 'asleep', 'sleeping', 'dying']);

function isAuraSourceConscious(
  state: GameState,
  sourceId: EntityId,
  sourceFighter: FighterComponent | undefined,
  sourceDnd: DnD35EntityData
): boolean {
  if (!sourceFighter || sourceFighter.hp <= 0) return false;
  if (getComponent(state, sourceId, ComponentType.Death) !== undefined) return false;
  if (
    sourceFighter.vitalityState === 'dead' ||
    sourceFighter.vitalityState === 'dying' ||
    sourceFighter.vitalityState === 'stable'
  ) {
    return false;
  }
  for (const cond of sourceDnd.conditions ?? []) {
    if (UNCONSCIOUS_CONDITION_IDS.has(cond)) return false;
  }
  const statuses = getComponent(state, sourceId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  for (const eff of statuses?.activeEffects ?? []) {
    if (UNCONSCIOUS_CONDITION_IDS.has(eff.effectId) || UNCONSCIOUS_CONDITION_IDS.has(eff.linkedConditionId ?? '')) {
      return false;
    }
  }
  return true;
}

type ResolvedSourcePassiveAura = { readonly kindPrefix: string; readonly aura: DnD35PassiveAura };

interface CachedSourcePassiveAuras {
  readonly equippedItemRefs: ReadonlyArray<ItemComponent | undefined>;
  readonly auras: ReadonlyArray<ResolvedSourcePassiveAura>;
}

const sourcePassiveAurasByCampaignCache = new WeakMap<object, WeakMap<object, CachedSourcePassiveAuras>>();

function collectEquippedItemRefs(
  state: GameState,
  equipment: EquipmentComponent | undefined
): ReadonlyArray<ItemComponent | undefined> {
  if (!equipment) return [];
  const refs: Array<ItemComponent | undefined> = [];
  for (const slot of equipment.slots) {
    if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
    refs.push(getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined);
  }
  return refs;
}

function areItemRefsEqual(
  a: ReadonlyArray<ItemComponent | undefined>,
  b: ReadonlyArray<ItemComponent | undefined>
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function collectSourcePassiveAuras(
  state: GameState,
  sourceId: EntityId,
  sourceDnd: DnD35EntityData,
  sysContent: DnD35SystemContent
): ReadonlyArray<ResolvedSourcePassiveAura> {
  const entityCompRecord = state.components.get(sourceId);
  const equipment = getComponent(state, sourceId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const equippedItemRefs = collectEquippedItemRefs(state, equipment);

  let perEntityCache = sourcePassiveAurasByCampaignCache.get(state.campaign);
  if (entityCompRecord !== undefined && perEntityCache !== undefined) {
    const hit = perEntityCache.get(entityCompRecord);
    if (hit !== undefined && areItemRefsEqual(hit.equippedItemRefs, equippedItemRefs)) {
      return hit.auras;
    }
  }

  const results: Array<ResolvedSourcePassiveAura> = [];
  const suppressed = sourceDnd.suppressedBundleIds ?? [];

  for (const track of sourceDnd.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    const activeFids = collectClassFeaturesUpToLevel(cls, track.levels, sourceDnd.selectedAcfs ?? []);
    for (const fid of activeFids) {
      if (suppressed.includes(fid)) continue;
      const aura = cls.featureDetails[fid]?.passiveAura;
      if (aura) results.push({ kindPrefix: 'aura:feature', aura });
    }
  }

  for (const rawFeatId of sourceDnd.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
    if (suppressed.includes(rawFeatId) || suppressed.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    if (featDef.passiveAura) {
      results.push({ kindPrefix: 'aura:feat', aura: featDef.passiveAura });
    }
    const bundleAura = featDef.effectBundle?.passiveAura;
    if (bundleAura && !suppressed.includes(featDef.effectBundle?.bundleId ?? '')) {
      results.push({ kindPrefix: 'aura:feat', aura: bundleAura });
    }
  }

  for (const mantleId of sourceDnd.mantles ?? []) {
    if (suppressed.includes(mantleId)) continue;
    const mantleDef = sysContent.mantles?.[mantleId];
    if (!mantleDef) continue;
    if (mantleDef.passiveAura) {
      results.push({ kindPrefix: 'aura:mantle', aura: mantleDef.passiveAura });
    }
    const mantleBundleAura = mantleDef.grantedPowerBundle?.passiveAura;
    if (mantleBundleAura && !suppressed.includes(mantleDef.grantedPowerBundle?.bundleId ?? '')) {
      results.push({ kindPrefix: 'aura:mantle', aura: mantleBundleAura });
    }
  }

  if (equipment) {
    const mergedItems = getDnD35ItemsRegistry(state.campaign);
    for (const slot of equipment.slots) {
      if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const rawDef = mergedItems[itemComp.itemId];
      if (!rawDef) continue;
      const itemDef = resolveEffectiveItemDefinition(rawDef, mergedItems, itemComp);
      const itemAura = itemDef.effectBundle?.passiveAura;
      if (itemAura && !suppressed.includes(itemDef.effectBundle?.bundleId ?? '')) {
        results.push({ kindPrefix: 'aura:item', aura: itemAura });
      }
    }
  }

  for (const stanceDef of resolveActiveMartialStanceDefinitions(state, sourceId, sysContent)) {
    const stanceAura = stanceDef.stanceProfile?.passiveAura;
    if (stanceAura && !suppressed.includes(stanceDef.id)) {
      results.push({ kindPrefix: 'aura:stance', aura: stanceAura });
    }
  }

  const activeRaceDef = sourceDnd.raceId ? sysContent.races?.[sourceDnd.raceId] : undefined;
  for (const bundle of activeRaceDef?.traitBundles ?? []) {
    if (bundle.passiveAura && !suppressed.includes(bundle.bundleId)) {
      results.push({ kindPrefix: 'aura:race', aura: bundle.passiveAura });
    }
  }

  if (entityCompRecord !== undefined) {
    if (perEntityCache === undefined) {
      perEntityCache = new WeakMap<object, CachedSourcePassiveAuras>();
      sourcePassiveAurasByCampaignCache.set(state.campaign, perEntityCache);
    }
    perEntityCache.set(entityCompRecord, { equippedItemRefs, auras: results });
  }

  return results;
}

const passiveAuraSignatureCache = new WeakMap<object, string>();

function filterActiveSourceAuras(
  state: GameState,
  sourceId: EntityId,
  sourceDnd: DnD35EntityData,
  sysContent: DnD35SystemContent,
  rawAuras: ReadonlyArray<ResolvedSourcePassiveAura>
): ReadonlyArray<ResolvedSourcePassiveAura> {
  if (!rawAuras.some((entry) => entry.aura.sourceCondition !== undefined)) {
    return rawAuras;
  }
  const situational = resolveEntitySituationalTagContext(state, sourceId, sourceDnd);
  const rawTags = (getComponent(state, sourceId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const baseSourceSelfTags = projectDnD35ActorSemanticTags(
    sourceDnd,
    rawTags,
    situational,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains,
    sysContent.feats,
    sysContent.conditionEffects,
    sysContent.maneuvers,
    sysContent.creatureTypes,
    sysContent.subtypes,
    sysContent.templates
  );
  const equipment = getComponent(state, sourceId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const wieldingTags: string[] = [];
  if (equipment) {
    const mergedItems = getDnD35ItemsRegistry(state.campaign);
    for (const slot of equipment.slots) {
      if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
      if (slot.slotType !== 'main_hand' && slot.slotType !== 'off_hand' && slot.slotType !== 'hand') continue;
      const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp) continue;
      const rawDef = mergedItems[itemComp.itemId];
      if (!rawDef) continue;
      const itemDef = resolveEffectiveItemDefinition(rawDef, mergedItems, itemComp);
      if (itemDef.weaponStats === undefined && itemDef.category !== 'weapon') continue;
      wieldingTags.push(`wielding:${itemDef.id}`);
      if (itemDef.baseItemId) wieldingTags.push(`wielding:${itemDef.baseItemId}`);
      for (const disc of collectWeaponDisciplineTags(itemDef, itemDef.baseItemId, itemDef.id)) {
        wieldingTags.push(`${DND35E_MARTIAL_STANCE_TAG.WieldingDisciplinePrefix}${disc}`);
      }
    }
  }
  const sourceSelfTags =
    wieldingTags.length > 0 ? Array.from(new Set([...baseSourceSelfTags, ...wieldingTags])) : baseSourceSelfTags;
  return rawAuras.filter(
    (entry) =>
      entry.aura.sourceCondition === undefined ||
      matchesEntityTagCondition(entry.aura.sourceCondition, undefined, undefined, sourceSelfTags)
  );
}

/**
 * Computes a WeakMap-cached signature of all active passive-aura bearers and their positions
 * for the current `state.components` snapshot. Returns `""` when no passive auras exist so
 * callers can skip position-sensitive DAG cache invalidation in the common case.
 *
 * @param state Current game state.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Compact deterministic signature string (empty when no passive auras are active).
 */
export function computePassiveAuraSourcesCacheSignature(
  state: GameState,
  sysContent: DnD35SystemContent | null | undefined
): string {
  if (!sysContent) return '';
  const cached = passiveAuraSignatureCache.get(state.components);
  if (cached !== undefined) return cached;

  const parts: string[] = [];
  for (const sourceId of state.entities) {
    const sourceFighter = getComponent(state, sourceId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!sourceFighter || sourceFighter.hp <= 0) continue;
    const sourceDnd = getDnD35EntityData(state, sourceId);
    if (!isAuraSourceConscious(state, sourceId, sourceFighter, sourceDnd)) continue;
    const rawAuras = collectSourcePassiveAuras(state, sourceId, sourceDnd, sysContent);
    if (rawAuras.length === 0) continue;
    const sourceAuras = filterActiveSourceAuras(state, sourceId, sourceDnd, sysContent, rawAuras);
    if (sourceAuras.length === 0) continue;
    const pos = getComponent(state, sourceId, ComponentType.Position) as PositionComponent | undefined;
    const faction = getComponent(state, sourceId, ComponentType.Faction) as FactionComponent | undefined;
    const attitude = getComponent(state, sourceId, ComponentType.Attitude) as AttitudeComponent | undefined;
    const auraIds = sourceAuras.map((a) => a.aura.auraId).join(',');
    const hasMeleeReachAura = sourceAuras.some((a) => a.aura.radiusMode === 'melee_reach');
    let reachSig = '';
    if (hasMeleeReachAura) {
      const equip = getComponent(state, sourceId, ComponentType.Equipment) as EquipmentComponent | undefined;
      if (equip) {
        const wpnIds: string[] = [];
        for (const slot of equip.slots) {
          if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
          const ic = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
          if (ic) wpnIds.push(ic.itemId);
        }
        reachSig = `:wpn=${wpnIds.join(',')}`;
      }
    }
    parts.push(
      `${sourceId}:${pos?.x ?? ''},${pos?.y ?? ''},${pos?.z ?? 0}:${faction?.factionId ?? ''}:${attitude?.attitude ?? ''}:${auraIds}${reachSig}`
    );
  }
  const sig = parts.join('|');
  passiveAuraSignatureCache.set(state.components, sig);
  return sig;
}

/**
 * Collects passive proximity aura modifiers and granted tags from living conscious actors
 * across class features, feats, and equipped items within aura radius of `entityId`,
 * filtered by each aura's `recipientScope` (`'allies' | 'enemies' | 'all'`).
 *
 * @param state Current game state.
 * @param entityId Recipient actor entity ID.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Aggregated `StatModifier`s and granted semantic tags.
 */
export function collectPassiveAuraContributions(
  state: GameState,
  entityId: EntityId,
  sysContent: DnD35SystemContent | null | undefined
): PassiveAuraContributions {
  if (!sysContent) return { modifiers: [], grantedTags: [] };

  const modifiers: StatModifier[] = [];
  const grantedTags: string[] = [];
  const targetPos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;

  for (const sourceId of state.entities) {
    const sourceFighter = getComponent(state, sourceId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!sourceFighter || sourceFighter.hp <= 0) continue;
    const hostile = sourceId !== entityId && isHostile(state, entityId, sourceId);
    const sourceDnd = getDnD35EntityData(state, sourceId);
    if (!isAuraSourceConscious(state, sourceId, sourceFighter, sourceDnd)) continue;
    const rawAuras = collectSourcePassiveAuras(state, sourceId, sourceDnd, sysContent);
    if (rawAuras.length === 0) continue;
    const sourceAuras = filterActiveSourceAuras(state, sourceId, sourceDnd, sysContent, rawAuras);
    if (sourceAuras.length === 0) continue;

    const sourcePos = getComponent(state, sourceId, ComponentType.Position) as PositionComponent | undefined;
    for (const { kindPrefix, aura } of sourceAuras) {
      const scope = aura.recipientScope ?? 'allies';
      if (scope === 'allies') {
        if (sourceId === entityId && !aura.includeSelf) continue;
        if (hostile) continue;
      } else if (scope === 'enemies') {
        if (sourceId === entityId || !hostile) continue;
      } else {
        if (sourceId === entityId && !aura.includeSelf) continue;
      }
      if (aura.requiresDesignatedLeader && sourceDnd.designatedLeaderEntityId !== entityId) continue;
      if (sourceId !== entityId && targetPos && sourcePos) {
        if (aura.radiusMode === 'melee_reach') {
          const sourceMetrics = SIZE_METRICS[sourceDnd.sizeCategory ?? 'medium'] ?? SIZE_METRICS.medium;
          const isLong = sourceDnd.anatomyBodyPlan === 'quadruped' || sourceDnd.anatomyBodyPlan === 'serpentine';
          let reachFt = isLong ? sourceMetrics.naturalReachLongFt : sourceMetrics.naturalReachTallFt;
          const eq = getComponent(state, sourceId, ComponentType.Equipment) as EquipmentComponent | undefined;
          if (eq) {
            const mergedItems = getDnD35ItemsRegistry(state.campaign);
            for (const slot of eq.slots) {
              if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) {
                continue;
              }
              const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
              if (!itemComp) continue;
              const rawDef = mergedItems[itemComp.itemId];
              if (!rawDef) continue;
              const itemDef = resolveEffectiveItemDefinition(rawDef, mergedItems, itemComp);
              if (itemDef.weaponStats?.reachFt !== undefined && itemDef.weaponStats.reachFt > reachFt) {
                reachFt = itemDef.weaponStats.reachFt;
              }
            }
          }
          const distFt = measureFootprintToFootprintDistance3DFt(sourcePos, targetPos);
          if (distFt > reachFt) continue;
        } else {
          const distFt = measureFootprintToFootprintDistance3DFt(sourcePos, targetPos);
          const effectiveRadiusFt =
            aura.radiusFormula !== undefined
              ? Math.max(
                  aura.radiusFt,
                  resolveDynamicModifierValues(
                    [
                      {
                        targetStat: 'custom',
                        value: aura.radiusFt,
                        bonusType: 'untyped',
                        sourceId: aura.auraId,
                        origin: 'su',
                        valueFormula: aura.radiusFormula
                      }
                    ],
                    sourceDnd,
                    sysContent
                  )[0]?.value ?? aura.radiusFt
                )
              : aura.radiusFt;
          if (distFt > effectiveRadiusFt) continue;
        }
      }

      const auraSourcePath = `${kindPrefix}/${sourceId}:${aura.auraId}`;
      const rawAuraMods: StatModifier[] = aura.modifiers.map((m) => {
        const shouldExcludeSource =
          aura.excludeSourceActorFromTargetGrants === true &&
          (m.target === DND35E_STAT_TARGET.TargetGrantsAttackerAttackBonus ||
            m.target === DND35E_STAT_TARGET.TargetGrantsAttackerDamageBonus ||
            m.target === DND35E_STAT_TARGET.TargetGrantsAttackerCritConfirmBonus ||
            m.target === 'attack' ||
            m.target === 'melee_attack');
        return {
          targetStat: m.target,
          value: m.value,
          ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
          bonusType: m.type,
          sourceId: `${aura.auraId}:${m.id}`,
          sourcePath: `${auraSourcePath}/${m.id}`,
          origin: 'su',
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
          ...(m.condition !== undefined ? { condition: m.condition } : {}),
          ...(shouldExcludeSource ? { excludeSourceEntityId: sourceId } : {})
        };
      });
      const resolvedAuraMods = resolveDynamicModifierValues(rawAuraMods, sourceDnd, sysContent).map(
        ({ valueFormula: _resolvedFormula, ...staticMod }): StatModifier => staticMod
      );
      modifiers.push(...resolvedAuraMods);
      for (const gTag of aura.grantedTags) {
        if (!grantedTags.includes(gTag)) grantedTags.push(gTag);
      }
    }
  }

  return { modifiers, grantedTags };
}

/**
 * Resolves active `save_ability_override:<fort|ref|will>` rule overrides into a save-ability map
 * for Stage 4 DAG evaluation (e.g. *Insightful Reflexes* substituting INT for DEX on Reflex saves).
 *
 * @param ruleOverrides Combined active rule overrides on the actor.
 * @param selfTags Actor's active semantic self-tags.
 * @param targetTags Optional opposing target tags.
 * @param effectTags Optional active effect tags.
 * @returns Partial save-to-ability override map, or `undefined` if none apply.
 */
export function resolveSaveAbilityOverrides(
  ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>,
  selfTags: ReadonlyArray<string>,
  targetTags?: ReadonlyArray<string>,
  effectTags?: ReadonlyArray<string>
): Readonly<Partial<Record<SaveType, AbilityId>>> | undefined {
  const keyToSave: ReadonlyArray<readonly [string, SaveType]> = [
    [DND35E_RULE_KEY.SaveAbilityOverrideFort, 'fort'],
    [DND35E_RULE_KEY.SaveAbilityOverrideRef, 'ref'],
    [DND35E_RULE_KEY.SaveAbilityOverrideWill, 'will']
  ];
  const overrides: Partial<Record<SaveType, AbilityId>> = {};
  const bestPriority: Partial<Record<SaveType, number>> = {};
  let hasAny = false;

  for (const [ruleKey, saveType] of keyToSave) {
    for (const ro of ruleOverrides) {
      if (ro.ruleKey !== ruleKey || !isAbilityId(ro.value)) continue;
      if (ro.condition && !matchesEntityTagCondition(ro.condition, targetTags, effectTags, selfTags)) {
        continue;
      }
      const prevPriority = bestPriority[saveType] ?? -Infinity;
      if (ro.priority >= prevPriority) {
        bestPriority[saveType] = ro.priority;
        overrides[saveType] = ro.value;
        hasAny = true;
      }
    }
  }

  return hasAny ? overrides : undefined;
}
