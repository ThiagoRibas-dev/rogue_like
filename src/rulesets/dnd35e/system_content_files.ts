import type { RulesetSystemFileDescriptor } from '../../types/ruleset.types.ts';
import { CLASS_IDS } from './system_content_class_ids.ts';
import { FEAT_IDS } from './system_content_feat_ids.ts';
import { ITEM_IDS } from './system_content_item_ids.ts';
import { PSIONIC_POWER_IDS } from './system_content_psionic_ids.ts';
import { SPELL_IDS } from './system_content_spell_ids.ts';
import { CONDITION_IDS, RACE_IDS } from './system_content_world_ids.ts';

const DOMAIN_IDS: ReadonlyArray<string> = [
  'air',
  'animal',
  'chaos',
  'death',
  'destruction',
  'earth',
  'evil',
  'fire',
  'good',
  'healing',
  'knowledge',
  'law',
  'luck',
  'magic',
  'plant',
  'protection',
  'strength',
  'sun',
  'travel',
  'trickery',
  'war',
  'water'
];

const SKILL_IDS: ReadonlyArray<string> = [
  'appraise',
  'balance',
  'bluff',
  'climb',
  'concentration',
  'craft',
  'craft_alchemy',
  'craft_armorsmithing',
  'craft_bowmaking',
  'craft_poisonmaking',
  'craft_trapmaking',
  'craft_weaponsmithing',
  'decipher_script',
  'diplomacy',
  'disable_device',
  'disguise',
  'escape_artist',
  'forgery',
  'gather_information',
  'handle_animal',
  'heal',
  'hide',
  'intimidate',
  'jump',
  'knowledge_arcana',
  'knowledge_architecture',
  'knowledge_dungeoneering',
  'knowledge_geography',
  'knowledge_history',
  'knowledge_local',
  'knowledge_nature',
  'knowledge_nobility',
  'knowledge_planes',
  'knowledge_psionics',
  'knowledge_religion',
  'listen',
  'martial_lore',
  'move_silently',
  'open_lock',
  'perform',
  'profession',
  'psicraft',
  'ride',
  'search',
  'sense_motive',
  'sleight_of_hand',
  'speak_language',
  'spellcraft',
  'spot',
  'survival',
  'swim',
  'truespeak',
  'tumble',
  'use_magic_device',
  'use_psionic_device',
  'use_rope'
];

const TEMPLATE_IDS: ReadonlyArray<string> = [
  'celestial',
  'fiendish',
  'phrenic',
  'sanctified_creature',
  'half_dragon_red',
  'half_dragon_black',
  'half_dragon_gold',
  'half_dragon_silver',
  'half_fiend',
  'half_celestial',
  'skeleton',
  'zombie',
  'lich',
  'vampire',
  'ghost',
  'wyrm_of_war'
];

const CREATURE_TYPE_IDS: ReadonlyArray<string> = [
  'aberration',
  'animal',
  'construct',
  'dragon',
  'elemental',
  'fey',
  'giant',
  'humanoid',
  'magical_beast',
  'monstrous_humanoid',
  'ooze',
  'outsider',
  'plant',
  'undead',
  'vermin'
];

const SUBTYPE_IDS: ReadonlyArray<string> = [
  'air',
  'aquatic',
  'augmented',
  'chaotic',
  'cold',
  'dwarf',
  'earth',
  'elf',
  'evil',
  'extraplanar',
  'fire',
  'goblinoid',
  'good',
  'halfling',
  'human',
  'incorporeal',
  'lawful',
  'orc',
  'reptilian',
  'swarm',
  'water'
];

const SKILL_TRICK_IDS: ReadonlyArray<string> = ['collector_of_stories'];

const SOULMELD_IDS: ReadonlyArray<string> = ['blink_shirt', 'girallon_arms', 'incarnate_avatar', 'unicorn_horn'];

const MANEUVER_IDS: ReadonlyArray<string> = [
  'assassin_stance',
  'child_of_shadow',
  'crusaders_strike',
  'divine_surge',
  'douse_the_flames',
  'flame_s_blessing',
  'island_of_blades',
  'leading_the_attack',
  'martial_spirit',
  'mighty_throw',
  'mountain_hammer',
  'punishing_stance',
  'revitalizing_strike',
  'sapphire_nightmare_blade',
  'stone_bones',
  'stonefoot_stance',
  'vanguard_strike',
  'white_raven_strike',
  'wolf_fang_strike'
];

const DEITY_IDS: ReadonlyArray<string> = [
  'aasterinian',
  'afflux',
  'astilabor',
  'bahamut',
  'boccob',
  'chronepsis',
  'corellon_larethian',
  'doresain',
  'ehlonna',
  'erythnul',
  'evening_glory',
  'falazure',
  'fharlanghn',
  'garl_glittergold',
  'garyx',
  'gruumsh',
  'heironeous',
  'hextor',
  'hlal',
  'ilsensine',
  'io',
  'kord',
  'kurtulmak',
  'lolth',
  'moradin',
  'nerull',
  'obad_hai',
  'olidammara',
  'orcus',
  'pelor',
  'st_cuthbert',
  'tamara',
  'tiamat',
  'vecna',
  'wee_jas',
  'yondalla',
  'zuoken'
];

const VESTIGE_IDS: ReadonlyArray<string> = ['amon', 'naberius'];

const SHADOW_MYSTERY_IDS: ReadonlyArray<string> = ['steel_shadows', 'life_fades', 'arrow_of_dusk'];

const TRUENAME_UTTERANCE_IDS: ReadonlyArray<string> = [
  'word_of_nurturing_minor',
  'fortify_armour',
  'fog_from_the_void'
];

const DISEASE_IDS: ReadonlyArray<string> = [
  'blinding_sickness',
  'cackle_fever',
  'demon_fever',
  'devil_chills',
  'filth_fever',
  'ghoul_fever',
  'golden_ice_ravage',
  'mindfire',
  'mummy_rot',
  'red_ache',
  'shakes',
  'slimy_doom'
];

const POISON_IDS: ReadonlyArray<string> = [
  'arsenic',
  'black_adder_venom',
  'black_lotus_extract',
  'bloodroot',
  'blue_whinnis',
  'burnt_othur_fumes',
  'dark_reaver_powder',
  'deathblade',
  'dragon_bile',
  'drow_poison',
  'giant_wasp_poison',
  'greenblood_oil',
  'id_moss',
  'insanity_mist',
  'large_scorpion_venom',
  'lich_dust',
  'malyss_root_paste',
  'medium_spider_venom',
  'medusa_venom',
  'nitharit',
  'oil_of_taggit',
  'purple_worm_poison',
  'sassone_leaf_residue',
  'shadow_essence',
  'small_centipede_poison',
  'spell_poison',
  'terinav_root',
  'tiny_centipede_poison',
  'ungol_dust',
  'wyvern_poison'
];

/**
 * Canonical list of System Content JSON file descriptors for the `dnd35e` ruleset cartridge.
 * Multiple descriptors sharing the same `key` are shallow-merged by `loader.ts`, `tests/helpers.ts`, and `run-validator.ts`.
 */
export const DND35E_SYSTEM_CONTENT_FILES: ReadonlyArray<RulesetSystemFileDescriptor> = [
  ...CLASS_IDS.map((id) => ({ key: 'classes', filename: `classes/${id}.json` })),
  ...DOMAIN_IDS.map((id) => ({ key: 'domains', filename: `domains/${id}.json` })),
  ...DEITY_IDS.map((id) => ({ key: 'deities', filename: `deities/${id}.json` })),
  ...DISEASE_IDS.map((id) => ({ key: 'diseases', filename: `diseases/${id}.json` })),
  ...POISON_IDS.map((id) => ({ key: 'poisons', filename: `poisons/${id}.json` })),
  ...SKILL_IDS.map((id) => ({ key: 'skills', filename: `skills/${id}.json` })),
  ...SKILL_TRICK_IDS.map((id) => ({ key: 'skillTricks', filename: `skill_tricks/${id}.json` })),
  ...SOULMELD_IDS.map((id) => ({ key: 'soulmelds', filename: `soulmelds/${id}.json` })),
  ...FEAT_IDS.map((id) => ({ key: 'feats', filename: `feats/${id}.json` })),
  ...MANEUVER_IDS.map((id) => ({ key: 'maneuvers', filename: `maneuvers/${id}.json` })),
  ...PSIONIC_POWER_IDS.map((id) => ({ key: 'psionicPowers', filename: `psionic_powers/${id}.json` })),
  ...VESTIGE_IDS.map((id) => ({ key: 'vestiges', filename: `vestiges/${id}.json` })),
  ...SHADOW_MYSTERY_IDS.map((id) => ({ key: 'shadowMysteries', filename: `shadow_mysteries/${id}.json` })),
  ...TRUENAME_UTTERANCE_IDS.map((id) => ({ key: 'truenameUtterances', filename: `truename_utterances/${id}.json` })),
  ...SPELL_IDS.map((id) => ({ key: 'spells', filename: `spells/${id}.json` })),
  ...TEMPLATE_IDS.map((id) => ({ key: 'templates', filename: `templates/${id}.json` })),
  ...RACE_IDS.map((id) => ({ key: 'races', filename: `races/${id}.json` })),
  ...CREATURE_TYPE_IDS.map((id) => ({ key: 'creatureTypes', filename: `creature_types/${id}.json` })),
  ...SUBTYPE_IDS.map((id) => ({ key: 'subtypes', filename: `subtypes/${id}.json` })),
  ...ITEM_IDS.map((id) => ({ key: 'items', filename: `items/${id}.json` })),
  { key: 'itemEnhancements', filename: 'item_enhancements.json' },
  { key: 'craftingRules', filename: 'crafting_rules.json' },
  { key: 'stageTables', filename: 'stage_tables.json' },
  { key: 'speciesCompatibility', filename: 'species_compatibility.json' },
  { key: 'settlementCategories', filename: 'settlement_categories.json' },
  { key: 'demographicProfiles', filename: 'demographic_profiles.json' },
  { key: 'commandAuthority', filename: 'command_authority.json' },
  { key: 'leadershipTable', filename: 'leadership.json' },
  { key: 'familiars', filename: 'familiars.json' },
  { key: 'reincarnateTables', filename: 'reincarnate_tables.json' },
  ...CONDITION_IDS.map((id) => ({ key: 'conditionEffects', filename: `conditions/${id}.json` }))
];
