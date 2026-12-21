import { applyCampaignModLayer, isPlainObject, MAX_MOD_LAYER_DEPTH } from '../utils/campaign_mod_merge.ts';
import { CURRENT_SCHEMA_VERSION } from '../constants/campaign.constants.ts';
import {
  getCampaignFileDescriptors,
  getOptionalCampaignFileDescriptors,
  getRequiredCampaignFileDescriptors
} from '../constants/campaign_manifest.constants.ts';
import { type CampaignData, CampaignDataSchema } from '../types/campaign.types.ts';
import { getInstalledCampaign, loadEditorWorkspace } from './campaign_store.ts';
import { getRuleset } from '../rulesets/registry.ts';
import type { RulesetId } from '../types/ruleset.types.ts';
import {
  loadCampaignRegistry,
  loadRulesetSystemContent,
  loadRulesetBaseContent
} from './loader/system_content_loader.ts';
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

/**
 * Parses an optional JSON response, returning the fallback value on HTTP error,
 * Vite SPA HTML fallback, or malformed JSON.
 */
async function parseOptionalResponse<T>(res: Response, filename: string, fallback: T): Promise<T> {
  if (!res.ok) return fallback;
  const contentType = res.headers?.get('content-type') ?? '';
  if (contentType.includes('html')) return fallback;
  try {
    return (await res.json()) as T;
  } catch (err) {
    console.warn(`Failed to parse ${filename}`, err);
    return fallback;
  }
}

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
  ignoreEditorSessionOverride: boolean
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
  const responses = await Promise.all(
    fileDescriptors.map(async (desc) => {
      const res = await fetch(`${basePath}/${desc.filename}`);
      if (!res.ok) return [desc.key, undefined] as const;
      const contentType = res.headers?.get('content-type') ?? '';
      if (contentType.includes('html')) return [desc.key, undefined] as const;
      try {
        const parsed = (await res.json()) as unknown;
        return [desc.key, parsed] as const;
      } catch {
        return [desc.key, undefined] as const;
      }
    })
  );

  for (const [key, val] of responses) {
    if (val !== undefined) {
      (sparsePatch as Record<string, unknown>)[key] = val;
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
  manifest: Record<string, unknown>
): Promise<CampaignData> {
  const descriptors = getCampaignFileDescriptors().filter((d) => d.key !== 'manifest');
  const requiredDescriptors = descriptors.filter((d) => !d.optional);
  const optionalDescriptors = getOptionalCampaignFileDescriptors();

  const [requiredResponses, optionalResponses] = await Promise.all([
    Promise.all(requiredDescriptors.map((d) => fetch(`${basePath}/${d.filename}`))),
    Promise.all(optionalDescriptors.map((d) => fetch(`${basePath}/${d.filename}`)))
  ]);

  for (const res of requiredResponses) {
    if (!res.ok) {
      throw new Error(`Failed to fetch ${res.url}: ${res.status} ${res.statusText}`);
    }
  }

  const [requiredPayloads, optionalPayloads] = await Promise.all([
    Promise.all(requiredResponses.map((res) => res.json() as Promise<unknown>)),
    Promise.all(
      optionalResponses.map((res, idx) => {
        const desc = optionalDescriptors[idx]!;
        const fallback: unknown = desc.emptyFallback === 'array' ? [] : {};
        return parseOptionalResponse(res, desc.filename, fallback);
      })
    )
  ]);

  const rulesetId = typeof manifest['rulesetId'] === 'string' ? (manifest['rulesetId'] as RulesetId) : 'classic';
  const [rulesetBase, parsedSystemContent] = await Promise.all([
    loadRulesetBaseContent(rulesetId),
    loadRulesetSystemContent(rulesetId)
  ]);

  const data: Record<string, unknown> = { manifest, triggerBuckets: {} };
  for (let i = 0; i < requiredDescriptors.length; i++) {
    data[requiredDescriptors[i]!.key] = requiredPayloads[i];
  }
  for (let i = 0; i < optionalDescriptors.length; i++) {
    data[optionalDescriptors[i]!.key] = optionalPayloads[i];
  }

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

  const basePath = `${import.meta.env.BASE_URL}data/campaigns/${campaignId}`;
  const manifestRes = await fetch(`${basePath}/manifest.json`);
  if (!manifestRes.ok) {
    throw new Error(`Failed to fetch ${manifestRes.url}: ${manifestRes.status} ${manifestRes.statusText}`);
  }
  const manifest = (await manifestRes.json()) as Record<string, unknown>;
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
      ignoreEditorSessionOverride
    );
  }

  try {
    return await loadStandaloneDiskCampaign(campaignId, basePath, manifest);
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
