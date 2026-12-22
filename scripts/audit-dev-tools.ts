import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { z } from 'zod';
import {
  CAMPAIGN_AUXILIARY_FILES,
  CAMPAIGN_SCHEMA_REGISTRY,
  type CampaignCategoryDescriptor
} from '../src/constants/campaign_manifest.constants.ts';
import { DEBUG_COMMAND_REGISTRY, type DebugCommandDescriptor } from '../src/core/debug_command_registry.ts';
import { CONSOLE_COMMANDS } from '../src/core/input/command_catalog.ts';
import { resolveCartridgeSchemaForPath } from '../src/editor/ruleset_editor_bridge.ts';
import { unwrapZodFieldSchema } from '../src/rendering/ui/editor/forms/zod_form_helpers.ts';
import { getReferenceOptions } from '../src/rendering/ui/ui_utils.ts';
import { getRuleset } from '../src/rulesets/registry.ts';
import { type CampaignData, CampaignDataSchema } from '../src/types/campaign.types.ts';
import {
  CATEGORY_TO_EDITOR_REFERENCE,
  EDITOR_REFERENCE_TO_CATEGORY,
  readDirectEditorMeta
} from '../src/types/editor_metadata.types.ts';
import type { RulesetId } from '../src/types/ruleset.types.ts';
import { loadCampaignDataForVisualizer } from './visualize-campaign.ts';

/** Single parity violation reported by `scripts/audit-dev-tools.ts` (`M228`). */
export interface DevToolsAuditIssue {
  readonly check: 'campaign_registry' | 'zod_form_coverage' | 'zref_parity' | 'debug_console_parity';
  readonly location: string;
  readonly message: string;
}

/** Explicit allowlist of genuinely freeform/open-ended extension bags permitted in editor schemas. */
const FREEFORM_RECORD_ALLOWLIST: ReadonlySet<string> = new Set<string>([
  // Classic leaves Cartridge extension hooks untyped (strictly validated on dnd35e):
  'classic:/rules/rulesetOptions/*',
  'classic:/entities/*/rulesetData/*',
  'classic:/items/*/weaponStats',
  'classic:/items/*/armorStats',
  'classic:/items/*/specialMaterial',
  'classic:/items/*/magicalProperties',
  'classic:/items/*/effectBundle',
  // Open-ended actor tuning & dynamic script/dialogue/trigger argument maps:
  '/entities/*/directorHints/*',
  '/dialogues/*/nodes/*/options/0/conditions/0|31/params/*',
  '/dialogues/*/nodes/*/options/0/consequences/0|14/payload/*',
  '/dialogues/*/nodes/*/options/0/consequences/0|33/choices/0/0/*',
  '/dialogues/*/nodes/*/options/0/consequences/0|41/successConsequences/0/*',
  '/dialogues/*/nodes/*/options/0/consequences/0|41/failureConsequences/0/*',
  '/dialogues/*/nodes/*/options/0/consequences/0|58/params/*',
  '/triggerTemplates/*/conditions/0|1/*',
  '/triggerTemplates/*/consequences/0|1/*',
  '/triggerTemplates/*/fallbackConsequences/0|1/*'
]);

/** Campaign content-ID string values forbidden inside Console tooling/debug source files. */
const FORBIDDEN_CONTENT_ID_VALUES: ReadonlySet<string> = new Set<string>([
  'orc',
  'goblin',
  'health_potion',
  'longsword'
]);

const DEBUG_LITERAL_SCAN_DIRS: ReadonlyArray<string> = [
  'src/editor',
  'src/rendering/ui/editor',
  'src/rendering/ui/modals/debug'
];

/** Blank-slate template seed generator legitimately defines starter JSON item IDs. */
const DEBUG_LITERAL_EXCLUDED_FILES: ReadonlySet<string> = new Set<string>(['src/editor/blank_slate_campaign.ts']);

const DEBUG_LITERAL_SCAN_FILES: ReadonlyArray<string> = [
  'src/rendering/ui/modals/DebugOverlay.tsx',
  'src/actions/debug.actions.ts',
  'src/actions/debug_handlers.actions.ts',
  'src/actions/debug_world_handlers.actions.ts',
  'src/actions/debug_actor_handlers.actions.ts',
  'src/core/debug_command_registry.ts',
  'src/core/debug_command_descriptors.ts'
];

function collectSourceFiles(rootDir: string, relDir: string, out: string[]): void {
  const absDir = join(rootDir, relDir);
  if (!existsSync(absDir)) return;
  for (const entry of readdirSync(absDir)) {
    const absPath = join(absDir, entry);
    const relPath = join(relDir, entry).replace(/\\/g, '/');
    const st = statSync(absPath);
    if (st.isDirectory()) {
      collectSourceFiles(rootDir, relPath, out);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(relPath);
    }
  }
}

function getKnownRegistryFilenames(registry: Readonly<Record<string, CampaignCategoryDescriptor>>): Set<string> {
  const names = new Set<string>(['campaign.json', ...CAMPAIGN_AUXILIARY_FILES]);
  for (const desc of Object.values(registry)) {
    if (desc.storage === 'file' && desc.filename) {
      names.add(desc.filename);
    }
  }
  return names;
}

/**
 * Check 1: Verifies bijective parity between `CampaignDataSchema.shape`, `CAMPAIGN_SCHEMA_REGISTRY`,
 * and on-disk JSON files inside `public/data/campaigns/*`.
 */
export function auditCampaignRegistryParity(
  rootDir: string = process.cwd(),
  schemaShape: Readonly<Record<string, z.ZodTypeAny>> = CampaignDataSchema.shape,
  registry: Readonly<Record<string, CampaignCategoryDescriptor>> = CAMPAIGN_SCHEMA_REGISTRY
): DevToolsAuditIssue[] {
  const issues: DevToolsAuditIssue[] = [];
  const schemaKeys = new Set(Object.keys(schemaShape));
  const registryKeys = new Set(Object.keys(registry));

  for (const key of schemaKeys) {
    if (!registryKeys.has(key)) {
      issues.push({
        check: 'campaign_registry',
        location: `CampaignDataSchema.${key}`,
        message: `Key '${key}' exists in CampaignDataSchema but is missing from CAMPAIGN_SCHEMA_REGISTRY.`
      });
    }
  }

  for (const key of registryKeys) {
    if (!schemaKeys.has(key)) {
      issues.push({
        check: 'campaign_registry',
        location: `CAMPAIGN_SCHEMA_REGISTRY.${key}`,
        message: `Key '${key}' exists in CAMPAIGN_SCHEMA_REGISTRY but is missing from CampaignDataSchema.`
      });
    }
  }

  const knownFiles = getKnownRegistryFilenames(registry);
  const campaignsDir = join(rootDir, 'public', 'data', 'campaigns');
  if (existsSync(campaignsDir)) {
    for (const campaignEntry of readdirSync(campaignsDir)) {
      const cPath = join(campaignsDir, campaignEntry);
      if (!statSync(cPath).isDirectory()) continue;
      for (const fileEntry of readdirSync(cPath)) {
        if (!fileEntry.endsWith('.json')) continue;
        const full = join(cPath, fileEntry);
        if (!statSync(full).isFile()) continue;
        if (!knownFiles.has(fileEntry)) {
          issues.push({
            check: 'campaign_registry',
            location: `public/data/campaigns/${campaignEntry}/${fileEntry}`,
            message: `On-disk campaign JSON '${fileEntry}' is not declared in CAMPAIGN_SCHEMA_REGISTRY.`
          });
        }
      }
    }
  }

  return issues;
}

function isOpaqueSchemaNode(schema: z.ZodTypeAny): boolean {
  return (
    schema instanceof z.ZodAny ||
    schema instanceof z.ZodUnknown ||
    schema instanceof z.ZodMap ||
    schema instanceof z.ZodSet ||
    schema instanceof z.ZodFunction ||
    schema instanceof z.ZodSymbol ||
    schema instanceof z.ZodBigInt ||
    schema instanceof z.ZodPromise
  );
}

function isSupportedZodAstNode(schema: z.ZodTypeAny): boolean {
  return (
    schema instanceof z.ZodString ||
    schema instanceof z.ZodNumber ||
    schema instanceof z.ZodBoolean ||
    schema instanceof z.ZodEnum ||
    schema instanceof z.ZodNativeEnum ||
    schema instanceof z.ZodLiteral ||
    schema instanceof z.ZodNull ||
    schema instanceof z.ZodUndefined ||
    schema instanceof z.ZodNever ||
    schema instanceof z.ZodVoid ||
    schema instanceof z.ZodObject ||
    schema instanceof z.ZodRecord ||
    schema instanceof z.ZodArray ||
    schema instanceof z.ZodTuple ||
    schema instanceof z.ZodUnion ||
    schema instanceof z.ZodDiscriminatedUnion
  );
}

function walkZodCoverage(
  schema: z.ZodTypeAny,
  path: string,
  rulesetId: RulesetId,
  seen: Set<z.ZodTypeAny>,
  issues: DevToolsAuditIssue[],
  matchedAllowlist: Set<string>
): void {
  if (seen.has(schema)) return;
  seen.add(schema);

  const effective = resolveCartridgeSchemaForPath(path, schema, rulesetId);
  if (effective !== schema) {
    if (seen.has(effective)) return;
    seen.add(effective);
  }

  const { inner } = unwrapZodFieldSchema(effective);
  if (inner !== effective) {
    if (seen.has(inner)) return;
    seen.add(inner);
  }

  const scopedKey = `${rulesetId}:${path}`;
  if (FREEFORM_RECORD_ALLOWLIST.has(scopedKey)) {
    matchedAllowlist.add(scopedKey);
    return;
  }
  if (FREEFORM_RECORD_ALLOWLIST.has(path)) {
    matchedAllowlist.add(path);
    return;
  }

  if (isOpaqueSchemaNode(inner)) {
    issues.push({
      check: 'zod_form_coverage',
      location: `${rulesetId}:${path}`,
      message: `Opaque Zod node (${inner.constructor.name}) cannot be rendered cleanly by ZodFormRenderer.`
    });
    return;
  }

  if (!isSupportedZodAstNode(inner)) {
    issues.push({
      check: 'zod_form_coverage',
      location: `${rulesetId}:${path}`,
      message: `Unsupported Zod AST node (${inner.constructor.name}) in ZodFormRenderer.`
    });
    return;
  }

  if (inner instanceof z.ZodObject) {
    for (const [k, child] of Object.entries(inner.shape as Record<string, z.ZodTypeAny>)) {
      walkZodCoverage(child, `${path}/${k}`, rulesetId, seen, issues, matchedAllowlist);
    }
    return;
  }
  if (inner instanceof z.ZodRecord) {
    walkZodCoverage(inner.valueSchema as z.ZodTypeAny, `${path}/*`, rulesetId, seen, issues, matchedAllowlist);
    return;
  }
  if (inner instanceof z.ZodArray) {
    walkZodCoverage(inner.element as z.ZodTypeAny, `${path}/0`, rulesetId, seen, issues, matchedAllowlist);
    return;
  }
  if (inner instanceof z.ZodTuple) {
    (inner.items as ReadonlyArray<z.ZodTypeAny>).forEach((item: z.ZodTypeAny, idx: number) => {
      walkZodCoverage(item, `${path}/${idx}`, rulesetId, seen, issues, matchedAllowlist);
    });
    return;
  }
  if (inner instanceof z.ZodDiscriminatedUnion || inner instanceof z.ZodUnion) {
    (inner.options as ReadonlyArray<z.ZodTypeAny>).forEach((opt: z.ZodTypeAny, idx: number) => {
      walkZodCoverage(opt, `${path}|${idx}`, rulesetId, seen, issues, matchedAllowlist);
    });
    return;
  }
  if (inner instanceof z.ZodIntersection) {
    walkZodCoverage(inner._def.left as z.ZodTypeAny, `${path}&L`, rulesetId, seen, issues, matchedAllowlist);
    walkZodCoverage(inner._def.right as z.ZodTypeAny, `${path}&R`, rulesetId, seen, issues, matchedAllowlist);
  }
}

/**
 * Check 2: Walks both `classic` and `dnd35e` Zod schema ASTs (cycle-safe) verifying
 * `ZodFormRenderer` supports every non-allowlisted schema node.
 */
export function auditZodFormCoverage(
  extraRoots?: ReadonlyArray<{ readonly rulesetId: RulesetId; readonly path: string; readonly schema: z.ZodTypeAny }>
): DevToolsAuditIssue[] {
  const issues: DevToolsAuditIssue[] = [];
  const matchedAllowlist = new Set<string>();
  const rulesets: ReadonlyArray<RulesetId> = ['classic', 'dnd35e'];

  if (extraRoots && extraRoots.length > 0) {
    for (const root of extraRoots) {
      walkZodCoverage(root.schema, root.path, root.rulesetId, new Set(), issues, matchedAllowlist);
    }
    return issues;
  }

  for (const rulesetId of rulesets) {
    const seen = new Set<z.ZodTypeAny>();
    for (const [key, fieldSchema] of Object.entries(CampaignDataSchema.shape)) {
      if (key === 'systemContent' || key === 'triggerBuckets') continue;
      walkZodCoverage(fieldSchema as z.ZodTypeAny, `/${key}`, rulesetId, seen, issues, matchedAllowlist);
    }
    const cartSchemas = getRuleset(rulesetId).getRulesetDataSchemas?.();
    if (cartSchemas?.entity) {
      walkZodCoverage(cartSchemas.entity, '/entities/*/rulesetData', rulesetId, seen, issues, matchedAllowlist);
    }
    if (cartSchemas?.item) {
      walkZodCoverage(cartSchemas.item, '/items/*', rulesetId, seen, issues, matchedAllowlist);
    }
    if (cartSchemas?.rulesetOptions) {
      walkZodCoverage(cartSchemas.rulesetOptions, '/rules/rulesetOptions', rulesetId, seen, issues, matchedAllowlist);
    }
  }

  for (const allowedPath of FREEFORM_RECORD_ALLOWLIST) {
    if (!matchedAllowlist.has(allowedPath)) {
      issues.push({
        check: 'zod_form_coverage',
        location: allowedPath,
        message: `Stale FREEFORM_RECORD_ALLOWLIST entry '${allowedPath}' no longer matches any schema node.`
      });
    }
  }

  return issues;
}

function collectZRefKinds(schema: z.ZodTypeAny, path: string, seen: Set<z.ZodTypeAny>, out: Map<string, string>): void {
  const direct = readDirectEditorMeta(schema);
  if (direct?.referenceLookup && !out.has(direct.referenceLookup)) {
    out.set(direct.referenceLookup, path);
  }
  const unwrapped = unwrapZodFieldSchema(schema);
  if (unwrapped.editorMeta?.referenceLookup && !out.has(unwrapped.editorMeta.referenceLookup)) {
    out.set(unwrapped.editorMeta.referenceLookup, path);
  }
  if (seen.has(schema)) return;
  seen.add(schema);
  const inner = unwrapped.inner;
  if (inner !== schema) {
    if (seen.has(inner)) return;
    seen.add(inner);
  }

  if (inner instanceof z.ZodObject) {
    for (const [k, child] of Object.entries(inner.shape as Record<string, z.ZodTypeAny>)) {
      collectZRefKinds(child, `${path}/${k}`, seen, out);
    }
  } else if (inner instanceof z.ZodRecord) {
    collectZRefKinds(inner.keySchema as z.ZodTypeAny, `${path}/[key]`, seen, out);
    collectZRefKinds(inner.valueSchema as z.ZodTypeAny, `${path}/*`, seen, out);
  } else if (inner instanceof z.ZodArray) {
    collectZRefKinds(inner.element as z.ZodTypeAny, `${path}/0`, seen, out);
  } else if (inner instanceof z.ZodTuple) {
    (inner.items as ReadonlyArray<z.ZodTypeAny>).forEach((it: z.ZodTypeAny, idx: number) =>
      collectZRefKinds(it, `${path}/${idx}`, seen, out)
    );
  } else if (inner instanceof z.ZodDiscriminatedUnion || inner instanceof z.ZodUnion) {
    (inner.options as ReadonlyArray<z.ZodTypeAny>).forEach((opt: z.ZodTypeAny, idx: number) =>
      collectZRefKinds(opt, `${path}|${idx}`, seen, out)
    );
  } else if (inner instanceof z.ZodIntersection) {
    collectZRefKinds(inner._def.left as z.ZodTypeAny, `${path}&L`, seen, out);
    collectZRefKinds(inner._def.right as z.ZodTypeAny, `${path}&R`, seen, out);
  }
}

/**
 * Check 3: Verifies every `zRef(kind)` across `CampaignDataSchema` and D&D 3.5e Cartridge schemas
 * resolves non-null options via `getReferenceOptions`, and verifies bidirectional editor category maps.
 */
export function auditZRefParity(
  rootDir: string = process.cwd(),
  categoryToRef: Readonly<Record<string, string>> = CATEGORY_TO_EDITOR_REFERENCE,
  refToCategory: Readonly<Partial<Record<string, string>>> = EDITOR_REFERENCE_TO_CATEGORY,
  extraKinds?: ReadonlyArray<{ readonly kind: string; readonly location: string }>
): DevToolsAuditIssue[] {
  const issues: DevToolsAuditIssue[] = [];

  for (const [cat, ref] of Object.entries(categoryToRef)) {
    if (!(cat in CAMPAIGN_SCHEMA_REGISTRY)) {
      issues.push({
        check: 'zref_parity',
        location: `CATEGORY_TO_EDITOR_REFERENCE.${cat}`,
        message: `Category '${cat}' does not exist in CAMPAIGN_SCHEMA_REGISTRY.`
      });
    }
    const backCat = refToCategory[ref];
    if (backCat !== undefined && backCat !== cat) {
      issues.push({
        check: 'zref_parity',
        location: `EDITOR_REFERENCE_TO_CATEGORY.${ref}`,
        message: `Reference '${ref}' maps back to '${backCat}', expected '${cat}'.`
      });
    }
  }

  const refKinds = new Map<string, string>();
  const seen = new Set<z.ZodTypeAny>();
  if (extraKinds && extraKinds.length > 0) {
    for (const item of extraKinds) refKinds.set(item.kind, item.location);
  } else {
    collectZRefKinds(CampaignDataSchema, '', seen, refKinds);
    const dndSchemas = getRuleset('dnd35e').getRulesetDataSchemas?.();
    if (dndSchemas?.entity) collectZRefKinds(dndSchemas.entity, '/entities/*/rulesetData', seen, refKinds);
    if (dndSchemas?.item) collectZRefKinds(dndSchemas.item, '/items/*', seen, refKinds);
    if (dndSchemas?.rulesetOptions) collectZRefKinds(dndSchemas.rulesetOptions, '/rules/rulesetOptions', seen, refKinds);
    for (const cmd of DEBUG_COMMAND_REGISTRY) {
      if (cmd.paramsSchema) collectZRefKinds(cmd.paramsSchema, `debug:${cmd.id}`, seen, refKinds);
    }
  }

  const defaultCampaign = loadCampaignDataForVisualizer(join(rootDir, 'public', 'data', 'campaigns', 'default'), rootDir);
  const dndCampaign = loadCampaignDataForVisualizer(
    join(rootDir, 'public', 'data', 'campaigns', 'dnd35e-crypt'),
    rootDir
  );
  const docs: ReadonlyArray<{ readonly label: string; readonly doc: CampaignData | null }> = [
    { label: 'default', doc: defaultCampaign },
    { label: 'dnd35e-crypt', doc: dndCampaign }
  ];

  for (const [kind, loc] of refKinds.entries()) {
    const resolvedOnAny = docs.some(({ doc }) => {
      if (doc === null) return false;
      let samplePath = '';
      if (loc.startsWith('/dialogues/*/')) {
        const firstDlgId = Object.keys(doc.dialogues ?? {})[0];
        if (firstDlgId) {
          samplePath = loc.replace('/dialogues/*/', `/dialogues/${firstDlgId}/`);
        }
      }
      return getReferenceOptions('', doc, samplePath, kind) !== null;
    });
    if (!resolvedOnAny) {
      issues.push({
        check: 'zref_parity',
        location: `${loc} (${kind})`,
        message: `zRef('${kind}') returned null from getReferenceOptions on all loaded campaigns.`
      });
    }
  }

  return issues;
}

function readIntentTypeEnumValues(rootDir: string): string[] {
  const enumPath = join(rootDir, 'src', 'types', 'intents', 'intent.enum.ts');
  if (!existsSync(enumPath)) return [];
  const src = readFileSync(enumPath, 'utf-8');
  const sf = ts.createSourceFile(enumPath, src, ts.ScriptTarget.ES2022, true);
  const values: string[] = [];
  for (const stmt of sf.statements) {
    if (!ts.isEnumDeclaration(stmt) || stmt.name.text !== 'IntentType') continue;
    for (const member of stmt.members) {
      if (member.initializer && ts.isStringLiteral(member.initializer)) {
        values.push(member.initializer.text);
      } else if (ts.isIdentifier(member.name)) {
        values.push(member.name.text);
      }
    }
  }
  return values;
}

/**
 * Check 4: Verifies 100% bijective coverage between `IntentType.Debug*` and `DEBUG_COMMAND_REGISTRY`,
 * and bans hardcoded campaign content-ID literals inside editor/debug tooling files.
 */
export function auditDebugConsoleParity(
  rootDir: string = process.cwd(),
  intentValues: ReadonlyArray<string> = readIntentTypeEnumValues(rootDir),
  registry: ReadonlyArray<DebugCommandDescriptor> = DEBUG_COMMAND_REGISTRY
): DevToolsAuditIssue[] {
  const issues: DevToolsAuditIssue[] = [];
  const debugIntents = new Set(intentValues.filter((v) => v.startsWith('Debug')));
  const registeredIntents = new Set<string>();
  const seenIds = new Set<string>();

  const validConsoleCommandIds = new Set(CONSOLE_COMMANDS.map((cmd) => cmd.id));
  for (const desc of registry) {
    if (seenIds.has(desc.id)) {
      issues.push({
        check: 'debug_console_parity',
        location: `DEBUG_COMMAND_REGISTRY.${desc.id}`,
        message: `Duplicate debug command id '${desc.id}'.`
      });
    }
    seenIds.add(desc.id);
    if (registeredIntents.has(desc.intentType)) {
      issues.push({
        check: 'debug_console_parity',
        location: `DEBUG_COMMAND_REGISTRY.${desc.id}`,
        message: `Duplicate descriptor for IntentType '${desc.intentType}'.`
      });
    }
    registeredIntents.add(desc.intentType);
    if (!debugIntents.has(desc.intentType)) {
      issues.push({
        check: 'debug_console_parity',
        location: `DEBUG_COMMAND_REGISTRY.${desc.id}`,
        message: `Registered intent '${desc.intentType}' is not a valid IntentType.Debug* member.`
      });
    }
    if (desc.shortcutCommandId && !validConsoleCommandIds.has(desc.shortcutCommandId)) {
      issues.push({
        check: 'debug_console_parity',
        location: `DEBUG_COMMAND_REGISTRY.${desc.id}`,
        message: `Registered shortcutCommandId '${desc.shortcutCommandId}' does not exist in CONSOLE_COMMANDS.`
      });
    }
  }

  for (const intentVal of debugIntents) {
    if (!registeredIntents.has(intentVal)) {
      issues.push({
        check: 'debug_console_parity',
        location: `IntentType.${intentVal}`,
        message: `IntentType '${intentVal}' is missing from DEBUG_COMMAND_REGISTRY.`
      });
    }
  }

  const scanFiles: string[] = [...DEBUG_LITERAL_SCAN_FILES];
  for (const dir of DEBUG_LITERAL_SCAN_DIRS) {
    collectSourceFiles(rootDir, dir, scanFiles);
  }

  for (const relPath of new Set(scanFiles)) {
    if (DEBUG_LITERAL_EXCLUDED_FILES.has(relPath)) continue;
    const absPath = join(rootDir, relPath);
    if (!existsSync(absPath)) continue;
    const content = readFileSync(absPath, 'utf-8');
    const sf = ts.createSourceFile(
      absPath,
      content,
      ts.ScriptTarget.ES2022,
      true,
      relPath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    );
    const flagged = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isTypeNode(node)) return;
      if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        FORBIDDEN_CONTENT_ID_VALUES.has(node.text) &&
        !flagged.has(node.text)
      ) {
        flagged.add(node.text);
        issues.push({
          check: 'debug_console_parity',
          location: relPath,
          message: `Forbidden hardcoded content-ID literal '${node.text}' found in dev tooling source.`
        });
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  return issues;
}

/** Runs all 4 M228 dev-tooling parity checks and returns the aggregate violation list. */
export function runDevToolsAudit(rootDir: string = process.cwd()): DevToolsAuditIssue[] {
  return [
    ...auditCampaignRegistryParity(rootDir),
    ...auditZodFormCoverage(),
    ...auditZRefParity(rootDir),
    ...auditDebugConsoleParity(rootDir)
  ];
}

if ((import.meta as { readonly main?: boolean }).main) {
  const issues = runDevToolsAudit(process.cwd());
  if (issues.length > 0) {
    console.error(`[ERROR] Dev tooling parity audit found ${issues.length} issue(s):`);
    for (const issue of issues) {
      console.error(`  - [${issue.check}] ${issue.location}: ${issue.message}`);
    }
    process.exit(1);
  }
  console.log('[OK] Dev tooling parity audit passed (4/4 checks clean).');
  process.exit(0);
}
