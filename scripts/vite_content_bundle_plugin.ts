/**
 * @file Ruleset- and campaign-agnostic Vite plugin that packs modular Tier 3 ruleset
 * system-content JSON files and campaign JSON files into single-request bundles during
 * `vite build` and serves them dynamically during `vite dev`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';
import { getCampaignFileDescriptors } from '../src/constants/campaign_manifest.constants.ts';
import { getAllRulesets } from '../src/rulesets/registry.ts';
import {
  CAMPAIGN_BUNDLE_FILENAME,
  CONTENT_BUNDLE_FORMAT_VERSION,
  RULESET_SYSTEM_BUNDLE_FILENAME,
  mergeSystemContentEntry,
  type CampaignFilesBundle,
  type RulesetSystemContentBundle
} from '../src/utils/content_bundle.ts';

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SAFE_ID_SEGMENT_RE = /^[A-Za-z0-9_-]+$/;
const RULESET_BUNDLE_ROUTE_RE = new RegExp(`^data/rulesets/([^/]+)/${escapeRegExp(RULESET_SYSTEM_BUNDLE_FILENAME)}$`);
const CAMPAIGN_BUNDLE_ROUTE_RE = new RegExp(`^data/campaigns/([^/]+)/${escapeRegExp(CAMPAIGN_BUNDLE_FILENAME)}$`);

/**
 * Builds a single pre-merged `RulesetSystemContentBundle` for any registered ruleset
 * that declares system-content descriptors via `getSystemContentFiles()`.
 *
 * @param publicDataDir Absolute path to `public/data`.
 * @param rulesetId Registered ruleset identifier.
 * @returns Compiled bundle envelope, or `null` if the ruleset has no system-content files.
 */
export function buildRulesetSystemContentBundleFromDisk(
  publicDataDir: string,
  rulesetId: string
): RulesetSystemContentBundle | null {
  const ruleset = getAllRulesets().find((r) => r.id === rulesetId);
  if (!ruleset) return null;

  const descriptors = ruleset.getSystemContentFiles?.() ?? [];
  if (descriptors.length === 0) return null;

  const rulesetDir = join(publicDataDir, 'rulesets', ruleset.id);
  const rawSystemContent: Record<string, Record<string, unknown>> = {};

  for (const desc of descriptors) {
    const filePath = join(rulesetDir, desc.filename);
    if (!existsSync(filePath)) {
      throw new Error(
        `[content-bundle] Ruleset "${ruleset.id}" declares "${desc.filename}" but file is missing at ${filePath}`
      );
    }
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as Record<string, unknown>;
    mergeSystemContentEntry(rawSystemContent, desc.key, parsed);
  }

  return {
    formatVersion: CONTENT_BUNDLE_FORMAT_VERSION,
    rulesetId: ruleset.id,
    rawSystemContent
  };
}

/**
 * Builds a single `CampaignFilesBundle` containing every disk-present `CampaignData` JSON file
 * for a campaign directory (supporting both standalone campaigns and sparse `baseCampaignId` mods).
 *
 * @param publicDataDir Absolute path to `public/data`.
 * @param campaignId Subdirectory name under `public/data/campaigns/`.
 * @returns Compiled campaign files bundle, or `null` if the campaign directory has no `manifest.json`.
 */
export function buildCampaignFilesBundleFromDisk(
  publicDataDir: string,
  campaignId: string
): CampaignFilesBundle | null {
  if (!SAFE_ID_SEGMENT_RE.test(campaignId)) {
    return null;
  }
  const campaignsRoot = resolve(publicDataDir, 'campaigns');
  const campaignDir = resolve(campaignsRoot, campaignId);
  if (!campaignDir.startsWith(`${campaignsRoot}${sep}`)) {
    return null;
  }
  if (!existsSync(join(campaignDir, 'manifest.json'))) {
    return null;
  }

  const files: Record<string, unknown> = {};
  for (const desc of getCampaignFileDescriptors()) {
    const filePath = join(campaignDir, desc.filename);
    if (!existsSync(filePath)) continue;
    files[desc.key] = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
  }

  return {
    formatVersion: CONTENT_BUNDLE_FORMAT_VERSION,
    campaignId,
    files
  };
}

/**
 * Discovers all campaign directory IDs under `public/data/campaigns/` containing `manifest.json`.
 *
 * @param publicDataDir Absolute path to `public/data`.
 * @returns Sorted list of campaign directory IDs.
 */
export function listDiskCampaignIds(publicDataDir: string): ReadonlyArray<string> {
  const campaignsDir = join(publicDataDir, 'campaigns');
  if (!existsSync(campaignsDir)) return [];
  return readdirSync(campaignsDir)
    .filter((entry) => {
      const fullPath = join(campaignsDir, entry);
      return statSync(fullPath).isDirectory() && existsSync(join(fullPath, 'manifest.json'));
    })
    .sort((a, b) => a.localeCompare(b));
}

function normalizeRequestRoute(rawUrl: string, base: string): string {
  const withoutQuery = rawUrl.split('?')[0] ?? '';
  let route = withoutQuery;
  const normalizedBase = base.endsWith('/') ? base : `${base}/`;
  if (normalizedBase !== '/' && route.startsWith(normalizedBase)) {
    route = route.slice(normalizedBase.length);
  }
  return route.replace(/^\/+/, '');
}

/**
 * Vite plugin that emits single-request JSON bundles for every registered ruleset and every
 * on-disk campaign during production builds, and serves fresh bundles dynamically in `vite dev`.
 *
 * @param projectRoot Optional workspace root override (defaults to `process.cwd()`).
 * @returns Configured Vite `Plugin`.
 */
export function contentBundlePlugin(projectRoot: string = process.cwd()): Plugin {
  const publicDataDir = resolve(projectRoot, 'public', 'data');
  let resolvedBase = '/';

  return {
    name: 'rogue-like-content-bundle',
    configResolved(config) {
      resolvedBase = config.base;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.method !== 'GET' || !req.url) {
          next();
          return;
        }
        const route = normalizeRequestRoute(req.url, resolvedBase);

        const rulesetMatch = RULESET_BUNDLE_ROUTE_RE.exec(route);
        if (rulesetMatch && rulesetMatch[1]) {
          try {
            const bundle = buildRulesetSystemContentBundleFromDisk(publicDataDir, rulesetMatch[1]);
            if (!bundle) {
              next();
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(JSON.stringify(bundle));
            return;
          } catch (err) {
            next(err instanceof Error ? err : new Error(String(err)));
            return;
          }
        }

        const campaignMatch = CAMPAIGN_BUNDLE_ROUTE_RE.exec(route);
        if (campaignMatch && campaignMatch[1]) {
          try {
            const bundle = buildCampaignFilesBundleFromDisk(publicDataDir, campaignMatch[1]);
            if (!bundle) {
              next();
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(JSON.stringify(bundle));
            return;
          } catch (err) {
            next(err instanceof Error ? err : new Error(String(err)));
            return;
          }
        }

        next();
      });
    },
    generateBundle() {
      for (const ruleset of getAllRulesets()) {
        const bundle = buildRulesetSystemContentBundleFromDisk(publicDataDir, ruleset.id);
        if (!bundle) continue;
        this.emitFile({
          type: 'asset',
          fileName: `data/rulesets/${ruleset.id}/${RULESET_SYSTEM_BUNDLE_FILENAME}`,
          source: JSON.stringify(bundle)
        });
      }

      for (const campaignId of listDiskCampaignIds(publicDataDir)) {
        const bundle = buildCampaignFilesBundleFromDisk(publicDataDir, campaignId);
        if (!bundle) continue;
        this.emitFile({
          type: 'asset',
          fileName: `data/campaigns/${campaignId}/${CAMPAIGN_BUNDLE_FILENAME}`,
          source: JSON.stringify(bundle)
        });
      }
    }
  };
}
