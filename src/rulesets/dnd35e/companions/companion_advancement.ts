import rawFamiliarsJson from '../../../../public/data/rulesets/dnd35e/familiars.json';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { evaluateTileTraversal } from '../../../systems/movement_displacement.ts';
import { ComponentType, type PositionComponent } from '../../../types/components.types.ts';
import type { GameState } from '../../../types/game-state.types.ts';
import type { AbilityScoresRecord, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35FamiliarsRegistryData } from '../types/dnd35e_system.types.ts';

export const FALLBACK_FAMILIARS_REGISTRY = rawFamiliarsJson as unknown as DnD35FamiliarsRegistryData;

/** Initial and incremental bonus for Ranger Favored Enemy (`+2`). */
export const FAVORED_ENEMY_BONUS_STEP = 2;

/** Effective level interval for animal companion progression tiers (`3`). */
const COMPANION_PROGRESSION_LEVEL_DIVISOR = 3;

/** Bonus HD and Natural Armor gained per animal companion progression tier (`2`). */
const COMPANION_BONUS_HD_PER_TIER = 2;

/** Effective companion levels unlocking Evasion, Devotion, Multiattack, and Improved Evasion. */
const COMPANION_EVASION_LEVEL = 3;
const COMPANION_DEVOTION_LEVEL = 6;
const COMPANION_MULTIATTACK_LEVEL = 9;
const COMPANION_IMPROVED_EVASION_LEVEL = 15;
const FAMILIAR_TOUCH_SPELL_LEVEL = 3;
const FAMILIAR_SPEAK_MASTER_LEVEL = 5;
const FAMILIAR_SPEAK_KIND_LEVEL = 7;

/** Base Intelligence score for a 1st-level Arcane Familiar (`6`). */
const FAMILIAR_BASE_INT = 6;

export const COMPANION_DEFAULT_AI_PROFILE_ID = 'companion_default';
export const COMPANION_INVENTORY_BASE_CAPACITY = 10;

const ADJACENT_SPAWN_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
  [-1, 1],
  [1, -1],
  [-1, -1]
];

export function makeAbilityEntry(base: number): AbilityScoresRecord['str'] {
  return { base, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 };
}

/**
 * Calculates animal companion progression tier by effective class level (PHB p. 36).
 *
 * @param effectiveLevel Effective druid level (`druid_level + floor(ranger_level / 2)`).
 * @returns Bonus HD, natural armor bonus, STR/DEX bonus, bonus tricks, and special abilities.
 */
export function computeAnimalCompanionAdvancement(effectiveLevel: number): {
  readonly bonusHd: number;
  readonly naturalArmorBonus: number;
  readonly strDexBonus: number;
  readonly bonusTricks: number;
  readonly specialAbilities: ReadonlyArray<string>;
} {
  const tier = Math.max(0, Math.floor(effectiveLevel / COMPANION_PROGRESSION_LEVEL_DIVISOR));
  const specialAbilities = ['link', 'share_spells'];
  if (effectiveLevel >= COMPANION_EVASION_LEVEL) specialAbilities.push('evasion');
  if (effectiveLevel >= COMPANION_DEVOTION_LEVEL) specialAbilities.push('devotion');
  if (effectiveLevel >= COMPANION_MULTIATTACK_LEVEL) specialAbilities.push('multiattack');
  if (effectiveLevel >= COMPANION_IMPROVED_EVASION_LEVEL) specialAbilities.push('improved_evasion');

  return {
    bonusHd: tier * COMPANION_BONUS_HD_PER_TIER,
    naturalArmorBonus: tier * COMPANION_BONUS_HD_PER_TIER,
    strDexBonus: tier,
    bonusTricks: tier + 1,
    specialAbilities
  };
}

/**
 * Calculates Arcane Familiar progression by master arcane caster level (PHB p. 52).
 *
 * @param masterArcaneLevel Master's total arcane class level (Wizard + Sorcerer).
 * @returns Natural armor bonus, Intelligence score, and special abilities.
 */
export function computeFamiliarAdvancement(masterArcaneLevel: number): {
  readonly naturalArmorBonus: number;
  readonly intScore: number;
  readonly specialAbilities: ReadonlyArray<string>;
} {
  const tier = Math.max(1, Math.ceil(masterArcaneLevel / COMPANION_BONUS_HD_PER_TIER));
  const specialAbilities = ['alertness', 'improved_evasion', 'share_spells', 'empathic_link'];
  if (masterArcaneLevel >= FAMILIAR_TOUCH_SPELL_LEVEL) specialAbilities.push('deliver_touch_spells');
  if (masterArcaneLevel >= FAMILIAR_SPEAK_MASTER_LEVEL) specialAbilities.push('speak_with_master');
  if (masterArcaneLevel >= FAMILIAR_SPEAK_KIND_LEVEL) specialAbilities.push('speak_with_animals_of_its_kind');
  return { naturalArmorBonus: tier, intScore: FAMILIAR_BASE_INT + (tier - 1), specialAbilities };
}

export function findAdjacentCompanionSpawnTile(
  state: GameState,
  masterPos: PositionComponent,
  dndData: DnD35EntityData
): { readonly x: number; readonly y: number } {
  for (const [dx, dy] of ADJACENT_SPAWN_OFFSETS) {
    const cx = masterPos.x + dx;
    const cy = masterPos.y + dy;
    if (!isInMapBounds(state.map, cx, cy)) continue;
    const tileDef = getTileDefAt(state, cx, cy);
    if (!tileDef) continue;
    const traversal = evaluateTileTraversal(tileDef, dndData.movementModes, state, cx, cy);
    if (traversal.passability !== 'unimpeded' && traversal.passability !== 'difficult') continue;
    const cz = masterPos.z ?? 0;
    const occupants = getEntitiesAtPosition(state, cx, cy, cz);
    const blocked = occupants.some(
      (id) =>
        getComponent(state, id, ComponentType.Fighter) !== undefined ||
        getComponent(state, id, ComponentType.Actor) !== undefined
    );
    if (!blocked) return { x: cx, y: cy };
  }
  return { x: masterPos.x, y: masterPos.y };
}

/**
 * Resolves the effective Druid/master level for an Exalted Companion or alternative tier
 * animal companion by subtracting `exaltedLevelPenalty` (or tier level offset) from
 * `effectiveDruidLevel` (`cartridge:exalted-companion-effective-level-selection`).
 */
export function resolveExaltedCompanionEffectiveLevel(
  effectiveDruidLevel: number,
  exaltedLevelPenalty: number
): {
  readonly eligible: boolean;
  readonly adjustedEffectiveLevel: number;
} {
  const adjusted = effectiveDruidLevel - Math.max(0, exaltedLevelPenalty);
  return {
    eligible: adjusted >= 1,
    adjustedEffectiveLevel: Math.max(0, adjusted)
  };
}
