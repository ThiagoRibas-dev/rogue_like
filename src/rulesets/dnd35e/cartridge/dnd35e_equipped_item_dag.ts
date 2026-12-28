import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { readWorldClock } from '../../../systems/world_clock.system.ts';
import { ComponentType, type EquipmentComponent, type ItemComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { NaturalWeaponLimbEntry } from '../combat/attack_resolver.ts';
import { DND35E_COMBAT_EFFECT_TAG } from '../constants/protocol_keys.constants.ts';
import { resolveCraftingRules, validateSocketAttachment } from '../equipment/item_crafting.ts';
import { computeMaterialEquipmentStats } from '../equipment/special_materials.ts';
import {
  collectItemEnhancementIds,
  isEnhancementCompatibleWithDamageType,
  resolveEffectiveItemDefinition,
  resolveEffectiveItemEnhancementBonus,
  resolveWeaponDamageType
} from '../equipment/item_inheritance.ts';
import { scaleWeaponDamageDice, stepDamageDiceLadder } from '../equipment/weapon_scaling.ts';
import { evaluateEffectBundle } from '../effect_bundle.ts';
import { resolveTypedModifiersWithBreakdown } from '../modifiers.ts';
import { getDnD35ItemDefinition, getDnD35ItemsRegistry } from '../srd_registry.ts';
import type {
  CreatureSizeCategory,
  DnD35EntityData,
  NaturalWeaponDescriptor,
  StatModifier,
  TemporaryDamageReductionEntry
} from '../types/dnd35e.types.ts';
import {
  type DnD35EffectBundle,
  type DnD35RuleOverrideEntry,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Result of evaluating equipped item DAG contributions across active anatomical slots. */
export interface EquippedItemDAGContributions {
  readonly modifiers: ReadonlyArray<StatModifier>;
  readonly grantedTags: ReadonlyArray<string>;
  readonly magicGrantedTags: ReadonlyArray<string>;
  readonly mundaneGrantedTags: ReadonlyArray<string>;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
  readonly immunities: ReadonlyArray<string>;
  readonly magicImmunities: ReadonlyArray<string>;
  readonly mundaneImmunities: ReadonlyArray<string>;
  readonly energyResistances: Readonly<Record<string, number>>;
  readonly energyAbsorption: Readonly<Record<string, number>>;
  readonly temporaryDamageReductions: ReadonlyArray<TemporaryDamageReductionEntry>;
  readonly spellResistance: number;
  readonly grantedLanguages: ReadonlyArray<string>;
  readonly maxDexBonusCap: number | undefined;
  readonly armorCheckPenalty: number;
  readonly hasStructuredArmorOrShield: boolean;
}

function mergeMaxEnergyRecord(target: Record<string, number>, src: Readonly<Record<string, number>>): void {
  for (const [elem, val] of Object.entries(src)) {
    if (val > (target[elem] ?? 0)) {
      target[elem] = val;
    }
  }
}

/** Target stats emitted by weapon effect bundles or enhancements that must be scoped to that specific weapon. */
const WEAPON_SCOPED_TARGET_STATS: ReadonlySet<string> = new Set([
  'crit_threat_doubling',
  'extra_full_bab_attacks',
  'strike_attack',
  'strike_damage',
  'weapon_damage_size_step'
]);

/** Effective enhancement bonus increase (+2) granted by a Bane weapon against its designated foe (DMG p. 224). */
const BANE_ENHANCEMENT_BONUS_DELTA = 2;

/**
 * Scopes weapon-specific `StatModifier`s (`crit_threat_doubling`, `extra_full_bab_attacks`, `strike_attack`,
 * `strike_damage`) to the specific weapon's semantic tags so off-hand weapon enhancements do not leak onto
 * main-hand weapons.
 */
function scopeWeaponModifiers(
  mods: ReadonlyArray<StatModifier>,
  weaponTags: ReadonlyArray<string>
): ReadonlyArray<StatModifier> {
  if (weaponTags.length === 0) return mods;
  return mods.map((mod) => {
    if (!WEAPON_SCOPED_TARGET_STATS.has(mod.targetStat)) return mod;
    const existingAny = mod.condition?.effectTagsAny ?? [];
    const mergedAny = Array.from(new Set([...existingAny, ...weaponTags]));
    return {
      ...mod,
      condition: {
        ...(mod.condition ?? {}),
        effectTagsAny: mergedAny
      }
    };
  });
}

/**
 * Evaluates declarative effect bundles, armor/shield bonuses, Ghost Touch tags, and Max Dex caps
 * across all active, non-suppressed equipped items on an entity.
 *
 * @param state - Current game state
 * @param entityId - Actor entity ID
 * @param suppressedBundleIds - Suppressed effect bundle IDs on the actor
 * @param activeSelfTags - Active semantic self-tags on the actor
 * @returns Aggregated modifiers, granted tags, Max Dex cap, and structured armor presence flag
 */
export function collectEquippedItemDAGContributions(
  state: GameState,
  entityId: EntityId,
  suppressedBundleIds: ReadonlyArray<string>,
  activeSelfTags: ReadonlyArray<string>,
  actorTotalHd = 1
): EquippedItemDAGContributions {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipment) {
    return {
      modifiers: [],
      grantedTags: [],
      magicGrantedTags: [],
      mundaneGrantedTags: [],
      ruleOverrides: [],
      immunities: [],
      magicImmunities: [],
      mundaneImmunities: [],
      energyResistances: {},
      energyAbsorption: {},
      temporaryDamageReductions: [],
      spellResistance: 0,
      grantedLanguages: [],
      maxDexBonusCap: undefined,
      armorCheckPenalty: 0,
      hasStructuredArmorOrShield: false
    };
  }

  const modifiers: StatModifier[] = [];
  const grantedTags: string[] = [];
  const magicGrantedTags: string[] = [];
  const mundaneGrantedTags: string[] = [];
  const ruleOverrides: DnD35RuleOverrideEntry[] = [];
  const immunities: string[] = [];
  const magicImmunities: string[] = [];
  const mundaneImmunities: string[] = [];
  const energyResistances: Record<string, number> = {};
  const energyAbsorption: Record<string, number> = {};
  const temporaryDamageReductions: TemporaryDamageReductionEntry[] = [];
  const grantedLanguages: string[] = [];
  let spellResistance = 0;
  let maxDexBonusCap: number | undefined;
  let armorCheckPenalty = 0;
  let hasStructuredArmorOrShield = false;

  const applyBundleDrAndSr = (bundle: DnD35EffectBundle, sourcePath: string): void => {
    if (bundle.damageReduction && bundle.damageReduction.amount > 0) {
      temporaryDamageReductions.push({
        sourcePath: `${sourcePath}/dr`,
        amount: bundle.damageReduction.amount,
        bypassTags: bundle.damageReduction.bypassTags,
        ...(bundle.damageReduction.requireAllTags !== undefined
          ? { requireAllTags: bundle.damageReduction.requireAllTags }
          : {})
      });
    }
    if (bundle.spellResistance !== undefined && bundle.spellResistance > spellResistance) {
      spellResistance = bundle.spellResistance;
    }
    for (const lang of bundle.grantedLanguages ?? []) {
      const norm = lang.trim().toLowerCase();
      if (norm.length > 0 && !grantedLanguages.includes(norm)) {
        grantedLanguages.push(norm);
      }
    }
  };

  const mergedItems = getDnD35ItemsRegistry(state.campaign);
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const sysEnhancements = sysContent?.itemEnhancements ?? {};

  for (const slot of equipment.slots) {
    if (slot.equippedItem === null || slot.suppressed === true || slot.lockedByOverlayId !== undefined) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawItemDef = mergedItems[itemComp.itemId];
    if (!rawItemDef) continue;
    const itemDef = resolveEffectiveItemDefinition(rawItemDef, mergedItems, itemComp);

    const itemRoot = `item:${itemDef.id}`;
    const itemTags = itemDef.tags ?? [];
    const isGhostTouch = itemDef.magicalProperties?.ghostTouch === true || itemTags.includes('ghost_touch');
    const isMithral =
      itemDef.specialMaterial === 'mithral' || itemTags.includes('mithral') || itemTags.includes('material:mithral');
    const enhResolved = resolveEffectiveItemEnhancementBonus(itemDef, itemComp);

    if (itemDef.armorStats) {
      hasStructuredArmorOrShield = true;
      const isShield =
        itemDef.armorStats.armorCategory === 'shield' || itemDef.armorStats.armorCategory === 'tower_shield';
      const isBuckler =
        isShield &&
        (itemTags.includes('buckler') ||
          itemDef.id.includes('buckler') ||
          itemDef.baseItemId?.includes('buckler') === true);
      const shieldCond = isBuckler
        ? { condition: { selfTagsNone: [DND35E_COMBAT_EFFECT_TAG.BucklerOffhandSuppressed] } }
        : isShield
          ? { condition: { selfTagsNone: [DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed] } }
          : {};
      const bucklerCond = shieldCond;
      const targetSubStat = isShield ? 'worn_shield_bonus' : 'worn_armor_bonus';
      const baseType = isShield ? 'shield' : 'armor';
      const enhType = isShield ? 'shield_enhancement' : 'armor_enhancement';
      const enhVal = enhResolved.effectiveBonus;

      if (itemDef.armorStats.armorBonus > 0) {
        modifiers.push({
          targetStat: targetSubStat,
          value: itemDef.armorStats.armorBonus,
          bonusType: 'base',
          sourceId: `${itemRoot}:${baseType}`,
          sourcePath: `${itemRoot}/${baseType}`,
          origin: 'mundane',
          ...(isGhostTouch ? { effectTags: ['ghost_touch', 'force'] } : {}),
          ...bucklerCond
        });
      }
      if (enhVal > 0) {
        modifiers.push({
          targetStat: targetSubStat,
          value: enhVal,
          bonusType: enhType,
          sourceId: `${itemRoot}:${enhType}`,
          sourcePath: `${itemRoot}/${enhType}`,
          origin: 'su',
          ...(isGhostTouch ? { effectTags: ['ghost_touch', 'force'] } : {}),
          ...bucklerCond
        });
      }
      if (itemDef.armorStats.maxDexBonus !== null && itemDef.armorStats.maxDexBonus !== undefined) {
        const mithralDelta = isMithral ? computeMaterialEquipmentStats('mithral').maxDexBonusDelta : 0;
        const effectiveCap = itemDef.armorStats.maxDexBonus + mithralDelta;
        maxDexBonusCap = maxDexBonusCap === undefined ? effectiveCap : Math.min(maxDexBonusCap, effectiveCap);
      }
      const rawAcp = itemDef.armorStats.armorCheckPenalty ?? 0;
      if (rawAcp < 0) {
        const mat = itemDef.specialMaterial;
        const matReduction =
          isMithral || mat === 'mithral'
            ? computeMaterialEquipmentStats('mithral').acpReduction
            : mat === 'adamantine' || mat === 'darkwood'
              ? computeMaterialEquipmentStats(mat).acpReduction
              : enhResolved.permanentBonus > 0 || mat === 'masterwork' || itemTags.includes('masterwork')
                ? 1
                : 0;
        armorCheckPenalty += Math.min(0, rawAcp + matReduction);
      }
      const isAdamantine =
        itemDef.specialMaterial === 'adamantine' ||
        itemTags.includes('adamantine') ||
        itemTags.includes('material:adamantine');
      const armorCat = itemDef.armorStats.armorCategory;
      if (isAdamantine && (armorCat === 'light' || armorCat === 'medium' || armorCat === 'heavy')) {
        const adamantineDr = computeMaterialEquipmentStats('adamantine', armorCat).grantedDrAmount;
        if (adamantineDr > 0) {
          temporaryDamageReductions.push({
            sourcePath: `${itemRoot}/material:adamantine/dr`,
            amount: adamantineDr,
            bypassTags: ['-']
          });
        }
      }
    }

    const weaponDamageType = itemDef.category === 'weapon' ? resolveWeaponDamageType(itemDef, itemTags) : undefined;
    const weaponTags =
      itemDef.category === 'weapon'
        ? Array.from(new Set([`weapon:${itemDef.id}`, ...(itemDef.baseItemId ? [`weapon:${itemDef.baseItemId}`] : [])]))
        : [];

    if (
      itemDef.category === 'weapon' &&
      (itemDef.magicalProperties?.keen === true || itemTags.includes('keen')) &&
      weaponDamageType !== undefined &&
      isEnhancementCompatibleWithDamageType(sysEnhancements['keen'], weaponDamageType)
    ) {
      modifiers.push({
        targetStat: 'crit_threat_doubling',
        value: 1,
        bonusType: 'threat_expansion',
        sourceId: `${itemRoot}:keen`,
        sourcePath: `${itemRoot}/keen`,
        origin: 'magical',
        condition: { effectTagsAny: weaponTags }
      });
    }

    const baneType = itemDef.magicalProperties?.baneCreatureType;
    if (itemDef.category === 'weapon' && baneType) {
      const baneTargetTags = [`type:${baneType}`, `subtype:${baneType}`];
      modifiers.push(
        {
          targetStat: 'strike_attack',
          value: BANE_ENHANCEMENT_BONUS_DELTA,
          bonusType: 'untyped',
          sourceId: `${itemRoot}:bane_atk`,
          sourcePath: `${itemRoot}/enh:bane/attack`,
          origin: 'magical',
          condition: {
            targetTagsAny: baneTargetTags,
            effectTagsAny: weaponTags
          }
        },
        {
          targetStat: 'strike_damage',
          value: BANE_ENHANCEMENT_BONUS_DELTA,
          bonusType: 'untyped',
          sourceId: `${itemRoot}:bane_dmg`,
          sourcePath: `${itemRoot}/enh:bane/damage`,
          origin: 'magical',
          condition: {
            targetTagsAny: baneTargetTags,
            effectTagsAny: weaponTags
          }
        }
      );
    }

    const isAttuned =
      itemDef.attunementDaysRequired === undefined ||
      (itemComp.attunedSinceDay !== undefined &&
        readWorldClock(state).day - itemComp.attunedSinceDay >= itemDef.attunementDaysRequired);
    if (itemDef.attunementDaysRequired !== undefined && isAttuned) {
      grantedTags.push(`item_attuned:${itemDef.id}`);
      mundaneGrantedTags.push(`item_attuned:${itemDef.id}`);
    }

    const isMagicItem =
      itemTags.includes('magic') ||
      itemTags.includes('wondrous') ||
      itemTags.includes('ring') ||
      itemTags.includes('rod') ||
      itemTags.includes('staff') ||
      itemTags.includes('relic') ||
      itemTags.includes('artifact') ||
      enhResolved.effectiveBonus > 0 ||
      itemDef.magicalProperties !== undefined ||
      collectItemEnhancementIds(itemDef, itemComp).length > 0;

    if (itemDef.effectBundle && isAttuned) {
      const evalRes = evaluateEffectBundle(itemDef.effectBundle, itemRoot, suppressedBundleIds, activeSelfTags);
      modifiers.push(...scopeWeaponModifiers(evalRes.statModifiers, weaponTags));
      grantedTags.push(...evalRes.grantedTags);
      if (isMagicItem) {
        magicGrantedTags.push(...evalRes.grantedTags);
      } else {
        mundaneGrantedTags.push(...evalRes.grantedTags);
      }
      ruleOverrides.push(...evalRes.ruleOverrides);
      immunities.push(...evalRes.immunities);
      if (isMagicItem) {
        magicImmunities.push(...evalRes.immunities);
      } else {
        mundaneImmunities.push(...evalRes.immunities);
      }
      mergeMaxEnergyRecord(energyResistances, evalRes.energyResistances);
      mergeMaxEnergyRecord(energyAbsorption, evalRes.energyAbsorption);
      if (evalRes.isActive) {
        applyBundleDrAndSr(itemDef.effectBundle, itemRoot);
      }
    }

    if (itemComp.combinedEffects && itemComp.combinedEffects.length > 0) {
      const craftingRules = resolveCraftingRules(sysContent);
      for (const combined of itemComp.combinedEffects) {
        const commonDef = craftingRules.commonEffects[combined.effectId];
        if (!commonDef || !commonDef.allowedTiers.includes(combined.tier)) continue;
        modifiers.push({
          targetStat: commonDef.modifierTarget as StatModifier['targetStat'],
          value: combined.tier,
          bonusType: commonDef.bonusType,
          sourceId: `${itemRoot}:mic:${combined.effectId}`,
          sourcePath: combined.sourcePath ?? `${itemRoot}/mic:${combined.effectId}`,
          origin: 'su'
        });
      }
    }

    for (const socketEntityId of itemComp.attachedSockets ?? []) {
      const socketComp = getComponent(state, socketEntityId, ComponentType.Item) as ItemComponent | undefined;
      const socketDef = socketComp ? getDnD35ItemDefinition(state.campaign, socketComp.itemId) : undefined;
      if (!socketComp || !socketDef?.effectBundle) continue;
      const { attachedSockets: _ignored, ...hostWithoutSockets } = itemComp;
      const compat = validateSocketAttachment(itemDef, hostWithoutSockets, socketDef);
      if (!compat.valid) continue;
      const evalRes = evaluateEffectBundle(
        socketDef.effectBundle,
        `${itemRoot}/socket:${socketDef.id}`,
        suppressedBundleIds,
        activeSelfTags
      );
      modifiers.push(...scopeWeaponModifiers(evalRes.statModifiers, weaponTags));
      grantedTags.push(...evalRes.grantedTags);
      magicGrantedTags.push(...evalRes.grantedTags);
      ruleOverrides.push(...evalRes.ruleOverrides);
      immunities.push(...evalRes.immunities);
      magicImmunities.push(...evalRes.immunities);
      mergeMaxEnergyRecord(energyResistances, evalRes.energyResistances);
      mergeMaxEnergyRecord(energyAbsorption, evalRes.energyAbsorption);
      if (evalRes.isActive) {
        applyBundleDrAndSr(socketDef.effectBundle, `${itemRoot}/socket:${socketDef.id}`);
      }
    }

    for (const overlay of itemComp.itemOverlays ?? []) {
      for (const oTag of overlay.grantedTags ?? []) {
        grantedTags.push(oTag);
        magicGrantedTags.push(oTag);
      }
      const overlayMods = (overlay.statModifiers ?? []) as ReadonlyArray<StatModifier>;
      if (overlayMods.length > 0) {
        modifiers.push(...scopeWeaponModifiers(overlayMods, weaponTags));
      }
    }

    if (itemDef.relicGate) {
      const deityOk =
        itemDef.relicGate.deityId === undefined || activeSelfTags.includes(`deity:${itemDef.relicGate.deityId}`);
      const hdOk = itemDef.relicGate.minHitDice === undefined || actorTotalHd >= itemDef.relicGate.minHitDice;
      const featOrSlotOk =
        activeSelfTags.includes(`feat:${itemDef.relicGate.requiredFeatId}`) ||
        activeSelfTags.includes(`relic_sacrificed:${itemDef.id}`);
      if (deityOk && hdOk && featOrSlotOk) {
        const evalRes = evaluateEffectBundle(
          itemDef.relicGate.relicEffectBundle,
          `${itemRoot}/relic`,
          suppressedBundleIds,
          activeSelfTags
        );
        modifiers.push(...scopeWeaponModifiers(evalRes.statModifiers, weaponTags));
        grantedTags.push(...evalRes.grantedTags);
        magicGrantedTags.push(...evalRes.grantedTags);
        ruleOverrides.push(...evalRes.ruleOverrides);
        immunities.push(...evalRes.immunities);
        magicImmunities.push(...evalRes.immunities);
        mergeMaxEnergyRecord(energyResistances, evalRes.energyResistances);
        mergeMaxEnergyRecord(energyAbsorption, evalRes.energyAbsorption);
        if (evalRes.isActive) {
          applyBundleDrAndSr(itemDef.relicGate.relicEffectBundle, `${itemRoot}/relic`);
        }
      }
    }

    const enhancementsList = collectItemEnhancementIds(itemDef, itemComp);
    for (const enhId of enhancementsList) {
      const enh = sysEnhancements[enhId];
      if (weaponDamageType !== undefined && !isEnhancementCompatibleWithDamageType(enh, weaponDamageType)) {
        continue;
      }
      if (enh?.effectBundle) {
        const enhRoot = `${itemRoot}/enh:${enhId}`;
        const evalRes = evaluateEffectBundle(enh.effectBundle, enhRoot, suppressedBundleIds, activeSelfTags);
        modifiers.push(...scopeWeaponModifiers(evalRes.statModifiers, weaponTags));
        grantedTags.push(...evalRes.grantedTags);
        magicGrantedTags.push(...evalRes.grantedTags);
        ruleOverrides.push(...evalRes.ruleOverrides);
        immunities.push(...evalRes.immunities);
        magicImmunities.push(...evalRes.immunities);
        mergeMaxEnergyRecord(energyResistances, evalRes.energyResistances);
        mergeMaxEnergyRecord(energyAbsorption, evalRes.energyAbsorption);
        if (evalRes.isActive) {
          applyBundleDrAndSr(enh.effectBundle, enhRoot);
        }
      }
    }
  }

  return {
    modifiers,
    grantedTags,
    magicGrantedTags: Array.from(new Set(magicGrantedTags)),
    mundaneGrantedTags: Array.from(new Set(mundaneGrantedTags)),
    ruleOverrides,
    immunities: Array.from(new Set(immunities)),
    magicImmunities: Array.from(new Set(magicImmunities)),
    mundaneImmunities: Array.from(new Set(mundaneImmunities)),
    energyResistances,
    energyAbsorption,
    temporaryDamageReductions,
    spellResistance,
    grantedLanguages,
    maxDexBonusCap,
    armorCheckPenalty,
    hasStructuredArmorOrShield
  };
}

/**
 * Builds natural weapon limb entries scaled to the actor's effective size and mapped to anatomical limb groups.
 *
 * @param state - Current game state
 * @param entityId - Actor entity ID
 * @param dndData - Hydrated actor D&D 3.5e data
 * @param effectiveSize - Resolved effective size category
 * @param activeModifiers - Optional active StatModifiers (defaults to `dndData.statModifiers`)
 * @returns Array of natural weapon limb entries for full-attack resolution
 */
export function buildActorNaturalWeaponLimbs(
  state: GameState,
  entityId: EntityId,
  dndData: DnD35EntityData,
  effectiveSize: CreatureSizeCategory,
  activeModifiers: ReadonlyArray<StatModifier> = dndData.statModifiers ?? [],
  extraNaturalWeapons: ReadonlyArray<NaturalWeaponDescriptor> = []
): ReadonlyArray<NaturalWeaponLimbEntry> {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const handSlotLimbGroups: string[] = [];
  for (const s of equipment?.slots ?? []) {
    if (
      s.suppressed !== true &&
      s.limbGroupId !== undefined &&
      (s.slotType === 'held' ||
        s.slotType === 'hand' ||
        s.slotType === 'main_hand' ||
        s.slotType === 'off_hand' ||
        s.id.startsWith('hand_') ||
        s.id.startsWith('main_hand') ||
        s.id.startsWith('off_hand')) &&
      !handSlotLimbGroups.includes(s.limbGroupId)
    ) {
      handSlotLimbGroups.push(s.limbGroupId);
    }
  }
  const availableHandLimbs = handSlotLimbGroups.length > 0 ? handSlotLimbGroups : ['hand_main', 'hand_off'];
  const stepMods = activeModifiers.filter((m) => m.targetStat === 'natural_damage_size_step');

  const naturalLimbs: NaturalWeaponLimbEntry[] = [];
  for (const nw of [...(dndData.naturalWeapons ?? []), ...extraNaturalWeapons]) {
    const sizeScaledDice = scaleWeaponDamageDice(nw.damageDice, dndData.sizeCategory, effectiveSize);
    const natTags = Array.from(new Set([`weapon:${nw.id}`, `weapon:${nw.naturalType}`]));
    const stepBonus =
      stepMods.length > 0 ? resolveTypedModifiersWithBreakdown(stepMods, { effectTags: natTags }).total : 0;
    const scaledDice = stepDamageDiceLadder(sizeScaledDice, stepBonus);
    if ((nw.naturalType === 'claw' || nw.naturalType === 'slam') && nw.count > 1) {
      for (let cIdx = 0; cIdx < nw.count; cIdx++) {
        const limbGroupId = nw.limbGroupId
          ? `${nw.limbGroupId}_${cIdx}`
          : (availableHandLimbs[cIdx] ?? (cIdx === 0 ? 'hand_main' : `hand_off_${cIdx}`));
        naturalLimbs.push({
          id: nw.id,
          name: nw.name,
          isPrimary: nw.isPrimary,
          count: 1,
          limbGroupId,
          dice: scaledDice,
          damageType: nw.damageType,
          critThreatMin: nw.critThreatMin,
          critMultiplier: nw.critMultiplier,
          ...(nw.reachFt !== undefined ? { reachFt: nw.reachFt } : {}),
          ...(nw.autoHit !== undefined ? { autoHit: nw.autoHit } : {}),
          ...(nw.isTouchAttack !== undefined ? { isTouchAttack: nw.isTouchAttack } : {}),
          ...(nw.dealsNoHpDamage !== undefined ? { dealsNoHpDamage: nw.dealsNoHpDamage } : {}),
          ...(nw.isRanged !== undefined ? { isRanged: nw.isRanged } : {}),
          ...(nw.rangeIncrementFt !== undefined ? { rangeIncrementFt: nw.rangeIncrementFt } : {}),
          ...(nw.volleyPoolId !== undefined ? { volleyPoolId: nw.volleyPoolId } : {}),
          ...(nw.riders !== undefined ? { riders: nw.riders } : {})
        });
      }
      continue;
    }

    let limbGroupId: string | undefined = nw.limbGroupId;
    if (limbGroupId === undefined) {
      if (nw.naturalType === 'tail_slap' || nw.naturalType === 'tail_sweep' || nw.id.includes('tail'))
        limbGroupId = 'tail';
      else if (nw.naturalType === 'claw' || nw.naturalType === 'slam')
        limbGroupId = availableHandLimbs[0] ?? 'hand_main';
      else if (nw.naturalType === 'bite' || nw.naturalType === 'gore') limbGroupId = 'head';
    }
    naturalLimbs.push({
      id: nw.id,
      name: nw.name,
      isPrimary: nw.isPrimary,
      count: nw.count,
      limbGroupId,
      dice: scaledDice,
      damageType: nw.damageType,
      critThreatMin: nw.critThreatMin,
      critMultiplier: nw.critMultiplier,
      ...(nw.reachFt !== undefined ? { reachFt: nw.reachFt } : {}),
      ...(nw.autoHit !== undefined ? { autoHit: nw.autoHit } : {}),
      ...(nw.isTouchAttack !== undefined ? { isTouchAttack: nw.isTouchAttack } : {}),
      ...(nw.dealsNoHpDamage !== undefined ? { dealsNoHpDamage: nw.dealsNoHpDamage } : {}),
      ...(nw.isRanged !== undefined ? { isRanged: nw.isRanged } : {}),
      ...(nw.rangeIncrementFt !== undefined ? { rangeIncrementFt: nw.rangeIncrementFt } : {}),
      ...(nw.volleyPoolId !== undefined ? { volleyPoolId: nw.volleyPoolId } : {}),
      ...(nw.riders !== undefined ? { riders: nw.riders } : {})
    });
  }
  return naturalLimbs;
}
