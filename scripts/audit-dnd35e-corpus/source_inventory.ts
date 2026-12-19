import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AuditDomainId, AuditSourceQuality } from './types.ts';

export const REPOSITORY_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
export const CORPUS_ROOT = join(REPOSITORY_ROOT, 'docs/dnd35e/corpus');
export const COMPENDIUM_ROOT = join(CORPUS_ROOT, 'compendium');
export const RULES_ROOT = join(CORPUS_ROOT, 'rules');

export interface DomainSourceDefinition {
  readonly id: AuditDomainId;
  readonly root: string;
  readonly excludedDirectoryNames: ReadonlySet<string>;
  readonly excludedFileNames: ReadonlySet<string>;
}

export interface SourceDocument {
  readonly path: string;
  readonly sourcePath: string;
  readonly text: string;
  readonly heading: string;
  readonly subdomain: string;
}

export interface ExtractedSourceEntry {
  readonly title: string;
  readonly sourcePath: string;
  readonly sourceAnchor: string | null;
  readonly sourceAliases: readonly string[];
  readonly sourceQualifier: string | null;
  readonly sourceProvenance: string | null;
  readonly sourceQuality: AuditSourceQuality;
  readonly limitations: readonly string[];
  readonly sourceDocument: string;
}

const EXCLUDED_SOURCE_DIRECTORIES = new Set(['sources', '_class_lists', '_source']);
const EXCLUDED_READMES = new Set(['README.md']);

const MONSTER_STATBLOCK_FIELDS: readonly { readonly label: string; readonly pattern: RegExp }[] = [
  { label: 'Hit Dice:', pattern: /(?:\*\*)?Hit Dice(?:\*\*)?:/im },
  { label: 'Armor Class:', pattern: /(?:\*\*)?Armor Class(?:\*\*)?:/im },
  { label: 'Attack:', pattern: /(?:\*\*)?(?:Full )?Attack(?:\*\*)?:/im },
  { label: 'Saves:', pattern: /(?:\*\*)?Saves(?:\*\*)?:/im },
  { label: 'Abilities:', pattern: /(?:\*\*)?Abilities(?:\*\*)?:/im },
  { label: 'Challenge Rating:', pattern: /(?:\*\*)?Challenge Rating(?:\*\*)?:/im }
];

const DOMAIN_SOURCES: readonly DomainSourceDefinition[] = [
  {
    id: 'classes',
    root: join(COMPENDIUM_ROOT, 'classes'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'spells',
    root: join(COMPENDIUM_ROOT, 'spells'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'feats',
    root: join(COMPENDIUM_ROOT, 'feats'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'items',
    root: join(COMPENDIUM_ROOT, 'items'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'psionics',
    root: join(COMPENDIUM_ROOT, 'psionics'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'monsters',
    root: join(COMPENDIUM_ROOT, 'monsters'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'races',
    root: join(COMPENDIUM_ROOT, 'races'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'deities',
    root: join(COMPENDIUM_ROOT, 'deities'),
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  },
  {
    id: 'rules',
    root: RULES_ROOT,
    excludedDirectoryNames: EXCLUDED_SOURCE_DIRECTORIES,
    excludedFileNames: EXCLUDED_READMES
  }
];

/** Normalizes a source or registry title for deterministic exact matching. */
export function normalizeAuditTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/[^a-z0-9]+/g, '');
}

/** Returns a repository-relative POSIX path. */
export function toRepositoryPath(path: string): string {
  return relative(REPOSITORY_ROOT, path).split(sep).join('/');
}

/** Normalizes a source heading into its game-facing base title by removing feat source qualifiers. */
export function normalizeFeatTitle(value: string): string {
  return value
    .replace(/\s*\[[^\]]*\]\s*$/u, '')
    .replace(/\[[^\]]*\]/gu, ' ')
    .trim();
}

/** Returns a deterministic slug for locating an entry in an aggregate Markdown source. */
export function slugAnchor(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function readDirectoryDocuments(
  root: string,
  excludedDirectoryNames: ReadonlySet<string>,
  excludedFileNames: ReadonlySet<string>
): readonly SourceDocument[] {
  if (!existsSync(root)) return [];
  const documents: SourceDocument[] = [];

  const visit = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const path = join(directory, name);
      const stats = statSync(path);
      if (stats.isDirectory()) {
        if (!excludedDirectoryNames.has(name)) visit(path);
        continue;
      }
      if (!stats.isFile() || !name.toLowerCase().endsWith('.md')) continue;
      if (excludedFileNames.has(name)) continue;
      const text = readFileSync(path, 'utf8');
      const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim() ?? name.replace(/\.md$/i, '');
      const pathParts = relative(root, path).split(sep);
      documents.push({
        path,
        sourcePath: toRepositoryPath(path),
        text,
        heading,
        subdomain: pathParts.length > 1 ? (pathParts[0] ?? 'root') : 'root'
      });
    }
  };

  visit(root);
  return documents;
}

function makeExtractedEntry(
  document: SourceDocument,
  title: string,
  sourceAliases: readonly string[],
  sourceQualifier: string | null,
  sourceQuality: AuditSourceQuality,
  limitations: readonly string[],
  sourceAnchor: string | null = null
): ExtractedSourceEntry {
  return {
    title,
    sourcePath: document.sourcePath,
    sourceAnchor,
    sourceAliases,
    sourceQualifier,
    sourceProvenance: parseSourceProvenance(document),
    sourceQuality,
    limitations,
    sourceDocument: document.sourcePath
  };
}

/** Extracts canonical publication provenance without relying on mutable repository paths. */
function parseSourceProvenance(document: SourceDocument): string | null {
  const parentheticalSource = /\*\(Source:\s*([^)]+)\)\*/u.exec(document.text)?.[1]?.trim();
  if (parentheticalSource && parentheticalSource.length > 0) return normalizeQualifier(parentheticalSource);
  const extractedFrom = /-\s*Extracted from:\s*📄\s*(.+)$/m.exec(document.text)?.[1]?.trim();
  if (extractedFrom && extractedFrom.length > 0) return normalizeQualifier(extractedFrom.replace(/\.md$/iu, ''));
  return null;
}

function parseSourceQualifier(document: SourceDocument, heading: string): string | null {
  const headingQualifier = /\[([^\]]*)\]/u.exec(heading)?.[1]?.trim();
  if (headingQualifier && headingQualifier.length > 0) return normalizeQualifier(headingQualifier);
  const parentheticalSource = /\*\(Source:\s*([^)]+)\)\*/u.exec(document.text)?.[1]?.trim();
  if (parentheticalSource && parentheticalSource.length > 0) return normalizeQualifier(parentheticalSource);
  const extractedFrom = /-\s*Extracted from:\s*📄\s*(.+)$/m.exec(document.text)?.[1]?.trim();
  if (extractedFrom && extractedFrom.length > 0) return normalizeQualifier(extractedFrom.replace(/\.md$/iu, ''));
  return null;
}

function normalizeQualifier(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isEpicClassAggregate(document: SourceDocument): boolean {
  return (
    document.sourcePath.endsWith('/classes/epic/epic-classes.md') ||
    document.sourcePath.endsWith('/classes/epic/epic-prestige-classes.md')
  );
}

function isAcademicPrestigePage(document: SourceDocument): boolean {
  return /\[Academic Prestige\]/u.test(document.text.slice(0, 120));
}

/** Separates aggregate race lists into subrace options and by-book provenance aliases. */
function argparseRaceBullets(lines: readonly string[]): {
  readonly subraceTitles: readonly string[];
  readonly bookTitles: readonly string[];
} {
  const subraceTitles: string[] = [];
  const bookTitles: string[] = [];
  let currentSection = 'top';

  for (const line of lines) {
    if (line.startsWith('### RACES (By Subraces)')) {
      currentSection = 'subrace';
      continue;
    }
    if (line.startsWith('### RACES (By Book)')) {
      currentSection = 'book';
      continue;
    }
    if (line.startsWith('#') && !line.startsWith('####')) {
      currentSection = 'outside';
      continue;
    }
    const match = /^\s*[-*+]\s+(?:\[([^\]]+)\]|([^[\]]+))/.exec(line);
    if (!match) continue;
    const title = (match[1] ?? match[2])?.trim();
    if (!title) continue;
    if (currentSection === 'subrace') subraceTitles.push(title);
    if (currentSection === 'book') bookTitles.push(title);
  }

  return { subraceTitles, bookTitles };
}

function classTitle(document: SourceDocument): string {
  const frontmatterTitle = /^title:\s*SRD\s*-\s*(.+)$/m.exec(document.text)?.[1]?.trim();
  if (frontmatterTitle) return frontmatterTitle;
  const subHeading = /^###\s+([A-Z][A-Z '\-]+)$/m.exec(document.text)?.[1]?.trim();
  if (subHeading) return subHeading;
  return document.heading;
}

function classifyBaseDocumentQuality(
  domain: AuditDomainId,
  document: SourceDocument
): { readonly quality: AuditSourceQuality; readonly limitations: readonly string[] } {
  const text = document.text;
  const limitations: string[] = [];

  if (/adjacent spell|unrelated spell|source extraction/i.test(text)) {
    limitations.push('Source text references unrelated extracted material.');
    return { quality: 'contaminated', limitations };
  }

  if (/[�]/.test(text)) limitations.push('Contains replacement-character corruption in source text.');

  if (domain === 'classes' && isAcademicPrestigePage(document)) {
    limitations.push(
      'Academic prestige class page contains level plus one partial table; full class feature mechanics are not isolated.'
    );
    return { quality: 'partial', limitations };
  }

  switch (domain) {
    case 'classes': {
      const hasClassShape = /Hit Die/m.test(text) && /Class Features|Game Rule Information/m.test(text);
      if (!hasClassShape) limitations.push('Class feature data is incomplete or uses a non-canonical document shape.');
      return { quality: hasClassShape ? 'complete' : 'partial', limitations };
    }
    case 'spells': {
      if (/No description available/i.test(text))
        limitations.push('Source explicitly reports that no description is available.');
      if (!/^##\s+Description\s*$/m.test(text)) limitations.push('No isolated Description section is present.');
      return { quality: limitations.length === 0 ? 'complete' : 'partial', limitations };
    }
    case 'feats': {
      if (!/\*\*Benefit:\*\*/m.test(text)) limitations.push('A canonical Benefit section is absent or malformed.');
      return { quality: limitations.length === 0 ? 'complete' : 'partial', limitations };
    }
    case 'items': {
      const isOverview = /^(Aura|Wondrous Items|Other Considerations|0-Level Spells)$/i.test(document.heading);
      if (isOverview) {
        limitations.push('Reference/creation overview rather than a concrete catalog item.');
        return { quality: 'reference', limitations };
      }
      if (!/\bCL\s+\d/i.test(text)) limitations.push('Caster-level metadata is absent from the extracted source.');
      if (!/\bPrice\b/.test(text)) limitations.push('Price metadata is absent from the extracted source.');
      return { quality: limitations.length === 0 ? 'complete' : 'partial', limitations };
    }
    case 'psionics': {
      const missingFields = [
        'Level:',
        'Display:',
        'Manifesting Time:',
        'Range:',
        'Effect:',
        'Duration:',
        'Saving Throw:',
        'Power Resistance:',
        'Power Points:'
      ].filter((field) => !text.includes(field));
      for (const field of missingFields) limitations.push(`Canonical psionic metadata field missing: ${field}`);
      return { quality: missingFields.length === 0 ? 'complete' : 'partial', limitations };
    }
    case 'monsters': {
      const missingFields = MONSTER_STATBLOCK_FIELDS.filter(({ pattern }) => !pattern.test(text)).map(
        ({ label }) => label
      );
      if (missingFields.length === 0) {
        return { quality: 'complete', limitations };
      }
      if (missingFields.length <= 3) {
        limitations.push(`Partial SRD stat block; missing core field(s): ${missingFields.join(', ')}.`);
        return { quality: 'partial', limitations };
      }
      limitations.push(
        'Sparse extracted stat-block stub; complete ability scores, attacks, saves, skills, feats, and special qualities are unavailable.'
      );
      return { quality: 'stub', limitations };
    }
    case 'races':
      limitations.push(
        'Race is named in an aggregate index; its linked legacy race description is not present in this canonical compendium file.'
      );
      return { quality: 'partial', limitations };
    case 'deities':
      return { quality: 'complete', limitations };
    case 'rules': {
      if (!/^##\s+Mechanics\s*$/m.test(text)) limitations.push('The canonical isolated Mechanics section is absent.');
      return { quality: limitations.length === 0 ? 'complete' : 'partial', limitations };
    }
  }
}

function extractClassEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  const entries: ExtractedSourceEntry[] = [];

  for (const document of documents) {
    if (isEpicClassAggregate(document)) {
      for (const heading of document.text.matchAll(/^###\s+(.+)$/gm)) {
        const title = heading[1]?.trim();
        if (!title) continue;
        entries.push(
          makeExtractedEntry(
            document,
            title,
            [],
            parseSourceQualifier(document, title),
            'partial',
            [
              'Epic progression page contains level 21+ continuation only; base-class rules are referenced rather than repeated.'
            ],
            slugAnchor(title)
          )
        );
      }
      continue;
    }

    const classification = classifyBaseDocumentQuality('classes', document);
    entries.push(
      makeExtractedEntry(
        document,
        classTitle(document),
        [document.heading],
        parseSourceQualifier(document, document.heading),
        classification.quality,
        classification.limitations
      )
    );
  }

  return entries;
}

function hasFeatBookShape(document: SourceDocument): boolean {
  const matches = [...document.text.matchAll(/^#####\s+(.+)$/gm)];
  return matches.length > 3;
}

function extractFeatEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  return documents
    .filter((document) => !hasFeatBookShape(document))
    .map((document) => {
      const baseTitle = normalizeFeatTitle(document.heading);
      const bracketQualifier = /\[([^\]]*)\]/u.exec(document.heading)?.[1]?.trim();
      const sourceQualifier = parseSourceQualifier(document, document.heading);
      const classification = classifyBaseDocumentQuality('feats', document);
      return makeExtractedEntry(
        document,
        baseTitle,
        bracketQualifier && bracketQualifier.length > 0 ? [document.heading] : [],
        sourceQualifier,
        classification.quality,
        classification.limitations
      );
    });
}

function extractItemEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  return documents.map((document) => {
    const classification = classifyBaseDocumentQuality('items', document);
    return makeExtractedEntry(
      document,
      document.heading,
      [],
      parseSourceQualifier(document, document.heading),
      classification.quality,
      classification.limitations
    );
  });
}

function extractPsionicEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  return documents.map((document) => {
    const classification = classifyBaseDocumentQuality('psionics', document);
    return makeExtractedEntry(
      document,
      document.heading,
      [],
      parseSourceQualifier(document, document.heading),
      classification.quality,
      classification.limitations
    );
  });
}

function extractMonsterEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  return documents.map((document) => {
    const classification = classifyBaseDocumentQuality('monsters', document);
    return makeExtractedEntry(
      document,
      document.heading,
      [],
      parseSourceQualifier(document, document.heading),
      classification.quality,
      classification.limitations
    );
  });
}

function extractRaceEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  const entries: ExtractedSourceEntry[] = [];
  for (const document of documents) {
    const { subraceTitles, bookTitles } = argparseRaceBullets(document.text.split(/\r?\n/));
    const seen = new Set<string>();

    const addEntry = (title: string, occurrenceLabel: string): void => {
      const normalized = normalizeAuditTitle(title);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      entries.push(
        makeExtractedEntry(
          document,
          title,
          [occurrenceLabel],
          normalizeQualifier(occurrenceLabel),
          'partial',
          [
            'Race is named in an aggregate index; its linked legacy race description is not present in this canonical compendium file.'
          ],
          slugAnchor(title)
        )
      );
    };

    for (const title of subraceTitles) addEntry(title, 'RACES (By Subraces)');
    for (const title of bookTitles) addEntry(title, 'RACES (By Book)');
  }
  return entries;
}

function extractDeityEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  const rankTokens = new Set([
    'greater diety',
    'intermediate diety',
    'lesser diety',
    'demigod',
    'demon lord',
    'greater deity',
    'intermediate deity',
    'lesser deity'
  ]);

  return documents.flatMap((document) => {
    const lines = document.text.split(/\r?\n/);
    const output: ExtractedSourceEntry[] = [];

    for (const line of lines) {
      const match = /^\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|$/u.exec(line);
      if (!match) continue;
      const title = match[1]?.trim() ?? '';
      const rank = match[2]?.trim() ?? '';
      if (!title || !rankTokens.has(rank.toLowerCase())) continue;
      output.push(
        makeExtractedEntry(
          document,
          title,
          [],
          normalizeQualifier(rank.toLowerCase()),
          'complete',
          [],
          slugAnchor(title)
        )
      );
    }

    return output;
  });
}

function extractRuleEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  return documents.map((document) => {
    const classification = classifyBaseDocumentQuality('rules', document);
    return makeExtractedEntry(
      document,
      document.heading,
      [],
      parseSourceQualifier(document, document.heading),
      classification.quality,
      classification.limitations
    );
  });
}

/** Extracts canonical option-level source entries for one domain. */
export function extractDomainEntries(
  domain: AuditDomainId,
  documents: readonly SourceDocument[]
): readonly ExtractedSourceEntry[] {
  switch (domain) {
    case 'classes':
      return extractClassEntries(documents);
    case 'spells':
      return extractSpellEntries(documents);
    case 'feats':
      return extractFeatEntries(documents);
    case 'items':
      return extractItemEntries(documents);
    case 'psionics':
      return extractPsionicEntries(documents);
    case 'monsters':
      return extractMonsterEntries(documents);
    case 'races':
      return extractRaceEntries(documents);
    case 'deities':
      return extractDeityEntries(documents);
    case 'rules':
      return extractRuleEntries(documents);
  }
}

function extractSpellEntries(documents: readonly SourceDocument[]): readonly ExtractedSourceEntry[] {
  return documents.map((document) => {
    const classification = classifyBaseDocumentQuality('spells', document);
    return makeExtractedEntry(
      document,
      document.heading,
      [],
      parseSourceQualifier(document, document.heading),
      classification.quality,
      classification.limitations
    );
  });
}

function isExcludedDocument(definition: DomainSourceDefinition, path: string): boolean {
  const relativeParts = relative(definition.root, path).split(sep);
  const fileName = relativeParts.at(-1) ?? '';
  return (
    relativeParts.slice(0, -1).some((part) => definition.excludedDirectoryNames.has(part)) ||
    definition.excludedFileNames.has(fileName)
  );
}

/** Reads canonical source documents for a domain and counts excluded raw/index/navigation documents. */
export function readDomainSourceDocuments(domain: AuditDomainId): {
  readonly documents: readonly SourceDocument[];
  readonly excludedDocuments: number;
} {
  const definition = DOMAIN_SOURCES.find((candidate) => candidate.id === domain);
  if (!definition) throw new Error(`Unknown audit domain: ${domain}`);

  const allDocuments = readDirectoryDocuments(definition.root, new Set<string>(), new Set<string>());
  const documents = allDocuments.filter((document) => !isExcludedDocument(definition, document.path));
  const excludedDocuments = allDocuments.length - documents.length;

  return { documents, excludedDocuments };
}
