/**
 * @file Deterministic router mapping every D&D 3.5e ruleset registry, entry, and
 * top-level JSON file to its Phase 65 target milestone (`M236`–`M251`).
 */

import type { ParityMilestoneId } from './types.ts';

/** Core 11 PHB base classes assigned to Milestone 237. */
const CORE_PHB_CLASS_IDS: ReadonlySet<string> = new Set<string>([
  'barbarian',
  'bard',
  'cleric',
  'druid',
  'fighter',
  'monk',
  'paladin',
  'ranger',
  'rogue',
  'sorcerer',
  'wizard'
]);

/** Direct registry-to-milestone routing for registries that map 1:1. */
const REGISTRY_MILESTONE_MAP: Readonly<Record<string, ParityMilestoneId>> = {
  creature_types: 'M236',
  subtypes: 'M236',
  templates: 'M236',
  domains: 'M236',
  deities: 'M236',
  skills: 'M245',
  skill_tricks: 'M245',
  psionic_powers: 'M245',
  maneuvers: 'M245',
  soulmelds: 'M245',
  shadow_mysteries: 'M245',
  truename_utterances: 'M245',
  vestiges: 'M245',
  conditions: 'M246',
  diseases: 'M246',
  poisons: 'M246',
  items: 'M250'
};

/** Top-level ruleset JSON filename routing. */
const TOP_LEVEL_FILE_MILESTONE_MAP: Readonly<Record<string, ParityMilestoneId>> = {
  'command_authority.json': 'M236',
  'demographic_profiles.json': 'M236',
  'familiars.json': 'M236',
  'leadership.json': 'M236',
  'reincarnate_tables.json': 'M236',
  'settlement_categories.json': 'M236',
  'species_compatibility.json': 'M236',
  'stage_tables.json': 'M236',
  'crafting_rules.json': 'M250',
  'item_enhancements.json': 'M250',
  'effects.json': 'M251',
  'status.json': 'M251'
};

/** Spell school routing across M246–M249. */
const SPELL_SCHOOL_MILESTONE_MAP: Readonly<Record<string, ParityMilestoneId>> = {
  conjuration: 'M246',
  necromancy: 'M246',
  universal: 'M246',
  abjuration: 'M247',
  divination: 'M247',
  evocation: 'M248',
  enchantment: 'M248',
  illusion: 'M248',
  transmutation: 'M249'
};

/** Optional entry metadata inspected when a registry spans multiple milestones. */
export interface MilestoneRoutingContext {
  readonly isPrestige?: boolean;
  readonly creatureType?: string;
  readonly school?: string;
}

/**
 * Resolves the target Phase 65 cleanup milestone (`M236`–`M251`) for a ruleset entry.
 *
 * @param registry Subdirectory name or top-level filename (e.g. `classes`, `feats`, `status.json`).
 * @param entryId Canonical entry identifier (or filename stem).
 * @param ctx Optional metadata (`isPrestige`, `creatureType`, `school`) for split registries.
 * @returns Deterministic `ParityMilestoneId`.
 */
export function resolveMilestoneForEntry(
  registry: string,
  entryId: string,
  ctx?: MilestoneRoutingContext
): ParityMilestoneId {
  const topLevel = TOP_LEVEL_FILE_MILESTONE_MAP[registry];
  if (topLevel !== undefined) return topLevel;

  const direct = REGISTRY_MILESTONE_MAP[registry];
  if (direct !== undefined) return direct;

  if (registry === 'classes') {
    if (CORE_PHB_CLASS_IDS.has(entryId)) return 'M237';
    return ctx?.isPrestige === true ? 'M239' : 'M238';
  }

  if (registry === 'races') {
    if (ctx?.creatureType === 'dragon') return 'M242';
    if (ctx?.creatureType === 'humanoid') return 'M240';
    return 'M241';
  }

  if (registry === 'feats') {
    const first = entryId.trim().toLowerCase().charAt(0);
    return first >= 'a' && first <= 'l' ? 'M243' : 'M244';
  }

  if (registry === 'spells') {
    const school = ctx?.school?.trim().toLowerCase() ?? '';
    return SPELL_SCHOOL_MILESTONE_MAP[school] ?? 'M246';
  }

  return 'M236';
}
