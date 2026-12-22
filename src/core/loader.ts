import { applyCampaignModLayer, isPlainObject, MAX_MOD_LAYER_DEPTH } from '../utils/campaign_mod_merge.ts';
import { CURRENT_SCHEMA_VERSION } from '../constants/campaign.constants.ts';
import {
  getCampaignFileDescriptors,
  getRequiredCampaignFileDescriptors
} from '../constants/campaign_manifest.constants.ts';
import { type CampaignData, CampaignDataSchema } from '../types/campaign.types.ts';
import { getInstalledCampaign, loadEditorWorkspace } from './campaign_store.ts';
import { getRuleset } from '../rulesets/registry.ts';
import type { RulesetId } from '../types/ruleset.types.ts';
import {
  loadCampaignRegistry,
  loadRulesetSystemContent,
  loadRulesetBaseContent,
  fetchOptionalJsonPayload,
  fetchRequiredJson
} from './loader/system_content_loader.ts';
import {
  CAMPAIGN_BUNDLE_FILENAME,
  MAX_CONCURRENT_CONTENT_FETCHES,
  isCampaignFilesBundle,
  runWithConcurrencyLimit
} from '../utils/content_bundle.ts';
import { hydrateCampaignSpritePacks } from './loader/sprite_pack_loader.ts';
import {
  applyRulesetContentToRecord,
  buildTriggerBuckets,
  hydrateCampaignForRuleset,
  normalizeOptionalCampaignRegistries
} from './loader/campaign_hydration.ts';

export { loadCampaignRegistry, loadRulesetSystemContent, loadRulesetBaseContent };

/** Sentinel written into `sessionStorage['editor_active_document']` when the payload overflows quota into IndexedDB. */
export const EDITOR_PLAYTEST_IDB_SENTINEL = '__idb:__playtest_staging__';

/** Workspace ID used inside IndexedDB for oversized playtest staging payloads. */
export const EDITOR_PLAYTEST_IDB_WORKSPACE_ID = '__playtest_staging__';

/** Options controlling campaign loading behavior. */
export interface LoadCampaignOptions {
  /** When `true`, ignores `sessionStorage['editor_active_document']` and loads the true installed or disk campaign. */
  readonly ignoreEditorSessionOverride?: boolean | undefined;
}

const REQUIRED_BASE_CAMPAIGN_KEYS: ReadonlyArray<keyof CampaignData> = getRequiredCampaignFileDescriptors(false).map(
  (desc) => desc.key
);

function warnIfSchemaMismatch(campaignData: CampaignData): void {
  if (campaignData.manifest.schemaVersion !== CURRENT_SCHEMA_VERSION) {
    console.warn(
      `Campaign "${campaignData.manifest.name}" was built with schema v${campaignData.manifest.schemaVersion}, ` +
        `but the engine expects v${CURRENT_SCHEMA_VERSION}. It loaded successfully, but some features may not work.`
    );
  }
}

function rulesetHasExternalContent(rulesetId: RulesetId): boolean {
  const ruleset = getRuleset(rulesetId);
  return (ruleset.getBaseContentFiles?.().length ?? 0) > 0 || (ruleset.getSystemContentFiles?.().length ?? 0) > 0;
}

/**
 * Normalizes a legacy or installed `CampaignData` record by backfilling every optional registry
 * declared in `CAMPAIGN_SCHEMA_REGISTRY` and rebuilding `triggerBuckets`, then validates it
 * through `CampaignDataSchema`.
 *
 * @param installedCampaign Raw campaign record retrieved from IndexedDB or sessionStorage.
 * @returns Schema-validated `CampaignData`.
 */
export function normalizeInstalledCampaignData(installedCampaign: CampaignData): CampaignData {
  const normalizedInput = normalizeOptionalCampaignRegistries(installedCampaign);
  const parsedInstalled = CampaignDataSchema.safeParse(normalizedInput);
  if (parsedInstalled.success) {
    return parsedInstalled.data;
  }
  const campaignLabel = installedCampaign.manifest?.id ?? installedCampaign.manifest?.name ?? 'unknown';
  throw new Error(`Failed to validate installed campaign "${campaignLabel}": ${parsedInstalled.error.message}`);
}

async function finalizeLoadedCampaign(rawDoc: CampaignData): Promise<CampaignData> {
  const normalized = normalizeInstalledCampaignData(rawDoc);
  const rulesetId: RulesetId = normalized.manifest.rulesetId ?? 'classic';
  if (!normalized.systemContent && rulesetHasExternalContent(rulesetId)) {
    return hydrateCampaignForRuleset(normalized, { normalize: false, hydrateSprites: true });
  }
  return hydrateCampaignSpritePacks(normalized);
}

async function resolveEditorSessionCampaign(): Promise<CampaignData | null> {
  if (typeof sessionStorage === 'undefined') return null;
  const rawEntry = sessionStorage.getItem('editor_active_document');
  if (!rawEntry) return null;

  try {
    const parsed =
      rawEntry === EDITOR_PLAYTEST_IDB_SENTINEL
        ? await loadEditorWorkspace(EDITOR_PLAYTEST_IDB_WORKSPACE_ID)
        : (JSON.parse(rawEntry) as CampaignData);
    if (!parsed) return null;

    return await finalizeLoadedCampaign(parsed);
  } catch (err) {
    console.warn('Invalid editor document in sessionStorage, falling back to disk/IDB load', err);
    return null;
  }
}

async function loadSparseDiskMod(
  campaignId: string,
  basePath: string,
  rawManifest: Record<string, unknown>,
  baseCampaignId: string,
  visitedChain: Set<string>,
  depth: number,
  ignoreEditorSessionOverride: boolean,
  bundledFiles?: Readonly<Record<string, unknown>>
): Promise<CampaignData> {
  const baseCampaign = await loadCampaignWithChain(
    baseCampaignId,
    visitedChain,
    depth + 1,
    ignoreEditorSessionOverride
  );
  const sparsePatch: Partial<CampaignData> = {
    manifest: rawManifest as CampaignData['manifest']
  };

  const fileDescriptors = getCampaignFileDescriptors().filter((d) => d.key !== 'manifest');
  if (bundledFiles) {
    for (const desc of fileDescriptors) {
      if (Object.prototype.hasOwnProperty.call(bundledFiles, desc.key) && bundledFiles[desc.key] !== undefined) {
        (sparsePatch as Record<string, unknown>)[desc.key] = bundledFiles[desc.key];
      }
    }
  } else {
    const responses = await runWithConcurrencyLimit(fileDescriptors, MAX_CONCURRENT_CONTENT_FETCHES, async (desc) => {
      const parsed = await fetchOptionalJsonPayload(`${basePath}/${desc.filename}`);
      return [desc.key, parsed] as const;
    });

    for (const [key, val] of responses) {
      if (val !== undefined) {
        (sparsePatch as Record<string, unknown>)[key] = val;
      }
    }
  }

  const merged = applyCampaignModLayer(baseCampaign, sparsePatch);
  const result = CampaignDataSchema.safeParse(merged);
  if (!result.success) {
    throw new Error(`Failed to validate layered mod campaign ${campaignId}: ${result.error.message}`);
  }
  const campaignData = result.data;
  campaignData.triggerBuckets = buildTriggerBuckets(campaignData.triggers);
  return hydrateCampaignSpritePacks(campaignData);
}

async function loadStandaloneDiskCampaign(
  campaignId: string,
  basePath: string,
  manifest: Record<string, unknown>,
  bundledFiles?: Readonly<Record<string, unknown>>
): Promise<CampaignData> {
  const descriptors = getCampaignFileDescriptors().filter((d) => d.key !== 'manifest');

  const data: Record<string, unknown> = { manifest, triggerBuckets: {} };
  if (bundledFiles) {
    for (const desc of descriptors) {
      const hasEntry =
        Object.prototype.hasOwnProperty.call(bundledFiles, desc.key) && bundledFiles[desc.key] !== undefined;
      if (!desc.optional) {
        if (!hasEntry) {
          throw new Error(`Bundled campaign "${campaignId}" is missing required file "${desc.filename}"`);
        }
        data[desc.key] = bundledFiles[desc.key];
      } else {
        data[desc.key] = hasEntry ? bundledFiles[desc.key] : desc.emptyFallback === 'array' ? [] : {};
      }
    }
  } else {
    const payloads = await runWithConcurrencyLimit(descriptors, MAX_CONCURRENT_CONTENT_FETCHES, async (desc) => {
      if (!desc.optional) {
        return fetchRequiredJson(`${basePath}/${desc.filename}`);
      }
      const payload = await fetchOptionalJsonPayload(`${basePath}/${desc.filename}`);
      return payload !== undefined ? payload : desc.emptyFallback === 'array' ? [] : {};
    });

    for (let i = 0; i < descriptors.length; i++) {
      data[descriptors[i]!.key] = payloads[i];
    }
  }

  const rulesetId = typeof manifest['rulesetId'] === 'string' ? (manifest['rulesetId'] as RulesetId) : 'classic';
  const [rulesetBase, parsedSystemContent] = await Promise.all([
    loadRulesetBaseContent(rulesetId),
    loadRulesetSystemContent(rulesetId)
  ]);

  applyRulesetContentToRecord(data, rulesetBase, parsedSystemContent);

  const result = CampaignDataSchema.safeParse(data);
  if (!result.success) {
    console.error('Campaign Validation Failed:', result.error);
    throw new Error(`Failed to validate campaign ${campaignId}: ${result.error.message}`);
  }

  const campaignData = result.data;
  const duplicateReligionDeityIds = Object.keys(campaignData.rules.religion?.deityTenets ?? {}).filter(
    (deityId) => campaignData.deities?.[deityId] !== undefined
  );
  if (duplicateReligionDeityIds.length > 0) {
    throw new Error(
      `Invalid religion declarations in campaign ${campaignId}: duplicate deity IDs in both deities.json and rules.religion.deityTenets (${duplicateReligionDeityIds.join(', ')})`
    );
  }

  warnIfSchemaMismatch(campaignData);
  campaignData.triggerBuckets = buildTriggerBuckets(campaignData.triggers);
  return hydrateCampaignSpritePacks(campaignData);
}

async function loadCampaignWithChain(
  campaignId: string,
  visitedChain: Set<string>,
  depth: number,
  ignoreEditorSessionOverride: boolean
): Promise<CampaignData> {
  if (visitedChain.has(campaignId)) {
    throw new Error(`Cyclic baseCampaignId inheritance detected: ${[...visitedChain, campaignId].join(' -> ')}`);
  }
  if (depth > MAX_MOD_LAYER_DEPTH) {
    throw new Error(`Mod inheritance chain for "${campaignId}" exceeds MAX_MOD_LAYER_DEPTH (${MAX_MOD_LAYER_DEPTH}).`);
  }

  const nextVisited = new Set(visitedChain);
  nextVisited.add(campaignId);

  if (depth === 0 && !ignoreEditorSessionOverride) {
    const editorCampaign = await resolveEditorSessionCampaign();
    if (editorCampaign) return editorCampaign;
  }

  const installedCampaign = await getInstalledCampaign(campaignId);
  if (installedCampaign) {
    const rawInstalled = installedCampaign as unknown as Record<string, unknown>;
    const installedManifest = isPlainObject(rawInstalled['manifest']) ? rawInstalled['manifest'] : undefined;
    const baseCampaignId =
      installedManifest && typeof installedManifest['baseCampaignId'] === 'string'
        ? installedManifest['baseCampaignId']
        : undefined;
    const isSparseInstalledMod =
      baseCampaignId !== undefined && REQUIRED_BASE_CAMPAIGN_KEYS.some((k) => rawInstalled[k] === undefined);

    if (baseCampaignId && isSparseInstalledMod) {
      const baseCampaign = await loadCampaignWithChain(
        baseCampaignId,
        nextVisited,
        depth + 1,
        ignoreEditorSessionOverride
      );
      const merged = applyCampaignModLayer(baseCampaign, installedCampaign as Partial<CampaignData>);
      const parsedMod = CampaignDataSchema.safeParse(merged);
      if (!parsedMod.success) {
        throw new Error(`Failed to validate installed mod "${campaignId}": ${parsedMod.error.message}`);
      }
      parsedMod.data.triggerBuckets = buildTriggerBuckets(parsedMod.data.triggers);
      return hydrateCampaignSpritePacks(parsedMod.data);
    }

    warnIfSchemaMismatch(installedCampaign);
    return finalizeLoadedCampaign(installedCampaign);
  }

  const baseUrl =
    typeof import.meta.env?.BASE_URL === 'string' && import.meta.env.BASE_URL.length > 0
      ? import.meta.env.BASE_URL
      : '/';
  const basePath = `${baseUrl}data/campaigns/${campaignId}`;
  const bundlePayload = await fetchOptionalJsonPayload(`${basePath}/${CAMPAIGN_BUNDLE_FILENAME}`);
  const bundledFiles = isCampaignFilesBundle(bundlePayload, campaignId) ? bundlePayload.files : undefined;

  let manifest: Record<string, unknown>;
  if (bundledFiles && isPlainObject(bundledFiles['manifest'])) {
    manifest = bundledFiles['manifest'];
  } else {
    const rawManifest = await fetchRequiredJson(`${basePath}/manifest.json`);
    if (!isPlainObject(rawManifest)) {
      throw new Error(`Invalid manifest JSON for campaign ${campaignId}`);
    }
    manifest = rawManifest;
  }

  const baseCampaignId =
    typeof manifest['baseCampaignId'] === 'string' && manifest['baseCampaignId'].length > 0
      ? manifest['baseCampaignId']
      : undefined;

  if (baseCampaignId) {
    return loadSparseDiskMod(
      campaignId,
      basePath,
      manifest,
      baseCampaignId,
      nextVisited,
      depth,
      ignoreEditorSessionOverride,
      bundledFiles
    );
  }

  try {
    return await loadStandaloneDiskCampaign(campaignId, basePath, manifest, bundledFiles);
  } catch (error) {
    console.error(`Error loading campaign ${campaignId}:`, error);
    throw error;
  }
}

/**
 * Loads and validates all JSON files for a given campaign ID, automatically resolving
 * layered `manifest.baseCampaignId` inheritance chains and applying `deletedRecords` tombstones.
 *
 * @param campaignId The ID of the campaign to load (e.g., `'default'`, `'shroudgarde'`).
 * @param options Optional loading controls (e.g., bypassing editor playtest override).
 * @returns A promise that resolves to the fully populated and validated `CampaignData`.
 */
export async function loadCampaign(campaignId: string, options?: LoadCampaignOptions): Promise<CampaignData> {
  return loadCampaignWithChain(campaignId, new Set<string>(), 0, options?.ignoreEditorSessionOverride === true);
}
