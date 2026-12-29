/**
 * @file D&D 3.5e Spell Material, Focus, Divine Focus & Cost Enforcement (`B3.1`).
 * Validates and consumes costly material components, non-consumed foci, divine foci,
 * and cheap component-pouch requirements before spell slot expenditure, honoring
 * `DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold` (e.g., *Eschew Materials* <= 1 gp)
 * and Spell-Like Ability (`classification === 'sp'`) exemptions.
 */

import { addComponent, getComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { extractPropertyOverlayLayers } from '../../../core/ecs/property_overlay.ts';
import { addEntityCurrency } from '../../../systems/currency.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type PropertyOverlayComponent,
  type PropertyOverlayLayer
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_RULE_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { getCapabilityUnit } from '../modifiers/capability_units.ts';
import { getDnD35EntityData, getDnD35ItemDefinition } from '../srd_registry.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35RuleOverrideEntry } from '../types/system/effect_system.types.ts';
import type { DnD35SpellDefinition } from '../types/system/spell_system.types.ts';

/** Default negligible material threshold (`1` gp) when a material component has no explicit GP price. */
const NEGLIGIBLE_MATERIAL_GP = 1;

/** Canonical semantic tags satisfying cheap material component requirements. */
const COMPONENT_POUCH_TAGS: ReadonlyArray<string> = [
  'spellcasting_focus',
  'spell_component_pouch',
  'component_pouch',
  'material_component_pouch'
];

/** Canonical semantic tags satisfying Divine Focus (`DF`) requirements. */
const DIVINE_FOCUS_TAGS: ReadonlyArray<string> = [
  'holy_symbol',
  'divine_focus',
  'item:divine_focus',
  'druid_focus',
  'unholy_symbol'
];

/** Result of validating an actor's current physical form for Verbal & Somatic spellcasting components. */
export interface ActorFormCastingCapability {
  readonly canSpeakVerbal: boolean;
  readonly canPerformSomatic: boolean;
  readonly isWildShapeForm: boolean;
  readonly isAlternateForm: boolean;
  readonly blockingFormLabel?: string | undefined;
}

const SPEAKING_CREATURE_TYPES: ReadonlySet<string> = new Set([
  'humanoid',
  'monstrous_humanoid',
  'giant',
  'fey',
  'outsider',
  'dragon',
  'undead'
]);

const HANDED_CREATURE_TYPES: ReadonlySet<string> = new Set([
  'humanoid',
  'monstrous_humanoid',
  'giant',
  'fey',
  'outsider',
  'dragon'
]);

const HANDED_BODY_PLANS: ReadonlySet<string> = new Set(['humanoid_biped', 'marilith_6arm']);

function isWildShapeFormLayer(layer: Readonly<PropertyOverlayLayer>): boolean {
  return (
    layer.layerId === 'wild_shape' ||
    layer.source.startsWith('wild_shape:') ||
    (layer.grantedTags ?? []).includes('wild_shape')
  );
}

function isShapeshiftFormLayer(layer: Readonly<PropertyOverlayLayer>): boolean {
  return (
    layer.layerId === 'shapeshift' ||
    layer.source === 'shapeshift' ||
    (layer.grantedTags ?? []).includes('trait:shapeshift_active')
  );
}

function isSpellFormLayer(layer: Readonly<PropertyOverlayLayer>): boolean {
  const tags = layer.grantedTags ?? [];
  return (
    layer.layerId.startsWith('spell:') ||
    tags.includes('polymorphed') ||
    tags.includes('baleful_polymorphed') ||
    tags.includes('shapechanged') ||
    tags.some((t) => t.startsWith('overlay:'))
  );
}

/**
 * Evaluates whether `casterId`'s active physical form (Wild Shape, Shapeshift, Polymorph,
 * Baleful Polymorph, Shapechange, or base race) possesses the voice and manipulative limbs/hands
 * needed for Verbal and Somatic spell components.
 *
 * Honors *Natural Spell* (`allow_casting_in_wild_shape` / `trait:cast_in_wild_shape`) strictly for
 * Wild Shape forms per D&D 3.5e RAW (never bypassing *Baleful Polymorph* or base non-humanoid forms).
 *
 * @param state Current immutable GameState.
 * @param casterId Casting actor EntityId.
 * @param casterSelfTags Active semantic self-tags projected by the caster's DAG.
 * @param casterRuleOverrides Active declarative ruleOverrides for `casterId`.
 * @param sysContent Loaded D&D 3.5e SystemContent registries.
 * @returns Structured {@link ActorFormCastingCapability}.
 */
export function resolveActorFormCastingCapability(
  state: Readonly<GameState>,
  casterId: EntityId,
  casterSelfTags: ReadonlyArray<string>,
  casterRuleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>,
  sysContent: DnD35SystemContent | undefined
): ActorFormCastingCapability {
  const dndData = getDnD35EntityData(state, casterId);
  const overlay = getComponent(state, casterId, ComponentType.PropertyOverlay) as PropertyOverlayComponent | undefined;
  const layers = overlay ? extractPropertyOverlayLayers(overlay) : [];

  let activeFormLayer: PropertyOverlayLayer | undefined;
  for (const layer of layers) {
    if (isWildShapeFormLayer(layer) || isShapeshiftFormLayer(layer) || isSpellFormLayer(layer)) {
      activeFormLayer = layer;
    }
  }

  const formTags = activeFormLayer?.grantedTags ?? [];
  const FORM_TAG_PREFIX = 'form:';
  const formTagRaceId = formTags.find((t) => t.startsWith(FORM_TAG_PREFIX))?.slice(FORM_TAG_PREFIX.length);
  const formRaceDef = formTagRaceId ? sysContent?.races?.[formTagRaceId] : undefined;
  const baseRaceDef = dndData.raceId ? sysContent?.races?.[dndData.raceId] : undefined;

  const isWildShapeForm =
    activeFormLayer !== undefined ? isWildShapeFormLayer(activeFormLayer) : casterSelfTags.includes('wild_shape');
  const isShapeshiftForm =
    activeFormLayer !== undefined
      ? isShapeshiftFormLayer(activeFormLayer)
      : casterSelfTags.includes('trait:shapeshift_active');
  const isSpellForm =
    activeFormLayer !== undefined
      ? isSpellFormLayer(activeFormLayer)
      : casterSelfTags.includes('polymorphed') ||
        casterSelfTags.includes('baleful_polymorphed') ||
        casterSelfTags.includes('shapechanged');
  const isAlternateForm = isWildShapeForm || isShapeshiftForm || isSpellForm;

  const effectiveCreatureType =
    activeFormLayer?.creatureTypeOverride ??
    formRaceDef?.creatureType ??
    dndData.creatureType ??
    baseRaceDef?.creatureType ??
    'humanoid';
  const bodyPlan = isAlternateForm
    ? formRaceDef?.anatomyBodyPlan
    : (dndData.anatomyBodyPlan ?? baseRaceDef?.anatomyBodyPlan);

  const formTraitTags = (formRaceDef?.traitBundles ?? []).flatMap((b) => b.grantedTags ?? []);
  const relevantTags = new Set<string>(
    isAlternateForm
      ? [...formTags, ...formTraitTags, ...casterSelfTags.filter((t) => t === DND35E_TRAIT_TAG.CastInWildShape)]
      : [...casterSelfTags]
  );

  const suppressedSlots = new Set<string>(activeFormLayer?.suppressedSlots ?? []);
  const hasMeldedHands = suppressedSlots.has('main_hand') && suppressedSlots.has('off_hand');

  const hasNaturalSpell =
    casterRuleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.AllowCastingInWildShape && r.value === true) ||
    casterSelfTags.includes(DND35E_TRAIT_TAG.CastInWildShape);

  const blockingFormLabel = formRaceDef?.name ?? activeFormLayer?.layerId ?? effectiveCreatureType;

  if (isWildShapeForm) {
    if (hasNaturalSpell) {
      return {
        canSpeakVerbal: true,
        canPerformSomatic: true,
        isWildShapeForm: true,
        isAlternateForm: true
      };
    }
    const canSpeakWild =
      relevantTags.has(DND35E_TRAIT_TAG.Speech) ||
      (SPEAKING_CREATURE_TYPES.has(effectiveCreatureType) && (formRaceDef?.automaticLanguages?.length ?? 0) > 0);
    const canSomaticWild =
      !hasMeldedHands &&
      (relevantTags.has(DND35E_TRAIT_TAG.ManipulativeHands) ||
        (bodyPlan !== undefined && HANDED_BODY_PLANS.has(bodyPlan)));
    return {
      canSpeakVerbal: canSpeakWild,
      canPerformSomatic: canSomaticWild,
      isWildShapeForm: true,
      isAlternateForm: true,
      ...(!canSpeakWild || !canSomaticWild ? { blockingFormLabel } : {})
    };
  }

  if (isShapeshiftForm) {
    const canSpeakShift = relevantTags.has(DND35E_TRAIT_TAG.Speech);
    const canSomaticShift = relevantTags.has(DND35E_TRAIT_TAG.ManipulativeHands);
    return {
      canSpeakVerbal: canSpeakShift,
      canPerformSomatic: canSomaticShift,
      isWildShapeForm: false,
      isAlternateForm: true,
      ...(!canSpeakShift || !canSomaticShift ? { blockingFormLabel } : {})
    };
  }

  const isBaleful =
    activeFormLayer?.layerId === 'spell:baleful_polymorph' ||
    formTags.includes('baleful_polymorphed') ||
    (!activeFormLayer && casterSelfTags.includes('baleful_polymorphed'));

  const canSpeakVerbal =
    relevantTags.has(DND35E_TRAIT_TAG.Speech) ||
    (!isBaleful &&
      (SPEAKING_CREATURE_TYPES.has(effectiveCreatureType) ||
        (formRaceDef?.automaticLanguages?.length ?? 0) > 0 ||
        (!isAlternateForm && (baseRaceDef?.automaticLanguages?.length ?? 0) > 0)));

  const hasHandsForSomatic =
    relevantTags.has(DND35E_TRAIT_TAG.ManipulativeHands) ||
    (bodyPlan !== undefined ? HANDED_BODY_PLANS.has(bodyPlan) : HANDED_CREATURE_TYPES.has(effectiveCreatureType));

  const canPerformSomatic = !isBaleful && !hasMeldedHands && hasHandsForSomatic;

  return {
    canSpeakVerbal,
    canPerformSomatic,
    isWildShapeForm: false,
    isAlternateForm,
    ...(!canSpeakVerbal || !canPerformSomatic ? { blockingFormLabel } : {})
  };
}

/** Result of validating and (when `dryRun !== true`) consuming spell material/focus components. */
export interface SpellComponentValidationResult {
  readonly state: GameState;
  readonly ok: boolean;
  readonly shortLabel?: string | undefined;
  readonly reason?: string | undefined;
  readonly consumedItemIds: ReadonlyArray<EntityId>;
  readonly gpDebited: number;
}

interface OwnedItemRecord {
  readonly entityId: EntityId;
  readonly itemComp: ItemComponent;
  readonly tags: ReadonlyArray<string>;
  readonly unitValueGp: number;
  readonly quantity: number;
  readonly location: 'inventory' | 'equipped';
}

function collectActorOwnedItems(state: Readonly<GameState>, actorId: EntityId): ReadonlyArray<OwnedItemRecord> {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const records: OwnedItemRecord[] = [];
  const seen = new Set<EntityId>();

  const pushItem = (entityId: EntityId, location: 'inventory' | 'equipped'): void => {
    if (seen.has(entityId)) return;
    seen.add(entityId);
    const itemComp = getComponent(state, entityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) return;
    const itemDef = state.campaign.items[itemComp.itemId] ?? getDnD35ItemDefinition(state.campaign, itemComp.itemId);
    const overlayTags = (itemComp.itemOverlays ?? []).flatMap((ov) => ov.grantedTags ?? []);
    const tags = Array.from(new Set([...(itemDef?.tags ?? []), ...overlayTags]));
    const baseValue = itemDef?.baseValue ?? 0;
    const quantity = 1;
    records.push({
      entityId,
      itemComp,
      tags,
      unitValueGp: baseValue,
      quantity,
      location
    });
  };

  for (const slot of equip?.slots ?? []) {
    if (slot.equippedItem !== null) {
      pushItem(slot.equippedItem, 'equipped');
    }
  }
  for (const itemId of inv?.items ?? []) {
    pushItem(itemId, 'inventory');
  }
  return records;
}

function resolveIgnoreMaterialGpThreshold(ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>): number {
  let maxThreshold = 0;
  for (const rule of ruleOverrides) {
    if (rule.ruleKey !== DND35E_RULE_KEY.IgnoreMaterialCostGpThreshold) continue;
    if (typeof rule.value === 'number' && rule.value > maxThreshold) {
      maxThreshold = rule.value;
    } else if (rule.value === true && NEGLIGIBLE_MATERIAL_GP > maxThreshold) {
      maxThreshold = NEGLIGIBLE_MATERIAL_GP;
    }
  }
  return maxThreshold;
}

function matchesAnyTag(itemTags: ReadonlyArray<string>, requiredTags: ReadonlyArray<string>): boolean {
  return requiredTags.some((req) => itemTags.includes(req));
}

function consumeSingleUnitOfItem(state: GameState, actorId: EntityId, itemId: EntityId): GameState {
  const itemComp = getComponent(state, itemId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) return state;

  let nextState = state;
  const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv && inv.items.includes(itemId)) {
    nextState = addComponent(nextState, actorId, {
      ...inv,
      items: inv.items.filter((id) => id !== itemId)
    });
  }
  const equip = getComponent(nextState, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip && equip.slots.some((s) => s.equippedItem === itemId)) {
    nextState = addComponent(nextState, actorId, {
      ...equip,
      slots: equip.slots.map((s) => (s.equippedItem === itemId ? { ...s, equippedItem: null } : s))
    });
  }
  return removeEntity(nextState, itemId);
}

/**
 * Validates and (when `dryRun !== true`) consumes required material components, costly foci,
 * and divine foci for a D&D 3.5e spell cast (`B3.1`).
 *
 * @param state Current immutable GameState.
 * @param casterId Casting actor EntityId.
 * @param spell Target spell definition.
 * @param casterRuleOverrides Active declarative `RuleOverride` list for `casterId`.
 * @param options Optional SLA / dry-run / pouch-strictness flags.
 * @returns Structured `SpellComponentValidationResult`.
 */
export function validateAndConsumeSpellComponents(
  state: GameState,
  casterId: EntityId,
  spell: DnD35SpellDefinition,
  casterRuleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>,
  options?: {
    readonly isSpellLikeAbility?: boolean | undefined;
    readonly dryRun?: boolean | undefined;
    readonly requireCheapPouch?: boolean | undefined;
    readonly requireDivineFocusItem?: boolean | undefined;
  }
): SpellComponentValidationResult {
  if (!getCapabilityUnit(spell.classification).requiresComponents(options?.isSpellLikeAbility)) {
    return { state, ok: true, consumedItemIds: [], gpDebited: 0 };
  }

  const comps = spell.components;
  const ignoreGpThreshold = resolveIgnoreMaterialGpThreshold(casterRuleOverrides);
  const ownedItems = collectActorOwnedItems(state, casterId);

  const materialRequirements: Array<{
    readonly amountGp: number;
    readonly requiredTag?: string | undefined;
    readonly label: string;
  }> = [];

  if (comps.materialCostGp !== undefined && comps.materialCostGp > 0) {
    materialRequirements.push({
      amountGp: comps.materialCostGp,
      ...(comps.requiredComponentTag !== undefined ? { requiredTag: comps.requiredComponentTag } : {}),
      label: comps.requiredComponentTag
        ? `${comps.requiredComponentTag.replace(/_/g, ' ')} (${comps.materialCostGp} gp)`
        : `${comps.materialCostGp} gp material component`
    });
  }
  for (const cost of comps.casterCosts ?? []) {
    if (cost.costType === 'material_gp' && cost.amountGp > 0) {
      const alreadyMatchedSame =
        comps.materialCostGp === cost.amountGp &&
        (cost.consumedItemTag === comps.requiredComponentTag ||
          (cost.consumedItemTag === undefined && comps.requiredComponentTag === undefined));
      if (!alreadyMatchedSame) {
        materialRequirements.push({
          amountGp: cost.amountGp,
          ...(cost.consumedItemTag !== undefined ? { requiredTag: cost.consumedItemTag } : {}),
          label: cost.description ?? `${cost.amountGp} gp material component`
        });
      }
    }
  }

  const focusRequirements: Array<{
    readonly minimumValueGp: number;
    readonly requiredTag?: string | undefined;
    readonly label: string;
  }> = [];

  if (comps.focusCostGp !== undefined && comps.focusCostGp > 0) {
    focusRequirements.push({
      minimumValueGp: comps.focusCostGp,
      ...(comps.requiredComponentTag !== undefined && materialRequirements.length === 0
        ? { requiredTag: comps.requiredComponentTag }
        : {}),
      label: `${comps.focusCostGp} gp focus`
    });
  }
  for (const cost of comps.casterCosts ?? []) {
    if (cost.costType === 'focus_gp' && cost.minimumValueGp > 0) {
      focusRequirements.push({
        minimumValueGp: cost.minimumValueGp,
        ...(cost.requiredItemTag !== undefined ? { requiredTag: cost.requiredItemTag } : {}),
        label: cost.description ?? `${cost.minimumValueGp} gp focus`
      });
    }
  }

  // 1. Cheap material component check (only when explicitly enforced and not waived by Eschew Materials).
  if (
    comps.material &&
    materialRequirements.length === 0 &&
    options?.requireCheapPouch === true &&
    ignoreGpThreshold < NEGLIGIBLE_MATERIAL_GP
  ) {
    const hasPouch = ownedItems.some((item) => matchesAnyTag(item.tags, COMPONENT_POUCH_TAGS));
    if (!hasPouch) {
      return {
        state,
        ok: false,
        shortLabel: 'No Component',
        reason: `${spell.name} requires a spell component pouch or Eschew Materials.`,
        consumedItemIds: [],
        gpDebited: 0
      };
    }
  }

  // 2. Divine Focus check (enforced when explicitly requested).
  if (comps.divineFocus && options?.requireDivineFocusItem === true) {
    const hasDf = ownedItems.some((item) => matchesAnyTag(item.tags, DIVINE_FOCUS_TAGS));
    if (!hasDf) {
      return {
        state,
        ok: false,
        shortLabel: 'No Holy Symbol',
        reason: `${spell.name} requires a Divine Focus (holy symbol).`,
        consumedItemIds: [],
        gpDebited: 0
      };
    }
  }

  // 3. Non-consumed Focus checks.
  for (const focusReq of focusRequirements) {
    const matchingFocus = ownedItems.find(
      (item) =>
        item.unitValueGp >= focusReq.minimumValueGp &&
        (focusReq.requiredTag === undefined ||
          item.tags.includes(focusReq.requiredTag) ||
          item.itemComp.itemId === focusReq.requiredTag)
    );
    if (!matchingFocus) {
      return {
        state,
        ok: false,
        shortLabel: 'Missing Focus',
        reason: `${spell.name} requires a focus (${focusReq.label}) that you do not possess.`,
        consumedItemIds: [],
        gpDebited: 0
      };
    }
  }

  // 4. Costly Material checks & consumption planning.
  const plannedConsumptions: EntityId[] = [];
  const usedCounts = new Map<EntityId, number>();
  let plannedGpDebit = 0;

  for (const matReq of materialRequirements) {
    if (matReq.amountGp <= ignoreGpThreshold) {
      continue;
    }

    const candidates = ownedItems
      .filter((item) => {
        const alreadyUsed = usedCounts.get(item.entityId) ?? 0;
        if (item.quantity - alreadyUsed <= 0) return false;
        if (matReq.requiredTag !== undefined) {
          return item.tags.includes(matReq.requiredTag) || item.itemComp.itemId === matReq.requiredTag;
        }
        return item.tags.includes('material_component') || item.tags.includes('gem') || item.tags.includes('diamond');
      })
      .sort((a, b) => a.unitValueGp - b.unitValueGp);

    const singleMatch = candidates.find((item) => item.unitValueGp >= matReq.amountGp);
    if (singleMatch) {
      plannedConsumptions.push(singleMatch.entityId);
      usedCounts.set(singleMatch.entityId, (usedCounts.get(singleMatch.entityId) ?? 0) + 1);
      continue;
    }

    let accumulatedGp = 0;
    const bundleIds: EntityId[] = [];
    for (const cand of candidates) {
      const available = cand.quantity - (usedCounts.get(cand.entityId) ?? 0);
      for (let i = 0; i < available && accumulatedGp < matReq.amountGp; i++) {
        accumulatedGp += cand.unitValueGp;
        bundleIds.push(cand.entityId);
      }
      if (accumulatedGp >= matReq.amountGp) break;
    }

    if (accumulatedGp >= matReq.amountGp && bundleIds.length > 0) {
      for (const id of bundleIds) {
        plannedConsumptions.push(id);
        usedCounts.set(id, (usedCounts.get(id) ?? 0) + 1);
      }
      continue;
    }

    if (matReq.requiredTag === undefined) {
      plannedGpDebit += matReq.amountGp;
      continue;
    }

    return {
      state,
      ok: false,
      shortLabel: 'Missing Material',
      reason: `${spell.name} requires ${matReq.label} in your inventory.`,
      consumedItemIds: [],
      gpDebited: 0
    };
  }

  let nextState = state;
  if (plannedGpDebit > 0) {
    const cpCost = Math.round(plannedGpDebit * DND35E_CP_PER_GP);
    const debitCheck = addEntityCurrency(nextState, casterId, -cpCost);
    if (!debitCheck.success) {
      return {
        state,
        ok: false,
        shortLabel: 'Missing Material',
        reason: `${spell.name} requires ${plannedGpDebit} gp in material components.`,
        consumedItemIds: [],
        gpDebited: 0
      };
    }
    if (options?.dryRun !== true) {
      nextState = debitCheck.state;
    }
  }

  if (options?.dryRun === true) {
    return {
      state,
      ok: true,
      consumedItemIds: plannedConsumptions,
      gpDebited: plannedGpDebit
    };
  }

  for (const itemId of plannedConsumptions) {
    nextState = consumeSingleUnitOfItem(nextState, casterId, itemId);
  }
  if (plannedConsumptions.length > 0 || plannedGpDebit > 0) {
    const parts: string[] = [];
    if (plannedConsumptions.length > 0) {
      parts.push(`${plannedConsumptions.length} component item(s)`);
    }
    if (plannedGpDebit > 0) {
      parts.push(`${plannedGpDebit} gp`);
    }
    nextState = addMessage(nextState, `${spell.name} consumes ${parts.join(' and ')}.`, MessageLogCategory.System);
  }

  return {
    state: nextState,
    ok: true,
    consumedItemIds: plannedConsumptions,
    gpDebited: plannedGpDebit
  };
}
