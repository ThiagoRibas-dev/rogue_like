/**
 * Campaign Validator Runner
 *
 * Validates campaign data against the engine's Zod schemas and
 * cross-reference validators. By default, validates ALL campaigns
 * in public/data/campaigns/. Use --campaign-dir to validate a single
 * campaign directory.
 *
 * This script is self-contained and does NOT depend on the Vite-based
 * loader.ts or campaign_store.ts (which require a browser DOM).
 * It reads JSON files directly from disk and validates them.
 *
 * Usage:
 *   bun scripts/run-validator.ts                           # Validate ALL campaigns
 *   bun scripts/run-validator.ts --campaign-dir ./my-camp  # Validate a single campaign dir
 *   bun scripts/run-validator.ts --all                     # Explicitly validate ALL campaigns
 *   bun scripts/run-validator.ts --json                    # Machine-parseable JSON output (single only)
 *   bun scripts/run-validator.ts --help                    # Show help
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CampaignData, SpritePack } from '../src/types/campaign.types.ts';
import {
  CampaignDataSchema,
  CampaignCategorySchemas,
  SpritePackCatalogSchema,
  SpritePackSchema
} from '../src/types/campaign.types.ts';
import type { ValidationError } from '../src/editor/validator/validator.types.ts';
import { validateCampaign } from '../src/editor/campaign_validator.ts';
import { collectMissingSpriteMappings } from '../src/rendering/sprite_keys.ts';
import {
  SPRITE_PACKS_CATALOG_FILENAME,
  SPRITE_PACKS_DATA_SUBPATH,
  SPRITE_PACK_MANIFEST_FILENAME,
  attachLoadedSpritePacks,
  getReferencedSpritePackIds,
  normalizeSpritePackRef,
  resolveThemeSpriteSheets
} from '../src/utils/sprite_pack.ts';
import { getAllRulesets, getRuleset } from '../src/rulesets/registry.ts';
import {
  BYPASS_TAG_PREFIX,
  normalizeBypassTag,
  VALID_DND35E_ALIGNMENT_TAGS,
  VALID_DND35E_ARMOR_TAGS,
  VALID_DND35E_LOAD_TAGS,
  VALID_DND35E_TRAIT_TAGS,
  VALID_DR_BYPASS_KEYS
} from '../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { isValidConsoleLangTag } from '../src/constants/protocol_keys.constants.ts';
import type { RulesetId } from '../src/types/ruleset.types.ts';
import { validateSsotRegistries } from './ssot_parity.ts';

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────

function toSnakeCase(str: string): string {
  return str.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}

function isCampaignDir(dirPath: string): boolean {
  return existsSync(join(dirPath, 'manifest.json'));
}

/**
 * Category keys whose on-disk JSON filename diverges from the snake_case
 * convention. `schemeRecipes` is persisted as `schemes.json` — the filename
 * the runtime loader fetches (`src/core/loader.ts`) — not `scheme_recipes.json`.
 */
const CATEGORY_FILE_OVERRIDES: Partial<Record<keyof CampaignData, string>> = {
  schemeRecipes: 'schemes.json'
};

/** Resolves the on-disk campaign JSON filename for a category key. */
function resolveCategoryFilename(key: keyof CampaignData): string {
  return CATEGORY_FILE_OVERRIDES[key] ?? `${toSnakeCase(key)}.json`;
}

// ──────────────────────────────────────────────
// Parse CLI arguments
// ──────────────────────────────────────────────

const args = process.argv.slice(2);
const helpFlags = ['--help', '-h', '-?'];

if (args.some((a) => helpFlags.includes(a))) {
  console.log(`
  Campaign Validator Runner

  Usage:
    bun scripts/run-validator.ts                           Validate ALL campaigns
    bun scripts/run-validator.ts --all                     Same as above (explicit)
    bun scripts/run-validator.ts --campaign-dir ./my-camp  Validate a single campaign directory
    bun scripts/run-validator.ts --json                    Output machine-readable JSON report
    bun scripts/run-validator.ts --help                    Show this help

  The --campaign-dir flag expects a path to a directory containing the
  campaign JSON files (manifest.json, rules.json, etc.).

  Without --campaign-dir, the script scans public/data/campaigns/ and
  validates EVERY subdirectory that has a manifest.json.

  With --json, the output is a single JSON object (only for single campaign):
    { "valid": boolean, "errors": ValidationError[], "warnings": ValidationError[] }
  `);
  process.exit(0);
}

const campaignDirIdx = args.indexOf('--campaign-dir');
let campaignDir: string | null = null;
if (campaignDirIdx !== -1 && campaignDirIdx + 1 < args.length) {
  campaignDir = resolve(process.cwd(), args[campaignDirIdx + 1]!);
}

const useJsonOutput = args.includes('--json');

// ──────────────────────────────────────────────
// Path setup
// ──────────────────────────────────────────────

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..');
const CAMPAIGNS_ROOT = join(PROJECT_ROOT, 'public', 'data', 'campaigns');

/** Generates an empty-but-valid default for a missing file. */
function getFallbackForFile(key: keyof CampaignData): unknown {
  const schema = CampaignCategorySchemas[key];
  if (schema && (schema as any)._def?.typeName === 'ZodArray') {
    if (key === 'advancement') return [{ level: 1, requiredXp: 0, hpGain: 5, attackGain: 1, defenseGain: 1 }];
    return [];
  }
  if (key === 'manifest') {
    return {
      id: 'custom',
      name: 'Custom Campaign',
      description: '',
      version: '1.0.0',
      author: 'Unknown',
      tags: [],
      schemaVersion: 0,
      rulesetId: 'classic'
    };
  }
  if (key === 'rules') {
    return {
      map: {
        width: 80,
        height: 30,
        minRoomWidth: 3,
        maxRoomWidth: 8,
        minRoomHeight: 3,
        maxRoomHeight: 6,
        minCorridorLength: 2,
        maxCorridorLength: 8,
        dugPercentage: 0.15,
        startingAreaId: 'start',
        fovRadius: 8
      },
      hunger: { maxSatiation: 1000, thresholds: { satiated: 800, normal: 500, hungry: 200, starving: 0 } },
      spawning: { maxMonstersPerRoom: 3, maxItemsPerRoom: 2, spawnWeights: {}, lootTable: {} }
    };
  }
  if (key === 'theme') {
    return {
      colors: {
        background: '#000',
        floorDimFg: '#333',
        playerFg: '#fff',
        stairsFg: '#fff',
        transparent: '#fff',
        wallDimFg: '#222'
      },
      glyphs: { stairsDown: '>', stairsUp: '<' },
      ui: { displayWidth: 80, displayHeight: 30, fontSize: 16, fontFamily: 'monospace' }
    };
  }
  if (key === 'factions') {
    return { player: { player: 'friendly' } };
  }
  return {};
}

// ──────────────────────────────────────────────
// ai-prompt-kit parity (generated mirror of the default campaign)
// ──────────────────────────────────────────────

const DEFAULT_CAMPAIGN_ROOT = join(CAMPAIGNS_ROOT, 'default');
const AI_KIT_DEFAULT_CAMPAIGN = join(PROJECT_ROOT, 'ai-prompt-kit', 'default-campaign');

interface ParityResult {
  checked: number;
  errors: string[];
  warnings: string[];
}

/** Order-independent JSON stringification for semantic mirror comparison. */
function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort((a, b) => a.localeCompare(b))
      .map((k) => `${JSON.stringify(k)}:${stableStringify(record[k])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/**
 * Verifies that the generated ai-prompt-kit mirror matches the default campaign.
 *
 * The kit is a gitignored generated artifact (`bun scripts/generate-ai-prompt-kit.ts`).
 * When it is present, every mirrored campaign JSON must be byte-equivalent at the
 * JSON value level; stale mirrors (e.g. a hand-patched status.json or a theme.json
 * generated before a schema addition) are reported as errors so drift cannot hide.
 * When the kit is absent (fresh clone / CI), the check is skipped with a warning.
 *
 * @returns Comparison counts, blocking errors, and informational warnings.
 */
function validateAiPromptKitParity(): ParityResult {
  const result: ParityResult = { checked: 0, errors: [], warnings: [] };

  if (!existsSync(AI_KIT_DEFAULT_CAMPAIGN)) {
    result.warnings.push(
      'ai-prompt-kit/ not found — parity check skipped (run `bun scripts/generate-ai-prompt-kit.ts` to generate it).'
    );
    return result;
  }

  const expectedFiles = (Object.keys(CampaignCategorySchemas) as (keyof CampaignData)[])
    .filter((key) => key !== 'triggerBuckets' && key !== 'systemContent')
    .map((key) => resolveCategoryFilename(key));
  expectedFiles.push('keybinds.json');

  for (const file of expectedFiles) {
    const campaignPath = join(DEFAULT_CAMPAIGN_ROOT, file);
    if (!existsSync(campaignPath)) {
      // Category is optional and unauthored in the default campaign (e.g. world_events.json).
      continue;
    }

    const kitPath = join(AI_KIT_DEFAULT_CAMPAIGN, file);
    if (!existsSync(kitPath)) {
      result.errors.push(`ai-prompt-kit/default-campaign/${file} is missing from the generated mirror`);
      continue;
    }

    result.checked++;
    try {
      const campaignJson = JSON.parse(readFileSync(campaignPath, 'utf-8'));
      const kitJson = JSON.parse(readFileSync(kitPath, 'utf-8'));
      if (stableStringify(campaignJson) !== stableStringify(kitJson)) {
        result.errors.push(
          `ai-prompt-kit/default-campaign/${file} is stale (differs from public/data/campaigns/default/${file}); regenerate with \`bun scripts/generate-ai-prompt-kit.ts\``
        );
      }
    } catch (err) {
      result.errors.push(`Failed to parse ${file} during parity check: ${(err as Error).message}`);
    }
  }

  const expectedSet = new Set(expectedFiles);
  for (const entry of readdirSync(AI_KIT_DEFAULT_CAMPAIGN)) {
    if (entry.endsWith('.json') && !expectedSet.has(entry)) {
      result.warnings.push(`ai-prompt-kit/default-campaign/${entry} is not part of the generated mirror set`);
    }
  }

  return result;
}

// ──────────────────────────────────────────────
// Mock environment for validators that expect browser globals
// ──────────────────────────────────────────────

(globalThis as any).sessionStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
  length: 0,
  key: () => null
};

(globalThis as any).localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
  clear: () => {},
  length: 0,
  key: () => null
};

// ──────────────────────────────────────────────
// Validation logic
// ──────────────────────────────────────────────

interface CampaignResult {
  campaignId: string;
  campaignName: string;
  dir: string;
  zodErrors: number;
  crossErrors: number;
  warnings: number;
  errorDetails: string[];
  passed: boolean;
}

function loadAndValidateZod(dir: string): { data?: CampaignData; errors: number; errorDetails: string[] } {
  const campaignData: Record<string, unknown> = {};
  let missingCount = 0;

  const noDefaultFallbackKeys: ReadonlySet<keyof CampaignData> = new Set([
    'needDefinitions',
    'jobTypes',
    'occupations',
    'schedules',
    'preferencePools',
    'personalityGeneration',
    'socialActions',
    'dialoguePools',
    'bondTypes',
    'lawProfiles',
    'deities',
    'policies',
    'crops',
    'stageTables',
    'speciesCompatibility',
    'genders',
    'settlementCategories',
    'demographicProfiles',
    'ambitions',
    'endConditions'
  ]);

  const keys = Object.keys(CampaignCategorySchemas) as (keyof CampaignData)[];
  for (const key of keys) {
    if (key === 'triggerBuckets' || key === 'systemContent') continue;

    const filename = resolveCategoryFilename(key);
    let filePath = join(dir, filename);
    if (!existsSync(filePath) && basename(dir) !== 'default' && !noDefaultFallbackKeys.has(key)) {
      const defaultPath = join(CAMPAIGNS_ROOT, 'default', filename);
      if (existsSync(defaultPath)) {
        filePath = defaultPath;
      }
    }

    if (!existsSync(filePath)) {
      campaignData[key] = getFallbackForFile(key);
      missingCount++;
    } else {
      try {
        campaignData[key] = JSON.parse(readFileSync(filePath, 'utf-8'));
      } catch (err) {
        return { errors: 1, errorDetails: [`Failed to parse ${filename}: ${(err as Error).message}`] };
      }
    }
  }

  const manifestObj = campaignData['manifest'] as Record<string, unknown> | undefined;
  const rulesetId =
    typeof manifestObj?.['rulesetId'] === 'string' ? (manifestObj['rulesetId'] as RulesetId) : 'classic';
  const ruleset = getRuleset(rulesetId);
  const rulesetDir = join(PROJECT_ROOT, 'public', 'data', 'rulesets', ruleset.id);
  const readRulesetJson = (filename: string): Record<string, unknown> => {
    const p = join(rulesetDir, filename);
    return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf-8')) as Record<string, unknown>) : {};
  };

  const baseDescriptors = ruleset.getBaseContentFiles?.() ?? [];
  for (const desc of baseDescriptors) {
    const baseRecord = readRulesetJson(desc.filename);
    if (Object.keys(baseRecord).length > 0) {
      campaignData[desc.key] = {
        ...baseRecord,
        ...((campaignData[desc.key] as Record<string, unknown> | undefined) ?? {})
      };
    }
  }

  const systemDescriptors = ruleset.getSystemContentFiles?.() ?? [];
  const rawSystemContent: Record<string, Record<string, unknown>> = {};
  for (const desc of systemDescriptors) {
    const incoming = readRulesetJson(desc.filename);
    const normalizedIncoming =
      typeof incoming['id'] === 'string' && typeof incoming['name'] === 'string'
        ? { [incoming['id']]: incoming }
        : incoming;
    const existing = rawSystemContent[desc.key];
    rawSystemContent[desc.key] = existing !== undefined ? { ...existing, ...normalizedIncoming } : normalizedIncoming;
  }
  const parsedSys = ruleset.parseSystemContent
    ? ruleset.parseSystemContent(rawSystemContent)
    : rawSystemContent;
  campaignData['systemContent'] = parsedSys;

  const sysItems = (parsedSys as Record<string, unknown> | undefined)?.['items'] as Record<string, unknown> | undefined;
  if (sysItems && Object.keys(sysItems).length > 0) {
    campaignData['items'] = {
      ...sysItems,
      ...((campaignData['items'] as Record<string, unknown> | undefined) ?? {})
    };
  }

  // Build trigger buckets
  const triggers = campaignData.triggers as Record<string, { eventType: string }> | undefined;
  const triggerBuckets: Record<string, unknown[]> = {};
  if (triggers) {
    for (const trigger of Object.values(triggers)) {
      const t = trigger as { eventType: string };
      const bucket = triggerBuckets[t.eventType] ?? [];
      bucket.push(trigger);
      triggerBuckets[t.eventType] = bucket;
    }
  }
  campaignData.triggerBuckets = triggerBuckets;

  const result = CampaignDataSchema.safeParse(campaignData);
  if (!result.success) {
    const errorDetails = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    return { errors: result.error.issues.length, errorDetails };
  }

  let hydratedData = result.data;
  const referencedPackIds = getReferencedSpritePackIds(hydratedData.theme);
  if (referencedPackIds.length > 0) {
    const packErrors: string[] = [];
    const packsById: Record<string, { readonly pack: SpritePack; readonly packBasePath: string }> = {};
    for (const packId of referencedPackIds) {
      const packPath = join(PROJECT_ROOT, 'public', SPRITE_PACKS_DATA_SUBPATH, packId, SPRITE_PACK_MANIFEST_FILENAME);
      if (!existsSync(packPath)) {
        packErrors.push(`theme.spritePacks: Referenced sprite pack "${packId}" not found at ${packPath}`);
        continue;
      }
      try {
        const packParsed = SpritePackSchema.safeParse(JSON.parse(readFileSync(packPath, 'utf-8')));
        if (!packParsed.success) {
          packErrors.push(`theme.spritePacks: Sprite pack "${packId}" invalid: ${packParsed.error.message}`);
          continue;
        }
        packsById[packId] = { pack: packParsed.data, packBasePath: `/${SPRITE_PACKS_DATA_SUBPATH}/${packId}` };
      } catch (err) {
        packErrors.push(`theme.spritePacks: Failed to parse pack "${packId}": ${(err as Error).message}`);
      }
    }

    for (const rawRef of hydratedData.theme.spritePacks ?? []) {
      const { packId, includeSheets } = normalizeSpritePackRef(rawRef);
      const loaded = packsById[packId];
      if (!loaded || !includeSheets) continue;
      for (const sheetId of includeSheets) {
        if (!loaded.pack.spriteSheets[sheetId]) {
          packErrors.push(
            `theme.spritePacks: Pack "${packId}" does not contain requested includeSheets entry "${sheetId}"`
          );
        }
      }
    }

    if (packErrors.length > 0) {
      return { errors: packErrors.length, errorDetails: packErrors };
    }
    hydratedData = {
      ...hydratedData,
      theme: attachLoadedSpritePacks(hydratedData.theme, packsById)
    };
  }

  console.log(
    `  ✅ Zod schema validation passed (${missingCount > 0 ? `${missingCount} missing file(s) used fallbacks` : 'all files present'})`
  );
  return { data: hydratedData, errors: 0, errorDetails: [] };
}

async function validateSingleCampaign(dir: string): Promise<CampaignResult> {
  const campaignName = basename(dir);
  console.log(`\n🔍 Validating campaign: ${campaignName} (${dir})`);

  const zodResult = loadAndValidateZod(dir);
  if (zodResult.errors > 0) {
    for (const detail of zodResult.errorDetails) {
      console.error(`  ❌ ${detail}`);
    }
    return {
      campaignId: campaignName,
      campaignName,
      dir,
      zodErrors: zodResult.errors,
      crossErrors: 0,
      warnings: 0,
      errorDetails: zodResult.errorDetails,
      passed: false
    };
  }

  const campaign = zodResult.data!;

  // Deep cross-reference validation
  console.log('   Running deep cross-reference validation...');
  let crossErrors: ReadonlyArray<ValidationError> = [];
  let crossWarnings: ReadonlyArray<ValidationError> = [];
  try {
    const report = await validateCampaign(campaign);
    crossErrors = report.errors;
    crossWarnings = report.warnings;
  } catch (err) {
    console.error(`  ❌ Cross-reference validation threw: ${(err as Error).message}`);
    return {
      campaignId: campaign.manifest?.id ?? campaignName,
      campaignName: campaign.manifest?.name ?? campaignName,
      dir,
      zodErrors: 0,
      crossErrors: 1,
      warnings: 0,
      errorDetails: [`Cross-reference validation threw: ${(err as Error).message}`],
      passed: false
    };
  }

  const allErrorDetails: string[] = [];
  let totalCrossErrors = 0;

  // Verify every configured spritesheet / tileset image file resolves on disk
  const resolvedSheets = resolveThemeSpriteSheets(campaign.theme);
  const spriteAssetErrors: ValidationError[] = [];
  if (resolvedSheets) {
    for (const [sheetId, sheet] of Object.entries(resolvedSheets)) {
      const imgPath =
        sheet.srcBasePath !== undefined
          ? join(PROJECT_ROOT, 'public', sheet.srcBasePath.replace(/^\/+/, ''), sheet.src)
          : join(dir, sheet.src);
      if (!existsSync(imgPath)) {
        spriteAssetErrors.push({
          path: `theme.spriteSheets.${sheetId}.src`,
          message: `Missing spritesheet/tileset image "${sheet.src}" on disk (expected at ${imgPath})`,
          severity: 'error'
        });
      }
    }
  }
  const combinedErrors = [...spriteAssetErrors, ...crossErrors];

  // Sprite-artibility check. A template with no resolvable sprite is not fatal: it is
  // rendered as its ASCII glyph on the overlay canvas. Unresolved keys are still worth
  // surfacing because they usually indicate a typo.
  const spriteIssues = collectMissingSpriteMappings(campaign);
  if (spriteIssues.length > 0) {
    console.log(`  ⚠ ${spriteIssues.length} sprite-mapping warning(s):`);
    for (let i = 0; i < spriteIssues.length; i++) {
      const issue = spriteIssues[i]!;
      const detail =
        issue.reason === 'no-spriteId'
          ? `${issue.kind} "${issue.id}" has no spriteId (renders as ASCII glyph fallback)`
          : `${issue.kind} "${issue.id}" references unknown spriteId "${issue.spriteId}" (renders as ASCII glyph fallback)`;
      console.log(`    [${i + 1}] ${detail}`);
    }
  }

  if (combinedErrors.length > 0) {
    console.error(`  ❌ Found ${combinedErrors.length} cross-reference error(s):`);
    for (let i = 0; i < combinedErrors.length; i++) {
      const e = combinedErrors[i]!;
      console.error(`    [${i + 1}] ${e.severity.toUpperCase()} @ ${e.path} — ${e.message}`);
      allErrorDetails.push(`${e.path}: ${e.message}`);
      totalCrossErrors++;
    }
  }

  if (crossWarnings.length > 0) {
    console.log(`  ⚠ ${crossWarnings.length} warning(s):`);
    for (let i = 0; i < crossWarnings.length; i++) {
      const w = crossWarnings[i]!;
      console.log(`    [${i + 1}] ${w.severity.toUpperCase()} @ ${w.path} — ${w.message}`);
    }
  }

  const passed = totalCrossErrors === 0;

  return {
    campaignId: campaign.manifest?.id ?? campaignName,
    campaignName: campaign.manifest?.name ?? campaignName,
    dir,
    zodErrors: 0,
    crossErrors: totalCrossErrors,
    warnings: crossWarnings.length + spriteIssues.length,
    errorDetails: allErrorDetails,
    passed
  };
}

const ROOT_BASE_CONTENT_FILENAMES: ReadonlySet<string> = new Set([
  'items.json',
  'entities.json',
  'status.json',
  'effects.json'
]);

/**
 * Validates on-disk file hygiene for all modular and base ruleset registries in `public/data/rulesets/<rulesetId>/`.
 * Ensures every file declared in `getBaseContentFiles()` and `getSystemContentFiles()` exists on disk,
 * no unreferenced orphan files exist, and each modular file has exact key/id/filename parity.
 */
function validateRulesetDiskParity(): { readonly errors: ReadonlyArray<string>; readonly checkedFiles: number } {
  const errors: string[] = [];
  let checkedFiles = 0;
  const rulesetsDir = join(PROJECT_ROOT, 'public', 'data', 'rulesets');
  const onDiskDirs = existsSync(rulesetsDir)
    ? readdirSync(rulesetsDir).filter((e) => statSync(join(rulesetsDir, e)).isDirectory())
    : [];
  const rulesetEntries = Array.from(new Set([...getAllRulesets().map((r) => r.id), ...onDiskDirs]));

  for (const rulesetId of rulesetEntries) {
    const ruleset = getRuleset(rulesetId as RulesetId);
    const baseDescriptors = ruleset.getBaseContentFiles?.() ?? [];
    const declaredBaseFiles = new Set(baseDescriptors.map((d) => d.filename));
    const descriptors = ruleset.getSystemContentFiles?.() ?? [];
    const declaredFiles = new Set(descriptors.map((d) => d.filename));

    // 1. Verify every declared base and system descriptor file exists on disk
    const rulesetPath = join(rulesetsDir, rulesetId);
    for (const baseDesc of baseDescriptors) {
      const fullPath = join(rulesetPath, baseDesc.filename);
      if (!existsSync(fullPath)) {
        errors.push(
          `Ruleset "${rulesetId}" declares base content file "${baseDesc.filename}", but file is missing on disk.`
        );
      } else {
        checkedFiles++;
      }
    }
    for (const desc of descriptors) {
      const fullPath = join(rulesetPath, desc.filename);
      if (!existsSync(fullPath)) {
        errors.push(`Ruleset "${rulesetId}" declares descriptor "${desc.filename}", but file is missing on disk.`);
        continue;
      }
      if (desc.filename === 'item_enhancements.json') {
        try {
          const enhMap = JSON.parse(readFileSync(fullPath, 'utf-8')) as Record<string, unknown>;
          for (const [enhId, enhVal] of Object.entries(enhMap)) {
            const checkEnhTag = (tag: unknown, prop: string): void => {
              if (typeof tag !== 'string') return;
              if (tag.startsWith('trait:') && !VALID_DND35E_TRAIT_TAGS.has(tag)) {
                errors.push(`Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.${prop}) uses unregistered trait tag "${tag}".`);
              } else if (tag.startsWith('armor:') && !VALID_DND35E_ARMOR_TAGS.has(tag)) {
                errors.push(`Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.${prop}) uses unregistered armor tag "${tag}".`);
              } else if (tag.startsWith('load:') && !VALID_DND35E_LOAD_TAGS.has(tag)) {
                errors.push(`Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.${prop}) uses unregistered load tag "${tag}".`);
              } else if (tag.startsWith('alignment:') && !VALID_DND35E_ALIGNMENT_TAGS.has(tag)) {
                errors.push(`Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.${prop}) uses unregistered alignment tag "${tag}".`);
              } else if (tag.startsWith('lang:') && !isValidConsoleLangTag(tag)) {
                errors.push(`Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.${prop}) uses invalid lang tag "${tag}".`);
              } else if (tag.startsWith(BYPASS_TAG_PREFIX) && !VALID_DR_BYPASS_KEYS.has(normalizeBypassTag(tag))) {
                errors.push(`Ruleset "${rulesetId}" file "item_enhancements.json" (${enhId}.${prop}) uses unregistered DR bypass tag "${tag}".`);
              }
            };
            const bundle = (enhVal as { effectBundle?: { grantedTags?: unknown } } | undefined)?.effectBundle;
            const grantedTags = Array.isArray(bundle?.grantedTags) ? bundle.grantedTags : [];
            for (const rawTag of grantedTags) {
              checkEnhTag(rawTag, 'grantedTags');
            }
          }
        } catch {
          // Schema parsing handles invalid JSON syntax elsewhere.
        }
      }
    }

    if (!existsSync(rulesetPath)) {
      continue;
    }

    for (const rootEntry of readdirSync(rulesetPath)) {
      if (ROOT_BASE_CONTENT_FILENAMES.has(rootEntry) && !declaredBaseFiles.has(rootEntry)) {
        errors.push(
          `Ruleset "${rulesetId}" has base content file "${rootEntry}" on disk not declared in getBaseContentFiles().`
        );
      }
    }

    // 2. Scan every modular subdirectory on disk and verify no orphans, plus key/id parity
    const subdirs = readdirSync(rulesetPath).filter((e) => statSync(join(rulesetPath, e)).isDirectory());
    for (const sub of subdirs) {
      const subPath = join(rulesetPath, sub);
      const jsonFiles = readdirSync(subPath).filter((f) => f.endsWith('.json'));
      for (const file of jsonFiles) {
        checkedFiles++;
        const relFilename = `${sub}/${file}`;
        if (!declaredFiles.has(relFilename)) {
          errors.push(
            `Ruleset "${rulesetId}" has file "${relFilename}" on disk not declared in getSystemContentFiles().`
          );
        }
        const stem = file.replace(/\.json$/, '');
        try {
          const raw = JSON.parse(readFileSync(join(subPath, file), 'utf-8')) as Record<string, unknown>;
          const keys = Object.keys(raw);
          if (keys.length !== 1 || keys[0] !== stem) {
            errors.push(
              `Ruleset "${rulesetId}" file "${relFilename}" must have a single top-level key matching "${stem}" (got ${JSON.stringify(keys)}).`
            );
          } else {
            const inner = raw[stem] as Record<string, unknown>;
            const innerId =
              inner['id'] ?? inner['archetypeId'] ?? inner['templateId'] ?? inner['typeId'] ?? inner['subtypeId'];
            if (innerId !== stem) {
              errors.push(
                `Ruleset "${rulesetId}" file "${relFilename}" inner identifier (${String(innerId)}) does not match filename stem "${stem}".`
              );
            }
            const validateDrBypassList = (rawTags: unknown, contextLabel: string): void => {
              if (!Array.isArray(rawTags)) return;
              for (const rawTag of rawTags) {
                if (typeof rawTag === 'string' && !VALID_DR_BYPASS_KEYS.has(normalizeBypassTag(rawTag))) {
                  errors.push(
                    `Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses unregistered DR bypass key "${rawTag}".`
                  );
                }
              }
            };
            validateDrBypassList(
              (inner['damageReduction'] as { bypassTags?: unknown } | undefined)?.bypassTags,
              'damageReduction'
            );
            const rhdTiers = (inner['rhdProgression'] as { tiers?: unknown } | undefined)?.tiers;
            if (Array.isArray(rhdTiers)) {
              for (const t of rhdTiers) {
                const dr = (t as { damageReduction?: { bypassTags?: unknown }; tierId?: string }).damageReduction;
                validateDrBypassList(dr?.bypassTags, `rhdProgression:${String((t as { tierId?: string }).tierId ?? '')}`);
              }
            }
            const hdScaling = inner['hdScalingByHd'];
            if (hdScaling && typeof hdScaling === 'object') {
              for (const entry of Object.values(hdScaling as Record<string, unknown>)) {
                const dr = (entry as { damageReduction?: { bypassTags?: unknown } }).damageReduction;
                validateDrBypassList(dr?.bypassTags, 'hdScalingByHd');
              }
            }
            const scanProtocolTags = (obj: unknown, contextLabel: string): void => {
              if (!obj || typeof obj !== 'object') return;
              if (Array.isArray(obj)) {
                for (const item of obj) {
                  if (typeof item === 'string') {
                    if (item.startsWith('trait:') && !VALID_DND35E_TRAIT_TAGS.has(item)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses unregistered trait tag "${item}".`);
                    } else if (item.startsWith('armor:') && !VALID_DND35E_ARMOR_TAGS.has(item)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses unregistered armor tag "${item}".`);
                    } else if (item.startsWith('load:') && !VALID_DND35E_LOAD_TAGS.has(item)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses unregistered load tag "${item}".`);
                    } else if (item.startsWith('alignment:') && !VALID_DND35E_ALIGNMENT_TAGS.has(item)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses unregistered alignment tag "${item}".`);
                    } else if (item.startsWith('lang:') && !isValidConsoleLangTag(item)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses invalid lang tag "${item}".`);
                    } else if (item.startsWith(BYPASS_TAG_PREFIX) && !VALID_DR_BYPASS_KEYS.has(normalizeBypassTag(item))) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}) uses unregistered DR bypass tag "${item}".`);
                    }
                  } else {
                    scanProtocolTags(item, contextLabel);
                  }
                }
              } else {
                for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
                  if (typeof v === 'string') {
                    if (v.startsWith('trait:') && !VALID_DND35E_TRAIT_TAGS.has(v)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}.${k}) uses unregistered trait tag "${v}".`);
                    } else if (v.startsWith('armor:') && !VALID_DND35E_ARMOR_TAGS.has(v)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}.${k}) uses unregistered armor tag "${v}".`);
                    } else if (v.startsWith('load:') && !VALID_DND35E_LOAD_TAGS.has(v)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}.${k}) uses unregistered load tag "${v}".`);
                    } else if (v.startsWith('alignment:') && !VALID_DND35E_ALIGNMENT_TAGS.has(v)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}.${k}) uses unregistered alignment tag "${v}".`);
                    } else if (v.startsWith('lang:') && !isValidConsoleLangTag(v)) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}.${k}) uses invalid lang tag "${v}".`);
                    } else if (v.startsWith(BYPASS_TAG_PREFIX) && !VALID_DR_BYPASS_KEYS.has(normalizeBypassTag(v))) {
                      errors.push(`Ruleset "${rulesetId}" file "${relFilename}" (${contextLabel}.${k}) uses unregistered DR bypass tag "${v}".`);
                    }
                  } else {
                    scanProtocolTags(v, `${contextLabel}.${k}`);
                  }
                }
              }
            };
            scanProtocolTags(inner, stem);
          }
        } catch (err) {
          errors.push(
            `Ruleset "${rulesetId}" file "${relFilename}" failed to parse as JSON: ${(err as Error).message}`
          );
        }
      }
    }
  }

  return { errors, checkedFiles };
}

function readPngDimensions(assetPath: string): { readonly width: number; readonly height: number } | undefined {
  const buf = readFileSync(assetPath);
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return undefined;
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

/**
 * Validates all shared sprite packs under `public/data/sprite_packs/<packId>/pack.json`,
 * checks the central `catalog.json` manifest, verifies every referenced PNG asset exists
 * on disk, and ensures all `tileMap` coordinates stay inside image bounds.
 */
function validateSpritePacksDiskParity(): { readonly errors: ReadonlyArray<string>; readonly checkedPacks: number } {
  const errors: string[] = [];
  let checkedPacks = 0;
  const packsRoot = join(PROJECT_ROOT, 'public', SPRITE_PACKS_DATA_SUBPATH);
  if (!existsSync(packsRoot)) return { errors, checkedPacks };

  const discoveredPackIds = new Set<string>();
  const packDirs = readdirSync(packsRoot)
    .filter((e) => statSync(join(packsRoot, e)).isDirectory())
    .sort();
  for (const packDirName of packDirs) {
    checkedPacks++;
    const packDir = join(packsRoot, packDirName);
    const manifestPath = join(packDir, SPRITE_PACK_MANIFEST_FILENAME);
    if (!existsSync(manifestPath)) {
      errors.push(`Sprite pack "${packDirName}" is missing ${SPRITE_PACK_MANIFEST_FILENAME}`);
      continue;
    }
    try {
      const parsed = SpritePackSchema.safeParse(JSON.parse(readFileSync(manifestPath, 'utf-8')));
      if (!parsed.success) {
        errors.push(`Sprite pack "${packDirName}" failed schema validation: ${parsed.error.message}`);
        continue;
      }
      if (parsed.data.id !== packDirName) {
        errors.push(
          `Sprite pack "${packDirName}" manifest id "${parsed.data.id}" must match directory name "${packDirName}"`
        );
      }
      discoveredPackIds.add(parsed.data.id);
      for (const [sheetId, sheet] of Object.entries(parsed.data.spriteSheets)) {
        const assetPath = join(packDir, sheet.src);
        if (!existsSync(assetPath)) {
          errors.push(
            `Sprite pack "${packDirName}" sheet "${sheetId}" references missing asset "${sheet.src}" at ${assetPath}`
          );
          continue;
        }
        const dims = readPngDimensions(assetPath);
        if (!dims) {
          errors.push(`Sprite pack "${packDirName}" sheet "${sheetId}" asset "${sheet.src}" is not a valid PNG`);
          continue;
        }
        for (const [spriteId, coord] of Object.entries(sheet.tileMap)) {
          const coords = Array.isArray(coord)
            ? [coord]
            : [coord.default, ...(coord.commonAlts ?? []), ...(coord.rareAlts ?? [])];
          for (const [x, y] of coords) {
            if (x < 0 || y < 0 || x + sheet.tileWidth > dims.width || y + sheet.tileHeight > dims.height) {
              errors.push(
                `Sprite pack "${packDirName}" sheet "${sheetId}" key "${spriteId}" at [${x}, ${y}] exceeds PNG bounds ${dims.width}x${dims.height}`
              );
              break;
            }
          }
        }
      }
    } catch (err) {
      errors.push(`Sprite pack "${packDirName}" failed to parse ${SPRITE_PACK_MANIFEST_FILENAME}: ${(err as Error).message}`);
    }
  }

  const catalogPath = join(packsRoot, SPRITE_PACKS_CATALOG_FILENAME);
  if (existsSync(catalogPath)) {
    try {
      const catalogParsed = SpritePackCatalogSchema.safeParse(JSON.parse(readFileSync(catalogPath, 'utf-8')));
      if (!catalogParsed.success) {
        errors.push(`Sprite pack catalog failed schema validation: ${catalogParsed.error.message}`);
      } else {
        for (const entry of catalogParsed.data.packs) {
          if (!discoveredPackIds.has(entry.id)) {
            errors.push(`Sprite pack catalog references missing pack directory "${entry.id}"`);
          }
          for (const fb of entry.fallbackPackIds ?? []) {
            if (!discoveredPackIds.has(fb)) {
              errors.push(`Sprite pack catalog entry "${entry.id}" references missing fallbackPackId "${fb}"`);
            }
          }
        }
      }
    } catch (err) {
      errors.push(`Failed to parse ${SPRITE_PACKS_CATALOG_FILENAME}: ${(err as Error).message}`);
    }
  } else {
    errors.push(`Missing central sprite pack catalog at ${catalogPath}`);
  }

  return { errors, checkedPacks };
}

// ──────────────────────────────────────────────
// Main
// ──────────────────────────────────────────────

async function main() {
  console.log('═══════════════════════════════════════════');
  console.log('        Campaign Validator');
  console.log('═══════════════════════════════════════════');

  if (useJsonOutput && !campaignDir) {
    console.error('❌ --json requires --campaign-dir (single campaign mode).');
    process.exit(1);
  }

  if (campaignDir) {
    // ── Single-campaign mode ──
    console.log(`Mode: Single campaign`);
    const result = await validateSingleCampaign(campaignDir);

    console.log('');
    console.log('───');
    console.log(`Campaign: ${result.campaignName} (${result.campaignId})`);
    console.log(`Errors:   ${result.zodErrors + result.crossErrors}`);
    console.log(`Warnings: ${result.warnings}`);
    console.log(`Status:   ${result.passed ? '✅ PASS' : '❌ FAIL'}`);

    process.exit(result.passed ? 0 : 1);
  } else {
    // ── Multi-campaign mode ──
    console.log(`Mode: Validate all campaigns`);
    console.log(`Scanning: ${CAMPAIGNS_ROOT}`);
    console.log('');

    const entries = readdirSync(CAMPAIGNS_ROOT);
    const campaignDirs = entries
      .map((e) => join(CAMPAIGNS_ROOT, e))
      .filter((d) => statSync(d).isDirectory() && isCampaignDir(d))
      .sort();

    if (campaignDirs.length === 0) {
      console.error('❌ No campaign directories found in:', CAMPAIGNS_ROOT);
      process.exit(1);
    }

    console.log(`Found ${campaignDirs.length} campaign(s):`);
    for (const dir of campaignDirs) {
      console.log(`  - ${basename(dir)}`);
    }

    const results: CampaignResult[] = [];

    for (const dir of campaignDirs) {
      const result = await validateSingleCampaign(dir);
      results.push(result);
    }

    // Ruleset System Content Disk Parity
    console.log('');
    console.log('─── Ruleset System Content Disk Parity ───');
    const rulesetParity = validateRulesetDiskParity();
    if (rulesetParity.errors.length > 0) {
      for (const err of rulesetParity.errors) console.error(`  ❌ ${err}`);
    } else {
      console.log(
        `  ✅ Validated ${rulesetParity.checkedFiles} ruleset file(s) on disk (zero orphans, 100% key parity)`
      );
    }

    // Shared Sprite Packs Disk Parity
    console.log('');
    console.log('─── Shared Sprite Packs Parity ───');
    const spritePackParity = validateSpritePacksDiskParity();
    if (spritePackParity.errors.length > 0) {
      for (const err of spritePackParity.errors) console.error(`  ❌ ${err}`);
    } else {
      console.log(`  ✅ Validated ${spritePackParity.checkedPacks} shared sprite pack(s) on disk (all PNG assets present)`);
    }

    // ai-prompt-kit parity (generated artifact mirror of the default campaign)
    console.log('');
    console.log('─── ai-prompt-kit parity ───');
    const parity = validateAiPromptKitParity();
    let parityErrors = 0;
    if (parity.checked === 0 && parity.errors.length === 0) {
      for (const warn of parity.warnings) console.log(`  ℹ ${warn}`);
    } else {
      console.log(`  🔍 Compared ${parity.checked} mirrored file(s)`);
      for (const err of parity.errors) console.error(`  ❌ ${err}`);
      for (const warn of parity.warnings) console.log(`  ⚠ ${warn}`);
      if (parity.errors.length === 0) {
        console.log('  ✅ ai-prompt-kit mirror matches default campaign');
      }
      parityErrors = parity.errors.length;
    }

    // SSOT Registry & Markdown Parity
    console.log('');
    console.log('─── SSOT Registry Parity ───');
    const ssotParity = validateSsotRegistries(PROJECT_ROOT);
    for (const warn of ssotParity.warnings) console.log(`  ⚠ ${warn}`);
    if (ssotParity.errors.length > 0) {
      for (const err of ssotParity.errors) console.error(`  ❌ ${err}`);
    } else {
      console.log(
        `  ✅ Validated ${ssotParity.checkedFiles} source file(s) across SSOT registries & docs (100% architectural coverage)`
      );
    }

    // Summary
    console.log('');
    console.log('═══════════════════════════════════════════');
    console.log('              SUMMARY');
    console.log('═══════════════════════════════════════════');
    let totalErrors =
      parityErrors + rulesetParity.errors.length + spritePackParity.errors.length + ssotParity.errors.length;
    let totalWarnings = ssotParity.warnings.length;
    for (const r of results) {
      const errCount = r.zodErrors + r.crossErrors;
      const status = r.passed ? '✅' : '❌';
      console.log(`  ${status} ${r.campaignName} (${r.campaignId}): ${errCount} error(s), ${r.warnings} warning(s)`);
      totalErrors += errCount;
      totalWarnings += r.warnings;
    }
    if (rulesetParity.errors.length > 0) {
      console.log(`  ❌ Ruleset disk parity: ${rulesetParity.errors.length} error(s)`);
    }
    if (spritePackParity.errors.length > 0) {
      console.log(`  ❌ Shared sprite packs parity: ${spritePackParity.errors.length} error(s)`);
    }
    if (parityErrors > 0) {
      console.log(`  ❌ ai-prompt-kit: ${parityErrors} parity error(s)`);
    }
    if (ssotParity.errors.length > 0) {
      console.log(`  ❌ SSOT registry parity: ${ssotParity.errors.length} error(s)`);
    }
    console.log('');
    console.log(`Total: ${results.length} campaign(s), ${totalErrors} error(s), ${totalWarnings} warning(s)`);
    console.log(`Overall: ${totalErrors === 0 ? '✅ ALL PASSED' : '❌ SOME FAILED'}`);
    process.exit(totalErrors > 0 ? 1 : 0);
  }
}

main().catch((err: Error) => {
  console.error('Fatal error:', err.message);
  console.error(err.stack);
  process.exit(2);
});

