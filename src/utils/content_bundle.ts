/**
 * @file Agnostic Tier 1 Console content-bundle format, concurrency worker pool, and
 * system-content merge SPOC shared across the browser loader, Vite build/dev bundler,
 * campaign validator, and headless test fixtures.
 */

/** Schema version tag embedded in build/dev-generated content bundle envelopes. */
export const CONTENT_BUNDLE_FORMAT_VERSION = 1 as const;

/** Canonical filename for a compiled ruleset system-content bundle under `data/rulesets/<id>/`. */
export const RULESET_SYSTEM_BUNDLE_FILENAME = 'system_content.bundle.json';

/** Canonical filename for a compiled campaign files bundle under `data/campaigns/<id>/`. */
export const CAMPAIGN_BUNDLE_FILENAME = 'campaign.bundle.json';

/**
 * Maximum number of concurrent HTTP `fetch()` calls allowed by modular content fallback loaders.
 * Prevents exhausting Chromium's per-renderer pending resource queue (`ERR_INSUFFICIENT_RESOURCES`)
 * and CDN burst rate limits (`HTTP 429`) on static hosts.
 */
export const MAX_CONCURRENT_CONTENT_FETCHES = 16;

/** Default retry count for transient network errors and retryable HTTP statuses (`408`, `429`, `5xx`). */
export const DEFAULT_FETCH_MAX_RETRIES = 2;

/** Base backoff delay in milliseconds between transient fetch retries (`base * 2^attempt`). */
export const DEFAULT_FETCH_RETRY_BASE_DELAY_MS = 150;

/** Maximum backoff cap in milliseconds when honoring a server `Retry-After` header. */
export const MAX_FETCH_RETRY_DELAY_MS = 2000;

/** Pre-merged raw system-content bundle envelope for any Ruleset Cartridge. */
export interface RulesetSystemContentBundle {
  readonly formatVersion: typeof CONTENT_BUNDLE_FORMAT_VERSION;
  readonly rulesetId: string;
  readonly rawSystemContent: Readonly<Record<string, Record<string, unknown>>>;
}

/** Pre-packed raw campaign JSON files bundle envelope for any standalone or sparse-mod campaign. */
export interface CampaignFilesBundle {
  readonly formatVersion: typeof CONTENT_BUNDLE_FORMAT_VERSION;
  readonly campaignId: string;
  readonly files: Readonly<Record<string, unknown>>;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Type guard validating an untrusted JSON payload as a `RulesetSystemContentBundle`
 * matching the expected `rulesetId`.
 *
 * @param value Untrusted parsed JSON payload.
 * @param expectedRulesetId Ruleset identifier requested by the loader.
 * @returns `true` if `value` is a valid version-matched system-content bundle.
 */
export function isRulesetSystemContentBundle(
  value: unknown,
  expectedRulesetId: string
): value is RulesetSystemContentBundle {
  if (!isPlainRecord(value)) return false;
  if (value['formatVersion'] !== CONTENT_BUNDLE_FORMAT_VERSION) return false;
  if (value['rulesetId'] !== expectedRulesetId) return false;
  return isPlainRecord(value['rawSystemContent']);
}

/**
 * Type guard validating an untrusted JSON payload as a `CampaignFilesBundle`
 * matching the expected `campaignId`.
 *
 * @param value Untrusted parsed JSON payload.
 * @param expectedCampaignId Campaign directory identifier requested by the loader.
 * @returns `true` if `value` is a valid version-matched campaign files bundle.
 */
export function isCampaignFilesBundle(value: unknown, expectedCampaignId: string): value is CampaignFilesBundle {
  if (!isPlainRecord(value)) return false;
  if (value['formatVersion'] !== CONTENT_BUNDLE_FORMAT_VERSION) return false;
  if (value['campaignId'] !== expectedCampaignId) return false;
  return isPlainRecord(value['files']);
}

/**
 * Merges a loaded system-content JSON payload into the target raw category map.
 * Single-record files containing top-level `{ id, name }` are wrapped under `{ [id]: incoming }`;
 * multiple descriptors sharing the same `key` are shallow-merged in declaration order.
 *
 * @param target Mutable raw system-content dictionary keyed by category (e.g. `'classes'`).
 * @param key Target category key from `RulesetSystemFileDescriptor.key`.
 * @param incoming Parsed JSON object loaded from disk or network.
 */
export function mergeSystemContentEntry(
  target: Record<string, Record<string, unknown>>,
  key: string,
  incoming: Record<string, unknown>
): void {
  const normalizedIncoming =
    typeof incoming['id'] === 'string' && typeof incoming['name'] === 'string'
      ? { [incoming['id']]: incoming }
      : incoming;
  const existing = target[key];
  if (existing !== undefined) {
    target[key] = { ...existing, ...normalizedIncoming };
    return;
  }
  target[key] = normalizedIncoming;
}

/**
 * Executes an async `worker` across `items` with at most `concurrency` in-flight promises,
 * preserving the original input ordering in the returned result array.
 *
 * @param items Ordered list of work items.
 * @param concurrency Maximum simultaneous in-flight workers (clamped to `>= 1`).
 * @param worker Async mapper invoked for each item and its index.
 * @returns Ordered array of worker outputs matching `items`.
 */
export async function runWithConcurrencyLimit<T, R>(
  items: ReadonlyArray<T>,
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const workerCount = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const runWorker = async (): Promise<void> => {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex = current + 1;
      results[current] = await worker(items[current]!, current);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
