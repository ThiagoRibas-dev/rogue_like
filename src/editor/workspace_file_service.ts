import JSZip from 'jszip';
import { CURRENT_SCHEMA_VERSION } from '../constants/campaign.constants.ts';
import { CAMPAIGN_AUXILIARY_FILES, getCampaignFileDescriptors } from '../constants/campaign_manifest.constants.ts';
import { type CampaignData, CampaignDataSchema } from '../types/campaign.types.ts';
import { loadCampaign, loadRulesetBaseContent, loadRulesetSystemContent } from '../core/loader.ts';
import {
  dehydrateCampaignForTransfer,
  hydrateCampaignForRuleset,
  type RulesetBaseBuckets
} from '../core/loader/campaign_hydration.ts';
import { getRuleset } from '../rulesets/registry.ts';
import { applyCampaignModLayer, extractCampaignModDelta, isPlainObject } from '../utils/campaign_mod_merge.ts';
import type { RulesetId } from '../types/ruleset.types.ts';

export * from './blank_slate_campaign.ts';

/** Derived flat JSON file descriptors making up a campaign package (`CAMPAIGN_SCHEMA_REGISTRY` SPOC). */
export const CAMPAIGN_FILES: ReadonlyArray<{
  readonly key: keyof CampaignData;
  readonly filename: string;
  readonly optional?: boolean;
}> = getCampaignFileDescriptors();

/** Options for `writeCampaignToZip` (primarily to supply preloaded ruleset base buckets or preserved auxiliary files). */
export interface WriteCampaignZipOptions {
  readonly rulesetBase?: RulesetBaseBuckets | undefined;
  readonly systemContentItems?: Record<string, unknown> | undefined;
  readonly auxiliaryFiles?: Readonly<Record<string, string>> | undefined;
}

const preservedAuxiliaryByDoc = new WeakMap<CampaignData, Readonly<Record<string, string>>>();

/**
 * Returns any preserved auxiliary JSON files (such as `keybinds.json`) captured when `doc`
 * was imported from a ZIP archive.
 *
 * @param doc CampaignData returned by `readCampaignFromZip`.
 * @returns Map of auxiliary filename to raw text, or `undefined` if none were captured.
 */
export function getPreservedAuxiliaryFiles(doc: CampaignData): Readonly<Record<string, string>> | undefined {
  return preservedAuxiliaryByDoc.get(doc);
}

async function captureAuxiliaryFiles(loadedZip: JSZip, doc: CampaignData): Promise<void> {
  const captured: Record<string, string> = {};
  for (const filename of CAMPAIGN_AUXILIARY_FILES) {
    const entry = loadedZip.file(filename);
    if (!entry) continue;
    captured[filename] = await entry.async('string');
  }
  if (Object.keys(captured).length > 0) {
    preservedAuxiliaryByDoc.set(doc, captured);
  }
}

async function resolveRulesetBaseForExport(
  data: Readonly<CampaignData>,
  options?: WriteCampaignZipOptions
): Promise<{
  readonly rulesetBase?: RulesetBaseBuckets | undefined;
  readonly systemContentItems?: Record<string, unknown> | undefined;
}> {
  if (options?.rulesetBase) {
    return {
      rulesetBase: options.rulesetBase,
      systemContentItems: options.systemContentItems
    };
  }
  const rulesetId: RulesetId = data.manifest.rulesetId ?? 'classic';
  const ruleset = getRuleset(rulesetId);
  const hasBaseFiles = (ruleset.getBaseContentFiles?.().length ?? 0) > 0;
  const hasSystemFiles = (ruleset.getSystemContentFiles?.().length ?? 0) > 0;
  if (!hasBaseFiles && !hasSystemFiles) {
    return {};
  }
  try {
    const [rulesetBase, sysContentRaw] = await Promise.all([
      hasBaseFiles
        ? loadRulesetBaseContent(rulesetId)
        : Promise.resolve({ items: {}, entities: {}, status: {}, effects: {} }),
      hasSystemFiles ? loadRulesetSystemContent(rulesetId) : Promise.resolve({})
    ]);
    const sysContent = sysContentRaw as Record<string, unknown>;
    const sysItems = isPlainObject(sysContent['items']) ? sysContent['items'] : undefined;
    return { rulesetBase, systemContentItems: sysItems };
  } catch {
    return {};
  }
}

/**
 * Parses and extracts a campaign or layered mod patch from a flat ZIP container.
 * When `manifest.json` specifies `baseCampaignId`, resolves the base campaign (ignoring any
 * active editor playtest session override) and applies sparse deep merge + `deletedRecords`
 * tombstones prior to schema validation and ruleset hydration.
 *
 * @param file The ZIP file or Blob.
 * @param resolveBaseCampaign Optional resolver overriding `loadCampaign(baseCampaignId)` for tests or workspace previews.
 * @returns A promise resolving to the parsed and hydrated `CampaignData`.
 */
export async function readCampaignFromZip(
  file: File | Blob,
  resolveBaseCampaign?: (baseCampaignId: string) => Promise<CampaignData>
): Promise<CampaignData> {
  const zip = new JSZip();
  let loadedZip: JSZip;
  try {
    loadedZip = await zip.loadAsync(file);
  } catch {
    throw new Error('Failed to parse ZIP archive.');
  }

  const manifestEntry = loadedZip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('Missing required file manifest.json in ZIP package.');
  }

  let parsedManifest: unknown;
  try {
    parsedManifest = JSON.parse(await manifestEntry.async('string')) as unknown;
  } catch {
    throw new Error('Malformed JSON in file manifest.json within the ZIP.');
  }

  if (
    isPlainObject(parsedManifest) &&
    typeof parsedManifest['schemaVersion'] === 'number' &&
    parsedManifest['schemaVersion'] !== CURRENT_SCHEMA_VERSION
  ) {
    throw new Error(
      `Unsupported campaign manifest schemaVersion: ${parsedManifest['schemaVersion']} (expected ${CURRENT_SCHEMA_VERSION}).`
    );
  }

  const baseCampaignId =
    isPlainObject(parsedManifest) &&
    typeof parsedManifest['baseCampaignId'] === 'string' &&
    parsedManifest['baseCampaignId'].length > 0
      ? parsedManifest['baseCampaignId']
      : undefined;

  if (baseCampaignId) {
    const sparsePatch: Partial<CampaignData> = {
      manifest: parsedManifest as CampaignData['manifest']
    };
    for (const fileItem of CAMPAIGN_FILES) {
      if (fileItem.key === 'manifest') continue;
      const zipEntry = loadedZip.file(fileItem.filename);
      if (!zipEntry) continue;
      const text = await zipEntry.async('string');
      try {
        sparsePatch[fileItem.key] = JSON.parse(text) as never;
      } catch {
        throw new Error(`Malformed JSON in file ${fileItem.filename} within the ZIP.`);
      }
    }

    const baseCampaign = await (resolveBaseCampaign
      ? resolveBaseCampaign(baseCampaignId)
      : loadCampaign(baseCampaignId, { ignoreEditorSessionOverride: true }));
    const merged = applyCampaignModLayer(baseCampaign, sparsePatch);
    const mergedResult = CampaignDataSchema.safeParse(merged);
    if (!mergedResult.success) {
      console.error('Layered mod ZIP validation failed:', mergedResult.error);
      throw new Error(`Layered mod ZIP validation failed: ${mergedResult.error.message}`);
    }
    const hydrated = await hydrateCampaignForRuleset(mergedResult.data, { normalize: true, hydrateSprites: true });
    await captureAuxiliaryFiles(loadedZip, hydrated);
    return hydrated;
  }

  const data: Partial<CampaignData> = {
    manifest: parsedManifest as CampaignData['manifest']
  };

  for (const fileItem of CAMPAIGN_FILES) {
    if (fileItem.key === 'manifest') continue;
    const zipEntry = loadedZip.file(fileItem.filename);
    if (!zipEntry) {
      if (fileItem.optional) {
        continue;
      }
      throw new Error(`Missing required file ${fileItem.filename} in ZIP package.`);
    }
    const text = await zipEntry.async('string');
    try {
      data[fileItem.key] = JSON.parse(text) as never;
    } catch {
      throw new Error(`Malformed JSON in file ${fileItem.filename} within the ZIP.`);
    }
  }

  const result = CampaignDataSchema.safeParse(data);
  if (!result.success) {
    console.error('ZIP validation failed:', result.error);
    throw new Error(`ZIP campaign validation failed: ${result.error.message}`);
  }

  const hydrated = await hydrateCampaignForRuleset(result.data, { normalize: true, hydrateSprites: true });
  await captureAuxiliaryFiles(loadedZip, hydrated);
  return hydrated;
}

/**
 * Packages full `CampaignData` into a flat ZIP archive blob, stripping transient hydration caches,
 * `triggerBuckets`, `systemContent`, and unmodified ruleset base records while preserving any
 * imported auxiliary `keybinds.json`.
 *
 * @param data The CampaignData to compress.
 * @param options Optional preloaded ruleset base buckets used when stripping base records.
 * @returns A promise resolving to the compressed ZIP Blob.
 */
export async function writeCampaignToZip(data: CampaignData, options?: WriteCampaignZipOptions): Promise<Blob> {
  const { rulesetBase, systemContentItems } = await resolveRulesetBaseForExport(data, options);
  const compactData = dehydrateCampaignForTransfer(data, {
    rulesetBase,
    systemContentItems,
    keepSystemContent: false
  });
  const zip = new JSZip();

  for (const fileItem of CAMPAIGN_FILES) {
    const fileContent = compactData[fileItem.key];
    if (fileContent === undefined && fileItem.optional) continue;
    zip.file(fileItem.filename, JSON.stringify(fileContent, null, 2));
  }

  const auxiliaryFiles = options?.auxiliaryFiles ?? preservedAuxiliaryByDoc.get(data);
  if (auxiliaryFiles) {
    for (const filename of CAMPAIGN_AUXILIARY_FILES) {
      const content = auxiliaryFiles[filename];
      if (content !== undefined) {
        zip.file(filename, content);
      }
    }
  }

  try {
    return await zip.generateAsync({ type: 'blob' });
  } catch (err) {
    console.error('Failed to generate ZIP archive:', err);
    throw new Error('Failed to package campaign into ZIP.');
  }
}

/**
 * Exports a minimal sparse layered-mod ZIP containing `manifest.json` (`baseCampaignId` +
 * `deletedRecords` tombstones) and only the changed data files relative to `baseCampaign`.
 *
 * @param baseCampaign Underlying base campaign document.
 * @param modifiedCampaign Edited target campaign document.
 * @returns A promise resolving to the sparse mod ZIP Blob.
 */
export async function writeCampaignModPatchToZip(
  baseCampaign: Readonly<CampaignData>,
  modifiedCampaign: Readonly<CampaignData>
): Promise<Blob> {
  const patch = extractCampaignModDelta(baseCampaign, modifiedCampaign);
  const zip = new JSZip();

  for (const fileItem of CAMPAIGN_FILES) {
    const patchValue = patch[fileItem.key];
    if (patchValue === undefined && fileItem.key !== 'manifest') continue;
    zip.file(fileItem.filename, JSON.stringify(patchValue ?? modifiedCampaign.manifest, null, 2));
  }

  try {
    return await zip.generateAsync({ type: 'blob' });
  } catch (err) {
    console.error('Failed to generate mod patch ZIP archive:', err);
    throw new Error('Failed to package layered mod patch into ZIP.');
  }
}
