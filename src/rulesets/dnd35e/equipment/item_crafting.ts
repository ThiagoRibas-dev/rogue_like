import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addEntityCurrency } from '../../../systems/currency.system.ts';
import { advanceWorldTimeBulk } from '../../../systems/world_time_skip.ts';
import {
  ComponentType,
  type AttachedItemEffectRecord,
  type InventoryComponent,
  type ItemComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getTurnsPerDay } from '../../../utils/duration.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { evaluateAndSpendDnD35eXp } from '../progression/xp_expenditure.ts';
import { getDnD35ItemDefinition, getDnD35ItemsRegistry, resolveDnD35eRulesetOptions } from '../srd_registry.ts';
import {
  type DnD35CommonItemEffect,
  type DnD35CraftingRules,
  DnD35CraftingRulesSchema,
  type DnD35ItemDefinition,
  type DnD35ItemEnhancement,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import {
  collectItemEnhancementIds,
  isEnhancementCompatibleWithDamageType,
  isItemMasterworkOrHigher,
  resolveEffectiveItemDefinition,
  resolveWeaponDamageType
} from './item_inheritance.ts';

const DEFAULT_FALLBACK_CRAFTING_RULES: DnD35CraftingRules = DnD35CraftingRulesSchema.parse({});
const DEFAULT_MAX_SOCKETS_PER_HOST = 1;
const MAGIC_GLOW_BRIGHT_FT = 20;
const MAGIC_GLOW_SHADOWY_FT = 40;
const METAL_MATERIALS: ReadonlySet<string> = new Set([
  'mithral',
  'adamantine',
  'cold_iron',
  'alchemical_silver',
  'silver'
]);

/** Result of SRD crafting cost, XP, and duration calculation. */
export interface CraftingCostSummary {
  readonly priceDeltaGp: number;
  readonly goldCostGp: number;
  readonly xpCost: number;
  readonly craftingDays: number;
  readonly itemSaveDc?: number | undefined;
}

/** Result of pricing an enchanted weapon or piece of armor/shield. */
export interface ArmorOrWeaponPricingResult {
  readonly valid: boolean;
  readonly reason?: string | undefined;
  readonly actualEnhancement: number;
  readonly effectiveBonus: number;
  readonly basePriceGp: number;
  readonly masterworkCostGp: number;
  readonly totalMarketPriceGp: number;
  readonly minRequiredCasterLevel: number;
}

/** Resolves the active `DnD35CraftingRules` table from loaded D&D 3.5e system content. */
export function resolveCraftingRules(sysContent?: Partial<DnD35SystemContent> | null): DnD35CraftingRules {
  return sysContent?.craftingRules?.['default'] ?? DEFAULT_FALLBACK_CRAFTING_RULES;
}

/** Computes magical item hardness and HP scaling (`+2` hardness, `+10` HP per permanent `+1`). */
export function resolveItemHardnessAndHp(
  baseHardness: number,
  baseHp: number,
  permanentEnhancementBonus: number,
  rules: DnD35CraftingRules = DEFAULT_FALLBACK_CRAFTING_RULES
): { readonly hardness: number; readonly maxHp: number } {
  const bonus = Math.max(0, Math.floor(permanentEnhancementBonus));
  return {
    hardness: baseHardness + bonus * rules.hardnessPerPlus,
    maxHp: baseHp + bonus * rules.hpPerPlus
  };
}

/** Checks whether an item definition / instance represents metallic armor or shield material. */
export function isItemMetalMaterial(itemDef: DnD35ItemDefinition, itemComp?: ItemComponent): boolean {
  const mat = itemComp?.specialMaterial ?? itemDef.specialMaterial;
  if (mat === 'darkwood') return false;
  if (mat && METAL_MATERIALS.has(mat)) return true;
  if (itemDef.armorStats?.isMetal === true) return true;
  return (itemDef.tags ?? []).includes('metal');
}

/** Resolves whether an item definition is crafted under weapon, armor, or shield pricing rules. */
export function resolveHostItemCraftCategory(itemDef: DnD35ItemDefinition): 'weapon' | 'armor' | 'shield' | undefined {
  if (itemDef.armorStats) {
    const cat = itemDef.armorStats.armorCategory;
    return cat === 'shield' || cat === 'tower_shield' ? 'shield' : 'armor';
  }
  if (itemDef.category === 'weapon' || itemDef.weaponStats !== undefined) return 'weapon';
  if (itemDef.category === 'armor') {
    return (itemDef.tags ?? []).includes('shield') ? 'shield' : 'armor';
  }
  return undefined;
}

/** Prices a magic weapon, armor, or shield per SRD rules (`+5` actual / `+10` effective caps). */
export function computeArmorOrWeaponBasePriceGp(params: {
  readonly kind: 'armor' | 'shield' | 'weapon';
  readonly actualEnhancement: number;
  readonly enhancements?: ReadonlyArray<DnD35ItemEnhancement> | undefined;
  readonly isDoubleWeapon?: boolean | undefined;
  readonly includeMasterworkCost?: boolean | undefined;
  readonly rules?: DnD35CraftingRules | undefined;
}): ArmorOrWeaponPricingResult {
  const rules = params.rules ?? DEFAULT_FALLBACK_CRAFTING_RULES;
  const actual = Math.max(0, Math.floor(params.actualEnhancement));
  const enhs = params.enhancements ?? [];
  const hasMagicalProperty = enhs.some((e) => !e.isMundaneModification);
  const bonusEqSum = enhs.reduce((s, e) => s + (e.isMundaneModification ? 0 : e.bonusEquivalent), 0);
  const flatCostSum = enhs.reduce((s, e) => s + (e.flatCostGp ?? 0), 0);
  const effective = actual + bonusEqSum;

  const mwkCost =
    params.includeMasterworkCost === false
      ? 0
      : params.kind === 'weapon'
        ? params.isDoubleWeapon
          ? rules.masterworkCostsGp.double_weapon
          : rules.masterworkCostsGp.weapon
        : rules.masterworkCostsGp.armor;

  const maxEnhanceCl = enhs.reduce((m, e) => Math.max(m, e.casterLevel ?? 0), 0);
  const minCl = Math.max(actual * rules.clPerEnhancement, maxEnhanceCl);

  const reject = (reason: string): ArmorOrWeaponPricingResult => ({
    valid: false,
    reason,
    actualEnhancement: actual,
    effectiveBonus: effective,
    basePriceGp: 0,
    masterworkCostGp: mwkCost,
    totalMarketPriceGp: mwkCost,
    minRequiredCasterLevel: minCl
  });

  if (actual > rules.actualEnhancementCap) {
    return reject(`Actual enhancement +${actual} exceeds cap +${rules.actualEnhancementCap}.`);
  }
  if (effective > rules.effectiveBonusCap) {
    return reject(`Effective bonus +${effective} exceeds cap +${rules.effectiveBonusCap}.`);
  }
  if (hasMagicalProperty && actual < rules.minEnhancementForSpecialAbilities) {
    return reject(
      `Magical special abilities require at least +${rules.minEnhancementForSpecialAbilities} actual enhancement.`
    );
  }

  const mult = params.kind === 'weapon' ? rules.weaponMultiplierGp : rules.armorMultiplierGp;
  const basePriceGp = effective * effective * mult + flatCostSum;
  return {
    valid: true,
    actualEnhancement: actual,
    effectiveBonus: effective,
    basePriceGp,
    masterworkCostGp: mwkCost,
    totalMarketPriceGp: basePriceGp + mwkCost,
    minRequiredCasterLevel: minCl
  };
}

/** Prices a MIC Table 6-11 Common Item Effect (`x1.0` on matching affinity slot, `x1.5` otherwise). */
export function computeCommonEffectPriceGp(
  effectDef: DnD35CommonItemEffect,
  tier: number,
  hostSlot: string | undefined,
  rules: DnD35CraftingRules = DEFAULT_FALLBACK_CRAFTING_RULES
): { readonly valid: boolean; readonly marketPriceGp: number; readonly isAffinitySlot: boolean } {
  if (!effectDef.allowedTiers.includes(tier)) {
    return { valid: false, marketPriceGp: 0, isAffinitySlot: false };
  }
  const rawPrice =
    effectDef.formulaKind === 'quadratic'
      ? tier * tier * effectDef.costMultiplierGp
      : tier * effectDef.costMultiplierGp;
  const isAffinitySlot = hostSlot !== undefined && effectDef.allowedSlots.includes(hostSlot);
  const surcharge = isAffinitySlot ? 1 : rules.multiAbilitySurchargeRatio;
  return { valid: true, marketPriceGp: Math.round(rawPrice * surcharge), isAffinitySlot };
}

/** Prices a slotted magic item composed with MIC Table 6-11 common effects and optional restrictions. */
export function computeCombinedItemMarketPriceGp(params: {
  readonly baseItemPriceGp: number;
  readonly hostSlot: string | undefined;
  readonly combinedEffects?: ReadonlyArray<AttachedItemEffectRecord> | undefined;
  readonly requiresSkill?: boolean | undefined;
  readonly requiresClassOrAlignment?: boolean | undefined;
  readonly rules?: DnD35CraftingRules | undefined;
}): { readonly valid: boolean; readonly totalMarketPriceGp: number; readonly surchargesApplied: number } {
  const rules = params.rules ?? DEFAULT_FALLBACK_CRAFTING_RULES;
  let subtotal = params.baseItemPriceGp;
  let surchargesApplied = 0;

  for (const eff of params.combinedEffects ?? []) {
    const def = rules.commonEffects[eff.effectId];
    if (!def) return { valid: false, totalMarketPriceGp: subtotal, surchargesApplied };
    const priced = computeCommonEffectPriceGp(def, eff.tier, eff.slotType ?? params.hostSlot, rules);
    if (!priced.valid) return { valid: false, totalMarketPriceGp: subtotal, surchargesApplied };
    if (!priced.isAffinitySlot) surchargesApplied++;
    subtotal += priced.marketPriceGp;
  }

  let discountMult = 1;
  if (params.requiresClassOrAlignment) discountMult *= rules.classOrAlignmentDiscountRatio;
  if (params.requiresSkill) discountMult *= rules.skillDiscountRatio;
  return { valid: true, totalMarketPriceGp: Math.round(subtotal * discountMult), surchargesApplied };
}

/** Computes creation gold, XP, days, and Save DC (`10 + spellLvl + minMod`) for crafting or upgrading. */
export function computeCraftingCostAndDays(params: {
  readonly targetBasePriceGp: number;
  readonly previousBasePriceGp?: number | undefined;
  readonly extraMasterworkCostGp?: number | undefined;
  readonly costlyMaterialGp?: number | undefined;
  readonly costlyXpCost?: number | undefined;
  readonly spellLevel?: number | undefined;
  readonly minCastingAbilityMod?: number | undefined;
  readonly rules?: DnD35CraftingRules | undefined;
}): CraftingCostSummary {
  const rules = params.rules ?? DEFAULT_FALLBACK_CRAFTING_RULES;
  const priceDeltaGp = Math.max(0, params.targetBasePriceGp - (params.previousBasePriceGp ?? 0));
  const goldCostGp =
    Math.floor(priceDeltaGp * rules.creationGoldRatio) +
    (params.extraMasterworkCostGp ?? 0) +
    (params.costlyMaterialGp ?? 0);
  const xpCost = Math.floor(priceDeltaGp * rules.creationXpRatio) + (params.costlyXpCost ?? 0);
  const craftingDays =
    priceDeltaGp <= 0 ? 0 : Math.max(rules.minCreationDays, Math.floor(priceDeltaGp / rules.gpPerCreationDay));
  const itemSaveDc =
    params.spellLevel !== undefined
      ? rules.itemSaveBaseDc + params.spellLevel + (params.minCastingAbilityMod ?? Math.ceil(params.spellLevel / 2))
      : undefined;

  return {
    priceDeltaGp,
    goldCostGp,
    xpCost,
    craftingDays,
    ...(itemSaveDc !== undefined ? { itemSaveDc } : {})
  };
}

/** Validates whether an enhancement (`keen`, `durable`, `sanctified`, `blurring`, `greater_blurring`) fits an item. */
export function validateEnhancementCompatibility(
  itemDef: DnD35ItemDefinition,
  itemComp: ItemComponent | undefined,
  enhDef: DnD35ItemEnhancement,
  existingEnhancements: ReadonlyArray<DnD35ItemEnhancement> = [],
  rules: DnD35CraftingRules = DEFAULT_FALLBACK_CRAFTING_RULES
): { readonly valid: boolean; readonly reason?: string | undefined } {
  const hostCat = resolveHostItemCraftCategory(itemDef);
  if (!hostCat) return { valid: false, reason: `${itemDef.name} is neither a weapon nor armor/shield.` };

  if (hostCat === 'weapon') {
    const wCat = itemDef.weaponStats?.weaponCategory;
    const targetCat = wCat === 'ranged' ? 'ranged_weapon' : wCat === 'thrown' ? 'thrown_weapon' : 'melee_weapon';
    if (!enhDef.appliesTo.includes(targetCat)) {
      return { valid: false, reason: `${enhDef.name} cannot be applied to ${targetCat} weapons.` };
    }
    if (!isEnhancementCompatibleWithDamageType(enhDef, resolveWeaponDamageType(itemDef))) {
      return { valid: false, reason: `${enhDef.name} requires compatible weapon damage type.` };
    }
  } else if (!enhDef.appliesTo.includes(hostCat)) {
    return { valid: false, reason: `${enhDef.name} cannot be applied to ${hostCat}.` };
  }

  for (const matTag of enhDef.requiredMaterialTags ?? []) {
    if (matTag === 'metal' && !isItemMetalMaterial(itemDef, itemComp)) {
      return { valid: false, reason: `${enhDef.name} requires a metal item.` };
    }
    if (matTag !== 'metal' && !(itemDef.tags ?? []).includes(matTag)) {
      return { valid: false, reason: `${enhDef.name} requires material tag "${matTag}".` };
    }
  }

  const existingIds = new Set(existingEnhancements.map((e) => e.id));
  for (const synId of enhDef.synergyPrerequisiteIds ?? []) {
    if (!existingIds.has(synId)) {
      return { valid: false, reason: `${enhDef.name} requires existing synergy property "${synId}".` };
    }
  }

  const permEnh = itemComp?.enhancementBonus ?? itemDef.magicalProperties?.enhancementBonus ?? 0;
  const isMasterwork = isItemMasterworkOrHigher(itemDef, itemComp);
  if (!enhDef.isMundaneModification) {
    if (!isMasterwork) return { valid: false, reason: `${enhDef.name} requires a masterwork item.` };
    if (permEnh < rules.minEnhancementForSpecialAbilities) {
      return {
        valid: false,
        reason: `${enhDef.name} requires at least +${rules.minEnhancementForSpecialAbilities} actual enhancement.`
      };
    }
    const curEffective =
      permEnh + existingEnhancements.reduce((s, e) => s + (e.isMundaneModification ? 0 : e.bonusEquivalent), 0);
    if (curEffective + enhDef.bonusEquivalent > rules.effectiveBonusCap) {
      return { valid: false, reason: `Adding ${enhDef.name} exceeds +${rules.effectiveBonusCap} effective cap.` };
    }
  }
  return { valid: true };
}

/** Validates Augment Crystal / socket attachment strictly against permanent `enhancementBonus` (never overlays). */
export function validateSocketAttachment(
  hostDef: DnD35ItemDefinition,
  hostComp: ItemComponent,
  socketDef: DnD35ItemDefinition
): { readonly valid: boolean; readonly reason?: string | undefined } {
  const desc = socketDef.socketDescriptor;
  if (!desc) return { valid: false, reason: `${socketDef.name} is not an attachable augment crystal.` };

  const hostCat = resolveHostItemCraftCategory(hostDef);
  if (!hostCat || !desc.hostCategories.includes(hostCat)) {
    return { valid: false, reason: `${socketDef.name} cannot attach to ${hostDef.name}.` };
  }

  const maxSockets = hostDef.maxSockets ?? DEFAULT_MAX_SOCKETS_PER_HOST;
  if ((hostComp.attachedSockets?.length ?? 0) >= maxSockets) {
    return { valid: false, reason: `${hostDef.name} already has maximum (${maxSockets}) attached crystal(s).` };
  }

  const permEnh = hostComp.enhancementBonus ?? hostDef.magicalProperties?.enhancementBonus ?? 0;
  const isMwk = isItemMasterworkOrHigher(hostDef, hostComp);
  if (desc.requireMasterwork && !isMwk) {
    return { valid: false, reason: `${socketDef.name} requires at least a masterwork host item.` };
  }
  if (permEnh < desc.minPermanentEnhancement) {
    return {
      valid: false,
      reason: `${socketDef.name} requires at least permanent +${desc.minPermanentEnhancement} actual enhancement (temporary overlays do not qualify).`
    };
  }
  return { valid: true };
}

/** Attaches an Augment Crystal entity from `actorId`'s inventory onto `hostItemEntityId`. */
export function attachSocketToItem(
  state: GameState,
  actorId: EntityId,
  hostItemEntityId: EntityId,
  socketItemEntityId: EntityId
): { readonly state: GameState; readonly success: boolean; readonly reason?: string | undefined } {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const hostComp = getComponent(state, hostItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const socketComp = getComponent(state, socketItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!inv || !hostComp || !socketComp) return { state, success: false, reason: 'Missing inventory or item.' };
  if (!inv.items.includes(socketItemEntityId)) {
    return { state, success: false, reason: 'Augment crystal is not in actor inventory.' };
  }

  const rawHostDef = getDnD35ItemDefinition(state.campaign, hostComp.itemId);
  const hostDef = rawHostDef
    ? resolveEffectiveItemDefinition(rawHostDef, getDnD35ItemsRegistry(state.campaign), hostComp)
    : undefined;
  const socketDef = getDnD35ItemDefinition(state.campaign, socketComp.itemId);
  if (!hostDef || !socketDef) return { state, success: false, reason: 'Unknown item definition.' };

  const validation = validateSocketAttachment(hostDef, hostComp, socketDef);
  if (!validation.valid) return { state, success: false, reason: validation.reason };

  const grantsRecall =
    socketDef.socketDescriptor?.callRangeFt !== undefined ||
    socketDef.effectBundle?.grantedTags?.includes('crystal:call_30ft') === true;

  let nextState = addComponent(state, hostItemEntityId, {
    ...hostComp,
    attachedSockets: [...(hostComp.attachedSockets ?? []), socketItemEntityId],
    ...(grantsRecall ? { boundOwnerId: actorId } : {})
  });
  nextState = addComponent(nextState, actorId, {
    ...inv,
    items: inv.items.filter((id) => id !== socketItemEntityId)
  });
  return { state: nextState, success: true };
}

/** Detaches a socketed Augment Crystal back into `actorId`'s inventory. */
export function detachSocketFromItem(
  state: GameState,
  actorId: EntityId,
  hostItemEntityId: EntityId,
  socketItemEntityId: EntityId
): { readonly state: GameState; readonly success: boolean } {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const hostComp = getComponent(state, hostItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!inv || !hostComp || !(hostComp.attachedSockets ?? []).includes(socketItemEntityId)) {
    return { state, success: false };
  }

  const remaining = (hostComp.attachedSockets ?? []).filter((id) => id !== socketItemEntityId);
  const stillHasRecallSocket = remaining.some((sid) => {
    const sComp = getComponent(state, sid, ComponentType.Item) as ItemComponent | undefined;
    const sDef = sComp ? getDnD35ItemDefinition(state.campaign, sComp.itemId) : undefined;
    return (
      sDef?.socketDescriptor?.callRangeFt !== undefined ||
      sDef?.effectBundle?.grantedTags?.includes('crystal:call_30ft') === true
    );
  });

  const baseHost = (() => {
    if (stillHasRecallSocket || hostComp.boundOwnerId === undefined) return hostComp;
    const { boundOwnerId: _clearedOwner, ...withoutOwner } = hostComp;
    return withoutOwner;
  })();

  const nextHost =
    remaining.length > 0
      ? { ...baseHost, attachedSockets: remaining }
      : (() => {
          const { attachedSockets: _removed, ...rest } = baseHost;
          return rest;
        })();

  let nextState = addComponent(state, hostItemEntityId, nextHost);
  nextState = addComponent(nextState, actorId, { ...inv, items: [...inv.items, socketItemEntityId] });
  return { state: nextState, success: true };
}

export type WorkbenchOperation =
  | { readonly kind: 'set_enhancement'; readonly bonus: number }
  | { readonly kind: 'add_enhancement'; readonly enhancementId: string }
  | { readonly kind: 'attach_mic_effect'; readonly effectId: string; readonly tier: number }
  | { readonly kind: 'grant_glow' };

/** Applies a crafting upgrade to an item instance, deducting GP/XP and honoring `craftingTimeMode`. */
export function applyWorkbenchEnchantment(
  state: GameState,
  crafterId: EntityId,
  hostItemEntityId: EntityId,
  operation: WorkbenchOperation,
  options?: { readonly freeSandbox?: boolean | undefined }
): {
  readonly state: GameState;
  readonly success: boolean;
  readonly reason?: string | undefined;
  readonly costSummary?: CraftingCostSummary | undefined;
} {
  const itemComp = getComponent(state, hostItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const rawBaseDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
  const rawDef = rawBaseDef
    ? resolveEffectiveItemDefinition(rawBaseDef, getDnD35ItemsRegistry(state.campaign), itemComp)
    : undefined;
  if (!itemComp || !rawDef) return { state, success: false, reason: 'Item not found.' };

  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const rules = resolveCraftingRules(sysContent);
  const enhReg = sysContent?.itemEnhancements ?? {};
  const existingEnhIds = collectItemEnhancementIds(rawDef, itemComp);
  const existingEnhs = existingEnhIds.map((id) => enhReg[id]).filter((e): e is DnD35ItemEnhancement => e !== undefined);
  const permEnh = itemComp.enhancementBonus ?? rawDef.magicalProperties?.enhancementBonus ?? 0;

  let nextItemComp: ItemComponent = itemComp;
  let oldBaseGp = 0;
  let newBaseGp = 0;
  let nextState = state;

  if (operation.kind === 'grant_glow') {
    nextState = addComponent(state, hostItemEntityId, {
      type: ComponentType.LightEmitter,
      radiusFt: MAGIC_GLOW_BRIGHT_FT,
      shadowyRadiusFt: MAGIC_GLOW_SHADOWY_FT,
      isLit: true
    });
    return {
      state: nextState,
      success: true,
      costSummary: { priceDeltaGp: 0, goldCostGp: 0, xpCost: 0, craftingDays: 0 }
    };
  } else if (operation.kind === 'set_enhancement' || operation.kind === 'add_enhancement') {
    const kind = resolveHostItemCraftCategory(rawDef);
    if (!kind) return { state, success: false, reason: 'Item cannot hold weapon/armor enhancements.' };
    const nextActual = operation.kind === 'set_enhancement' ? operation.bonus : permEnh;
    let nextEnhs = existingEnhs;
    let nextEnhIds = itemComp.enhancements ?? [];

    if (operation.kind === 'add_enhancement') {
      const enhDef = enhReg[operation.enhancementId];
      if (!enhDef) return { state, success: false, reason: `Unknown enhancement "${operation.enhancementId}".` };
      if (existingEnhIds.includes(operation.enhancementId)) {
        return { state, success: false, reason: `${enhDef.name} is already applied to ${rawDef.name}.` };
      }
      const compat = validateEnhancementCompatibility(rawDef, itemComp, enhDef, existingEnhs, rules);
      if (!compat.valid) return { state, success: false, reason: compat.reason };
      nextEnhs = [...existingEnhs, enhDef];
      nextEnhIds = Array.from(new Set([...nextEnhIds, operation.enhancementId]));
      nextItemComp = { ...itemComp, enhancements: nextEnhIds };
    } else {
      if (operation.bonus < permEnh) {
        return {
          state,
          success: false,
          reason: `Cannot downgrade enhancement from +${permEnh} to +${operation.bonus}.`
        };
      }
      if (operation.bonus === permEnh) {
        return { state, success: false, reason: `${rawDef.name} already has +${permEnh} enhancement.` };
      }
      if (operation.bonus > 0 && !isItemMasterworkOrHigher(rawDef, itemComp)) {
        return {
          state,
          success: false,
          reason: `${rawDef.name} must be masterwork before adding a magical enhancement bonus.`
        };
      }
      nextItemComp = { ...itemComp, enhancementBonus: nextActual };
    }

    const oldPriced = computeArmorOrWeaponBasePriceGp({
      kind,
      actualEnhancement: permEnh,
      enhancements: existingEnhs,
      isDoubleWeapon: rawDef.weaponStats?.isDoubleWeapon,
      includeMasterworkCost: false,
      rules
    });
    const newPriced = computeArmorOrWeaponBasePriceGp({
      kind,
      actualEnhancement: nextActual,
      enhancements: nextEnhs,
      isDoubleWeapon: rawDef.weaponStats?.isDoubleWeapon,
      includeMasterworkCost: false,
      rules
    });
    if (!newPriced.valid) return { state, success: false, reason: newPriced.reason };
    oldBaseGp = oldPriced.basePriceGp;
    newBaseGp = newPriced.basePriceGp;
  } else {
    const hostSlot = rawDef.equippable?.slot;
    const prevEffects = itemComp.combinedEffects ?? [];
    const existingEff = prevEffects.find((e) => e.effectId === operation.effectId);
    if (existingEff && operation.tier <= existingEff.tier) {
      return {
        state,
        success: false,
        reason: `Cannot downgrade or re-apply ${operation.effectId} (+${existingEff.tier} -> +${operation.tier}).`
      };
    }
    const nextEffects = [
      ...prevEffects.filter((e) => e.effectId !== operation.effectId),
      { effectId: operation.effectId, tier: operation.tier, ...(hostSlot ? { slotType: hostSlot } : {}) }
    ];
    const oldPriced = computeCombinedItemMarketPriceGp({
      baseItemPriceGp: rawDef.baseValue,
      hostSlot,
      combinedEffects: prevEffects,
      rules
    });
    const newPriced = computeCombinedItemMarketPriceGp({
      baseItemPriceGp: rawDef.baseValue,
      hostSlot,
      combinedEffects: nextEffects,
      rules
    });
    if (!newPriced.valid) return { state, success: false, reason: 'Invalid MIC effect or tier.' };
    oldBaseGp = oldPriced.totalMarketPriceGp;
    newBaseGp = newPriced.totalMarketPriceGp;
    nextItemComp = { ...itemComp, combinedEffects: nextEffects };
  }

  const costSummary = computeCraftingCostAndDays({
    targetBasePriceGp: newBaseGp,
    previousBasePriceGp: oldBaseGp,
    rules
  });
  if (options?.freeSandbox !== true) {
    if (costSummary.xpCost > 0) {
      const xpDryRun = evaluateAndSpendDnD35eXp(nextState, crafterId, costSummary.xpCost, `Craft ${rawDef.name}`, {
        dryRun: true
      });
      if (!xpDryRun.ok) {
        return {
          state,
          success: false,
          reason: xpDryRun.reason ?? `Insufficient spendable XP (${costSummary.xpCost}).`
        };
      }
    }
    if (costSummary.goldCostGp > 0) {
      const debit = addEntityCurrency(nextState, crafterId, -costSummary.goldCostGp * DND35E_CP_PER_GP);
      if (!debit.success)
        return { state, success: false, reason: `Insufficient gold (${costSummary.goldCostGp} gp required).` };
      nextState = debit.state;
    }
    if (costSummary.xpCost > 0) {
      const xpSpend = evaluateAndSpendDnD35eXp(nextState, crafterId, costSummary.xpCost, `Craft ${rawDef.name}`);
      if (!xpSpend.ok) {
        return {
          state,
          success: false,
          reason: xpSpend.reason ?? `Insufficient spendable XP (${costSummary.xpCost}).`
        };
      }
      nextState = xpSpend.state;
    }
  }

  nextState = addComponent(nextState, hostItemEntityId, nextItemComp);
  const rulesetOpts = resolveDnD35eRulesetOptions(nextState.campaign);
  if (rulesetOpts.craftingTimeMode === 'simulated_downtime' && costSummary.craftingDays > 0) {
    const turns = costSummary.craftingDays * getTurnsPerDay(nextState.campaign.rules.worldClock);
    nextState = advanceWorldTimeBulk(nextState, turns, crafterId).state;
  }
  return { state: nextState, success: true, costSummary };
}
