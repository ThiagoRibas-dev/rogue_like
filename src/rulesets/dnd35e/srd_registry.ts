import { addComponent, getComponent, isPlayerEntity } from '../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type IdentityComponent,
  type ItemComponent,
  type RulesetDataComponent,
  type TemplateComponent
} from '../../types/components.types.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { buildAbilityScoresRecord, getDnD35Archetype, hydrateArchetypeData } from './archetype_resolver.ts';
import { resolveEffectiveItemDefinition, resolveEffectiveItemEnhancementBonus } from './equipment/item_inheritance.ts';
import {
  DEFAULT_DND35E_RULESET_OPTIONS,
  type DnD35RulesetOptions,
  DnD35RulesetOptionsSchema
} from './types/system/base_system.types.ts';
import type { DnD35DamageType, DnD35EntityData } from './types/dnd35e.types.ts';
import type {
  DnD35CreatureTypeEngine,
  DnD35ItemDefinition,
  DnD35RaceDefinition,
  DnD35SubtypeDefinition,
  DnD35Template
} from './types/dnd35e_system.types.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

// Re-export extracted single-concern modules for backward compatibility (Rule 15)
export {
  type EvaluatedEffectBundleResult,
  isActivationConditionMet,
  evaluateEffectBundle,
  parseParameterizedFeatId,
  resolveFeatEffectBundle
} from './effect_bundle.ts';

export {
  CONSTRUCT_BONUS_HP_BY_SIZE,
  type SituationalTagContext,
  HEAVY_ARMOR_BONUS_THRESHOLD,
  MEDIUM_ARMOR_BONUS_THRESHOLD,
  DEFAULT_ACROBATIC_SKILL_THRESHOLD_RANKS,
  buildCreatureTypeAndSubtypeModifiers,
  projectDnD35ActorSemanticTags,
  resolveEntitySituationalTagContext
} from './semantic_tags.ts';

export {
  buildAbilityScoresRecord,
  hydrateRaceAsArchetype,
  hydrateArchetypeData,
  DEFAULT_PLAYER_ARCHETYPE,
  DEFAULT_CREATURE_ARCHETYPE,
  getDnD35Archetype
} from './archetype_resolver.ts';

/**
 * Resolves the canonical Tier 2 D&D 3.5e item definition (preserving `socketDescriptor`,
 * `relicGate`, `conditionalPoolBonuses`, `metamagicRodDescriptor`, etc. stripped from Tier 1 `campaign.items`).
 *
 * @param campaign Active CampaignData.
 * @param itemId Item definition ID.
 * @returns Resolved `DnD35ItemDefinition`, or `undefined` if not present.
 */
export function getDnD35ItemDefinition(campaign: CampaignData, itemId: string): DnD35ItemDefinition | undefined {
  const sysItem = getDnD35SystemContent(campaign)?.items?.[itemId];
  const campItem = campaign.items[itemId] as Partial<DnD35ItemDefinition> | undefined;
  if (sysItem && campItem) {
    return { ...sysItem, ...campItem } as DnD35ItemDefinition;
  }
  return sysItem ?? (campItem as DnD35ItemDefinition | undefined);
}

interface CachedItemsRegistryEntry {
  readonly campaignItemsRef: unknown;
  readonly campaignItemsKeyCount: number;
  readonly sysItemsRef: unknown;
  readonly sysItemsKeyCount: number;
  readonly merged: Record<string, DnD35ItemDefinition>;
}

const dnd35ItemsRegistryCache = new WeakMap<CampaignData, CachedItemsRegistryEntry>();

/**
 * Returns the merged Tier 2 + campaign item definition map (campaign overrides winning for shared fields while
 * preserving Tier 2 D&D 3.5e metadata stripped from Tier 1 `campaign.items`).
 * Memoized per `CampaignData` reference and auto-invalidated if either `campaign.items` or `sysContent.items` changes.
 *
 * @param campaign Active CampaignData.
 * @returns Combined item registry record.
 */
export function getDnD35ItemsRegistry(campaign: CampaignData): Record<string, DnD35ItemDefinition> {
  const sysItems = getDnD35SystemContent(campaign)?.items;
  const campaignItemsKeyCount = Object.keys(campaign.items).length;
  const sysItemsKeyCount = sysItems ? Object.keys(sysItems).length : 0;
  const cached = dnd35ItemsRegistryCache.get(campaign);
  if (
    cached !== undefined &&
    cached.campaignItemsRef === campaign.items &&
    cached.campaignItemsKeyCount === campaignItemsKeyCount &&
    cached.sysItemsRef === sysItems &&
    cached.sysItemsKeyCount === sysItemsKeyCount
  ) {
    return cached.merged;
  }

  const merged: Record<string, DnD35ItemDefinition> = { ...(sysItems ?? {}) };
  for (const [id, campDef] of Object.entries(campaign.items)) {
    const sysDef = merged[id];
    const campPartial = campDef as unknown as Partial<DnD35ItemDefinition>;
    merged[id] = sysDef ? ({ ...sysDef, ...campPartial } as DnD35ItemDefinition) : (campPartial as DnD35ItemDefinition);
  }
  dnd35ItemsRegistryCache.set(campaign, {
    campaignItemsRef: campaign.items,
    campaignItemsKeyCount,
    sysItemsRef: sysItems,
    sysItemsKeyCount,
    merged
  });
  return merged;
}

/**
 * Retrieves or deterministically hydrates `DnD35EntityData` for an entity.
 *
 * @param state The current GameState.
 * @param entityId The target entity ID.
 * @returns Resolved `DnD35EntityData`.
 */
export function getDnD35EntityData(state: GameState, entityId: EntityId): DnD35EntityData {
  const rulesetComp = getComponent(state, entityId, ComponentType.RulesetData) as RulesetDataComponent | undefined;
  if (rulesetComp && rulesetComp.rulesetId === 'dnd35e' && rulesetComp.payload['archetypeId'] !== undefined) {
    return rulesetComp.payload as unknown as DnD35EntityData;
  }

  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const isPlayer = isPlayerEntity(state, entityId);

  const templateComp = getComponent(state, entityId, ComponentType.Template) as TemplateComponent | undefined;
  const entityTemplate = templateComp ? state.campaign.entities[templateComp.templateId] : undefined;
  const explicitArchetypeKey = entityTemplate?.archetypeId ?? (isPlayer ? 'player' : entityTemplate?.id);

  if (explicitArchetypeKey) {
    const resolvedArchetype = getDnD35Archetype(state.campaign.systemContent, explicitArchetypeKey);
    if (resolvedArchetype !== undefined) {
      const baseData = hydrateArchetypeData(
        resolvedArchetype,
        isPlayer ? Math.max(1, fighter?.level ?? 1) : undefined,
        state.campaign.systemContent
      );
      if (entityTemplate?.rulesetData) {
        return {
          ...baseData,
          ...(entityTemplate.rulesetData as Partial<DnD35EntityData>)
        };
      }
      return baseData;
    }
  }

  const identity = getComponent(state, entityId, ComponentType.Identity) as IdentityComponent | undefined;
  const lowerName = identity?.name.toLowerCase() ?? '';
  if (lowerName.length > 0) {
    const normalizedName = lowerName.replace(/[^a-z0-9]+/g, ' ').trim();
    const systemRaces =
      (state.campaign.systemContent?.['races'] as Record<string, DnD35RaceDefinition> | undefined) ?? {};
    const sortedRaces = Object.entries(systemRaces).sort(([a], [b]) => b.length - a.length);
    for (const [raceKey, raceDef] of sortedRaces) {
      const normalizedKey = raceKey
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
      if (normalizedKey.length === 0) continue;
      if (
        normalizedName === normalizedKey ||
        normalizedName.startsWith(`${normalizedKey} `) ||
        normalizedName.endsWith(` ${normalizedKey}`) ||
        normalizedName.includes(` ${normalizedKey} `)
      ) {
        return hydrateArchetypeData(raceDef, undefined, state.campaign.systemContent);
      }
    }
  }

  const hd = Math.max(1, fighter?.level ?? 1);
  const strScore = 10 + Math.max(0, (fighter?.attack ?? 2) * 2);
  const natArmor = Math.max(0, fighter?.defense ?? 1);

  return {
    archetypeId: 'creature',
    sizeCategory: 'medium',
    abilityScores: buildAbilityScoresRecord({
      str: strScore,
      dex: 12,
      con: 12,
      int: 8,
      wis: 10,
      cha: 8
    }),
    tracks: [
      {
        trackId: 'creature',
        levels: hd,
        hitDieSides: 8,
        babCurve: 'three_quarters',
        fortCurve: 'good',
        refCurve: 'poor',
        willCurve: 'poor',
        skillPointsPerLevel: 2,
        trackCategory: 'racial_hd'
      }
    ],
    weaponDice: '1d6',
    weaponDamageType: 'slashing',
    weaponCritThreatMin: 20,
    weaponCritMultiplier: 2,
    weaponBypassTags: ['slashing'],
    armorBonus: 0,
    shieldBonus: 0,
    naturalArmorBonus: natArmor,
    energyResistance: {},
    immunities: [],
    vulnerabilities: [],
    nonlethalDamage: 0,
    tempHp: 0,
    isStable: true,
    conditions: [],
    feats: [],
    skillRanks: {}
  };
}

/**
 * Persists `DnD35EntityData` into the entity's `ComponentType.RulesetData` slice.
 */
export function setDnD35EntityData(state: GameState, entityId: EntityId, data: DnD35EntityData): GameState {
  return addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: data as unknown as Readonly<Record<string, unknown>>
  });
}

/**
 * Collects equipment modifiers from an entity's equipped items, resolving base item inheritance
 * and taking the primary/highest weapon attack bonus rather than summing across multiple weapons.
 */
export function getEquippedItemBonuses(
  state: GameState,
  entityId: EntityId
): { readonly equipAttackBonus: number; readonly equipArmorBonus: number; readonly equipDamageBonus: number } {
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!equipment) {
    return { equipAttackBonus: 0, equipArmorBonus: 0, equipDamageBonus: 0 };
  }

  const mergedItems = getDnD35ItemsRegistry(state.campaign);
  let equipAttackBonus = 0;
  let equipArmorBonus = 0;
  let equipDamageBonus = 0;
  let hasMainHandWeapon = false;
  for (const slot of equipment.slots) {
    if (slot.equippedItem === null || slot.suppressed === true) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const rawItemDef = itemComp ? mergedItems[itemComp.itemId] : undefined;
    if (!rawItemDef) continue;
    const itemDef = resolveEffectiveItemDefinition(rawItemDef, mergedItems, itemComp);
    if (itemDef.category === 'weapon') {
      const enhBonus = resolveEffectiveItemEnhancementBonus(itemDef, itemComp).effectiveBonus;
      const mwBonus = itemDef.magicalProperties?.isMasterwork === true && enhBonus === 0 ? 1 : 0;
      const wpnAtk = Math.max(itemDef.equippable?.attackBonus ?? 0, enhBonus, mwBonus);
      const isMainHand = slot.slotType === 'main_hand' || slot.id.startsWith('main_hand');
      if (isMainHand) {
        hasMainHandWeapon = true;
        equipAttackBonus = wpnAtk;
        equipDamageBonus = enhBonus;
      } else if (!hasMainHandWeapon) {
        equipAttackBonus = Math.max(equipAttackBonus, wpnAtk);
        equipDamageBonus = Math.max(equipDamageBonus, enhBonus);
      }
    } else if (itemDef.equippable && !itemDef.armorStats) {
      equipAttackBonus += itemDef.equippable.attackBonus ?? 0;
      equipArmorBonus += itemDef.equippable.defenseBonus ?? 0;
    }
  }
  return { equipAttackBonus, equipArmorBonus, equipDamageBonus };
}

/**
 * Extracts the primary `DnD35DamageType` from a `DamageInstance`'s tags.
 */
export function resolveDamageTypeFromTags(tags: ReadonlyArray<string>): DnD35DamageType {
  const knownTypes: ReadonlyArray<DnD35DamageType> = [
    'bludgeoning',
    'piercing',
    'slashing',
    'acid',
    'cold',
    'electricity',
    'fire',
    'sonic',
    'force',
    'positive',
    'negative'
  ];
  for (const t of knownTypes) {
    if (tags.includes(t)) return t;
  }
  return tags.includes('physical') ? 'slashing' : 'untyped';
}

/**
 * Resolves an SRD race definition from campaign system content.
 */
export function getDnD35Race(
  systemContent: Record<string, unknown> | undefined,
  raceId: string
): DnD35RaceDefinition | undefined {
  const races = systemContent?.['races'] as Record<string, DnD35RaceDefinition> | undefined;
  return races?.[raceId];
}

/**
 * Resolves an SRD creature template from campaign system content.
 */
export function getDnD35Template(
  systemContent: Record<string, unknown> | undefined,
  templateId: string
): DnD35Template | undefined {
  const templates = systemContent?.['templates'] as Record<string, DnD35Template> | undefined;
  return templates?.[templateId];
}

/**
 * Resolves an SRD creature type engine definition from campaign system content.
 */
export function getDnD35CreatureTypeEngine(
  systemContent: Record<string, unknown> | undefined,
  typeId: string
): DnD35CreatureTypeEngine | undefined {
  const types = systemContent?.['creatureTypes'] as Record<string, DnD35CreatureTypeEngine> | undefined;
  return types?.[typeId];
}

/**
 * Resolves an SRD creature subtype definition from campaign system content.
 */
export function getDnD35Subtype(
  systemContent: Record<string, unknown> | undefined,
  subtypeId: string
): DnD35SubtypeDefinition | undefined {
  const subtypes = systemContent?.['subtypes'] as Record<string, DnD35SubtypeDefinition> | undefined;
  return subtypes?.[subtypeId];
}

const rulesetOptionsCache = new WeakMap<object, DnD35RulesetOptions>();

/**
 * Resolves and memoizes campaign-level `DnD35RulesetOptions` from `campaign.rules.rulesetOptions`,
 * falling back to `DEFAULT_DND35E_RULESET_OPTIONS` when absent or partially specified.
 *
 * @param campaign Optional CampaignData document.
 * @returns Validated `DnD35RulesetOptions`.
 */
export function resolveDnD35eRulesetOptions(campaign?: CampaignData): DnD35RulesetOptions {
  const raw = campaign?.rules?.rulesetOptions;
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_DND35E_RULESET_OPTIONS;
  }
  const cached = rulesetOptionsCache.get(raw);
  if (cached !== undefined) {
    return cached;
  }
  const res = DnD35RulesetOptionsSchema.safeParse(raw);
  const resolved = res.success ? res.data : DEFAULT_DND35E_RULESET_OPTIONS;
  rulesetOptionsCache.set(raw, resolved);
  return resolved;
}
