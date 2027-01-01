import type { ResolvedDragonTierSnapshot } from '../families/dragon_tier_effects.ts';
import { SYNERGY_REQUIRED_RANKS } from '../skills.ts';
import type { AbilityId, DnD35Alignment, DnD35SpellSchool, PrestigeAdvancementSlotKey } from '../types/dnd35e.types.ts';
import type { DnD35Template } from '../types/dnd35e_system.types.ts';
import type { StartingPackageItemEntry } from './starting_packages.ts';

/** Standard D&D 3.5e DMG Point-Buy cost table (scores 8 through 18). */
export const POINT_BUY_COST_TABLE: Readonly<Record<number, number>> = {
  8: 0,
  9: 1,
  10: 2,
  11: 3,
  12: 4,
  13: 5,
  14: 6,
  15: 8,
  16: 10,
  17: 13,
  18: 16
};

/** Standard Point-Buy budget presets (`25` Standard, `28` High-Powered, `32` Elite). */
export const POINT_BUY_PRESETS: ReadonlyArray<number> = [25, 28, 32];

/** Standard D&D 3.5e Elite Array ability scores (PCs, Monsters with PC classes, Heroic NPCs). */
export const ELITE_ABILITY_ARRAY: ReadonlyArray<number> = [15, 14, 13, 12, 10, 8];

/** Standard D&D 3.5e Nonelite Array ability scores (creatures with only NPC class levels, DMG p. 110). */
export const NONELITE_ABILITY_ARRAY: ReadonlyArray<number> = [13, 12, 11, 10, 9, 8];

/** Minimum and maximum base ability scores allowed in Point-Buy. */
export const POINT_BUY_MIN_SCORE = 8;
export const POINT_BUY_MAX_SCORE = 18;

/** Minimum ranks required in a source skill to unlock a +2 synergy bonus (`5`). */
export const SYNERGY_RANK_THRESHOLD = SYNERGY_REQUIRED_RANKS;

/** Maximum allowed length for character name and title/epithet inputs. */
export const MAX_CHARACTER_NAME_LENGTH = 32;

/** Maximum allowed length for optional character title/epithet. */
export const MAX_CHARACTER_TITLE_LENGTH = 32;

/** Maximum selectable mannerism/trait tags per character during creation. */
export const MAX_CHARACTER_MANNERISMS = 4;

/** Extra inventory slot headroom ensured above spawned starting items. */
export const INVENTORY_CAPACITY_HEADROOM = 5;

/** Draft state for the D&D 3.5e Character Creation Wizard. */
export interface CharacterCreationDraft {
  readonly characterName?: string | undefined;
  readonly characterTitle?: string | undefined;
  readonly spriteId?: string | undefined;
  readonly spriteManuallySelected?: boolean | undefined;
  readonly glyphColor?: string | undefined;
  readonly mannerisms?: ReadonlyArray<string> | undefined;
  readonly raceId: string;
  readonly dragonAgeCategoryId?: string | undefined;
  readonly startingRacialHdCount?: number | undefined;
  readonly templateIds?: ReadonlyArray<string> | undefined;
  readonly classId: string;
  readonly alignment: DnD35Alignment;
  readonly abilityMethod: 'point_buy' | 'elite_array' | 'rolled_4d6kh3';
  readonly pointBuyBudget: number;
  readonly baseAbilityScores: Readonly<Record<AbilityId, number>>;
  readonly selectedAcfs: ReadonlyArray<string>;
  readonly domains: ReadonlyArray<string>;
  readonly arcaneSchool?: DnD35SpellSchool | undefined;
  readonly prohibitedSchools: ReadonlyArray<DnD35SpellSchool>;
  readonly favoredEnemyType?: string | undefined;
  readonly combatStyle?: 'archery' | 'two_weapon' | undefined;
  readonly skillRanks: Readonly<Record<string, number>>;
  readonly selectedFeats: ReadonlyArray<string>;
  readonly knownSpells: ReadonlyArray<string>;
  readonly equipmentPackageId: string;
  readonly affiliations?: Readonly<Record<string, number>> | undefined;
  readonly equipmentMode?: 'preset' | 'custom' | undefined;
  readonly customStartingBudgetCp?: number | undefined;
  readonly customStartingBudgetRolled?: boolean | undefined;
  readonly customStartingBudgetClassId?: string | undefined;
  readonly customEquipmentItems?: ReadonlyArray<StartingPackageItemEntry> | undefined;
  readonly customFreeOutfitId?: string | undefined;
  readonly deityId?: string | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly familiarId?: string | undefined;
  readonly animalCompanionId?: string | undefined;
  readonly addedDomains?: ReadonlyArray<string> | undefined;
  readonly domainGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly favoredEnemyGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly tradedDomainPowers?: ReadonlyArray<string> | undefined;
  readonly tradedDomainsForDevotion?:
    ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }> | undefined;
  readonly selectedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedStances?: ReadonlyArray<string> | undefined;
  readonly readiedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedSoulmelds?: ReadonlyArray<string> | undefined;
  readonly selectedShadowMysteries?: ReadonlyArray<string> | undefined;
  readonly selectedPsionicPowers?: ReadonlyArray<string> | undefined;
  readonly selectedMantles?: ReadonlyArray<string> | undefined;
  readonly classFeatureChoiceValues?: Readonly<Record<string, string>> | undefined;
  readonly primaryAmbitionId?: string | undefined;
}

/** Input payload for advancing an actor by 1 class level in the Level-Up Modal. */
export interface LevelUpChoice {
  readonly classId: string;
  readonly hpMethod: 'average' | 'roll';
  readonly abilityScoreIncrease?: AbilityId | undefined;
  readonly addedSkillRanks: Readonly<Record<string, number>>;
  readonly selectedSkillTricks?: ReadonlyArray<string> | undefined;
  readonly spendSkillPointsForLiteracy?: boolean | undefined;
  readonly selectedFeats: ReadonlyArray<string>;
  readonly selectedAcfs?: ReadonlyArray<string> | undefined;
  readonly learnedSpells?: ReadonlyArray<string> | undefined;
  readonly advancedPrestigeTargets?: Readonly<Partial<Record<PrestigeAdvancementSlotKey, string>>> | undefined;
  readonly learnedSpellsByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly combatStyle?: 'archery' | 'two_weapon' | undefined;
  readonly favoredEnemyAdded?: string | undefined;
  readonly favoredEnemyBoosted?: string | undefined;
  readonly rogueSpecialAbility?: string | undefined;
  readonly deityFavoredWeaponId?: string | undefined;
  readonly familiarId?: string | undefined;
  readonly animalCompanionId?: string | undefined;
  readonly addedDomains?: ReadonlyArray<string> | undefined;
  readonly domainGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly favoredEnemyGrantSources?: Readonly<Record<string, string>> | undefined;
  readonly tradedDomainPowers?: ReadonlyArray<string> | undefined;
  readonly tradedDomainsForDevotion?:
    ReadonlyArray<{ readonly domainId: string; readonly devotionFeatId: string }> | undefined;
  readonly selectedManeuvers?: ReadonlyArray<string> | undefined;
  readonly selectedStances?: ReadonlyArray<string> | undefined;
  readonly readiedManeuvers?: ReadonlyArray<string> | undefined;
  readonly swappedManeuver?: { readonly removeId: string; readonly addId: string } | undefined;
  readonly featManeuverClassBindings?: Readonly<Record<string, string>> | undefined;
  readonly classFeatureChoiceValues?: Readonly<Record<string, string>> | undefined;
  readonly selectedSoulmelds?: ReadonlyArray<string> | undefined;
  readonly selectedShadowMysteries?: ReadonlyArray<string> | undefined;
  readonly selectedPsionicPowers?: ReadonlyArray<string> | undefined;
  readonly selectedPsionicPowersByClass?: Readonly<Record<string, ReadonlyArray<string>>> | undefined;
  readonly selectedMantles?: ReadonlyArray<string> | undefined;
  readonly sacrificedSpellSlotsByClass?: Readonly<Record<string, Readonly<Record<string, number>>>> | undefined;
  readonly bonusSpellSlotsByClass?: Readonly<Record<string, Readonly<Record<string, number>>>> | undefined;
}

/** Live starting ECL & trait summary for a `CharacterCreationDraft`. */
export interface CreationDraftEclSummary {
  readonly startingRacialHd: number;
  readonly classHd: number;
  readonly totalHd: number;
  readonly raceLa: number;
  readonly templateLa: number;
  readonly totalLa: number;
  readonly ecl: number;
  readonly tierSnapshot?: ResolvedDragonTierSnapshot | undefined;
  readonly appliedTemplates: ReadonlyArray<DnD35Template>;
  readonly combinedAbilityAdjustments: Readonly<Record<AbilityId, number>>;
}
