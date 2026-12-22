import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCampaign } from '../../src/core/loader.ts';
import {
  clearRulesetSystemContentCache,
  fetchRequiredJson,
  loadRulesetSystemContent
} from '../../src/core/loader/system_content_loader.ts';
import { getAllRulesets } from '../../src/rulesets/registry.ts';
import {
  CAMPAIGN_BUNDLE_FILENAME,
  CONTENT_BUNDLE_FORMAT_VERSION,
  MAX_CONCURRENT_CONTENT_FETCHES,
  RULESET_SYSTEM_BUNDLE_FILENAME
} from '../../src/utils/content_bundle.ts';
import {
  buildCampaignFilesBundleFromDisk,
  buildRulesetSystemContentBundleFromDisk,
  listDiskCampaignIds
} from '../../scripts/vite_content_bundle_plugin.ts';
import { REPO_ROOT, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const PUBLIC_DATA_DIR = join(REPO_ROOT, 'public', 'data');
const ORIGINAL_FETCH = globalThis.fetch;

interface DiskFetchTracker {
  readonly urls: string[];
  readonly getPeakInFlight: () => number;
}

function installDiskFetchMock(options?: {
  readonly serveBundles?: boolean;
  readonly htmlFallbackForBundles?: boolean;
  readonly intercept?: (url: string, attemptCount: number) => Response | Promise<Response> | 'throw' | undefined;
}): DiskFetchTracker {
  const urls: string[] = [];
  const attemptsByUrl = new Map<string, number>();
  let inFlight = 0;
  let peakInFlight = 0;

  globalThis.fetch = (async (input: RequestInfo | URL): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    urls.push(rawUrl);
    const attempt = (attemptsByUrl.get(rawUrl) ?? 0) + 1;
    attemptsByUrl.set(rawUrl, attempt);

    inFlight++;
    if (inFlight > peakInFlight) peakInFlight = inFlight;

    try {
      // Yield one microtask so concurrent fetches overlap realistically in peakInFlight tracking
      await Promise.resolve();

      const custom = options?.intercept?.(rawUrl, attempt);
      if (custom === 'throw') {
        throw new TypeError('Failed to fetch (simulated net::ERR_INSUFFICIENT_RESOURCES)');
      }
      if (custom !== undefined) {
        return await custom;
      }

      const dataIdx = rawUrl.indexOf('data/');
      if (dataIdx < 0) {
        return new Response('Not Found', { status: 404, statusText: 'Not Found' });
      }
      const relRoute = rawUrl.slice(dataIdx);

      const rulesetBundleMatch = new RegExp(
        `^data/rulesets/([^/]+)/${RULESET_SYSTEM_BUNDLE_FILENAME.replaceAll('.', '\\.')}$`
      ).exec(relRoute);
      if (rulesetBundleMatch && rulesetBundleMatch[1]) {
        if (options?.htmlFallbackForBundles) {
          return new Response('<!doctype html><html><body>SPA</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          });
        }
        if (options?.serveBundles) {
          const bundle = buildRulesetSystemContentBundleFromDisk(PUBLIC_DATA_DIR, rulesetBundleMatch[1]);
          if (bundle) {
            return new Response(JSON.stringify(bundle), {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            });
          }
        }
        return new Response('Not Found', { status: 404, statusText: 'Not Found' });
      }

      const campaignBundleMatch = new RegExp(
        `^data/campaigns/([^/]+)/${CAMPAIGN_BUNDLE_FILENAME.replaceAll('.', '\\.')}$`
      ).exec(relRoute);
      if (campaignBundleMatch && campaignBundleMatch[1]) {
        if (options?.htmlFallbackForBundles) {
          return new Response('<!doctype html><html><body>SPA</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          });
        }
        if (options?.serveBundles) {
          const bundle = buildCampaignFilesBundleFromDisk(PUBLIC_DATA_DIR, campaignBundleMatch[1]);
          if (bundle) {
            return new Response(JSON.stringify(bundle), {
              status: 200,
              headers: { 'Content-Type': 'application/json' }
            });
          }
        }
        return new Response('Not Found', { status: 404, statusText: 'Not Found' });
      }

      const diskPath = join(REPO_ROOT, 'public', relRoute);
      if (!existsSync(diskPath)) {
        return new Response('Not Found', { status: 404, statusText: 'Not Found' });
      }
      return new Response(readFileSync(diskPath, 'utf-8'), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    } finally {
      inFlight--;
    }
  }) as typeof fetch;

  return {
    urls,
    getPeakInFlight: () => peakInFlight
  };
}

describe('Ruleset & Campaign Content Bundle Loader', () => {
  beforeEach(() => {
    clearRulesetSystemContentCache();
  });

  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
    clearRulesetSystemContentCache();
  });

  it('caps concurrent fetches during modular fallback and matches disk-loaded systemContent for every registered ruleset', async () => {
    const tracker = installDiskFetchMock({ serveBundles: false });

    for (const ruleset of getAllRulesets()) {
      const loaded = await loadRulesetSystemContent(ruleset.id, {
        retryBaseDelayMs: 0,
        bypassCache: true
      });
      const expectedFiles = ruleset.getSystemContentFiles?.() ?? [];
      if (expectedFiles.length === 0) {
        expect(loaded).toEqual({});
        continue;
      }

      expect(tracker.getPeakInFlight()).toBeLessThanOrEqual(MAX_CONCURRENT_CONTENT_FETCHES);
      expect(tracker.getPeakInFlight()).toBeGreaterThan(1);

      if (ruleset.id === 'dnd35e') {
        const diskSystem = loadCampaignFromDisk('dnd35e-crypt').systemContent as Record<string, unknown>;
        expect(loaded).toEqual(diskSystem as Record<string, Record<string, unknown>>);
        expect(loaded['commandAuthority']).toBeDefined();
        expect(loaded['leadershipTable']).toBeDefined();
        expect(loaded['familiars']).toBeDefined();
        expect(Object.keys(loaded['reincarnateTables'] ?? {}).length).toBeGreaterThan(0);
      }
    }
  });

  it('loads any ruleset systemContent in a single HTTP request via bundle and deduplicates via session cache', async () => {
    const tracker = installDiskFetchMock({ serveBundles: true });

    const first = await loadRulesetSystemContent('dnd35e', { retryBaseDelayMs: 0 });
    const second = await loadRulesetSystemContent('dnd35e', { retryBaseDelayMs: 0 });

    expect(tracker.urls.length).toBe(1);
    expect(tracker.urls[0]?.endsWith(`/data/rulesets/dnd35e/${RULESET_SYSTEM_BUNDLE_FILENAME}`)).toBe(true);
    expect(second).toBe(first);

    const diskSystem = loadCampaignFromDisk('dnd35e-crypt').systemContent as Record<string, unknown>;
    expect(first).toEqual(diskSystem as Record<string, Record<string, unknown>>);
  });

  it('gracefully falls back to bounded modular loading when bundle probe receives SPA HTML fallback', async () => {
    const tracker = installDiskFetchMock({ htmlFallbackForBundles: true });

    const loaded = await loadRulesetSystemContent('dnd35e', {
      retryBaseDelayMs: 0,
      bypassCache: true
    });

    expect(tracker.getPeakInFlight()).toBeLessThanOrEqual(MAX_CONCURRENT_CONTENT_FETCHES);
    expect(loaded['commandAuthority']).toBeDefined();
    expect(loaded['leadershipTable']).toBeDefined();
    expect(loaded['familiars']).toBeDefined();
  });

  it('retries transient HTTP 429 and network errors on declared system-content files and succeeds', async () => {
    let commandAuthorityAttempts = 0;
    installDiskFetchMock({
      serveBundles: false,
      intercept: (url, attempt) => {
        if (!url.endsWith('/command_authority.json')) return undefined;
        commandAuthorityAttempts = attempt;
        if (attempt === 1) {
          return new Response('Too Many Requests', { status: 429, statusText: 'Too Many Requests' });
        }
        if (attempt === 2) {
          return 'throw';
        }
        return undefined;
      }
    });

    const loaded = await loadRulesetSystemContent('dnd35e', {
      maxRetries: 2,
      retryBaseDelayMs: 0,
      bypassCache: true
    });

    expect(commandAuthorityAttempts).toBe(3);
    expect(loaded['commandAuthority']).toBeDefined();
  });

  it('fails loudly on permanent failure for fixed-object AND z.record files instead of silently returning {}', async () => {
    installDiskFetchMock({
      serveBundles: false,
      intercept: (url) => {
        if (url.endsWith('/command_authority.json')) {
          return new Response('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
        }
        return undefined;
      }
    });

    await expect(
      loadRulesetSystemContent('dnd35e', { maxRetries: 1, retryBaseDelayMs: 0 })
    ).rejects.toThrow(/command_authority\.json.*HTTP 500/i);

    // Confirm failed load was evicted from cache and a z.record file failure also fails loudly (no silent data loss)
    installDiskFetchMock({
      serveBundles: false,
      intercept: (url) => {
        if (url.endsWith('/reincarnate_tables.json')) {
          return new Response('Not Found', { status: 404, statusText: 'Not Found' });
        }
        return undefined;
      }
    });

    await expect(
      loadRulesetSystemContent('dnd35e', { maxRetries: 0, retryBaseDelayMs: 0 })
    ).rejects.toThrow(/reincarnate_tables\.json.*HTTP 404/i);
  });

  it('loads a full D&D 3.5e campaign end-to-end via bundled campaign + ruleset loaders in a handful of requests', async () => {
    const tracker = installDiskFetchMock({ serveBundles: true });

    const loaded = await loadCampaign('dnd35e-crypt', { ignoreEditorSessionOverride: true });
    const disk = loadCampaignFromDisk('dnd35e-crypt');

    expect(loaded.manifest.id).toBe(disk.manifest.id);
    expect(loaded.manifest.rulesetId).toBe('dnd35e');
    expect(loaded.systemContent).toEqual(disk.systemContent);
    expect(Object.keys(loaded.items).length).toBe(Object.keys(disk.items).length);

    // Single campaign bundle + 2 base content files + 1 system content bundle + sprite pack manifests (far below 1,700+)
    expect(tracker.urls.length).toBeLessThan(15);
    expect(tracker.urls.some((u) => u.endsWith(`/dnd35e-crypt/${CAMPAIGN_BUNDLE_FILENAME}`))).toBe(true);
    expect(tracker.urls.some((u) => u.endsWith(`/dnd35e/${RULESET_SYSTEM_BUNDLE_FILENAME}`))).toBe(true);
  });

  it('builds valid single-request bundles for every disk campaign agnostically and rejects traversal IDs', () => {
    const campaignIds = listDiskCampaignIds(PUBLIC_DATA_DIR);
    expect(campaignIds.length).toBeGreaterThanOrEqual(2);

    for (const campaignId of campaignIds) {
      const bundle = buildCampaignFilesBundleFromDisk(PUBLIC_DATA_DIR, campaignId);
      expect(bundle).not.toBeNull();
      expect(bundle?.campaignId).toBe(campaignId);
      expect(bundle?.files['manifest']).toBeDefined();
    }

    expect(buildCampaignFilesBundleFromDisk(PUBLIC_DATA_DIR, '..')).toBeNull();
    expect(buildCampaignFilesBundleFromDisk(PUBLIC_DATA_DIR, '../rulesets')).toBeNull();
    expect(buildCampaignFilesBundleFromDisk(PUBLIC_DATA_DIR, 'default/../../etc')).toBeNull();
  });

  it('caps peak concurrent fetches at MAX_CONCURRENT_CONTENT_FETCHES during modular campaign fallback', async () => {
    const tracker = installDiskFetchMock({ serveBundles: false });

    const loaded = await loadCampaign('default', { ignoreEditorSessionOverride: true });
    expect(loaded.manifest.id).toBe('default');
    expect(tracker.getPeakInFlight()).toBeLessThanOrEqual(MAX_CONCURRENT_CONTENT_FETCHES);
    expect(tracker.getPeakInFlight()).toBeGreaterThan(1);
  });

  it('loads a bundled sparse baseCampaignId mod in minimal requests without modular file fetches', async () => {
    const base = loadCampaignFromDisk('default');
    const sparseModBundle = {
      formatVersion: CONTENT_BUNDLE_FORMAT_VERSION,
      campaignId: 'bundled-sparse-mod',
      files: {
        manifest: {
          ...base.manifest,
          id: 'bundled-sparse-mod',
          name: 'Bundled Sparse Mod',
          baseCampaignId: 'default'
        },
        entities: {
          player: {
            ...base.entities['player'],
            name: 'Bundled Mod Hero'
          }
        }
      }
    };

    const tracker = installDiskFetchMock({
      serveBundles: true,
      intercept: (url) => {
        if (url.endsWith(`/bundled-sparse-mod/${CAMPAIGN_BUNDLE_FILENAME}`)) {
          return new Response(JSON.stringify(sparseModBundle), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
          });
        }
        return undefined;
      }
    });

    const loaded = await loadCampaign('bundled-sparse-mod', { ignoreEditorSessionOverride: true });
    expect(loaded.manifest.id).toBe('bundled-sparse-mod');
    expect(loaded.entities['player']?.name).toBe('Bundled Mod Hero');
    expect(tracker.urls.filter((u) => u.includes('/bundled-sparse-mod/')).length).toBe(1);
  });

  it('fails immediately on attempt 1 without retrying malformed JSON (SyntaxError)', async () => {
    let attempts = 0;
    installDiskFetchMock({
      intercept: (url, attempt) => {
        if (!url.endsWith('/broken.json')) return undefined;
        attempts = attempt;
        return new Response('{ not valid json', {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
    });

    await expect(
      fetchRequiredJson('/data/broken.json', { maxRetries: 2, retryBaseDelayMs: 0 })
    ).rejects.toThrow(/Failed to parse JSON from \/data\/broken\.json/i);
    expect(attempts).toBe(1);
  });
});
