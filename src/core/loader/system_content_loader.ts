import { type CampaignRegistry, CampaignRegistrySchema } from '../../types/campaign.types.ts';
import { listInstalledCampaigns } from '../campaign_store.ts';
import { getRuleset } from '../../rulesets/registry.ts';
import type { RulesetBaseContentKey, RulesetId } from '../../types/ruleset.types.ts';
import {
  DEFAULT_FETCH_MAX_RETRIES,
  DEFAULT_FETCH_RETRY_BASE_DELAY_MS,
  MAX_CONCURRENT_CONTENT_FETCHES,
  MAX_FETCH_RETRY_DELAY_MS,
  RULESET_SYSTEM_BUNDLE_FILENAME,
  isRulesetSystemContentBundle,
  mergeSystemContentEntry,
  runWithConcurrencyLimit
} from '../../utils/content_bundle.ts';

/** HTTP status codes eligible for automatic transient retry with backoff. */
const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);

/** In-memory promise cache preventing redundant multi-megabyte ruleset fetches within a session. */
const systemContentCache = new Map<RulesetId, Promise<Record<string, Record<string, unknown>>>>();

/** Optional controls for retrying transient HTTP/network failures during JSON fetches. */
export interface FetchJsonRetryOptions {
  readonly maxRetries?: number | undefined;
  readonly retryBaseDelayMs?: number | undefined;
  readonly maxConcurrency?: number | undefined;
  readonly bypassCache?: boolean | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isHtmlResponse(res: Response): boolean {
  return (res.headers?.get('content-type') ?? '').toLowerCase().includes('html');
}

function computeRetryDelayMs(res: Response | undefined, attempt: number, baseDelayMs: number): number {
  if (baseDelayMs <= 0) return 0;
  const retryAfter = Number(res?.headers?.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter >= 0 && res?.headers?.get('retry-after')) {
    return Math.min(retryAfter * 1000, MAX_FETCH_RETRY_DELAY_MS);
  }
  return Math.min(baseDelayMs * Math.pow(2, attempt), MAX_FETCH_RETRY_DELAY_MS);
}

function sleepMs(ms: number): Promise<void> {
  return ms <= 0 ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Fetches a required JSON resource with bounded backoff retry on transient network/5xx/429
 * errors, failing fast on malformed JSON or non-retryable HTTP status codes.
 * @param url Resource URL to fetch.
 * @param options Optional retry timing overrides.
 * @returns Parsed JSON payload.
 */
export async function fetchRequiredJson(url: string, options?: FetchJsonRetryOptions): Promise<unknown> {
  const maxRetries = options?.maxRetries ?? DEFAULT_FETCH_MAX_RETRIES;
  const baseDelayMs = options?.retryBaseDelayMs ?? DEFAULT_FETCH_RETRY_BASE_DELAY_MS;
  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        if (isHtmlResponse(res)) throw new Error(`Expected JSON from ${url}, but received HTML fallback`);
        try {
          return (await res.json()) as unknown;
        } catch (parseErr) {
          throw new SyntaxError(
            `Failed to parse JSON from ${url}: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`
          );
        }
      }
      const statusError = new Error(`Failed to fetch ${url}: HTTP ${res.status} ${res.statusText}`);
      if (!RETRYABLE_HTTP_STATUSES.has(res.status) || attempt === maxRetries) throw statusError;
      lastError = statusError;
      await sleepMs(computeRetryDelayMs(res, attempt, baseDelayMs));
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      const isNonRetryable =
        err instanceof SyntaxError ||
        err.message.startsWith(`Failed to fetch ${url}: HTTP `) ||
        err.message.startsWith(`Expected JSON from ${url}`);
      if (isNonRetryable || attempt === maxRetries) throw err;
      lastError = err;
      await sleepMs(computeRetryDelayMs(undefined, attempt, baseDelayMs));
    }
  }
  throw lastError ?? new Error(`Failed to fetch ${url}`);
}

/**
 * Fetches an optional JSON resource, returning `undefined` on 404, HTML fallback, or failure.
 * @param url Resource URL to probe.
 * @param options Optional retry timing overrides.
 * @returns Parsed JSON payload, or `undefined` if unavailable.
 */
export async function fetchOptionalJsonPayload(
  url: string,
  options?: FetchJsonRetryOptions
): Promise<unknown | undefined> {
  const maxRetries = options?.maxRetries ?? DEFAULT_FETCH_MAX_RETRIES;
  const baseDelayMs = options?.retryBaseDelayMs ?? DEFAULT_FETCH_RETRY_BASE_DELAY_MS;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url);
      if (!res.ok) {
        if (RETRYABLE_HTTP_STATUSES.has(res.status) && attempt < maxRetries) {
          await sleepMs(computeRetryDelayMs(res, attempt, baseDelayMs));
          continue;
        }
        return undefined;
      }
      if (isHtmlResponse(res)) return undefined;
      try {
        return (await res.json()) as unknown;
      } catch (parseErr) {
        console.warn(`Failed to parse optional JSON from ${url}:`, parseErr);
        return undefined;
      }
    } catch {
      if (attempt < maxRetries) {
        await sleepMs(computeRetryDelayMs(undefined, attempt, baseDelayMs));
        continue;
      }
      return undefined;
    }
  }
  return undefined;
}

async function fetchRequiredJsonRecord(url: string, options?: FetchJsonRetryOptions): Promise<Record<string, unknown>> {
  const payload = await fetchRequiredJson(url, options);
  if (!isPlainRecord(payload)) {
    throw new Error(`Expected JSON object from ${url}, received ${Array.isArray(payload) ? 'array' : typeof payload}`);
  }
  return payload;
}

/**
 * Clears the in-memory ruleset system-content cache.
 * @test-helper
 */
export function clearRulesetSystemContentCache(): void {
  systemContentCache.clear();
}

function getBaseUrl(): string {
  const raw = import.meta.env?.BASE_URL;
  return typeof raw === 'string' && raw.length > 0 ? raw : '/';
}

/**
 * Loads the campaign registry containing all available campaigns.
 * @returns A promise resolving to the CampaignRegistry
 */
export async function loadCampaignRegistry(): Promise<CampaignRegistry> {
  try {
    const res = await fetch(`${getBaseUrl()}data/campaigns.json`);
    if (!res.ok) throw new Error(`Failed to fetch campaigns.json: ${res.status} ${res.statusText}`);
    const result = CampaignRegistrySchema.safeParse(await res.json());
    if (!result.success) {
      console.error('Campaign Registry Validation Failed:', result.error);
      throw new Error(`Failed to validate campaign registry: ${result.error.message}`);
    }
    const registry = result.data;
    for (const campaign of await listInstalledCampaigns()) {
      registry.campaigns = registry.campaigns.filter((c) => c.id !== campaign.id);
      registry.campaigns.push(campaign);
    }
    return registry;
  } catch (error) {
    console.error('Error loading campaign registry:', error);
    throw error;
  }
}

/**
 * Loads and parses Tier 2/3 System Content for any registered ruleset cartridge.
 * Attempts the single-request compiled bundle (`system_content.bundle.json`) first and falls
 * back to concurrency-bounded modular descriptor fetches with retry and fail-loud validation.
 *
 * @param rulesetId The ID of the ruleset.
 * @param options Optional concurrency, retry, and cache controls.
 * @returns A promise resolving to the parsed system content map.
 */
export async function loadRulesetSystemContent(
  rulesetId: RulesetId,
  options?: FetchJsonRetryOptions
): Promise<Record<string, Record<string, unknown>>> {
  const ruleset = getRuleset(rulesetId);
  const systemDescriptors = ruleset.getSystemContentFiles?.() ?? [];
  if (systemDescriptors.length === 0) {
    return {};
  }

  const useCache = options?.bypassCache !== true;
  if (useCache) {
    const cached = systemContentCache.get(ruleset.id);
    if (cached) return cached;
  }

  const loadPromise = (async (): Promise<Record<string, Record<string, unknown>>> => {
    const rulesetBasePath = `${getBaseUrl()}data/rulesets/${ruleset.id}`;
    const bundlePayload = await fetchOptionalJsonPayload(
      `${rulesetBasePath}/${RULESET_SYSTEM_BUNDLE_FILENAME}`,
      options
    );

    let rawSystemContent: Record<string, Record<string, unknown>>;
    if (isRulesetSystemContentBundle(bundlePayload, ruleset.id)) {
      rawSystemContent = { ...bundlePayload.rawSystemContent };
    } else {
      const maxConcurrency = options?.maxConcurrency ?? MAX_CONCURRENT_CONTENT_FETCHES;
      const systemContentEntries = await runWithConcurrencyLimit(systemDescriptors, maxConcurrency, async (desc) => {
        const content = await fetchRequiredJsonRecord(`${rulesetBasePath}/${desc.filename}`, options);
        return [desc.key, content] as const;
      });
      rawSystemContent = {};
      for (const [key, content] of systemContentEntries) {
        mergeSystemContentEntry(rawSystemContent, key, content);
      }
    }

    return ruleset.parseSystemContent
      ? (ruleset.parseSystemContent(rawSystemContent) as unknown as Record<string, Record<string, unknown>>)
      : rawSystemContent;
  })();

  if (useCache) {
    systemContentCache.set(ruleset.id, loadPromise);
    loadPromise.catch(() => {
      if (systemContentCache.get(ruleset.id) === loadPromise) {
        systemContentCache.delete(ruleset.id);
      }
    });
  }

  return loadPromise;
}

/**
 * Loads base items, entities, status effects, and effects provided by the ruleset cartridge.
 *
 * @param rulesetId The ID of the ruleset.
 * @param options Optional concurrency and retry controls.
 * @returns A promise resolving to the base ruleset items, entities, status, and effects.
 */
export async function loadRulesetBaseContent(
  rulesetId: RulesetId,
  options?: FetchJsonRetryOptions
): Promise<{
  readonly items: Record<string, unknown>;
  readonly entities: Record<string, unknown>;
  readonly status: Record<string, unknown>;
  readonly effects: Record<string, unknown>;
}> {
  const ruleset = getRuleset(rulesetId);
  const baseDescriptors = ruleset.getBaseContentFiles?.() ?? [];
  if (baseDescriptors.length === 0) {
    return { items: {}, entities: {}, status: {}, effects: {} };
  }

  const rulesetBasePath = `${getBaseUrl()}data/rulesets/${ruleset.id}`;
  const maxConcurrency = options?.maxConcurrency ?? MAX_CONCURRENT_CONTENT_FETCHES;
  const loaded = await runWithConcurrencyLimit(baseDescriptors, maxConcurrency, async (desc) => ({
    key: desc.key,
    data: await fetchRequiredJsonRecord(`${rulesetBasePath}/${desc.filename}`, options)
  }));

  const buckets: Record<RulesetBaseContentKey, Record<string, unknown>> = {
    items: {},
    entities: {},
    status: {},
    effects: {}
  };
  for (const entry of loaded) {
    buckets[entry.key] = { ...buckets[entry.key], ...entry.data };
  }
  return buckets;
}
