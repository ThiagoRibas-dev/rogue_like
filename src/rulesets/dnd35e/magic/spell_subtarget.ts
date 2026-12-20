/**
 * @file Unified D&D 3.5e sub-target enumeration, filtering, autonomous selection,
 * and cast log formatting for effects targeting items (across any N hands/slots or backpack),
 * individual natural weapon limbs (e.g. Bite, Claw #1, Claw #2, Wing, Tail), or class-wide bulk modes.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type EquipmentSlotInstance,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type {
  EntityId,
  GameState,
  SubTargetCandidateDTO,
  SubTargetRef,
  TargetingContext
} from '../../../types/game-state.types.ts';
import { buildActorNaturalWeaponLimbs } from '../cartridge/dnd35e_equipped_item_dag.ts';
import { buildNaturalLimbMagicTag, DND35E_NATURAL_LIMB_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition, resolveEffectiveItemEnhancementBonus } from '../equipment/item_inheritance.ts';
import { measureFootprintToTileDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE, measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry } from '../srd_registry.ts';
import {
  type DnD35ItemDefinition,
  type DnD35SubTargetFilter,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { computeSpellRangeTiles, summarizeMetamagic } from './spell_cast_helpers.ts';
import { evaluateSpellScalingRule } from './spell_effects.ts';

/** Canonical synthetic limb ID representing an actor's unarmed strike for Magic Fang / similar spells. */
export const UNARMED_STRIKE_LIMB_ID = DND35E_NATURAL_LIMB_KEY.UnarmedStrike;

/** Builds the canonical per-limb tag key (`<limbId>#<index>`). */
export function buildNaturalLimbKey(limbId: string, limbIndex = 0): string {
  return `${limbId}#${limbIndex}`;
}

/** Formats an anatomical equipment slot ID into a clean player-facing label (e.g. `hand_3` -> `Hand 3`). */
export function formatEquipmentSlotLabel(slot: EquipmentSlotInstance): string {
  const parts = slot.id.split('_');
  return parts.map((p) => (p.length > 0 ? p[0]!.toUpperCase() + p.slice(1) : p)).join(' ');
}

/**
 * Checks whether an item definition matches a declarative `DnD35SubTargetFilter`.
 * Strictly requires `def.armorStats !== undefined` for `'armor_or_shield' | 'armor' | 'shield'`
 * so wondrous items (which share Tier 1 `category: 'armor'`) are never mistakenly targeted.
 */
export function itemMatchesOverlayFilter(def: DnD35ItemDefinition, filter: DnD35SubTargetFilter): boolean {
  if (filter === 'natural_weapon') return false;
  if (filter === 'any' || filter === 'item') return true;
  if (filter === 'weapon' || filter === 'weapon_or_natural') {
    return def.category === 'weapon' || def.weaponStats !== undefined;
  }
  if (!def.armorStats) return false;
  const isShield = def.armorStats.armorCategory === 'shield' || def.armorStats.armorCategory === 'tower_shield';
  if (filter === 'armor_or_shield') return true;
  return filter === 'shield' ? isShield : !isShield;
}

/** Resolved natural-limb candidate metadata on a target entity. */
export interface ResolvedNaturalLimbCandidate {
  readonly limbId: string;
  readonly limbIndex: number;
  readonly limbKey: string;
  readonly label: string;
  readonly categoryLabel: string;
  readonly isPrimary: boolean;
}

/**
 * Enumerates every individual selectable natural weapon limb (expanding multi-count attacks such as
 * 2 Claws or 2 Wings into `Claw #1`, `Claw #2`, etc., plus `Unarmed Strike` fallback when applicable).
 */
export function collectActorNaturalLimbCandidates(
  state: GameState,
  targetEntityId: EntityId
): ReadonlyArray<ResolvedNaturalLimbCandidate> {
  const dndData = getDnD35EntityData(state, targetEntityId);
  const limbs = buildActorNaturalWeaponLimbs(state, targetEntityId, dndData, dndData.sizeCategory);

  const totalById = new Map<string, number>();
  for (const limb of limbs) {
    totalById.set(limb.id, (totalById.get(limb.id) ?? 0) + limb.count);
  }

  const seenIndexById = new Map<string, number>();
  const out: ResolvedNaturalLimbCandidate[] = [];

  for (const limb of limbs) {
    const totalForId = totalById.get(limb.id) ?? limb.count;
    for (let i = 0; i < limb.count; i++) {
      const idx = seenIndexById.get(limb.id) ?? 0;
      seenIndexById.set(limb.id, idx + 1);
      const baseName = limb.name ?? limb.id.replace(/_/g, ' ');
      const numberedName = totalForId > 1 ? `${baseName} #${idx + 1}` : baseName;
      const role = limb.isPrimary ? 'Primary Natural' : 'Secondary Natural';
      const groupPrefix = limb.limbGroupId
        ? `${limb.limbGroupId
            .split('_')
            .map((p) => (p.length > 0 ? p[0]!.toUpperCase() + p.slice(1) : p))
            .join(' ')} • `
        : '';
      out.push({
        limbId: limb.id,
        limbIndex: idx,
        limbKey: buildNaturalLimbKey(limb.id, idx),
        label: `${numberedName} (${limb.dice} ${limb.damageType})`,
        categoryLabel: `${groupPrefix}${role}`,
        isPrimary: limb.isPrimary
      });
    }
  }

  if (out.length === 0) {
    out.push({
      limbId: UNARMED_STRIKE_LIMB_ID,
      limbIndex: 0,
      limbKey: buildNaturalLimbKey(UNARMED_STRIKE_LIMB_ID, 0),
      label: 'Unarmed Strike',
      categoryLabel: 'Unarmed',
      isPrimary: true
    });
  }

  return out;
}

function formatFilterClassLabel(filter: DnD35SubTargetFilter): string {
  switch (filter) {
    case 'item':
      return 'All Items';
    case 'natural_weapon':
      return 'All Natural Weapons';
    case 'weapon':
      return 'All Weapons';
    case 'weapon_or_natural':
      return 'All Weapons & Natural Attacks';
    case 'armor_or_shield':
      return 'All Armor & Shields';
    case 'armor':
      return 'All Armor';
    case 'shield':
      return 'All Shields';
    case 'any':
      return 'All Valid Targets';
  }
}

/**
 * Collects all valid `SubTargetCandidateDTO`s (items across all N hands/slots + backpack,
 * individual natural weapon limbs, and optional `allMatchingOption`) on `targetEntityId`,
 * sorted so unbuffed equipped/primary candidates come first for autonomous NPC/AI selection.
 */
export function collectActorSubTargetCandidates(
  state: GameState,
  targetEntityId: EntityId,
  filter: DnD35SubTargetFilter,
  options?: {
    readonly spellId?: string | undefined;
    readonly singleBonusPreview?: number | undefined;
    readonly allowCreatureTarget?: boolean | undefined;
    readonly allMatchingOption?:
      | {
          readonly label?: string | undefined;
          readonly fixedBonusMagnitude?: number | undefined;
          readonly filterOverride?: DnD35SubTargetFilter | undefined;
          readonly exclusive?: boolean | undefined;
        }
      | undefined;
  }
): ReadonlyArray<SubTargetCandidateDTO> {
  const itemsRegistry = getDnD35ItemsRegistry(state.campaign);
  const equip = getComponent(state, targetEntityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const inv = getComponent(state, targetEntityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const statusComp = getComponent(state, targetEntityId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;

  const unbuffedEquipped: SubTargetCandidateDTO[] = [];
  const buffedEquipped: SubTargetCandidateDTO[] = [];
  const unbuffedCarried: SubTargetCandidateDTO[] = [];
  const buffedCarried: SubTargetCandidateDTO[] = [];
  const seenItems = new Set<EntityId>();

  const inspectItem = (itemEntityId: EntityId, slot?: EquipmentSlotInstance): void => {
    if (seenItems.has(itemEntityId)) return;
    seenItems.add(itemEntityId);
    const ic = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    const raw = ic ? itemsRegistry[ic.itemId] : undefined;
    const eff = raw ? resolveEffectiveItemDefinition(raw, itemsRegistry, ic) : undefined;
    if (!ic || !eff || !itemMatchesOverlayFilter(eff, filter)) return;

    const enh = resolveEffectiveItemEnhancementBonus(eff, ic);
    const activeOverlay = options?.spellId
      ? (ic.itemOverlays ?? []).find((o) => o.sourceId === options.spellId)
      : undefined;
    const name = resolveEntityDisplayName(state, itemEntityId, eff.name);
    const detailParts: string[] = [];
    if (enh.permanentBonus > 0) detailParts.push(`Perm +${enh.permanentBonus}`);
    if (enh.overlayTempBonus > 0) detailParts.push(`Overlay +${enh.overlayTempBonus}`);
    if (activeOverlay) detailParts.push(`Active (${activeOverlay.remainingTurns}t)`);

    const dto: SubTargetCandidateDTO = {
      ref: { kind: 'item', itemEntityId },
      label: name,
      categoryLabel: slot ? `${formatEquipmentSlotLabel(slot)} • Equipped` : 'Backpack',
      ...(detailParts.length > 0 ? { detail: detailParts.join(' • ') } : {}),
      isEquippedOrNatural: slot !== undefined
    };

    if (slot) {
      if (activeOverlay) buffedEquipped.push(dto);
      else unbuffedEquipped.push(dto);
    } else {
      if (activeOverlay) buffedCarried.push(dto);
      else unbuffedCarried.push(dto);
    }
  };

  if (filter !== 'natural_weapon') {
    for (const s of equip?.slots ?? []) {
      if (s.equippedItem !== null && s.suppressed !== true) {
        inspectItem(s.equippedItem, s);
      }
    }
    for (const itemId of inv?.items ?? []) {
      inspectItem(itemId);
    }
  }

  if (filter === 'natural_weapon' || filter === 'weapon_or_natural' || filter === 'any') {
    const limbs = collectActorNaturalLimbCandidates(state, targetEntityId);
    for (const limb of limbs) {
      const limbMagicTag = buildNaturalLimbMagicTag(limb.limbKey);
      const existingStatus = (statusComp?.activeEffects ?? []).find(
        (e) =>
          (options?.spellId === undefined || e.effectId === options.spellId) &&
          (e.grantedTags?.includes(limbMagicTag) || e.grantedTags?.includes(DND35E_NATURAL_LIMB_KEY.MagicAll))
      );
      const detailParts: string[] = [];
      if (options?.singleBonusPreview !== undefined && options.singleBonusPreview > 0) {
        detailParts.push(`Grants +${options.singleBonusPreview}`);
      }
      if (existingStatus) {
        detailParts.push(`Active (${existingStatus.duration}t)`);
      }
      const dto: SubTargetCandidateDTO = {
        ref: { kind: 'natural_limb', limbId: limb.limbId, limbIndex: limb.limbIndex },
        label: limb.label,
        categoryLabel: limb.categoryLabel,
        ...(detailParts.length > 0 ? { detail: detailParts.join(' • ') } : {}),
        isEquippedOrNatural: true
      };
      if (existingStatus) buffedEquipped.push(dto);
      else unbuffedEquipped.push(dto);
    }
  }

  const rawSingleCandidates = [...unbuffedEquipped, ...buffedEquipped, ...unbuffedCarried, ...buffedCarried];
  const entityCandidate: SubTargetCandidateDTO | undefined = options?.allowCreatureTarget
    ? {
        ref: { kind: 'entity', entityId: targetEntityId },
        label: resolveEntityDisplayName(state, targetEntityId, 'Creature'),
        categoryLabel: 'Creature',
        detail: 'Target the creature itself',
        isEquippedOrNatural: true
      }
    : undefined;
  const singleCandidates = entityCandidate ? [entityCandidate, ...rawSingleCandidates] : rawSingleCandidates;
  const allOpt = options?.allMatchingOption;
  if (!allOpt) {
    return singleCandidates;
  }

  const effectiveAllFilter = allOpt.filterOverride ?? filter;
  const allLabelBase = allOpt.label ?? formatFilterClassLabel(effectiveAllFilter);
  const allBonus = allOpt.fixedBonusMagnitude ?? options?.singleBonusPreview;
  const allLabel = allBonus !== undefined && allBonus > 0 ? `${allLabelBase} (+${allBonus})` : allLabelBase;
  const allDto: SubTargetCandidateDTO = {
    ref: { kind: 'all_matching', filterKey: effectiveAllFilter },
    label: allLabel,
    categoryLabel: 'All Matching',
    detail: `Applies to all ${rawSingleCandidates.length} matching target(s)`,
    isEquippedOrNatural: true
  };

  if (allOpt.exclusive === true) {
    return rawSingleCandidates.length > 0 ? [allDto] : [];
  }
  if (rawSingleCandidates.length > 1) {
    return [...singleCandidates, allDto];
  }
  return singleCandidates;
}

/**
 * RulesetContract `collectSubTargetCandidates` implementation for D&D 3.5e.
 * Inspects declarative `'item_overlay'` spell units without hardcoding any spell IDs (Rule 21).
 */
export function collectDnD35eSpellSubTargetCandidates(
  state: GameState,
  actorId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  context: TargetingContext
): {
  readonly requiresSubTarget: boolean;
  readonly targetEntityId?: EntityId | undefined;
  readonly promptTitle?: string | undefined;
  readonly candidates: ReadonlyArray<SubTargetCandidateDTO>;
} | null {
  if (context.verb !== 'cast_spell' || !context.spellId) return null;
  const sysContent = getDnD35SystemContent(state.campaign);
  const effectiveSpellId = context.convertedSpellId ?? context.spellId;
  const spell = sysContent?.spells?.[effectiveSpellId];
  if (!spell) return null;

  const slotMultiplyUnit = spell.effectUnits.find((u) => u.type === 'spell_slot_multiply');
  if (slotMultiplyUnit && slotMultiplyUnit.type === 'spell_slot_multiply') {
    const dndData = getDnD35EntityData(state, actorId);
    const candidates: SubTargetCandidateDTO[] = [];
    for (const [bookClassId, book] of Object.entries(dndData.spellbooksByClass ?? {})) {
      if (book.castingMode !== 'prepared') continue;
      for (const slot of book.preparedSlots ?? []) {
        if (slot.expended || !slot.preparedSpellId) continue;
        if (slot.spellLevel > slotMultiplyUnit.maxSpellLevel) continue;
        if (slot.preparedSpellId === effectiveSpellId && slot.slotId === context.slotId) continue;
        const targetSpellName =
          sysContent?.spells?.[slot.preparedSpellId]?.name ?? slot.preparedSpellId.replace(/_/g, ' ');
        const castsLabel = (slot.remainingCasts ?? 1) > 1 ? ` • ×${slot.remainingCasts} casts` : '';
        candidates.push({
          ref: {
            kind: 'spell_choice',
            classId: bookClassId,
            spellId: slot.preparedSpellId,
            slotId: slot.slotId,
            spellLevel: slot.spellLevel
          },
          label: targetSpellName,
          categoryLabel: `${bookClassId.toUpperCase()} Lv ${slot.spellLevel}`,
          detail: `Slot [${slot.slotId}] -> ×${slotMultiplyUnit.multiplier} casts${castsLabel}`,
          isEquippedOrNatural: true
        });
      }
    }
    return {
      requiresSubTarget: true,
      targetEntityId: actorId,
      promptTitle: `Select Prepared Spell (<= Lv ${slotMultiplyUnit.maxSpellLevel}) — ${spell.name}`,
      candidates
    };
  }

  const casterPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  const casterZ = casterPos?.z ?? 0;
  const targetZ = targetPos.z ?? casterZ;
  const dndData = getDnD35EntityData(state, actorId);
  const book = context.classId ? (dndData.spellbooksByClass ?? {})[context.classId] : undefined;
  const cl = book?.effectiveCasterLevel ?? 1;

  const breathUnit = spell.effectUnits.find((u) => u.type === 'grant_breath_weapon');
  if (breathUnit && breathUnit.type === 'grant_breath_weapon' && breathUnit.modes.length > 1) {
    const candidates: SubTargetCandidateDTO[] = breathUnit.modes.map((m) => ({
      ref: { kind: 'breath_mode', modeId: m.modeId },
      label: m.name,
      categoryLabel: m.damageTypes.length > 0 ? m.damageTypes.join('/') : (m.applyConditionId ?? 'condition'),
      detail: `${m.baseRangeFt}-ft ${m.shape} (${m.saveType.toUpperCase()} ${m.saveEffect})`,
      isEquippedOrNatural: true
    }));
    return {
      requiresSubTarget: true,
      targetEntityId: actorId,
      promptTitle: `Choose Breath Mode — ${spell.name}`,
      candidates
    };
  }

  const chosenResUnit = spell.effectUnits.find(
    (u) => u.type === 'stat_bundle' && u.chosenEnergyResistance !== undefined
  );
  if (chosenResUnit && chosenResUnit.type === 'stat_bundle' && chosenResUnit.chosenEnergyResistance) {
    const cfg = chosenResUnit.chosenEnergyResistance;
    if (cfg.allowedElements.length > 1) {
      let resistVal = 0;
      if (cfg.tiers && cfg.tiers.length > 0) {
        for (const t of cfg.tiers) {
          if (cl >= t.minCl && t.value > resistVal) resistVal = t.value;
        }
      } else if (cfg.scaling) {
        resistVal = Math.max(0, evaluateSpellScalingRule(cfg.scaling, cl));
      }
      const isAreaOrPersonal = spell.range === 'personal' || (spell.aoeShape !== 'single' && spell.aoeRadiusFt > 0);
      let energyTargetId: EntityId | undefined = isAreaOrPersonal ? actorId : undefined;
      if (energyTargetId === undefined) {
        const occupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetZ);
        energyTargetId = occupants.find((id) => {
          const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
          return f !== undefined && f.hp > 0;
        });
      }
      if (energyTargetId !== undefined) {
        const candidates: SubTargetCandidateDTO[] = cfg.allowedElements.map((el) => ({
          ref: { kind: 'energy_type', energyType: el },
          label: `${el.charAt(0).toUpperCase()}${el.slice(1)} Resistance`,
          categoryLabel: 'Energy',
          detail: `Resist ${resistVal} vs ${el}`,
          isEquippedOrNatural: true
        }));
        return {
          requiresSubTarget: true,
          targetEntityId: energyTargetId,
          promptTitle: `Choose Energy Type — ${spell.name}`,
          candidates
        };
      }
    }
  }

  const summonUnit = spell.effectUnits.find((u) => u.type === 'summon');
  if (summonUnit && summonUnit.type === 'summon') {
    const eligible = summonUnit.summonPool.filter((e) => cl >= e.minCasterLevel);
    const maxMinCl = eligible.reduce((m, e) => Math.max(m, e.minCasterLevel), 0);
    const topTier = eligible.filter((e) => e.minCasterLevel === maxMinCl);
    if (topTier.length > 1) {
      const candidates: SubTargetCandidateDTO[] = topTier
        .map((entry) => {
          const entryRaceId = entry.raceId;
          if (!entryRaceId) return null;
          const raceName = sysContent?.races?.[entryRaceId]?.name ?? entryRaceId.replace(/_/g, ' ');
          return {
            ref: { kind: 'spell_choice' as const, classId: 'summon', spellId: entryRaceId, spellLevel: spell.level },
            label: raceName,
            categoryLabel: 'Summon',
            detail: `Summon ${raceName}`,
            isEquippedOrNatural: true as const
          };
        })
        .filter((c): c is NonNullable<typeof c> => c !== null);
      return {
        requiresSubTarget: true,
        targetEntityId: actorId,
        promptTitle: `Choose Creature — ${spell.name}`,
        candidates
      };
    }
  }

  const overlayUnit = spell.effectUnits.find((u) => u.type === 'item_overlay');
  if (!overlayUnit || overlayUnit.type !== 'item_overlay') return null;

  let targetEntityId: EntityId | undefined;
  if (spell.range === 'personal') {
    targetEntityId = actorId;
  } else {
    const occupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetZ);
    targetEntityId = occupants.find((id) => {
      const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return f !== undefined && f.hp > 0;
    });
    if (targetEntityId === undefined) return null;

    if (casterPos) {
      const meta = summarizeMetamagic(context.metamagicFeatIds ?? [], sysContent ?? undefined);
      const maxRangeTiles = computeSpellRangeTiles(spell.range, cl, meta.rangeMultiplier, meta.flags.projectTouch);
      let minDistFt = measureFootprintToTileDistanceFt(
        casterPos.x,
        casterPos.y,
        Math.max(1, casterPos.footprintWidth ?? 1),
        Math.max(1, casterPos.footprintHeight ?? 1),
        targetPos.x,
        targetPos.y
      );
      if (casterZ !== targetZ) {
        minDistFt = Math.max(
          minDistFt,
          measureDnD35Distance3DFt(casterPos.x, casterPos.y, casterZ, targetPos.x, targetPos.y, targetZ)
        );
      }
      const distTiles = Math.round(minDistFt / FEET_PER_GRID_SQUARE);
      if (distTiles > maxRangeTiles) return null;
    }
  }

  const previewBonus = overlayUnit.enhancementScaling
    ? Math.min(5, Math.max(0, evaluateSpellScalingRule(overlayUnit.enhancementScaling, cl)))
    : undefined;

  const candidates = collectActorSubTargetCandidates(state, targetEntityId, overlayUnit.targetItemFilter, {
    spellId: spell.id,
    singleBonusPreview: previewBonus,
    ...(overlayUnit.allowCreatureTarget === true ? { allowCreatureTarget: true } : {}),
    ...(overlayUnit.allMatchingOption !== undefined ? { allMatchingOption: overlayUnit.allMatchingOption } : {})
  });
  const targetName = resolveEntityDisplayName(state, targetEntityId, 'Target');
  return {
    requiresSubTarget: true,
    targetEntityId,
    promptTitle: `Select Target — ${spell.name} (${targetName})`,
    candidates
  };
}

/**
 * Formats an explicit combat log message naming the spell, bonus, chosen item/limb, relation, and owner.
 * Example: `"Magic Vestment (+5) was cast on Full Plate worn by Triel."`
 */
export function formatSubTargetCastMessage(params: {
  readonly spellName: string;
  readonly bonusMagnitude?: number | undefined;
  readonly targetLabel: string;
  readonly relation: 'worn by' | 'wielded by' | 'carried by' | 'of';
  readonly ownerName: string;
}): string {
  const bonusNote =
    params.bonusMagnitude !== undefined && params.bonusMagnitude > 0 ? ` (+${params.bonusMagnitude})` : '';
  return `${params.spellName}${bonusNote} was cast on ${params.targetLabel} ${params.relation} ${params.ownerName}.`;
}

/** Resolves the human-readable ownership relation (`worn by` / `wielded by` / `carried by`) for an item on an actor. */
export function resolveItemOwnershipRelation(
  state: GameState,
  ownerId: EntityId,
  itemEntityId: EntityId,
  itemDef: DnD35ItemDefinition
): 'worn by' | 'wielded by' | 'carried by' {
  const equip = getComponent(state, ownerId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const isEquipped = equip?.slots.some((s) => s.equippedItem === itemEntityId && s.suppressed !== true) === true;
  if (!isEquipped) return 'carried by';
  return itemDef.category === 'weapon' || itemDef.weaponStats !== undefined ? 'wielded by' : 'worn by';
}

/** Resolves the best matching natural limb candidate for a `SubTargetRef` (`natural_limb`), falling back cleanly. */
export function findNaturalLimbCandidate(
  state: GameState,
  targetEntityId: EntityId,
  ref: Extract<SubTargetRef, { readonly kind: 'natural_limb' }>
): ResolvedNaturalLimbCandidate | undefined {
  const limbs = collectActorNaturalLimbCandidates(state, targetEntityId);
  const idx = ref.limbIndex ?? 0;
  return (
    limbs.find((l) => l.limbId === ref.limbId && l.limbIndex === idx) ?? limbs.find((l) => l.limbId === ref.limbId)
  );
}
