import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Zod schema validating declarative external-dataset importer translation tables (`M219`). */
export const ImporterTranslationTableSchema = z.object({
  datasetId: z.string().min(1),
  colors: z.record(z.string(), z.string()),
  glyphs: z.record(z.string(), z.string()).default({}),
  materials: z.record(z.string(), z.array(z.string())),
  flags: z.record(z.string(), z.array(z.string()))
});

/** Validated importer translation table mapping external dataset symbols to engine colors/glyphs/tags. */
export type ImporterTranslationTable = z.infer<typeof ImporterTranslationTableSchema>;

const TABLES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'tables');
const cachedTables = new Map<string, ImporterTranslationTable>();

/**
 * Loads and Zod-validates a declarative importer translation table from
 * `scripts/data_importers/tables/<datasetId>.json`, caching the parsed object per dataset ID.
 *
 * @param datasetId Identifier matching `<datasetId>.json` (e.g. `'nethack'`, `'incursion'`).
 * @returns Validated {@link ImporterTranslationTable}.
 */
export function loadImporterTranslationTable(datasetId: string): ImporterTranslationTable {
  const existing = cachedTables.get(datasetId);
  if (existing) return existing;

  const filePath = join(TABLES_DIR, `${datasetId}.json`);
  const raw = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
  const parsed = ImporterTranslationTableSchema.parse(raw);
  cachedTables.set(datasetId, parsed);
  return parsed;
}
