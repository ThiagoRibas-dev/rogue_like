/**
 * @file Static consumer index scanned from `src/**` combined with canonical tag registries
 * from `protocol_keys.constants.ts` to identify dead tags, prefix drift, and ID-wired features.
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  DND35E_ABILITY_TAG,
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_COMPONENT_TAG,
  DND35E_CREATURE_TYPE_TAG,
  DND35E_DELIVERY_TAG,
  DND35E_DETECT_KEY,
  DND35E_ENERGY_BYPASS_TAG,
  DND35E_FEATURE_TAG,
  DND35E_IMMUNITY_KEY,
  DND35E_INCARNUM_KEY,
  DND35E_LIFECYCLE_KEY,
  DND35E_MARTIAL_STANCE_TAG,
  DND35E_PACT_KEY,
  DND35E_POOL_TAG,
  DND35E_PROFICIENCY_TAG,
  DND35E_PSIONICS_KEY,
  DND35E_RELATION_TAG,
  DND35E_RITUAL_TAG,
  DND35E_RULE_KEY,
  DND35E_SHADOW_MAGIC_KEY,
  DND35E_STATUS_TAG,
  DND35E_STEAL_ARCANA_TAG,
  DND35E_SUBTYPE_TAG,
  DND35E_TAINT_TAG,
  DND35E_TEMPORAL_TAG,
  DND35E_TERRAIN_TAG,
  DND35E_TRANSIT_LOCK_TAG,
  DND35E_TRUENAME_KEY,
  DND35E_VECTOR_TAG,
  DND35E_WIELDING_TAG,
  VALID_DND35E_ALIGNMENT_TAGS,
  VALID_DND35E_ARMOR_TAGS,
  VALID_DND35E_LOAD_TAGS,
  VALID_DND35E_TRAIT_TAGS
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';

/** Prefixes that dynamically bind open registry IDs or structured values in engine resolvers. */
export const OPEN_DYNAMIC_TAG_PREFIXES: ReadonlySet<string> = new Set<string>([
  'ability:',
  'action:',
  'age_category:',
  'age_category_rank:',
  'ammo:',
  'aoo:',
  'arcana:',
  'attack:',
  'aura:',
  'biome:',
  'boon:',
  'chakra:',
  'class:',
  'class_selection:',
  'classification:',
  'companion:',
  'companion_ability:',
  'component:',
  'condition:',
  'crystal:',
  'deity:',
  'deity_favored_weapon:',
  'deity_offers_domain:',
  'delivery:',
  'crit_bypass_immune:',
  'descriptor:',
  'discipline:',
  'domain:',
  'effect:',
  'energy_resistance:',
  'env:',
  'feat:',
  'feat_category:',
  'feature:',
  'flight:',
  'form:',
  'free_skill:',
  'heritage:',
  'item:',
  'light:',
  'light_radius_ft:',
  'magic:',
  'maneuver:',
  'mantle:',
  'martial_stance:',
  'material:',
  'metamagic_rod:',
  'natural_limb:',
  'natural_limb_magic:',
  'origin:',
  'pact:',
  'patron_vestige:',
  'pla:',
  'planar_phase:',
  'poison_source:',
  'pool:',
  'pool_active:',
  'proficiency:',
  'psionic:',
  'race:',
  'relation:',
  'relic:',
  'ritual:',
  'school:',
  'sense_range:',
  'shadow:',
  'settlement:',
  'shield:',
  'size:',
  'skill:',
  'skill_context:',
  'skill_ranks_5plus:',
  'skill_trick:',
  'sla:',
  'slot:',
  'sneak_bypass_crit_immune:',
  'soulmeld:',
  'source:',
  'special_attack:',
  'species:',
  'spell:',
  'stance:',
  'status:',
  'subschool:',
  'substance:',
  'subtype:',
  'suspend_status_tag:',
  'taint:',
  'temporal:',
  'terrain:',
  'tradition:',
  'transaction:',
  'transit_blocked:',
  'transit_lock:',
  'truename:',
  'type:',
  'unarmed_bypass:',
  'unarmed_damage_type:',
  'vector:',
  'vestige:',
  'weapon:',
  'weapon_bypass:',
  'wielding:'
]);

/** Canonical immunity tokens accepted under `immune:` or `immunities[]`. */
export const CANONICAL_IMMUNITY_TOKENS: ReadonlySet<string> = new Set<string>([
  ...Object.values(DND35E_IMMUNITY_KEY),
  'acid',
  'bleed',
  'charms',
  'cold',
  'compulsion',
  'critical',
  'drowning',
  'electricity',
  'fear',
  'fire',
  'flanking',
  'gas',
  'inhaled_poison',
  'magical_sleep',
  'nonlethal',
  'petrification',
  'polymorph',
  'sonic',
  'stun',
  'suffocation'
]);

/** Canonical `RuleOverride.ruleKey` values declared in `protocol_keys.constants.ts`. */
export const CANONICAL_RULE_KEYS: ReadonlySet<string> = new Set<string>(Object.values(DND35E_RULE_KEY));

/** Canonical exact colon-prefixed tags declared in `protocol_keys.constants.ts`. */
export const CANONICAL_PROTOCOL_TAGS: ReadonlySet<string> = new Set<string>([
  ...VALID_DND35E_TRAIT_TAGS,
  ...VALID_DND35E_ARMOR_TAGS,
  ...VALID_DND35E_LOAD_TAGS,
  ...VALID_DND35E_ALIGNMENT_TAGS,
  ...Object.values(DND35E_CREATURE_TYPE_TAG),
  ...Object.values(DND35E_SUBTYPE_TAG),
  ...Object.values(DND35E_FEATURE_TAG),
  ...Object.values(DND35E_STATUS_TAG),
  ...Object.values(DND35E_PROFICIENCY_TAG),
  ...Object.values(DND35E_WIELDING_TAG),
  ...Object.values(DND35E_COMBAT_EFFECT_TAG),
  ...Object.values(DND35E_POOL_TAG),
  ...Object.values(DND35E_ABILITY_TAG),
  ...Object.values(DND35E_TERRAIN_TAG),
  ...Object.values(DND35E_TAINT_TAG),
  ...Object.values(DND35E_STEAL_ARCANA_TAG),
  ...Object.values(DND35E_RITUAL_TAG),
  ...Object.values(DND35E_DELIVERY_TAG),
  ...Object.values(DND35E_TEMPORAL_TAG),
  ...Object.values(DND35E_TRANSIT_LOCK_TAG),
  ...Object.values(DND35E_ENERGY_BYPASS_TAG),
  ...Object.values(DND35E_RELATION_TAG),
  ...Object.values(DND35E_VECTOR_TAG),
  ...Object.values(DND35E_MARTIAL_STANCE_TAG),
  ...Object.values(DND35E_COMPONENT_TAG),
  DND35E_DETECT_KEY.SenseDetectMagic,
  DND35E_DETECT_KEY.SenseDetectEvil,
  DND35E_DETECT_KEY.SenseDetectGood,
  DND35E_DETECT_KEY.SenseDetectLaw,
  DND35E_DETECT_KEY.SenseDetectChaos,
  DND35E_LIFECYCLE_KEY.TagPermanentEffect,
  DND35E_LIFECYCLE_KEY.TagDismissibleEffect,
  DND35E_PACT_KEY.TagBoundVestige,
  DND35E_SHADOW_MAGIC_KEY.TagShadowcaster,
  DND35E_TRUENAME_KEY.TagTruenamer,
  DND35E_PSIONICS_KEY.TagNaturallyPsionic,
  DND35E_PSIONICS_KEY.TagPsionicSubtype,
  DND35E_PSIONICS_KEY.TagPsionicallyFocused,
  DND35E_PSIONICS_KEY.MetapsionicTagTransdimensional,
  DND35E_INCARNUM_KEY.MindBladeWeaponTag,
  'senses:see_invisibility',
  'senses:true_seeing',
  'senses:detect_magic',
  'senses:detect_evil'
]);

/** Static index of string literals consumed in `src/**` runtime code. */
export interface SrcConsumerIndex {
  readonly consumedColonTags: ReadonlySet<string>;
  readonly consumedFeatureIds: ReadonlySet<string>;
  readonly consumedRuleKeys: ReadonlySet<string>;
  readonly consumedStringLiterals: ReadonlySet<string>;
}

const STRING_LITERAL_REGEX = /['"]([a-z0-9_:+.-]{2,80})['"]/g;

function walkTsFiles(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkTsFiles(full, out);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
}

/**
 * Builds a static index of protocol tags, feature IDs, and rule keys referenced in `src/`.
 * Excludes `system_content_*_ids.ts` manifest lists so pure content ID arrays do not masquerade as consumers.
 *
 * @param projectRoot Absolute path to the repository root.
 * @returns Populated `SrcConsumerIndex`.
 */
export function buildSrcConsumerIndex(projectRoot: string): SrcConsumerIndex {
  const srcRoot = join(projectRoot, 'src');
  const files: string[] = [];
  walkTsFiles(srcRoot, files);

  const consumedColonTags = new Set<string>(CANONICAL_PROTOCOL_TAGS);
  const consumedFeatureIds = new Set<string>();
  const consumedRuleKeys = new Set<string>(CANONICAL_RULE_KEYS);
  const consumedStringLiterals = new Set<string>();

  for (const fullPath of files) {
    const rel = relative(projectRoot, fullPath).replace(/\\/g, '/');
    if (rel.includes('/system_content_') && rel.endsWith('.ts')) continue;

    const text = readFileSync(fullPath, 'utf-8');
    STRING_LITERAL_REGEX.lastIndex = 0;
    let match: RegExpExecArray | null = STRING_LITERAL_REGEX.exec(text);
    while (match !== null) {
      const lit = match[1];
      if (lit !== undefined) {
        consumedStringLiterals.add(lit);
        if (lit.includes(':')) {
          consumedColonTags.add(lit);
          if (lit.startsWith('feature:') && lit.length > 'feature:'.length) {
            consumedFeatureIds.add(lit.slice('feature:'.length));
          }
          if (lit.startsWith('trait:') && lit.length > 'trait:'.length) {
            consumedFeatureIds.add(lit.slice('trait:'.length));
          }
        }
        if (rel.startsWith('src/rulesets/dnd35e/') && !rel.endsWith('_validator.ts')) {
          if (lit.includes('_') && !lit.includes(':')) {
            consumedRuleKeys.add(lit);
          }
        }
      }
      match = STRING_LITERAL_REGEX.exec(text);
    }
  }

  return {
    consumedColonTags,
    consumedFeatureIds,
    consumedRuleKeys,
    consumedStringLiterals
  };
}
