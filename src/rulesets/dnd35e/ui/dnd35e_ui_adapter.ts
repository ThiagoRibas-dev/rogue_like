/**
 * @file D&D 3.5e Cartridge UI Adapter (`ICartridgeUIAdapter` implementation).
 * Projects live ECS components (`RulesetData`, `Identity`, `Fighter`, `Equipment`, `Inventory`,
 * `TacticalDoctrine`, `ResourcePool`, `StatusEffects`) and SRD 3.5e JSON registries into
 * Tier 1 Console UI models (`UICharacterSheetModel`, `UIInventoryModel`, `UIHotbarModel`).
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { UILeaderAuthoritySummary } from '../../../types/command_authority.types.ts';
import { type GameState, toEntityId } from '../../../types/game-state.types.ts';
import type {
  ICartridgeUIAdapter,
  UICharacterSheetModel,
  UIHotbarModel,
  UIInspectData,
  UIInventoryItem,
  UIInventoryModel
} from '../../../types/ui_adapter.types.ts';
import { convertCurrency, formatCurrency, resolveCurrencyConfig } from '../../../systems/currency.system.ts';
import { evaluateInventoryCapacity } from '../../../systems/inventory.system.ts';
import { buildDnD35eLeaderAuthoritySummary } from '../command_authority.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { computeEncumbranceState } from '../combat/tactical_doctrine.ts';
import { canToggleTwoHandedGrip } from '../equipment_physics.ts';
import { DND35E_CP_PER_GP, DND35E_DEFAULT_CURRENCY_CONFIG } from '../currency.ts';
import { evaluateActiveSpellAuraContributions } from '../magic/spell_aura_resolver.ts';
import { collectWeaponDisciplineTags } from '../combat/initiator.ts';
import { DND35E_MARTIAL_STANCE_TAG } from '../constants/protocol_keys.constants.ts';
import { collectActiveSpellStanceOptions } from '../magic/spell_effects.ts';
import { getDnD35ItemsRegistry } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { buildActorActionPips, buildActorHotbarSlots, buildActorStanceModes } from './dnd35e_ui_hotbar.ts';
import { buildAnatomicalSlotsFromEquipment, mapEntityItemToUI } from './dnd35e_ui_projection.ts';
import {
  extractActorContext,
  projectCharacterSheetData,
  resolveAbilityScore,
  type DnD35ExtendedActorData
} from './dnd35e_ui_char_sheet.ts';

const DEFAULT_GOLD_CURRENCY = 0;
const TOTAL_HOTBAR_BANKS = 10;

const BODY_PLAN_GLYPHS: Record<string, string> = { marilith_6arm: '🐍', quadruped: '🐺' };
const CLASS_GLYPHS: Record<string, string> = {
  cleric: '☀️',
  druid: '🌿',
  wizard: '🧙‍♂️',
  sorcerer: '🧙‍♂️',
  rogue: '🗡️',
  ranger: '🏹',
  bard: '🎵',
  monk: '🥋',
  barbarian: '🪓'
};

function resolveAvatarGlyph(dndData: DnD35ExtendedActorData): string {
  if (dndData.anatomyBodyPlan && BODY_PLAN_GLYPHS[dndData.anatomyBodyPlan]) {
    return BODY_PLAN_GLYPHS[dndData.anatomyBodyPlan]!;
  }
  const cls = dndData.tracks?.[0]?.trackId ?? '';
  return CLASS_GLYPHS[cls] ?? '⚔️';
}

export class DnD35UIAdapter implements ICartridgeUIAdapter {
  public readonly rulesetId = 'dnd35e';
  public readonly defaultThemeMode = 'parchment' as const;

  public getCharacterSheetData(actor: unknown): UICharacterSheetModel {
    return projectCharacterSheetData(actor);
  }

  public getInventoryData(actor: unknown): UIInventoryModel {
    const { state, entityId, dndData } = extractActorContext(actor);
    const strScore = resolveAbilityScore(dndData.abilityScores?.str);
    const equipment =
      state && entityId !== undefined
        ? (getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined)
        : undefined;
    const inventory =
      state && entityId !== undefined
        ? (getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined)
        : undefined;
    const anatomicalSlots = buildAnatomicalSlotsFromEquipment(equipment?.slots ?? dndData.equipmentSlots, state);
    const equippedSlots: Record<string, UIInventoryItem | null> = {};
    for (const slot of anatomicalSlots) equippedSlots[slot.slotId] = slot.equippedItem;

    const stashItems: UIInventoryItem[] = [];
    inventory?.items.forEach((itemEntityId, idx) => {
      if (!state) return;
      const isEquipped = equipment?.slots.some((s) => s.equippedItem === itemEntityId) ?? false;
      const uiItem = mapEntityItemToUI(state, itemEntityId, isEquipped, idx);
      if (uiItem && !isEquipped) {
        stashItems.push(uiItem);
      }
    });
    const capacity = state && entityId !== undefined ? evaluateInventoryCapacity(state, entityId) : undefined;
    const currentWeightLbs = capacity?.currentWeightLbs ?? 0;

    const balanceBaseUnits =
      inventory?.currencyBalance ?? (dndData.goldCurrency ?? DEFAULT_GOLD_CURRENCY) * DND35E_CP_PER_GP;
    const currencyCfg = state ? resolveCurrencyConfig(state) : DND35E_DEFAULT_CURRENCY_CONFIG;
    const defaultDenomId = currencyCfg.defaultValueDenominationId ?? currencyCfg.baseUnitId;
    const goldCurrency = Math.floor(
      convertCurrency(balanceBaseUnits, currencyCfg.baseUnitId, defaultDenomId, currencyCfg)
    );

    const maxWeightLbs =
      capacity?.maxWeightLbs ??
      computeEncumbranceState(
        strScore,
        dndData.sizeCategory ?? 'medium',
        currentWeightLbs,
        undefined,
        dndData.anatomyBodyPlan === 'quadruped'
      ).heavyMaxLb;

    return {
      equippedSlots,
      anatomicalSlots,
      avatarGlyph: resolveAvatarGlyph(dndData),
      activeWeaponSetIndex: 1,
      stashItems,
      currentWeightLbs,
      maxWeightLbs,
      goldCurrency,
      currencyFormatted: formatCurrency(balanceBaseUnits, currencyCfg)
    };
  }

  public getHotbarBinding(actor: unknown, slotIndex: number): UIInventoryItem | null {
    return this.getInventoryData(actor).stashItems[slotIndex] ?? null;
  }

  public getStanceActions(actor: unknown): ReadonlyArray<{ id: string; label: string; isActive: boolean }> {
    return this.getHotbarData(actor).stanceModes.map((s) => ({ id: s.id, label: s.label, isActive: s.isActive }));
  }

  public getHotbarData(actor: unknown, activeBank = 1): UIHotbarModel {
    const { state, entityId, dndData } = extractActorContext(actor);
    const chassis = aggregateProgressionChassis(dndData.tracks ?? [], 0, dndData.levelAdjustment ?? 0);
    const doctrine =
      state && entityId !== undefined
        ? (getComponent(state, entityId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined)
        : dndData.doctrine;
    const resourcePools =
      state && entityId !== undefined
        ? (getComponent(state, entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined)
        : dndData.resourcePools;

    const sys = state ? getDnD35SystemContent(state.campaign) : undefined;
    const statusComp =
      state && entityId !== undefined
        ? (getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)
        : undefined;
    const auraContrib =
      state && entityId !== undefined ? evaluateActiveSpellAuraContributions(state, entityId) : undefined;
    const spellStanceOptions = collectActiveSpellStanceOptions(statusComp, sys ?? undefined);
    const combinedStanceOptions = [...(auraContrib?.stanceGroupOptions ?? []), ...spellStanceOptions];
    const allow2HGrip = state && entityId !== undefined ? canToggleTwoHandedGrip(state, entityId) : false;
    const stanceSelfTagsList: string[] = [
      ...(dndData.activeClassFeatures ?? []).map((f) => `feature:${f}`),
      ...(dndData.mantles ?? []).map((m) => `mantle:${m}`),
      ...(dndData.feats ?? []).map((f) => `feat:${f}`)
    ];
    for (const eff of statusComp?.activeEffects ?? []) {
      stanceSelfTagsList.push(`status:${eff.effectId}`);
      for (const gt of eff.grantedTags ?? []) {
        stanceSelfTagsList.push(gt);
      }
    }
    if (state && entityId !== undefined) {
      const equipComp = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
      if (equipComp) {
        const itemsReg = getDnD35ItemsRegistry(state.campaign);
        for (const slot of equipComp.slots) {
          if (slot.equippedItem === null || slot.suppressed === true) continue;
          const ic = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
          if (!ic) continue;
          const def = itemsReg[ic.itemId];
          if (def?.category === 'weapon') {
            stanceSelfTagsList.push(`wielding:${def.id}`);
            if (def.baseItemId) stanceSelfTagsList.push(`wielding:${def.baseItemId}`);
            for (const disc of collectWeaponDisciplineTags(def, def.baseItemId, def.id)) {
              stanceSelfTagsList.push(`${DND35E_MARTIAL_STANCE_TAG.WieldingDisciplinePrefix}${disc}`);
            }
          }
        }
      }
    }
    const stanceSelfTags = stanceSelfTagsList.length > 0 ? stanceSelfTagsList : undefined;
    return {
      activeBank,
      totalBanks: TOTAL_HOTBAR_BANKS,
      stanceModes: buildActorStanceModes(
        dndData,
        chassis.totalBab,
        doctrine,
        undefined,
        sys?.feats,
        combinedStanceOptions,
        sys?.classes,
        allow2HGrip,
        stanceSelfTags,
        sys?.mantles
      ),
      slots: buildActorHotbarSlots(dndData, state, entityId, resourcePools),
      actionPips: buildActorActionPips(dndData)
    };
  }

  public getItemInspectData(item: unknown): UIInspectData {
    const uiItem = item as UIInventoryItem | undefined;
    return uiItem?.inspectData ?? { title: uiItem?.name ?? 'Unknown Item', baseMetrics: [], specialProperties: [] };
  }

  public getLeaderAuthoritySummary(state: unknown, leaderId: number): UILeaderAuthoritySummary | undefined {
    if (!state || typeof state !== 'object') return undefined;
    return buildDnD35eLeaderAuthoritySummary(state as Readonly<GameState>, toEntityId(leaderId));
  }
}
export { type DnD35AdapterContext, type DnD35ExtendedActorData } from './dnd35e_ui_char_sheet.ts';
