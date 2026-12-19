import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { normalizeAuditTitle, REPOSITORY_ROOT } from './source_inventory.ts';
import type { AuditArtifactIndex, AuditArtifactMatch, AuditDomainId } from './types.ts';

interface RegistryDefinition {
  readonly registry: string;
  readonly root: string;
  readonly domains: ReadonlySet<AuditDomainId>;
}

interface RawRegistryObject {
  readonly id: string;
  readonly name: string;
  readonly path: string;
}

interface ExplicitAlias {
  readonly sourceTitle: string;
  readonly artifactId: string;
}

const RULESET_ROOT = join(REPOSITORY_ROOT, 'public/data/rulesets/dnd35e');

const REGISTRIES: readonly RegistryDefinition[] = [
  { registry: 'classes', root: join(RULESET_ROOT, 'classes'), domains: new Set<AuditDomainId>(['classes']) },
  { registry: 'spells', root: join(RULESET_ROOT, 'spells'), domains: new Set<AuditDomainId>(['spells']) },
  { registry: 'feats', root: join(RULESET_ROOT, 'feats'), domains: new Set<AuditDomainId>(['feats']) },
  { registry: 'items', root: join(RULESET_ROOT, 'items'), domains: new Set<AuditDomainId>(['items']) },
  {
    registry: 'item_enhancements',
    root: join(RULESET_ROOT, 'item_enhancements.json'),
    domains: new Set<AuditDomainId>(['items'])
  },
  {
    registry: 'psionic_powers',
    root: join(RULESET_ROOT, 'psionic_powers'),
    domains: new Set<AuditDomainId>(['psionics'])
  },
  { registry: 'races', root: join(RULESET_ROOT, 'races'), domains: new Set<AuditDomainId>(['races', 'monsters']) },
  { registry: 'templates', root: join(RULESET_ROOT, 'templates'), domains: new Set<AuditDomainId>(['monsters']) },
  { registry: 'domains', root: join(RULESET_ROOT, 'domains'), domains: new Set<AuditDomainId>() },
  { registry: 'skills', root: join(RULESET_ROOT, 'skills'), domains: new Set<AuditDomainId>(['rules']) }
];

/**
 * Canonical skill pages are titled `Skill: <Name>`, while the Tier 3 skill registry stores the bare skill
 * name (`Handle Animal`). Matches the prefix on the raw title before `normalizeAuditTitle` strips colons.
 */
const RULES_SKILL_TITLE_REGEX = /^\s*skill:\s*(.+)$/i;

function rulesSkillTitleVariants(rawTitle: string): readonly string[] {
  const match = RULES_SKILL_TITLE_REGEX.exec(rawTitle);
  if (!match || !match[1]) return [];
  const stripped = normalizeAuditTitle(match[1]);
  return stripped.length > 0 ? [stripped] : [];
}

const CLASS_ALIASES: readonly ExplicitAlias[] = [{ sourceTitle: 'Jester (base)', artifactId: 'jesterbase' }];

const SPELL_ALIASES: readonly ExplicitAlias[] = [
  { sourceTitle: "Bigby's Grasping Hand", artifactId: 'grasping_hand' },
  { sourceTitle: "Bigby's Clenched Fist", artifactId: 'clenched_fist' },
  { sourceTitle: "BIGBY'S CRUSHING HAND", artifactId: 'crushing_hand' },
  { sourceTitle: 'Blade Tempest Invocation', artifactId: 'blade_tempest_invocation' },
  { sourceTitle: 'Custom Spell: Blade Tempest Invocation', artifactId: 'blade_tempest_invocation' },
  { sourceTitle: 'Hand of the Faithful / Hand of Torm', artifactId: 'hand_of_the_faithful' },
  { sourceTitle: 'Breath of Life', artifactId: 'breath_of_life' },
  { sourceTitle: 'Greater Dispel Magic', artifactId: 'greater_dispel_magic' },
  { sourceTitle: 'Dispel Magic, Greater / Dispelling, Greater', artifactId: 'greater_dispel_magic' },
  { sourceTitle: 'Greater Invisibility', artifactId: 'greater_invisibility' },
  { sourceTitle: 'Invisibility, Greater / Improved Invisibility', artifactId: 'greater_invisibility' },
  { sourceTitle: 'Mass Cure Critical Wounds', artifactId: 'cure_critical_wounds_mass' },
  { sourceTitle: 'Cure Critical Wounds, Mass', artifactId: 'cure_critical_wounds_mass' },
  { sourceTitle: 'Mass Cure Light Wounds', artifactId: 'cure_light_wounds_mass' },
  { sourceTitle: 'Cure Light Wounds, Mass / Healing Circle', artifactId: 'cure_light_wounds_mass' },
  { sourceTitle: 'Delay Disease', artifactId: 'delay_disease' },
  { sourceTitle: 'Arcane Focus: A copper piece Detect Tighmaevril', artifactId: 'detect_tighmaevril' },
  { sourceTitle: 'Awaken the Spirit (Crane Secret Spell)', artifactId: 'awaken_the_spirit' },
  { sourceTitle: 'Camouflage / Chameleon', artifactId: 'camouflage' },
  { sourceTitle: 'Greater Magic Fang', artifactId: 'greater_magic_fang' },
  { sourceTitle: 'Magic Fang, Greater', artifactId: 'greater_magic_fang' },
  { sourceTitle: 'Greater Magic Weapon', artifactId: 'greater_magic_weapon' },
  { sourceTitle: 'Magic Weapon, Greater', artifactId: 'greater_magic_weapon' },
  { sourceTitle: 'Greater Teleport', artifactId: 'greater_teleport' },
  { sourceTitle: 'Teleport, Greater', artifactId: 'greater_teleport' },
  { sourceTitle: 'Mass Heal', artifactId: 'heal_mass' },
  { sourceTitle: 'Heal, Mass', artifactId: 'heal_mass' },
  { sourceTitle: 'Mass Inflict Light Wounds', artifactId: 'inflict_light_wounds_mass' },
  { sourceTitle: 'Inflict Light Wounds, Mass', artifactId: 'inflict_light_wounds_mass' },
  { sourceTitle: "Irian's Light", artifactId: 'irians_light' },
  { sourceTitle: 'Lesser Restoration', artifactId: 'lesser_restoration' },
  { sourceTitle: 'Restoration, Lesser', artifactId: 'lesser_restoration' },
  { sourceTitle: 'Resist Energy, Mass', artifactId: 'mass_resist_energy' },
  { sourceTitle: 'Resist Energy, Mass / Resist Elements, Mass', artifactId: 'mass_resist_energy' },
  { sourceTitle: 'Reduce Person', artifactId: 'reduce_person' },
  { sourceTitle: 'Reduce Person / Reduce', artifactId: 'reduce_person' },
  { sourceTitle: 'Resistance, Superior', artifactId: 'superior_resistance' },
  { sourceTitle: 'Triadspell', artifactId: 'triadspell' },
  { sourceTitle: 'Crushing Hand', artifactId: 'crushing_hand' },
  { sourceTitle: 'Clenched Fist', artifactId: 'clenched_fist' }
];

const PSIONIC_ALIASES: readonly ExplicitAlias[] = [
  { sourceTitle: 'Defensive Precognition', artifactId: 'defensive_precognition' },
  { sourceTitle: 'Psionic Dominate', artifactId: 'psionic_dominate' },
  { sourceTitle: 'Psionic Teleport', artifactId: 'psionic_teleport' }
];

const RACE_ALIASES: readonly ExplicitAlias[] = [
  { sourceTitle: 'Drow', artifactId: 'drow' },
  { sourceTitle: 'Gray Dwarves', artifactId: 'duergar' },
  { sourceTitle: 'Duergar', artifactId: 'duergar' },
  { sourceTitle: 'Deep Gnomes', artifactId: 'svirfneblin' },
  { sourceTitle: 'Svirfneblin', artifactId: 'svirfneblin' },
  { sourceTitle: 'Dwarves', artifactId: 'dwarf' },
  { sourceTitle: 'Elves', artifactId: 'elf' },
  { sourceTitle: 'Gnomes', artifactId: 'gnome' },
  { sourceTitle: 'Humans', artifactId: 'human' },
  { sourceTitle: 'Halflings', artifactId: 'halfling' },
  { sourceTitle: 'Half-Elves', artifactId: 'half_elf' },
  { sourceTitle: 'Half-Orcs', artifactId: 'half_orc' },
  { sourceTitle: 'Aasimars', artifactId: 'aasimar' },
  { sourceTitle: 'Tieflings', artifactId: 'tiefling' },
  { sourceTitle: 'Abyssal Humans', artifactId: 'tiefling' },
  { sourceTitle: 'Bugbears', artifactId: 'bugbear' },
  { sourceTitle: 'Gargoyles', artifactId: 'gargoyle' },
  { sourceTitle: 'Gnolls', artifactId: 'gnoll' },
  { sourceTitle: 'Goblins', artifactId: 'goblin' },
  { sourceTitle: 'Hill Giants', artifactId: 'hill_giant' },
  { sourceTitle: 'Hobgoblins', artifactId: 'hobgoblin' },
  { sourceTitle: 'Kobolds', artifactId: 'kobold' },
  { sourceTitle: 'Mind Flayers', artifactId: 'mind_flayer' },
  { sourceTitle: 'Minotaurs', artifactId: 'minotaur' },
  { sourceTitle: 'Ogres', artifactId: 'ogre' },
  { sourceTitle: 'Orcs', artifactId: 'orc' },
  { sourceTitle: 'Stone Giants', artifactId: 'stone_giant' },
  { sourceTitle: 'Trolls', artifactId: 'troll' }
];

const ITEM_FAMILY_ALIASES: readonly ExplicitAlias[] = [
  { sourceTitle: 'Amulet of Health', artifactId: 'amulet_of_health_plus2' },
  { sourceTitle: 'Amulet of Health', artifactId: 'amulet_of_health_plus4' },
  { sourceTitle: 'Amulet of Health', artifactId: 'amulet_of_health_plus6' },
  { sourceTitle: 'Amulet of Mighty Fists', artifactId: 'amulet_of_mighty_fists_plus1' },
  { sourceTitle: 'Amulet of Mighty Fists', artifactId: 'amulet_of_mighty_fists_plus2' },
  { sourceTitle: 'Amulet of Mighty Fists', artifactId: 'amulet_of_mighty_fists_plus3' },
  { sourceTitle: 'Blinking', artifactId: 'ring_of_blinking' },
  { sourceTitle: 'Climbing', artifactId: 'ring_of_climbing' },
  { sourceTitle: 'Climbing, Improved', artifactId: 'ring_of_climbing_improved' },
  { sourceTitle: 'Evasion', artifactId: 'ring_of_evasion' },
  { sourceTitle: 'Feather Falling', artifactId: 'ring_of_feather_falling' },
  { sourceTitle: 'Freedom of Movement', artifactId: 'ring_of_freedom_of_movement' },
  { sourceTitle: 'Jumping', artifactId: 'ring_of_jumping' },
  { sourceTitle: 'Jumping, Improved', artifactId: 'ring_of_jumping_improved' },
  { sourceTitle: 'Protection', artifactId: 'ring_of_protection_plus1' },
  { sourceTitle: 'Protection', artifactId: 'ring_of_protection_plus2' },
  { sourceTitle: 'Protection', artifactId: 'ring_of_protection_plus3' },
  { sourceTitle: 'Sustenance', artifactId: 'ring_of_sustenance' },
  { sourceTitle: 'Swimming', artifactId: 'ring_of_swimming' },
  { sourceTitle: 'Swimming, Improved', artifactId: 'ring_of_swimming_improved' },
  { sourceTitle: 'Metamagic, Empower', artifactId: 'rod_of_metamagic_empower_lesser' },
  { sourceTitle: 'Metamagic, Enlarge', artifactId: 'rod_of_metamagic_enlarge_lesser' },
  { sourceTitle: 'Metamagic, Extend', artifactId: 'rod_of_metamagic_extend_lesser' },
  { sourceTitle: 'Metamagic, Maximize', artifactId: 'rod_of_metamagic_maximize_lesser' },
  { sourceTitle: 'Metamagic, Quicken', artifactId: 'rod_of_metamagic_quicken_lesser' },
  { sourceTitle: 'Metamagic, Silent', artifactId: 'rod_of_metamagic_silent_lesser' },
  { sourceTitle: 'Fortification', artifactId: 'fortification_light' },
  { sourceTitle: 'Fortification', artifactId: 'fortification_moderate' },
  { sourceTitle: 'Fortification', artifactId: 'fortification_heavy' },
  { sourceTitle: 'Spell Resistance', artifactId: 'spell_resistance_13' },
  { sourceTitle: 'Spell Resistance', artifactId: 'spell_resistance_15' },
  { sourceTitle: 'Spell Resistance', artifactId: 'spell_resistance_17' },
  { sourceTitle: 'Spell Resistance', artifactId: 'spell_resistance_19' }
];

const MONSTER_ALIASES: readonly ExplicitAlias[] = [
  { sourceTitle: 'SWARM RAT', artifactId: 'rat_swarm' },
  { sourceTitle: 'EAGLE GIANT', artifactId: 'giant_eagle' },
  { sourceTitle: 'GOLEM IRON', artifactId: 'iron_golem' },
  { sourceTitle: 'GOLEM STONE', artifactId: 'stone_golem' },
  { sourceTitle: 'GOLEM FLESH', artifactId: 'flesh_golem' },
  { sourceTitle: 'GOLEM CLAY', artifactId: 'clay_golem' },
  { sourceTitle: 'DEMON BALOR', artifactId: 'balor' },
  { sourceTitle: 'DEVIL PIT FIEND', artifactId: 'pit_fiend' },
  { sourceTitle: 'DEMON MARILITH', artifactId: 'marilith' },
  { sourceTitle: 'DWARF DUERGAR', artifactId: 'duergar' },
  { sourceTitle: 'ELF DROW', artifactId: 'drow' },
  { sourceTitle: 'Drow', artifactId: 'drow' },
  { sourceTitle: 'GIANT HILL', artifactId: 'hill_giant' },
  { sourceTitle: 'DEVIL BEARDED BARBAZU', artifactId: 'bearded_devil' },
  { sourceTitle: 'DEMON VROCK', artifactId: 'vrock' },
  { sourceTitle: 'DEMON DRETCH', artifactId: 'dretch' },
  { sourceTitle: 'ARCHON LANTERN', artifactId: 'lantern_archon' },
  { sourceTitle: 'OOZE GELATINOUS CUBE', artifactId: 'gelatinous_cube' },
  { sourceTitle: 'Monstrous Spider', artifactId: 'giant_spider' },
  { sourceTitle: 'Monstrous Scorpion', artifactId: 'monstrous_scorpion' }
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRegistryFileObjects(path: string): readonly RawRegistryObject[] {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  if (!isRecord(parsed)) return [];
  const relativePath = relative(REPOSITORY_ROOT, path).split(sep).join('/');
  const objects: RawRegistryObject[] = [];
  for (const [key, value] of Object.entries(parsed)) {
    if (!isRecord(value)) continue;
    const id =
      typeof value['id'] === 'string'
        ? value['id']
        : typeof value['templateId'] === 'string'
          ? value['templateId']
          : key;
    const name = typeof value['name'] === 'string' ? value['name'] : '';
    if (!id || !name) continue;
    objects.push({ id, name, path: relativePath });
  }
  return objects;
}

function readRegistryObjects(definition: RegistryDefinition): readonly RawRegistryObject[] {
  if (!existsSync(definition.root)) return [];
  if (statSync(definition.root).isFile()) {
    return definition.root.endsWith('.json') ? readRegistryFileObjects(definition.root) : [];
  }
  const objects: RawRegistryObject[] = [];
  for (const fileName of readdirSync(definition.root).sort()) {
    if (!fileName.endsWith('.json')) continue;
    objects.push(...readRegistryFileObjects(join(definition.root, fileName)));
  }
  return objects;
}

function makeArtifactMatch(registry: string, object: RawRegistryObject): AuditArtifactMatch {
  return {
    registry,
    artifactId: object.id,
    artifactName: object.name,
    artifactPath: object.path,
    matchKind: 'exact'
  };
}

function addIndexMatch(
  index: Map<AuditDomainId, Map<string, AuditArtifactMatch[]>>,
  domains: ReadonlySet<AuditDomainId>,
  normalizedTitle: string,
  match: AuditArtifactMatch
): void {
  for (const domain of domains) {
    const domainTitleMap = index.get(domain) ?? new Map<string, AuditArtifactMatch[]>();
    const matches = domainTitleMap.get(normalizedTitle) ?? [];
    matches.push(match);
    domainTitleMap.set(normalizedTitle, matches);
    index.set(domain, domainTitleMap);
  }
}

/** Builds the exact-title artifact index used by the deterministic audit generator. */
export function buildArtifactIndex(): AuditArtifactIndex {
  const exactMutable = new Map<AuditDomainId, Map<string, AuditArtifactMatch[]>>();
  const byRegistry = new Map<string, AuditArtifactMatch[]>();

  for (const definition of REGISTRIES) {
    const objects = readRegistryObjects(definition);
    byRegistry.set(
      definition.registry,
      objects.map((object) => makeArtifactMatch(definition.registry, object))
    );

    for (const object of objects) {
      addIndexMatch(
        exactMutable,
        definition.domains,
        normalizeAuditTitle(object.name),
        makeArtifactMatch(definition.registry, object)
      );
    }
  }

  const exactByDomain = new Map<AuditDomainId, ReadonlyMap<string, readonly AuditArtifactMatch[]>>();
  for (const [domain, titleMap] of exactMutable) exactByDomain.set(domain, titleMap);

  return { exactByDomain, byRegistry };
}

/** Finds deterministic source-to-game artifact candidates without making semantic parity claims. */
export function findArtifactMatches(
  domain: AuditDomainId,
  title: string,
  artifactIndex: AuditArtifactIndex
): readonly AuditArtifactMatch[] {
  const normalized = normalizeAuditTitle(title);
  const exactMatches = artifactIndex.exactByDomain.get(domain)?.get(normalized);
  if (exactMatches && exactMatches.length > 0) {
    return exactMatches.map((match) => ({ ...match, matchKind: 'exact' as const }));
  }

  if (domain === 'rules') {
    for (const variant of rulesSkillTitleVariants(title)) {
      const skillMatches = artifactIndex.exactByDomain.get('rules')?.get(variant);
      if (skillMatches && skillMatches.length > 0) {
        return skillMatches.map((match) => ({ ...match, matchKind: 'exact' as const }));
      }
    }
  }

  const aliases = resolveAliasesForDomain(domain);
  const aliasIds = aliases
    .filter((alias) => normalizeAuditTitle(alias.sourceTitle) === normalized)
    .map((alias) => alias.artifactId);
  if (aliasIds.length > 0) {
    return artifactsById(domain, aliasIds, artifactIndex).map((match) => ({ ...match, matchKind: 'alias' as const }));
  }

  if (domain === 'items') {
    const relatedMatches = findRelatedItemFamilyMatches(normalized, artifactIndex);
    if (relatedMatches.length > 0) return relatedMatches;
  }

  return [];
}

/** Removes item enhancement bonuses and non-semantic parenthetical qualifiers for family comparison. */
function stripItemQualifiers(value: string): string {
  const withoutEnhancements = value
    .replace(/^\s*\+\s*\d+\s+/u, '')
    .replace(/\s*\+\s*\d+(?:\s*\+\s*\d+)*\s*$/u, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .trim();
  return normalizeAuditTitle(withoutEnhancements);
}

/** Finds item enhancement or packaging variants that share the canonical source item family. */
function findRelatedItemFamilyMatches(
  normalizedTitle: string,
  artifactIndex: AuditArtifactIndex
): readonly AuditArtifactMatch[] {
  const itemMatches = artifactIndex.byRegistry.get('items') ?? [];
  const strippedSourceTitle = stripItemQualifiers(normalizedTitle);
  const familyMatches: AuditArtifactMatch[] = [];

  for (const match of itemMatches) {
    const strippedArtifactTitle = stripItemQualifiers(match.artifactName);
    if (strippedArtifactTitle.length === 0) continue;
    if (strippedArtifactTitle !== strippedSourceTitle) continue;
    familyMatches.push({ ...match, matchKind: 'related' as const });
  }

  return familyMatches;
}

function resolveAliasesForDomain(domain: AuditDomainId): readonly ExplicitAlias[] {
  if (domain === 'classes') return CLASS_ALIASES;
  if (domain === 'spells') return SPELL_ALIASES;
  if (domain === 'psionics') return PSIONIC_ALIASES;
  if (domain === 'races') return RACE_ALIASES;
  if (domain === 'monsters') return MONSTER_ALIASES;
  if (domain === 'items') return ITEM_FAMILY_ALIASES;
  return [];
}

function artifactsById(
  domain: AuditDomainId,
  ids: readonly string[],
  artifactIndex: AuditArtifactIndex
): readonly AuditArtifactMatch[] {
  const idSet = new Set(ids);
  const aggregated: AuditArtifactMatch[] = [];
  for (const registry of domainToRegistries(domain)) {
    const matches = artifactIndex.byRegistry.get(registry) ?? [];
    for (const match of matches) {
      if (idSet.has(match.artifactId)) aggregated.push(match);
    }
  }
  return aggregated;
}

function domainToRegistries(domain: AuditDomainId): readonly string[] {
  if (domain === 'classes') return ['classes'];
  if (domain === 'spells') return ['spells'];
  if (domain === 'feats') return ['feats'];
  if (domain === 'items') return ['items', 'item_enhancements'];
  if (domain === 'psionics') return ['psionic_powers'];
  if (domain === 'races') return ['races'];
  if (domain === 'monsters') return ['races', 'templates'];
  if (domain === 'rules') return ['skills'];
  return [];
}

/** Reports whether a domain has any direct live artifact registry for normalized title matching. */
export function domainHasDirectArtifactRegistry(domain: AuditDomainId): boolean {
  return (
    domain === 'classes' ||
    domain === 'spells' ||
    domain === 'feats' ||
    domain === 'items' ||
    domain === 'psionics' ||
    domain === 'races' ||
    domain === 'monsters' ||
    domain === 'rules'
  );
}
