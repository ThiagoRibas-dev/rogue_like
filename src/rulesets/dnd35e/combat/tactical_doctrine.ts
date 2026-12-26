import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { dndFloor } from '../math/multipliers.ts';
import type { CreatureSizeCategory } from '../types/dnd35e.types.ts';
import {
  type DnD35FeatDefinition,
  type DnD35ItemDefinition,
  type DnD35ModifierTagCondition,
  getLastLoadedDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { DnD35TacticalOption } from '../types/system/effect_system.types.ts';
import type { AttackRollParams } from './attack_roll.ts';
import { resolveDialPenaltyRedirect } from './tactical_options.ts';

/** Minimum whole ranks in Tumble required for enhanced defensive fighting (+3 / +6 Dodge AC). */
const TUMBLE_SYNERGY_MIN_RANKS = 5;

const FIXED_CAP_FIVE = 5;

/** Attack roll penalty incurred when executing Monk's Decisive Strike stance (`2`, PHB II p. 51). */
export const DECISIVE_STRIKE_ATTACK_PENALTY = 2;

/**
 * Cross-feat adjustment modifier applied to an active Tactical Dial (e.g., *Quickstaff* granting `+2`
 * extra dodge AC when Combat Expertise uses 2+ points while wielding a quarterstaff).
 */
export interface TacticalDialAdjustment {
  readonly id: string;
  readonly minDialPoints: number;
  readonly activationCondition?: DnD35ModifierTagCondition | undefined;
  readonly extraAcDelta: number;
  readonly extraDamageDelta: number;
  readonly extraAttackDelta: number;
  readonly maxCapBonus: number;
}

/**
 * Declarative descriptor for a variable doctrine dial (e.g., Power Attack, Combat Expertise).
 */
export interface TacticalDialDescriptor {
  readonly abilityId: string;
  readonly name?: string | undefined;
  readonly min: number;
  readonly maxCapRule: 'bab' | 'fixed_5' | 'class_level';
  readonly attackDeltaPerPoint: number;
  readonly damageDeltaPerPoint: number;
  readonly acDeltaPerPoint: number;
  readonly twoHandedMultiplier?: number | undefined;
  readonly legacyPropertyKey?: 'powerAttackAmount' | 'combatExpertiseAmount' | undefined;
  readonly adjustments?: ReadonlyArray<TacticalDialAdjustment> | undefined;
  readonly tempHpPerPoint?: number | undefined;
  readonly tempHpDurationRounds?: number | undefined;
  readonly tempHpStatusId?: string | undefined;
  readonly requiredStrikeTagsAny?: ReadonlyArray<string> | undefined;
}

function collectRegistryVariableDials(
  featRegistry?: Readonly<Record<string, DnD35FeatDefinition>>,
  suppressedBundleIds: ReadonlyArray<string> = [],
  selfTags?: ReadonlyArray<string>
): ReadonlyArray<TacticalDialDescriptor> {
  const effectiveRegistry = featRegistry ?? getLastLoadedDnD35SystemContent()?.feats;
  if (!effectiveRegistry) return [];
  return extractActorTacticalDials(Object.keys(effectiveRegistry), effectiveRegistry, suppressedBundleIds, selfTags);
}

/**
 * Resolves the effective dial cap and any triggered flat bonuses from cross-feat `adjustments`
 * (such as *Quickstaff* adding +2 dodge AC when Combat Expertise >= 2 and `wielding:quarterstaff` is active).
 */
export function resolveEffectiveTacticalDialEvaluation(
  dial: TacticalDialDescriptor,
  dialValue: number,
  bab: number,
  selfTags?: ReadonlyArray<string>
): {
  readonly maxCap: number;
  readonly clampedValue: number;
  readonly extraAcDelta: number;
  readonly extraDamageDelta: number;
  readonly extraAttackDelta: number;
} {
  let baseCap = dial.maxCapRule === 'fixed_5' ? Math.min(FIXED_CAP_FIVE, bab) : bab;
  const activeAdjustments = (dial.adjustments ?? []).filter((adj) =>
    adj.activationCondition === undefined
      ? true
      : selfTags !== undefined && matchesEntityTagCondition(adj.activationCondition, undefined, undefined, selfTags)
  );
  for (const adj of activeAdjustments) {
    baseCap += adj.maxCapBonus;
  }
  const clampedValue = dialValue > 0 ? Math.max(dial.min, Math.min(dialValue, baseCap)) : 0;
  let extraAcDelta = 0;
  let extraDamageDelta = 0;
  let extraAttackDelta = 0;
  if (clampedValue > 0) {
    for (const adj of activeAdjustments) {
      if (clampedValue >= adj.minDialPoints) {
        extraAcDelta += adj.extraAcDelta;
        extraDamageDelta += adj.extraDamageDelta;
        extraAttackDelta += adj.extraAttackDelta;
      }
    }
  }
  return { maxCap: baseCap, clampedValue, extraAcDelta, extraDamageDelta, extraAttackDelta };
}

/**
 * Extracts active `TacticalDialDescriptor` entries declaratively from an actor's owned feats
 * (`featDef.activatedAbilities[].variableDial` or `featDef.effectBundle.activatedAbilities[].variableDial`),
 * attaching cross-feat `variableDialAdjustments` filtered against `selfTags` when provided.
 */
export function extractActorTacticalDials(
  featIds: ReadonlyArray<string>,
  featRegistry: Readonly<Record<string, DnD35FeatDefinition>> | undefined,
  suppressedBundleIds: ReadonlyArray<string> = [],
  selfTags?: ReadonlyArray<string>
): ReadonlyArray<TacticalDialDescriptor> {
  const effectiveRegistry = featRegistry ?? getLastLoadedDnD35SystemContent()?.feats;
  if (!effectiveRegistry) {
    return [];
  }

  const adjustmentsByTargetAbility = new Map<string, TacticalDialAdjustment[]>();
  for (const rawFeatId of featIds) {
    const baseFeatId = rawFeatId.includes(':') ? rawFeatId.split(':')[0]! : rawFeatId;
    const featDef = effectiveRegistry[rawFeatId] ?? effectiveRegistry[baseFeatId];
    if (!featDef) continue;
    if (
      suppressedBundleIds.includes(rawFeatId) ||
      suppressedBundleIds.includes(featDef.id) ||
      (featDef.invariantProfile && suppressedBundleIds.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }
    for (const adj of featDef.variableDialAdjustments ?? []) {
      if (
        selfTags !== undefined &&
        adj.activationCondition !== undefined &&
        !matchesEntityTagCondition(adj.activationCondition, undefined, undefined, selfTags)
      ) {
        continue;
      }
      const list = adjustmentsByTargetAbility.get(adj.targetAbilityId) ?? [];
      list.push({
        id: adj.id,
        minDialPoints: adj.minDialPoints,
        ...(adj.activationCondition !== undefined ? { activationCondition: adj.activationCondition } : {}),
        extraAcDelta: adj.extraAcDelta,
        extraDamageDelta: adj.extraDamageDelta,
        extraAttackDelta: adj.extraAttackDelta,
        maxCapBonus: adj.maxCapBonus
      });
      adjustmentsByTargetAbility.set(adj.targetAbilityId, list);
    }
  }

  const dials: TacticalDialDescriptor[] = [];

  for (const rawFeatId of featIds) {
    const baseFeatId = rawFeatId.includes(':') ? rawFeatId.split(':')[0]! : rawFeatId;
    const featDef = effectiveRegistry[rawFeatId] ?? effectiveRegistry[baseFeatId];
    if (!featDef) continue;
    if (
      suppressedBundleIds.includes(rawFeatId) ||
      suppressedBundleIds.includes(featDef.id) ||
      (featDef.invariantProfile && suppressedBundleIds.includes(featDef.invariantProfile.trackId))
    ) {
      continue;
    }

    const activated = [...(featDef.activatedAbilities ?? []), ...(featDef.effectBundle?.activatedAbilities ?? [])];

    for (const act of activated) {
      const vd = act.variableDial;
      if (!vd) continue;
      const twoHandedMultiplier = vd.twoHandedMultiplier;
      const legacyPropertyKey = vd.legacyPropertyKey;
      const adjustments = adjustmentsByTargetAbility.get(featDef.id) ?? adjustmentsByTargetAbility.get(act.abilityId);
      dials.push({
        abilityId: featDef.id,
        name: featDef.name ?? act.name,
        min: vd.min ?? 0,
        maxCapRule: vd.maxCapRule,
        attackDeltaPerPoint: vd.attackDeltaPerPoint,
        damageDeltaPerPoint: vd.damageDeltaPerPoint,
        acDeltaPerPoint: vd.acDeltaPerPoint,
        ...(twoHandedMultiplier !== undefined ? { twoHandedMultiplier } : {}),
        ...(legacyPropertyKey !== undefined ? { legacyPropertyKey } : {}),
        ...(adjustments && adjustments.length > 0 ? { adjustments } : {}),
        ...(vd.tempHpPerPoint !== undefined ? { tempHpPerPoint: vd.tempHpPerPoint } : {}),
        ...(vd.tempHpDurationRounds !== undefined ? { tempHpDurationRounds: vd.tempHpDurationRounds } : {}),
        ...(vd.tempHpStatusId !== undefined ? { tempHpStatusId: vd.tempHpStatusId } : {}),
        ...(vd.requiredStrikeTagsAny !== undefined ? { requiredStrikeTagsAny: vd.requiredStrikeTagsAny } : {})
      });
    }
  }

  return dials;
}

/** Resolved non-stacking temporary HP grant emitted when attacking under a temp-HP dial (e.g., *Stone Power*). */
export interface DoctrineTempHpGrantResult {
  readonly amount: number;
  readonly durationRounds: number;
  readonly statusId: string;
  readonly dialName: string;
}

/**
 * Resolves temporary hit points granted by active variable tactical dials (such as *Stone Power*)
 * when initiating a qualifying strike/attack action.
 */
export function resolveDoctrineTempHpGrant(
  doctrine: TacticalDoctrineComponent | undefined,
  bab: number,
  customDials: ReadonlyArray<TacticalDialDescriptor>,
  selfTags: ReadonlyArray<string>,
  strikeTags: ReadonlyArray<string>
): DoctrineTempHpGrantResult | undefined {
  if (!doctrine) return undefined;
  let bestGrant: DoctrineTempHpGrantResult | undefined;

  for (const dial of customDials) {
    if (dial.tempHpPerPoint === undefined || dial.tempHpPerPoint <= 0) continue;
    if (dial.requiredStrikeTagsAny && dial.requiredStrikeTagsAny.length > 0) {
      if (!dial.requiredStrikeTagsAny.some((tag) => strikeTags.includes(tag))) {
        continue;
      }
    }

    let dialValue = 0;
    if (doctrine.settings) {
      const settingVal = doctrine.settings[dial.abilityId] ?? doctrine.settings[`${dial.abilityId}_dial`];
      if (typeof settingVal === 'number') dialValue = settingVal;
    }
    if (dialValue === 0 && dial.legacyPropertyKey !== undefined) {
      const legacyVal = doctrine[dial.legacyPropertyKey];
      if (typeof legacyVal === 'number') dialValue = legacyVal;
    }
    if (dialValue <= 0) continue;

    const evaluated = resolveEffectiveTacticalDialEvaluation(dial, dialValue, bab, selfTags);
    const amount = Math.floor(evaluated.clampedValue * dial.tempHpPerPoint);
    if (amount <= 0) continue;

    if (!bestGrant || amount > bestGrant.amount) {
      bestGrant = {
        amount,
        durationRounds: dial.tempHpDurationRounds ?? 1,
        statusId: dial.tempHpStatusId ?? `${dial.abilityId}_temp_hp`,
        dialName: dial.name ?? dial.abilityId
      };
    }
  }

  return bestGrant;
}

/**
 * Evaluates attack roll and damage/AC adjustments resulting from active tactical doctrines
 * (Power Attack, Combat Expertise, Fighting Defensively, Total Defense), including 5-rank
 * Tumble synergy (`+3` Dodge AC when Fighting Defensively, `+6` Dodge AC in Total Defense)
 * and cross-feat `variableDialAdjustments`.
 */
export function evaluateTacticalDoctrineModifiers(
  doctrine: TacticalDoctrineComponent,
  bab: number,
  handedness: 'light' | 'one_handed' | 'two_handed',
  tumbleRanks = 0,
  customDials?: ReadonlyArray<TacticalDialDescriptor>,
  selfTags?: ReadonlyArray<string>,
  tacticalOptions?: ReadonlyArray<DnD35TacticalOption>
): {
  readonly attackPenalty: number;
  readonly damageBonus: number;
  readonly dodgeAcBonus: number;
  readonly acPenalty: number;
  readonly canAttack: boolean;
} {
  const hasTumbleSynergy = dndFloor(tumbleRanks) >= TUMBLE_SYNERGY_MIN_RANKS;

  if (doctrine.totalDefense === true) {
    return {
      attackPenalty: 0,
      damageBonus: 0,
      dodgeAcBonus: hasTumbleSynergy ? 6 : 4,
      acPenalty: 0,
      canAttack: false
    };
  }

  let attackPenalty = 0;
  let damageBonus = 0;
  let dodgeAcBonus = 0;
  let acPenalty = 0;

  const dials = customDials ?? collectRegistryVariableDials(undefined, [], selfTags);
  for (const dial of dials) {
    let dialValue = 0;
    if (doctrine.settings) {
      const settingVal = doctrine.settings[dial.abilityId] ?? doctrine.settings[`${dial.abilityId}_dial`];
      if (typeof settingVal === 'number') dialValue = settingVal;
    }
    if (dialValue === 0 && dial.legacyPropertyKey !== undefined) {
      const legacyVal = doctrine[dial.legacyPropertyKey];
      if (typeof legacyVal === 'number') dialValue = legacyVal;
    }

    if (dialValue > 0) {
      const evaluated = resolveEffectiveTacticalDialEvaluation(dial, dialValue, bab, selfTags);
      const clamped = evaluated.clampedValue;
      if (clamped > 0) {
        if (dial.attackDeltaPerPoint !== 0) {
          const dialAtkPen = clamped * Math.abs(dial.attackDeltaPerPoint);
          const redirect =
            tacticalOptions && tacticalOptions.length > 0
              ? resolveDialPenaltyRedirect({
                  options: tacticalOptions,
                  sourceDialId: dial.abilityId,
                  dialPoints: clamped,
                  selfTags: selfTags ?? [],
                  doctrineSettings: doctrine.settings
                })
              : { redirectToAc: false };
          if (redirect.redirectToAc) {
            acPenalty -= dialAtkPen;
          } else {
            attackPenalty += dialAtkPen;
          }
        }
        if (dial.acDeltaPerPoint > 0) dodgeAcBonus += clamped * dial.acDeltaPerPoint;
        if (dial.damageDeltaPerPoint > 0) {
          if (handedness === 'two_handed') {
            damageBonus += clamped * dial.damageDeltaPerPoint * (dial.twoHandedMultiplier ?? 2);
          } else if (handedness !== 'light') {
            damageBonus += clamped * dial.damageDeltaPerPoint;
          }
        }
        dodgeAcBonus += evaluated.extraAcDelta;
        damageBonus += evaluated.extraDamageDelta;
        if (evaluated.extraAttackDelta < 0) attackPenalty += Math.abs(evaluated.extraAttackDelta);
        else if (evaluated.extraAttackDelta > 0) attackPenalty -= evaluated.extraAttackDelta;
      }
    }
  }

  if (doctrine.fightingDefensively === true) {
    attackPenalty += 4;
    dodgeAcBonus += hasTumbleSynergy ? 3 : 2;
  }

  if (doctrine.decisiveStrike === true) {
    attackPenalty += DECISIVE_STRIKE_ATTACK_PENALTY;
  }

  return {
    attackPenalty: -attackPenalty,
    damageBonus,
    dodgeAcBonus,
    acPenalty,
    canAttack: true
  };
}

/**
 * Computes the doctrine damage bonus (e.g., Power Attack) specifically for an individual strike
 * based on its handedness and whether it is a manufactured vs. natural/unarmed attack.
 */
export function computeStrikeDoctrineDamageBonus(
  doctrine: TacticalDoctrineComponent | undefined,
  bab: number,
  strikeHandedness: AttackRollParams['handedness'],
  isNaturalOrUnarmed: boolean,
  cannotTwoHandStr?: boolean,
  customDials?: ReadonlyArray<TacticalDialDescriptor>,
  selfTags?: ReadonlyArray<string>,
  chargePowerAttackMultiplierBonus?: number
): number {
  if (!doctrine) return 0;
  const dials = customDials ?? collectRegistryVariableDials(undefined, [], selfTags);
  const multBonus = Math.max(0, chargePowerAttackMultiplierBonus ?? 0);
  let totalDmgBonus = 0;

  for (const dial of dials) {
    if (dial.damageDeltaPerPoint <= 0) continue;
    let dialValue = 0;
    if (doctrine.settings) {
      const settingVal = doctrine.settings[dial.abilityId] ?? doctrine.settings[`${dial.abilityId}_dial`];
      if (typeof settingVal === 'number') dialValue = settingVal;
    }
    if (dialValue === 0 && dial.legacyPropertyKey !== undefined) {
      const legacyVal = doctrine[dial.legacyPropertyKey];
      if (typeof legacyVal === 'number') dialValue = legacyVal;
    }
    if (dialValue <= 0) continue;

    const evaluated = resolveEffectiveTacticalDialEvaluation(dial, dialValue, bab, selfTags);
    const clamped = evaluated.clampedValue;
    if (clamped <= 0) continue;

    if (!isNaturalOrUnarmed && (strikeHandedness === 'light' || strikeHandedness === 'off_hand')) {
      continue;
    }

    if (strikeHandedness === 'two_handed' || strikeHandedness === 'primary_natural_sole') {
      const effectiveTwoHandedMult = (dial.twoHandedMultiplier ?? 2) + multBonus;
      totalDmgBonus += cannotTwoHandStr
        ? clamped * dial.damageDeltaPerPoint * (1 + multBonus)
        : clamped * dial.damageDeltaPerPoint * effectiveTwoHandedMult;
    } else {
      totalDmgBonus += clamped * dial.damageDeltaPerPoint * (1 + multBonus);
    }
    totalDmgBonus += evaluated.extraDamageDelta;
  }

  return totalDmgBonus;
}

/** Size multipliers for carrying capacity (bipedal). */
const BIPED_SIZE_CARRY_MULTIPLIER: Readonly<Record<CreatureSizeCategory, number>> = {
  fine: 0.125,
  diminutive: 0.25,
  tiny: 0.5,
  small: 0.75,
  medium: 1,
  large: 2,
  huge: 4,
  gargantuan: 8,
  colossal: 16
};

/** Size multipliers for carrying capacity (quadrupeds, PHB p. 162). */
const QUADRUPED_SIZE_CARRY_MULTIPLIER: Readonly<Record<CreatureSizeCategory, number>> = {
  fine: 0.25,
  diminutive: 0.5,
  tiny: 0.75,
  small: 1,
  medium: 1.5,
  large: 3,
  huge: 6,
  gargantuan: 12,
  colossal: 24
};

/** Base heavy load table for Strength 1–20 in pounds. */
const BASE_STR_HEAVY_LOAD: Readonly<Record<number, number>> = {
  1: 10,
  2: 20,
  3: 30,
  4: 40,
  5: 50,
  6: 60,
  7: 70,
  8: 80,
  9: 90,
  10: 100,
  11: 115,
  12: 130,
  13: 150,
  14: 175,
  15: 200,
  16: 230,
  17: 260,
  18: 300,
  19: 350,
  20: 400
};

/** SRD Strength increment (`10`) at which carrying capacity quadruples (`x4`) above 20. */
const HIGH_STR_DECADE_STEP = 10;

/** SRD high-Strength carrying capacity multiplier (`4`) per decade above 20. */
const HIGH_STR_DECADE_MULTIPLIER = 4;

/** Maximum Strength covered directly by the base carrying table (`20`). */
const MAX_TABLE_STRENGTH = 20;

/** Tag marking starter clothing outfits where 1 worn/carried outfit weighs 0 lb per SRD. */
const STARTER_OUTFIT_TAG = 'starter_outfit';

/**
 * Computes total carried weight in pounds for an actor by deduplicating items across
 * `InventoryComponent` and `EquipmentComponent` slots, resolving `baseItemId` inheritance,
 * multiplying by `quantity`, and excluding up to 1 `starter_outfit` per SRD (PHB p. 131).
 *
 * @param state Current immutable GameState.
 * @param entityId Target actor EntityId.
 * @returns Total carried weight in pounds (`>= 0`).
 */
export function computeActorCarriedWeightLbs(state: GameState, entityId: EntityId): number {
  const seenItemIds = new Set<EntityId>();
  const inventory = getComponent(state, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equipment = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  for (const id of inventory?.items ?? []) {
    seenItemIds.add(id);
  }
  for (const slot of equipment?.slots ?? []) {
    if (slot.equippedItem !== null) {
      seenItemIds.add(slot.equippedItem);
    }
  }

  let totalLbs = 0;
  let excludedStarterOutfit = false;
  for (const itemEntityId of seenItemIds) {
    const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) continue;
    const rawDef = state.campaign.items[itemComp.itemId] as DnD35ItemDefinition | undefined;
    if (!rawDef) continue;
    const itemDef = resolveEffectiveItemDefinition(rawDef, state.campaign.items, itemComp);
    if (!excludedStarterOutfit && (itemDef.tags ?? []).includes(STARTER_OUTFIT_TAG)) {
      excludedStarterOutfit = true;
      continue;
    }
    totalLbs += rawDef.fixedLoadedWeightLbs ?? itemDef.weight ?? 0;
  }
  return totalLbs;
}

/**
 * Computes Light/Medium/Heavy carrying capacity thresholds and effective encumbrance constraints,
 * supporting Strength scores above 20 (`x4` per `+10` STR) and quadruped carry multipliers.
 */
export function computeEncumbranceState(
  strScore: number,
  sizeCategory: CreatureSizeCategory,
  carriedWeightLb: number,
  baseSpeedFt = 30,
  isQuadruped = false
): {
  readonly loadTier: 'light' | 'medium' | 'heavy' | 'overloaded';
  readonly lightMaxLb: number;
  readonly mediumMaxLb: number;
  readonly heavyMaxLb: number;
  readonly maxDexBonus: number | undefined;
  readonly acp: number;
  readonly effectiveSpeedFt: number;
} {
  const wholeStr = Math.max(1, dndFloor(strScore));
  const decadesOver20 =
    wholeStr > MAX_TABLE_STRENGTH
      ? Math.floor((wholeStr - (MAX_TABLE_STRENGTH - HIGH_STR_DECADE_STEP + 1)) / HIGH_STR_DECADE_STEP)
      : 0;
  const lookupStr = wholeStr > MAX_TABLE_STRENGTH ? wholeStr - decadesOver20 * HIGH_STR_DECADE_STEP : wholeStr;
  const baseHeavy = (BASE_STR_HEAVY_LOAD[lookupStr] ?? 100) * HIGH_STR_DECADE_MULTIPLIER ** decadesOver20;
  const sizeMult = isQuadruped
    ? QUADRUPED_SIZE_CARRY_MULTIPLIER[sizeCategory]
    : BIPED_SIZE_CARRY_MULTIPLIER[sizeCategory];
  const heavyMaxLb = dndFloor(baseHeavy * sizeMult);
  const lightMaxLb = dndFloor(heavyMaxLb / 3);
  const mediumMaxLb = dndFloor((heavyMaxLb * 2) / 3);
  const reducedSpeed = baseSpeedFt === 30 ? 20 : 15;

  if (carriedWeightLb <= lightMaxLb) {
    return {
      loadTier: 'light',
      lightMaxLb,
      mediumMaxLb,
      heavyMaxLb,
      maxDexBonus: undefined,
      acp: 0,
      effectiveSpeedFt: baseSpeedFt
    };
  }
  if (carriedWeightLb <= mediumMaxLb) {
    return {
      loadTier: 'medium',
      lightMaxLb,
      mediumMaxLb,
      heavyMaxLb,
      maxDexBonus: 3,
      acp: -3,
      effectiveSpeedFt: reducedSpeed
    };
  }
  if (carriedWeightLb <= heavyMaxLb) {
    return {
      loadTier: 'heavy',
      lightMaxLb,
      mediumMaxLb,
      heavyMaxLb,
      maxDexBonus: 1,
      acp: -6,
      effectiveSpeedFt: reducedSpeed
    };
  }
  return {
    loadTier: 'overloaded',
    lightMaxLb,
    mediumMaxLb,
    heavyMaxLb,
    maxDexBonus: 0,
    acp: -6,
    effectiveSpeedFt: 5
  };
}
