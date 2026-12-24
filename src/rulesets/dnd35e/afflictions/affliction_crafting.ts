/**
 * @file D&D 3.5e Venom Harvesting, `Craft (poisonmaking)` Refinement, `Brew Potion` Magic Poison Infusion,
 * and Workshop Recipe Completion Handlers (`M233`).
 */

import { addComponent, createEntity, getComponent, removeEntity } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addEntityCurrency } from '../../../systems/currency.system.ts';
import { executeDowntimeActivity } from '../../../systems/downtime_activity.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import type { CraftingBill } from '../../../types/colony.types.ts';
import {
  ComponentType,
  type CorpseHarvestYieldOverride,
  type InventoryComponent,
  type ItemComponent,
  type PrimitiveMetadataRecord,
  type TagsComponent,
  toItemInstanceId
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { CraftingRecipe } from '../../../types/campaign.types.ts';
import { computeActorSpellcastingPrereqMetrics } from '../builder/builder_prereq_helpers.ts';
import { DND35E_POISON_METADATA_KEY, type DnD35PoisonQualityToken } from '../constants/protocol_keys.constants.ts';
import { DND35E_CP_PER_GP } from '../currency.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { evaluateAndSpendDnD35eXp } from '../progression/xp_expenditure.ts';
import { evaluateActorSkillCheck } from '../skills/skill_verb_helpers.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35PoisonmakingProjectState, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35AfflictionDefinition } from './affliction_schemas.ts';
import { resolveAfflictionBehaviorProfile } from './affliction_profile.ts';
import {
  calculateMagicPoisonBrewPricing,
  formatPoisonQualitiesLabel,
  type MagicPoisonBrewPricing,
  resolveEffectivePoisonQualities
} from './affliction_qualities.ts';

/** Canonical yield tag for auto-extracted raw venom sacs on slain venomous corpses. */
export const VENOM_GLAND_YIELD_TAG = 'venom_gland';

/** Canonical campaign item ID for harvested raw venom glands. */
export const RAW_VENOM_GLAND_ITEM_ID = 'raw_venom_gland';

/** Canonical campaign item ID for refined poison vials. */
export const CRAFTED_POISON_VIAL_ITEM_ID = 'crafted_poison_vial';

/** Canonical workshop recipe ID handled by `onDnD35eWorkshopRecipeCompleted`. */
export const REFINE_POISON_RECIPE_ID = 'refine_poison_vial';

/** Default market value (gp) when a poison JSON definition omits `marketPriceGp`. */
const DEFAULT_POISON_MARKET_PRICE_GP = 100;

/** Default Craft (poisonmaking) DC offset above save DC when `craftDc` is omitted. */
const DEFAULT_CRAFT_DC_OVER_SAVE_DC = 5;

/** Raw material cost divisor with a matching harvested raw venom gland (`1/6` market price). */
const RAW_GLAND_COST_DIVISOR = 6;

/** Standard raw material cost divisor without a gland (`1/3` market price). */
const STANDARD_RAW_COST_DIVISOR = 3;

/** Margin below Craft DC triggering ruin of half the raw materials (`Complete Adventurer p. 97`). */
const CRAFT_RUIN_FAIL_MARGIN = 5;

/** Penalty applied when substituting `Craft (alchemy)` for `Craft (poisonmaking)`. */
const CRAFT_ALCHEMY_SUBSTITUTION_PENALTY = -4;

/** Number of days representing one crafting week. */
const DAYS_PER_CRAFT_WEEK = 7;

/** Default weapon-coating charge duration in turns for crafted poison vials. */
const DEFAULT_COATING_DURATION_TURNS = 10;

/** Resolves the `Craft (poisonmaking)` DC for a poison definition. */
export function resolvePoisonCraftDc(poisonDef: DnD35AfflictionDefinition): number {
  return poisonDef.craftDc ?? poisonDef.defaultDc + DEFAULT_CRAFT_DC_OVER_SAVE_DC;
}

/** Resolves the baseline market price in gp for a poison definition. */
export function resolvePoisonMarketPriceGp(poisonDef: DnD35AfflictionDefinition): number {
  return poisonDef.marketPriceGp !== undefined && poisonDef.marketPriceGp > 0
    ? Math.floor(poisonDef.marketPriceGp)
    : DEFAULT_POISON_MARKET_PRICE_GP;
}

/**
 * Resolves an actor's highest legal spellcasting Caster Level across all casting classes
 * (full casters, half-casters, and prestige classes) via the canonical prerequisite metrics SPOC.
 */
export function resolveActorMaxSpellcastingCasterLevel(state: Readonly<GameState>, actorId: EntityId): number {
  const sys = getDnD35SystemContent(state.campaign);
  if (!sys) return 0;
  const dndData = getDnD35EntityData(state, actorId);
  return computeActorSpellcastingPrereqMetrics(
    dndData.tracks,
    sys.classes,
    dndData.levelHistory,
    dndData.spellbooksByClass,
    dndData.domains ?? [],
    undefined,
    sys
  ).casterLevel;
}

/**
 * Resolves the highest-value harvestable venom gland profile from a slain actor's natural weapon
 * riders so Tier 1 `corpse.system.ts` can auto-extract it on `harvest` without ruleset branching.
 */
export function resolveDnD35eCorpseHarvestProfiles(
  state: Readonly<GameState>,
  victimId: EntityId
): ReadonlyArray<CorpseHarvestYieldOverride> {
  const sys = getDnD35SystemContent(state.campaign);
  const poisons = sys?.poisons;
  if (!sys || !poisons) return [];

  const dndData = getDnD35EntityData(state, victimId);
  const raceDef = dndData.raceId !== undefined ? sys.races[dndData.raceId] : undefined;
  const naturalWeapons =
    dndData.naturalWeapons !== undefined && dndData.naturalWeapons.length > 0
      ? dndData.naturalWeapons
      : (raceDef?.naturalWeapons ?? []);

  let bestPoison: DnD35AfflictionDefinition | undefined;
  let bestPrice = -1;
  let bestDc = -1;

  for (const weapon of naturalWeapons) {
    for (const rider of weapon.riders ?? []) {
      const candidateId = rider.poisonId ?? rider.afflictionId;
      if (!candidateId) continue;
      const poisonDef = poisons[candidateId];
      if (!poisonDef || !resolveAfflictionBehaviorProfile(poisonDef).craftableAsToxin) continue;
      const price = resolvePoisonMarketPriceGp(poisonDef);
      if (price > bestPrice || (price === bestPrice && poisonDef.defaultDc > bestDc)) {
        bestPoison = poisonDef;
        bestPrice = price;
        bestDc = poisonDef.defaultDc;
      }
    }
  }

  if (!bestPoison) return [];

  const marketPriceGp = resolvePoisonMarketPriceGp(bestPoison);
  const rawGlandValueGp = Math.max(1, Math.floor(marketPriceGp / RAW_GLAND_COST_DIVISOR));
  const craftDc = resolvePoisonCraftDc(bestPoison);

  return [
    {
      yieldTag: VENOM_GLAND_YIELD_TAG,
      itemId: RAW_VENOM_GLAND_ITEM_ID,
      customName: `Raw ${bestPoison.name} Gland`,
      customDescription: `Harvested venom sac for ${bestPoison.name}. Sale value ${rawGlandValueGp} gp, or halves Craft (poisonmaking) raw materials to 1/6 market price.`,
      customBaseValue: rawGlandValueGp,
      customCurrencyUnit: 'gp',
      extraTags: [
        DND35E_POISON_METADATA_KEY.RawVenomReagent,
        `${DND35E_POISON_METADATA_KEY.PoisonSourceTagPrefix}${bestPoison.id}`
      ],
      harvestMetadata: {
        [DND35E_POISON_METADATA_KEY.Kind]: DND35E_POISON_METADATA_KEY.RawVenomReagent,
        [DND35E_POISON_METADATA_KEY.PoisonId]: bestPoison.id,
        [DND35E_POISON_METADATA_KEY.MarketPriceGp]: marketPriceGp,
        [DND35E_POISON_METADATA_KEY.CraftDc]: craftDc
      }
    }
  ];
}

/**
 * Finds the first inventory item entity supplying a raw venom gland matching `poisonId`.
 */
export function findMatchingRawVenomGland(
  state: Readonly<GameState>,
  actorId: EntityId,
  poisonId: string
): EntityId | undefined {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv) return undefined;

  const expectedTag = `${DND35E_POISON_METADATA_KEY.PoisonSourceTagPrefix}${poisonId}`;
  for (const itemEntityId of inv.items) {
    const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (
      itemComp?.customMetadata?.[DND35E_POISON_METADATA_KEY.Kind] === DND35E_POISON_METADATA_KEY.RawVenomReagent &&
      itemComp.customMetadata[DND35E_POISON_METADATA_KEY.PoisonId] === poisonId
    ) {
      return itemEntityId;
    }
    const tagsComp = getComponent(state, itemEntityId, ComponentType.Tags) as TagsComponent | undefined;
    if (tagsComp?.tags.includes(DND35E_POISON_METADATA_KEY.RawVenomReagent) && tagsComp.tags.includes(expectedTag)) {
      return itemEntityId;
    }
  }
  return undefined;
}

function buildCraftedPoisonItemFields(
  poisonDef: DnD35AfflictionDefinition,
  marketPriceGp: number,
  craftDc: number
): Partial<ItemComponent> {
  const defQualities = resolveEffectivePoisonQualities(poisonDef.qualities);
  return {
    customName: poisonDef.name,
    customDescription: poisonDef.description || `Refined ${poisonDef.name} poison vial (DC ${poisonDef.defaultDc}).`,
    customBaseValue: marketPriceGp,
    customCurrencyUnit: 'gp',
    customMetadata: {
      [DND35E_POISON_METADATA_KEY.Kind]: DND35E_POISON_METADATA_KEY.CraftedPoisonVial,
      [DND35E_POISON_METADATA_KEY.PoisonId]: poisonDef.id,
      [DND35E_POISON_METADATA_KEY.MarketPriceGp]: marketPriceGp,
      [DND35E_POISON_METADATA_KEY.CraftDc]: craftDc
    },
    coatingOverride: {
      statusId: 'poison',
      charges: 1,
      duration: DEFAULT_COATING_DURATION_TURNS,
      poisonId: poisonDef.id,
      dcOverride: poisonDef.defaultDc,
      ...(defQualities.length > 0 ? { qualities: defQualities } : {})
    }
  };
}

function removeInventoryItemEntity(state: GameState, actorId: EntityId, itemEntityId: EntityId): GameState {
  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  let nextState = state;
  if (inv) {
    nextState = addComponent(nextState, actorId, {
      ...inv,
      items: inv.items.filter((id) => id !== itemEntityId)
    });
  }
  return removeEntity(nextState, itemEntityId);
}

function resolvePoisonmakingSkillChoice(
  skillRanks: Readonly<Record<string, number>>,
  explicitAlchemyFallback?: boolean
): {
  readonly skillUsed: 'craft_poisonmaking' | 'craft_alchemy';
  readonly usedAlchemyFallback: boolean;
  readonly extraModifiers: ReadonlyArray<StatModifier>;
} {
  const poisonRanks = skillRanks['craft_poisonmaking'] ?? 0;
  const alchemyRanks = skillRanks['craft_alchemy'] ?? 0;
  const useAlchemyFallback = explicitAlchemyFallback === true || (poisonRanks <= 0 && alchemyRanks > 0);
  const skillUsed: 'craft_poisonmaking' | 'craft_alchemy' = useAlchemyFallback ? 'craft_alchemy' : 'craft_poisonmaking';
  const extraModifiers: StatModifier[] = useAlchemyFallback
    ? [
        {
          sourceId: 'craft_alchemy_poisonmaking_substitution',
          targetStat: 'craft_alchemy',
          value: CRAFT_ALCHEMY_SUBSTITUTION_PENALTY,
          bonusType: 'untyped',
          origin: 'mundane'
        }
      ]
    : [];
  return { skillUsed, usedAlchemyFallback: useAlchemyFallback, extraModifiers };
}

/** Result returned by {@link executeDnD35eCraftPoisonmakingWeek}. */
export interface CraftPoisonmakingWeekResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly completed: boolean;
  readonly ruinedMaterials: boolean;
  readonly usedRawVenomGland: boolean;
  readonly usedAlchemyFallback: boolean;
  readonly skillUsed: 'craft_poisonmaking' | 'craft_alchemy';
  readonly checkTotal: number;
  readonly dc: number;
  readonly progressAddedGp: number;
  readonly projectProgressGp: number;
  readonly targetMarketPriceGp: number;
  readonly replacementGoldNeededGp: number;
  readonly spawnedItemEntityId?: EntityId | undefined;
  readonly reason?: string | undefined;
}

/**
 * Executes one week of `Craft (poisonmaking)` work per Complete Adventurer pp. 97–98:
 * - Weekly progress = `check × DC` **gp/week** (not sp/week).
 * - Matching harvested raw venom gland cuts raw material gold outlay from `1/3` to `1/6` market price.
 * - Failing by `5+` ruins half of the raw materials (`pendingReplacementGoldGp`).
 * - Falls back to `Craft (alchemy)` at a `-4` penalty when `craft_poisonmaking` is untrained and the
 *   actor has ranks in `craft_alchemy` (or when explicitly requested).
 */
export function executeDnD35eCraftPoisonmakingWeek(
  state: GameState,
  actorId: EntityId,
  poisonId: string,
  options?: {
    readonly takeMode?: 'roll' | 'take10' | undefined;
    readonly forcedD20?: number | undefined;
    readonly advanceTime?: boolean | undefined;
    readonly useAlchemyFallback?: boolean | undefined;
  }
): CraftPoisonmakingWeekResult {
  const sys = getDnD35SystemContent(state.campaign);
  const poisonDef = sys?.poisons?.[poisonId];
  if (!sys || !poisonDef || !resolveAfflictionBehaviorProfile(poisonDef).craftableAsToxin) {
    return {
      state,
      success: false,
      completed: false,
      ruinedMaterials: false,
      usedRawVenomGland: false,
      usedAlchemyFallback: false,
      skillUsed: 'craft_poisonmaking',
      checkTotal: 0,
      dc: 0,
      progressAddedGp: 0,
      projectProgressGp: 0,
      targetMarketPriceGp: 0,
      replacementGoldNeededGp: 0,
      reason: `Unknown poison "${poisonId}".`
    };
  }

  const marketPriceGp = resolvePoisonMarketPriceGp(poisonDef);
  const craftDc = resolvePoisonCraftDc(poisonDef);
  const dndData = getDnD35EntityData(state, actorId);
  const existingProject = dndData.poisonmakingProjects?.[poisonId];

  let nextState = state;
  let project: DnD35PoisonmakingProjectState;

  if (!existingProject) {
    const glandId = findMatchingRawVenomGland(nextState, actorId, poisonId);
    const hasGland = glandId !== undefined;
    const rawCostGp = Math.max(
      1,
      Math.floor(marketPriceGp / (hasGland ? RAW_GLAND_COST_DIVISOR : STANDARD_RAW_COST_DIVISOR))
    );
    const debit = addEntityCurrency(nextState, actorId, -rawCostGp * DND35E_CP_PER_GP);
    if (!debit.success) {
      return {
        state,
        success: false,
        completed: false,
        ruinedMaterials: false,
        usedRawVenomGland: hasGland,
        usedAlchemyFallback: false,
        skillUsed: 'craft_poisonmaking',
        checkTotal: 0,
        dc: craftDc,
        progressAddedGp: 0,
        projectProgressGp: 0,
        targetMarketPriceGp: marketPriceGp,
        replacementGoldNeededGp: 0,
        reason: hasGland
          ? `Insufficient gold (${rawCostGp} gp required for 1/6 raw materials alongside the venom gland).`
          : `Insufficient gold (${rawCostGp} gp required for 1/3 raw materials, or supply a matching raw venom gland to halve cost).`
      };
    }
    nextState = debit.state;
    if (glandId !== undefined) {
      nextState = removeInventoryItemEntity(nextState, actorId, glandId);
    }
    project = {
      poisonId,
      targetMarketPriceGp: marketPriceGp,
      baseRawCostGp: rawCostGp,
      usedRawVenomGland: hasGland,
      progressGp: 0,
      pendingReplacementGoldGp: 0,
      weeksSpent: 0
    };
  } else {
    project = existingProject;
    if (project.pendingReplacementGoldGp > 0) {
      const repDebit = addEntityCurrency(nextState, actorId, -project.pendingReplacementGoldGp * DND35E_CP_PER_GP);
      if (!repDebit.success) {
        return {
          state,
          success: false,
          completed: false,
          ruinedMaterials: false,
          usedRawVenomGland: project.usedRawVenomGland,
          usedAlchemyFallback: false,
          skillUsed: 'craft_poisonmaking',
          checkTotal: 0,
          dc: craftDc,
          progressAddedGp: 0,
          projectProgressGp: project.progressGp,
          targetMarketPriceGp: project.targetMarketPriceGp,
          replacementGoldNeededGp: project.pendingReplacementGoldGp,
          reason: `Insufficient gold (${project.pendingReplacementGoldGp} gp required to replace ruined raw materials).`
        };
      }
      nextState = repDebit.state;
      project = { ...project, pendingReplacementGoldGp: 0 };
    }
  }

  const { skillUsed, usedAlchemyFallback, extraModifiers } = resolvePoisonmakingSkillChoice(
    dndData.skillRanks,
    options?.useAlchemyFallback
  );

  const checkEval = evaluateActorSkillCheck(
    nextState,
    actorId,
    skillUsed,
    craftDc,
    options?.takeMode ?? 'roll',
    ['craft_poisonmaking'],
    options?.forcedD20,
    extraModifiers
  );

  const checkTotal = checkEval.check.totalRoll;
  let progressAddedGp = 0;
  let ruinedMaterials = false;
  let nextPendingReplacementGp = 0;

  if (checkTotal >= craftDc) {
    progressAddedGp = checkTotal * craftDc;
  } else if (checkTotal <= craftDc - CRAFT_RUIN_FAIL_MARGIN) {
    ruinedMaterials = true;
    nextPendingReplacementGp = Math.ceil(project.baseRawCostGp / 2);
  }

  const nextProgressGp = project.progressGp + progressAddedGp;
  const completed = nextProgressGp >= project.targetMarketPriceGp;
  const nextWeeksSpent = project.weeksSpent + 1;

  if (options?.advanceTime !== false) {
    const weekTurns = DAYS_PER_CRAFT_WEEK * getTurnsPerDay(nextState);
    const dtRes = executeDowntimeActivity(nextState, {
      actorId,
      turnsElapsed: weekTurns
    });
    nextState = dtRes.state;
  }

  const curDnd = getDnD35EntityData(nextState, actorId);
  const nextProjects: Record<string, DnD35PoisonmakingProjectState> = {
    ...(curDnd.poisonmakingProjects ?? {})
  };

  let spawnedItemEntityId: EntityId | undefined;
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Crafter');

  if (completed) {
    delete nextProjects[poisonId];
    const [afterCreate, vialId] = createEntity(nextState);
    nextState = afterCreate;
    spawnedItemEntityId = vialId;

    const craftedFields = buildCraftedPoisonItemFields(poisonDef, marketPriceGp, craftDc);
    const itemComp: ItemComponent = {
      type: ComponentType.Item,
      itemId: CRAFTED_POISON_VIAL_ITEM_ID,
      instanceId: toItemInstanceId(`${CRAFTED_POISON_VIAL_ITEM_ID}_${vialId}`),
      charges: 1,
      ...craftedFields
    };
    nextState = addComponent(nextState, vialId, itemComp);
    nextState = addComponent(nextState, vialId, {
      type: ComponentType.Renderable,
      glyph: '!',
      fg: '#9b59b6',
      bg: 'transparent'
    });
    nextState = addComponent(nextState, vialId, {
      type: ComponentType.Tags,
      tags: ['poison', 'coating', DND35E_POISON_METADATA_KEY.CraftedPoisonVial]
    });

    const inv = getComponent(nextState, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
    nextState = addComponent(nextState, actorId, {
      ...(inv ?? { type: ComponentType.Inventory, items: [], baseCapacity: 50, currencyBalance: 0 }),
      items: [...(inv?.items ?? []), vialId]
    });

    nextState = addMessage(
      nextState,
      `${actorName} completes crafting ${poisonDef.name} (${checkTotal} vs DC ${craftDc}, ${progressAddedGp} gp progress).`,
      MessageLogCategory.System
    );
  } else {
    nextProjects[poisonId] = {
      ...project,
      progressGp: nextProgressGp,
      pendingReplacementGoldGp: nextPendingReplacementGp,
      weeksSpent: nextWeeksSpent
    };
    const msg = ruinedMaterials
      ? `${actorName} ruins half the raw materials for ${poisonDef.name} (${checkTotal} vs DC ${craftDc}; ${nextPendingReplacementGp} gp replacement required).`
      : progressAddedGp > 0
        ? `${actorName} advances ${poisonDef.name} (${nextProgressGp}/${project.targetMarketPriceGp} gp; check ${checkTotal} vs DC ${craftDc}).`
        : `${actorName} makes no progress on ${poisonDef.name} (${checkTotal} vs DC ${craftDc}).`;
    nextState = addMessage(nextState, msg, MessageLogCategory.System);
  }

  const { poisonmakingProjects: _prevProjects, ...restCurDnd } = curDnd;
  nextState = setDnD35EntityData(nextState, actorId, {
    ...restCurDnd,
    ...(Object.keys(nextProjects).length > 0 ? { poisonmakingProjects: nextProjects } : {})
  });

  return {
    state: nextState,
    success: true,
    completed,
    ruinedMaterials,
    usedRawVenomGland: project.usedRawVenomGland,
    usedAlchemyFallback,
    skillUsed,
    checkTotal,
    dc: craftDc,
    progressAddedGp,
    projectProgressGp: completed ? project.targetMarketPriceGp : nextProgressGp,
    targetMarketPriceGp: project.targetMarketPriceGp,
    replacementGoldNeededGp: nextPendingReplacementGp,
    ...(spawnedItemEntityId !== undefined ? { spawnedItemEntityId } : {})
  };
}

/** Result returned by {@link executeDnD35eBrewMagicPoison}. */
export interface BrewMagicPoisonResult {
  readonly state: GameState;
  readonly success: boolean;
  readonly pricing?: MagicPoisonBrewPricing | undefined;
  readonly qualities?: ReadonlyArray<DnD35PoisonQualityToken> | undefined;
  readonly itemEntityId?: EntityId | undefined;
  readonly reason?: string | undefined;
}

/**
 * Infuses an owned poison vial with one or more Dragon #322 magic poison qualities via `Brew Potion`:
 * `marketPriceGp = basePoisonCostGp × SL × CL`. Validates actual spellcasting Caster Level,
 * prevents double-compounding on re-infusion, and deducts incremental crafting gold, XP, and downtime days.
 */
export function executeDnD35eBrewMagicPoison(
  state: GameState,
  actorId: EntityId,
  poisonItemEntityId: EntityId,
  requestedQualities: ReadonlyArray<string>,
  options?: {
    readonly casterLevel?: number | undefined;
    readonly advanceTime?: boolean | undefined;
  }
): BrewMagicPoisonResult {
  const sys = getDnD35SystemContent(state.campaign);
  if (!sys) {
    return { state, success: false, reason: 'D&D 3.5e system content is not loaded.' };
  }

  const dndData = getDnD35EntityData(state, actorId);
  const hasBrewPotionFeat = (dndData.feats ?? []).some((rawFeatId) => {
    const baseId = parseParameterizedFeatId(rawFeatId).baseFeatId;
    const def = sys.feats[rawFeatId] ?? sys.feats[baseId];
    const prof = def?.itemCreationProfile ?? def?.effectBundle?.itemCreationProfile;
    return prof?.kind === 'potion';
  });
  if (!hasBrewPotionFeat) {
    return { state, success: false, reason: 'Requires Brew Potion (item creation feat with potion profile).' };
  }

  const inv = getComponent(state, actorId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (!inv || !inv.items.includes(poisonItemEntityId)) {
    return { state, success: false, reason: 'Selected poison vial must be in your inventory.' };
  }

  const itemComp = getComponent(state, poisonItemEntityId, ComponentType.Item) as ItemComponent | undefined;
  if (!itemComp) {
    return { state, success: false, reason: 'Selected item has no ItemComponent.' };
  }

  const mergedItems = getDnD35ItemsRegistry(state.campaign);
  const itemDef = mergedItems[itemComp.itemId];
  const metaPoisonId = itemComp.customMetadata?.[DND35E_POISON_METADATA_KEY.PoisonId];
  const poisonId =
    itemComp.coatingOverride?.poisonId ??
    (typeof metaPoisonId === 'string' ? metaPoisonId : undefined) ??
    itemDef?.coating?.poisonId;
  const poisonDef = poisonId ? sys.poisons?.[poisonId] : undefined;
  if (!poisonDef || !resolveAfflictionBehaviorProfile(poisonDef).craftableAsToxin) {
    return { state, success: false, reason: 'Selected item is not a valid poison vial.' };
  }

  const existingQualities = resolveEffectivePoisonQualities(poisonDef.qualities, itemComp.coatingOverride?.qualities);
  const effectiveQualities = resolveEffectivePoisonQualities(existingQualities, requestedQualities);
  if (effectiveQualities.length === 0) {
    return { state, success: false, reason: 'Select at least one magic poison quality to infuse.' };
  }

  const actorMaxCl = resolveActorMaxSpellcastingCasterLevel(state, actorId);
  if (actorMaxCl <= 0) {
    return { state, success: false, reason: 'Requires spellcasting Caster Level to infuse magic poisons.' };
  }

  const requestedCl = options?.casterLevel !== undefined ? Math.max(1, Math.floor(options.casterLevel)) : actorMaxCl;
  if (requestedCl > actorMaxCl) {
    return {
      state,
      success: false,
      reason: `Requested Caster Level ${requestedCl} exceeds actor's maximum Caster Level (${actorMaxCl}).`
    };
  }

  const basePoisonCostGp = resolvePoisonMarketPriceGp(poisonDef);
  const previousMarketValueGp =
    itemComp.customBaseValue !== undefined && itemComp.customBaseValue > 0
      ? Math.floor(itemComp.customBaseValue)
      : basePoisonCostGp;

  const previewPricing = calculateMagicPoisonBrewPricing(
    basePoisonCostGp,
    effectiveQualities,
    requestedCl,
    previousMarketValueGp
  );
  if (requestedCl < previewPricing.minCasterLevel) {
    return {
      state,
      success: false,
      pricing: previewPricing,
      reason: `Caster level ${requestedCl} is below minimum CL ${previewPricing.minCasterLevel} for selected qualities.`
    };
  }

  const addsNewQuality = effectiveQualities.some((q) => !existingQualities.includes(q));
  if (!addsNewQuality && previewPricing.marketPriceGp <= previousMarketValueGp) {
    return {
      state,
      success: false,
      pricing: previewPricing,
      reason: 'Selected vial already has those magic poison qualities at equal or higher value.'
    };
  }

  if (previewPricing.xpCost > 0) {
    const xpDry = evaluateAndSpendDnD35eXp(state, actorId, previewPricing.xpCost, `Brew ${poisonDef.name}`, {
      dryRun: true
    });
    if (!xpDry.ok) {
      return { state, success: false, pricing: previewPricing, reason: xpDry.reason };
    }
  }

  let nextState = state;
  if (previewPricing.craftGoldCostGp > 0) {
    const gpDebit = addEntityCurrency(nextState, actorId, -previewPricing.craftGoldCostGp * DND35E_CP_PER_GP);
    if (!gpDebit.success) {
      return {
        state,
        success: false,
        pricing: previewPricing,
        reason: `Insufficient gold (${previewPricing.craftGoldCostGp} gp required).`
      };
    }
    nextState = gpDebit.state;
  }

  if (previewPricing.xpCost > 0) {
    nextState = evaluateAndSpendDnD35eXp(nextState, actorId, previewPricing.xpCost, `Brew Magic ${poisonDef.name}`, {
      dryRun: false
    }).state;
  }

  const qualityLabel = formatPoisonQualitiesLabel(effectiveQualities);
  const newName = `${qualityLabel} ${poisonDef.name}`;
  const updatedItem: ItemComponent = {
    ...itemComp,
    customName: newName,
    customBaseValue: previewPricing.marketPriceGp,
    customCurrencyUnit: 'gp',
    casterLevel: previewPricing.casterLevel,
    coatingOverride: {
      ...(itemComp.coatingOverride ?? {}),
      statusId: itemComp.coatingOverride?.statusId ?? 'poison',
      charges: itemComp.coatingOverride?.charges ?? 1,
      duration: itemComp.coatingOverride?.duration ?? DEFAULT_COATING_DURATION_TURNS,
      poisonId: poisonDef.id,
      dcOverride: itemComp.coatingOverride?.dcOverride ?? poisonDef.defaultDc,
      qualities: effectiveQualities
    },
    customMetadata: {
      ...(itemComp.customMetadata ?? {}),
      [DND35E_POISON_METADATA_KEY.Kind]: DND35E_POISON_METADATA_KEY.BrewedMagicPoison,
      [DND35E_POISON_METADATA_KEY.PoisonId]: poisonDef.id,
      [DND35E_POISON_METADATA_KEY.MarketPriceGp]: previewPricing.marketPriceGp
    }
  };
  nextState = addComponent(nextState, poisonItemEntityId, updatedItem);

  if (options?.advanceTime !== false && previewPricing.craftingDays > 0) {
    const dtRes = executeDowntimeActivity(nextState, {
      actorId,
      turnsElapsed: previewPricing.craftingDays * getTurnsPerDay(nextState)
    });
    nextState = dtRes.state;
  }

  nextState = addMessage(
    nextState,
    `Infused ${newName} (${previewPricing.marketPriceGp} gp value; spent ${previewPricing.craftGoldCostGp} gp, ${previewPricing.xpCost} XP, ${previewPricing.craftingDays}d).`,
    MessageLogCategory.System
  );

  return {
    state: nextState,
    success: true,
    pricing: previewPricing,
    qualities: effectiveQualities,
    itemEntityId: poisonItemEntityId
  };
}

/**
 * Workshop completion hook invoked by Tier 1 `workshop.system.ts` when a bill completes.
 * Enforces `Craft (poisonmaking)` (or `Craft (alchemy)` `-4` fallback) check, raw-material gold cost
 * (`1/6` market price with matching consumed raw venom gland, else `1/3`), and fail-by-`5+` ruin before
 * stamping parameterized poison vials created via the `refine_poison_vial` recipe.
 */
export function onDnD35eWorkshopRecipeCompleted(
  state: GameState,
  params: {
    readonly workshopId: EntityId;
    readonly workerId: EntityId;
    readonly bill: CraftingBill;
    readonly recipe: CraftingRecipe;
    readonly spawnedItemIds: ReadonlyArray<EntityId>;
    readonly consumedIngredientMetadata: ReadonlyArray<PrimitiveMetadataRecord>;
  }
): {
  readonly state: GameState;
  readonly handled?: boolean | undefined;
  readonly messages?: ReadonlyArray<string> | undefined;
} {
  const ctxPoisonId = params.bill.recipeContext?.[DND35E_POISON_METADATA_KEY.PoisonId];
  const metaPoisonId = params.consumedIngredientMetadata.find(
    (m) => typeof m[DND35E_POISON_METADATA_KEY.PoisonId] === 'string'
  )?.[DND35E_POISON_METADATA_KEY.PoisonId];
  const targetPoisonId =
    typeof ctxPoisonId === 'string' ? ctxPoisonId : typeof metaPoisonId === 'string' ? metaPoisonId : undefined;

  if (params.recipe.id !== REFINE_POISON_RECIPE_ID && targetPoisonId === undefined) {
    return { state, handled: false };
  }

  const sys = getDnD35SystemContent(state.campaign);
  const poisonDef = targetPoisonId ? sys?.poisons?.[targetPoisonId] : undefined;
  if (!poisonDef || !resolveAfflictionBehaviorProfile(poisonDef).craftableAsToxin) {
    return { state, handled: false };
  }

  const removeSpawnedPlaceholders = (s: GameState): GameState => {
    let cur = s;
    for (const spawnedId of params.spawnedItemIds) {
      cur = removeEntity(cur, spawnedId);
    }
    return cur;
  };

  const marketPriceGp = resolvePoisonMarketPriceGp(poisonDef);
  const craftDc = resolvePoisonCraftDc(poisonDef);
  const hasMatchingGland = params.consumedIngredientMetadata.some(
    (m) =>
      m[DND35E_POISON_METADATA_KEY.Kind] === DND35E_POISON_METADATA_KEY.RawVenomReagent &&
      m[DND35E_POISON_METADATA_KEY.PoisonId] === poisonDef.id
  );
  const rawCostGp = Math.max(
    1,
    Math.floor(marketPriceGp / (hasMatchingGland ? RAW_GLAND_COST_DIVISOR : STANDARD_RAW_COST_DIVISOR))
  );

  let nextState = state;
  const debit = addEntityCurrency(nextState, params.workerId, -rawCostGp * DND35E_CP_PER_GP);
  if (!debit.success) {
    nextState = removeSpawnedPlaceholders(nextState);
    return {
      state: nextState,
      handled: true,
      messages: [`Workshop failed to refine ${poisonDef.name}: worker lacks ${rawCostGp} gp for raw reagents.`]
    };
  }
  nextState = debit.state;

  const workerDnd = getDnD35EntityData(nextState, params.workerId);
  const { skillUsed, extraModifiers } = resolvePoisonmakingSkillChoice(workerDnd.skillRanks);
  const forcedRollRaw = params.bill.recipeContext?.['forcedD20'];
  const forcedD20 = typeof forcedRollRaw === 'number' ? forcedRollRaw : undefined;
  const checkEval = evaluateActorSkillCheck(
    nextState,
    params.workerId,
    skillUsed,
    craftDc,
    'roll',
    ['craft_poisonmaking'],
    forcedD20,
    extraModifiers
  );
  const checkTotal = checkEval.check.totalRoll;

  if (checkTotal < craftDc) {
    nextState = removeSpawnedPlaceholders(nextState);
    const ruined = checkTotal <= craftDc - CRAFT_RUIN_FAIL_MARGIN;
    return {
      state: nextState,
      handled: true,
      messages: [
        ruined
          ? `Workshop ruined raw reagents refining ${poisonDef.name} (${checkTotal} vs DC ${craftDc}; lost ${rawCostGp} gp).`
          : `Workshop failed to refine ${poisonDef.name} (${checkTotal} vs DC ${craftDc}).`
      ]
    };
  }

  const craftedFields = buildCraftedPoisonItemFields(poisonDef, marketPriceGp, craftDc);
  for (const spawnedId of params.spawnedItemIds) {
    const existing = getComponent(nextState, spawnedId, ComponentType.Item) as ItemComponent | undefined;
    if (!existing) continue;
    nextState = addComponent(nextState, spawnedId, {
      ...existing,
      charges: 1,
      ...craftedFields
    });
    nextState = addComponent(nextState, spawnedId, {
      type: ComponentType.Tags,
      tags: ['poison', 'coating', DND35E_POISON_METADATA_KEY.CraftedPoisonVial]
    });
  }

  return {
    state: nextState,
    handled: true,
    messages: [
      `Workshop refined ${poisonDef.name} (${checkTotal} vs DC ${craftDc}, spent ${rawCostGp} gp; ${marketPriceGp} gp value).`
    ]
  };
}
