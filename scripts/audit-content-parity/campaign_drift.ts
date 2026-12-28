/**
 * @file Tiered cross-campaign drift comparator across all campaign directories in
 * `public/data/campaigns/`, grouped by `manifest.rulesetId` to separate true rule
 * shadow-copy drift from intentional campaign-authored narrative differences.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { CampaignDriftEntry, CampaignMetaSummary } from './types.ts';

/** Tier A: rule-bearing files where shadow copies should stay structurally aligned. */
const TIER_A_RULE_SHADOW_FILES: ReadonlySet<string> = new Set<string>([
  'status.json',
  'effects.json',
  'fields.json',
  'items.json',
  'law_profiles.json',
  'reactions.json'
]);

/** Tier B: world & simulation policy files summarized by entry-key divergence. */
const TIER_B_POLICY_FILES: ReadonlySet<string> = new Set<string>([
  'advancement.json',
  'agreements.json',
  'ai.json',
  'ambitions.json',
  'crops.json',
  'deities.json',
  'demographic_profiles.json',
  'encounter_profiles.json',
  'end_conditions.json',
  'factions.json',
  'job_types.json',
  'knowledge_propagation.json',
  'nemesis_hierarchies.json',
  'occupations.json',
  'phase_blocks.json',
  'policies.json',
  'preference_pools.json',
  'relationship_thresholds.json',
  'rules.json',
  'rumor_propagation.json',
  'schedules.json',
  'schemes.json',
  'settlement_categories.json',
  'spawn_pools.json',
  'tag_registry.json',
  'trait_registry.json',
  'trigger_templates.json',
  'triggers.json',
  'villains.json'
]);

/** Cosmetic/narrative keys ignored when comparing Tier A mechanical equivalence. */
const COSMETIC_KEYS_IGNORED: ReadonlySet<string> = new Set<string>([
  'bg',
  'color',
  'description',
  'fg',
  'glyph',
  'message',
  'name',
  'spriteId',
  'unidentifiedName',
  'x',
  'y'
]);

/** Context passed from the ruleset scanner for cross-checking dnd35e shadow copies. */
export interface CampaignDriftContext {
  readonly baseStatusMap: Readonly<Record<string, unknown>>;
  readonly baseEffectsMap: Readonly<Record<string, unknown>>;
  readonly baseItemsMap?: Readonly<Record<string, unknown>> | undefined;
  readonly knownConditionAndStatusIds: ReadonlySet<string>;
  readonly knownItemIds: ReadonlySet<string>;
  readonly knownEffectIds: ReadonlySet<string>;
}

/** Output returned by `scanCampaignDrift`. */
export interface CampaignDriftOutput {
  readonly campaigns: ReadonlyArray<CampaignMetaSummary>;
  readonly driftEntries: ReadonlyArray<CampaignDriftEntry>;
}

function canonicalizeMechanical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeMechanical(item));
  }
  if (!value || typeof value !== 'object') {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    if (COSMETIC_KEYS_IGNORED.has(key)) continue;
    out[key] = canonicalizeMechanical((value as Record<string, unknown>)[key]);
  }
  return out;
}

function stableJson(value: unknown): string {
  return JSON.stringify(canonicalizeMechanical(value));
}

function diffMechanicalKeys(a: unknown, b: unknown): ReadonlyArray<string> {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) || Array.isArray(b)) {
    return ['<root>'];
  }
  const recA = canonicalizeMechanical(a) as Record<string, unknown>;
  const recB = canonicalizeMechanical(b) as Record<string, unknown>;
  const keys = Array.from(new Set([...Object.keys(recA), ...Object.keys(recB)])).sort();
  return keys.filter((k) => JSON.stringify(recA[k]) !== JSON.stringify(recB[k]));
}

function loadJsonObject(filePath: string): Record<string, unknown> | undefined {
  if (!existsSync(filePath)) return undefined;
  const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  return parsed as Record<string, unknown>;
}

function loadJsonArray(filePath: string): ReadonlyArray<unknown> | undefined {
  if (!existsSync(filePath)) return undefined;
  const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as unknown;
  return Array.isArray(parsed) ? parsed : undefined;
}

/**
 * Scans all campaigns under `public/data/campaigns/` and emits tiered drift records.
 *
 * @param projectRoot Absolute path to the repository root.
 * @param ctx Canonical D&D 3.5e base status/effect/item registries for shadow-copy comparison.
 * @returns Campaign summaries and deterministic `CampaignDriftEntry` list.
 */
export function scanCampaignDrift(projectRoot: string, ctx: CampaignDriftContext): CampaignDriftOutput {
  const campaignsRoot = join(projectRoot, 'public', 'data', 'campaigns');
  const campaignIds = readdirSync(campaignsRoot)
    .filter((name) => statSync(join(campaignsRoot, name)).isDirectory())
    .sort();

  const campaigns: CampaignMetaSummary[] = [];
  const dataByCampaign = new Map<string, Map<string, Record<string, unknown>>>();
  const campaignsByRuleset = new Map<string, string[]>();

  for (const cId of campaignIds) {
    const cDir = join(campaignsRoot, cId);
    const manifest = loadJsonObject(join(cDir, 'manifest.json'));
    const rulesetId = typeof manifest?.['rulesetId'] === 'string' ? manifest['rulesetId'] : 'classic';
    const jsonFiles = readdirSync(cDir).filter((f) => f.endsWith('.json')).sort();
    const hasConditionsDir = existsSync(join(cDir, 'conditions')) && statSync(join(cDir, 'conditions')).isDirectory();

    campaigns.push({
      campaignId: cId,
      rulesetId,
      jsonFileCount: jsonFiles.length,
      hasConditionsDir
    });

    const fileMap = new Map<string, Record<string, unknown>>();
    for (const f of jsonFiles) {
      const obj = loadJsonObject(join(cDir, f));
      if (obj) fileMap.set(f, obj);
    }
    dataByCampaign.set(cId, fileMap);

    const list = campaignsByRuleset.get(rulesetId) ?? [];
    list.push(cId);
    campaignsByRuleset.set(rulesetId, list);
  }

  const driftEntries: CampaignDriftEntry[] = [];

  // 1. Tier A: Per-ID mechanical drift within each ruleset group + dnd35e ruleset shadow comparison
  for (const [rulesetId, groupCamps] of Array.from(campaignsByRuleset.entries()).sort(([a], [b]) => a.localeCompare(b))) {
    for (const filename of Array.from(TIER_A_RULE_SHADOW_FILES).sort()) {
      const presentCamps = groupCamps.filter((c) => dataByCampaign.get(c)?.has(filename));
      if (presentCamps.length >= 2) {
        // Record-map files: compare every shared entry ID mechanically
        const entryIdToCamps = new Map<string, string[]>();
        for (const c of presentCamps) {
          const map = dataByCampaign.get(c)!.get(filename)!;
          for (const entryId of Object.keys(map)) {
            const arr = entryIdToCamps.get(entryId) ?? [];
            arr.push(c);
            entryIdToCamps.set(entryId, arr);
          }
        }
        for (const [entryId, owners] of Array.from(entryIdToCamps.entries()).sort(([a], [b]) => a.localeCompare(b))) {
          if (owners.length < 2) continue;
          const firstObj = dataByCampaign.get(owners[0]!)!.get(filename)![entryId];
          const firstSig = stableJson(firstObj);
          const divergentOwners = owners.slice(1).filter((c) => stableJson(dataByCampaign.get(c)!.get(filename)![entryId]) !== firstSig);
          if (divergentOwners.length > 0) {
            const keys = Array.from(
              new Set(divergentOwners.flatMap((c) => diffMechanicalKeys(firstObj, dataByCampaign.get(c)!.get(filename)![entryId])))
            ).sort();
            driftEntries.push({
              id: `tier_a|${rulesetId}|${filename}|${entryId}`,
              tier: 'tier_a_rule_shadow',
              filename,
              rulesetGroup: rulesetId,
              campaignsCompared: owners,
              entryId,
              code: 'shared_entry_mechanical_drift',
              summary: `${filename}[${entryId}] differs mechanically across ${rulesetId} campaigns (${owners.join(' vs ')}) on: ${keys.join(', ')}`,
              details: keys.join(', ')
            });
          }
        }
      }

      // Shadow-copy comparison for dnd35e campaigns against canonical rulesets/dnd35e/{status,effects,items}.json
      if (rulesetId === 'dnd35e' && (filename === 'status.json' || filename === 'effects.json' || filename === 'items.json')) {
        const canonicalMap =
          filename === 'status.json'
            ? ctx.baseStatusMap
            : filename === 'effects.json'
              ? ctx.baseEffectsMap
              : (ctx.baseItemsMap ?? {});
        for (const c of presentCamps) {
          const campMap = dataByCampaign.get(c)!.get(filename)!;
          for (const entryId of Object.keys(campMap).sort()) {
            const baseEntry = canonicalMap[entryId];
            if (baseEntry === undefined) continue;
            if (stableJson(campMap[entryId]) !== stableJson(baseEntry)) {
              const keys = diffMechanicalKeys(baseEntry, campMap[entryId]);
              driftEntries.push({
                id: `tier_a|dnd35e_shadow|${filename}|${c}|${entryId}`,
                tier: 'tier_a_rule_shadow',
                filename,
                rulesetGroup: 'dnd35e_vs_ruleset_base',
                campaignsCompared: ['rulesets/dnd35e', c],
                entryId,
                code: 'shadow_copy_drifts_from_ruleset_base',
                summary: `Campaign "${c}" ${filename}[${entryId}] shadows rulesets/dnd35e/${filename} with mechanical diffs on: ${keys.join(', ')}`,
                details: keys.join(', ')
              });
            } else {
              driftEntries.push({
                id: `tier_a|dnd35e_redundant|${filename}|${c}|${entryId}`,
                tier: 'tier_a_rule_shadow',
                filename,
                rulesetGroup: 'dnd35e_vs_ruleset_base',
                campaignsCompared: ['rulesets/dnd35e', c],
                entryId,
                code: 'redundant_ruleset_shadow_copy',
                summary: `Campaign "${c}" ${filename}[${entryId}] duplicates canonical rulesets/dnd35e/${filename} identically.`
              });
            }
          }
        }
      }
    }

    // 2. Tier B: Policy files — concise key-count / schema-set divergence summary per ruleset group
    for (const filename of Array.from(TIER_B_POLICY_FILES).sort()) {
      const presentCamps = groupCamps.filter((c) => dataByCampaign.get(c)?.has(filename));
      if (presentCamps.length < 2) continue;
      const keySets = presentCamps.map((c) => Object.keys(dataByCampaign.get(c)!.get(filename)!).sort().join(','));
      const uniqueKeySets = new Set(keySets);
      if (uniqueKeySets.size > 1) {
        const counts = presentCamps.map((c) => `${c}:${Object.keys(dataByCampaign.get(c)!.get(filename)!).length}`).join(', ');
        driftEntries.push({
          id: `tier_b|${rulesetId}|${filename}`,
          tier: 'tier_b_policy',
          filename,
          rulesetGroup: rulesetId,
          campaignsCompared: presentCamps,
          code: 'policy_keyset_divergence',
          summary: `${filename} entry key sets differ across ${rulesetId} campaigns (${counts}).`
        });
      }
    }
  }

  // 3. Tier C: Verify dangling statusId/effectId references in campaign fields.json & effects.json
  for (const camp of campaigns) {
    const fileMap = dataByCampaign.get(camp.campaignId)!;
    const localStatuses = new Set<string>([
      ...Object.keys(fileMap.get('status.json') ?? {}),
      ...(camp.rulesetId === 'dnd35e' ? Array.from(ctx.knownConditionAndStatusIds) : [])
    ]);
    const localEffects = new Set<string>([
      ...Object.keys(fileMap.get('effects.json') ?? {}),
      ...(camp.rulesetId === 'dnd35e' ? Array.from(ctx.knownEffectIds) : [])
    ]);

    const fields = fileMap.get('fields.json');
    if (fields) {
      for (const [fId, rawField] of Object.entries(fields).sort(([a], [b]) => a.localeCompare(b))) {
        if (!rawField || typeof rawField !== 'object') continue;
        const statusEffectId = (rawField as { statusEffectId?: unknown }).statusEffectId;
        if (typeof statusEffectId === 'string' && statusEffectId.length > 0 && !localStatuses.has(statusEffectId)) {
          driftEntries.push({
            id: `tier_c|${camp.campaignId}|fields.json|${fId}|missing_status:${statusEffectId}`,
            tier: 'tier_c_content_ref',
            filename: 'fields.json',
            rulesetGroup: camp.rulesetId,
            campaignsCompared: [camp.campaignId],
            entryId: fId,
            code: 'dangling_field_status_ref',
            summary: `Campaign "${camp.campaignId}" fields.json[${fId}].statusEffectId references unknown status "${statusEffectId}".`
          });
        }
      }
    }

    const items = fileMap.get('items.json');
    if (items) {
      for (const [iId, rawItem] of Object.entries(items).sort(([a], [b]) => a.localeCompare(b))) {
        if (!rawItem || typeof rawItem !== 'object') continue;
        const consumable = (rawItem as { consumable?: { effectId?: unknown } }).consumable;
        const effId = consumable?.effectId;
        if (
          typeof effId === 'string' &&
          effId.length > 0 &&
          !effId.startsWith('spell:') &&
          !effId.startsWith('psionic:') &&
          !localEffects.has(effId)
        ) {
          driftEntries.push({
            id: `tier_c|${camp.campaignId}|items.json|${iId}|missing_effect:${effId}`,
            tier: 'tier_c_content_ref',
            filename: 'items.json',
            rulesetGroup: camp.rulesetId,
            campaignsCompared: [camp.campaignId],
            entryId: iId,
            code: 'dangling_item_effect_ref',
            summary: `Campaign "${camp.campaignId}" items.json[${iId}].consumable.effectId references unknown effect "${effId}".`
          });
        }
      }
    }
    const effects = fileMap.get('effects.json');
    if (effects) {
      for (const [eId, rawEff] of Object.entries(effects).sort(([a], [b]) => a.localeCompare(b))) {
        if (!rawEff || typeof rawEff !== 'object') continue;
        const effRec = rawEff as { type?: unknown; statusId?: unknown };
        if (
          effRec.type === 'apply_status' &&
          typeof effRec.statusId === 'string' &&
          effRec.statusId.length > 0 &&
          !localStatuses.has(effRec.statusId)
        ) {
          driftEntries.push({
            id: `tier_c|${camp.campaignId}|effects.json|${eId}|missing_status:${effRec.statusId}`,
            tier: 'tier_c_content_ref',
            filename: 'effects.json',
            rulesetGroup: camp.rulesetId,
            campaignsCompared: [camp.campaignId],
            entryId: eId,
            code: 'dangling_effect_status_ref',
            summary: `Campaign "${camp.campaignId}" effects.json[${eId}].statusId references unknown status "${effRec.statusId}".`
          });
        }
      }
    }

    const reactionsArr = loadJsonArray(join(campaignsRoot, camp.campaignId, 'reactions.json'));
    if (reactionsArr) {
      for (const rawReaction of reactionsArr) {
        if (!rawReaction || typeof rawReaction !== 'object') continue;
        const rRec = rawReaction as { id?: unknown; consequences?: unknown };
        const rId = typeof rRec.id === 'string' ? rRec.id : 'unknown';
        const consequences = Array.isArray(rRec.consequences) ? rRec.consequences : [];
        for (const rawCons of consequences) {
          if (!rawCons || typeof rawCons !== 'object') continue;
          const cons = rawCons as { type?: unknown; statusId?: unknown };
          if (
            cons.type === 'apply_status' &&
            typeof cons.statusId === 'string' &&
            cons.statusId.length > 0 &&
            !localStatuses.has(cons.statusId)
          ) {
            driftEntries.push({
              id: `tier_c|${camp.campaignId}|reactions.json|${rId}|missing_status:${cons.statusId}`,
              tier: 'tier_c_content_ref',
              filename: 'reactions.json',
              rulesetGroup: camp.rulesetId,
              campaignsCompared: [camp.campaignId],
              entryId: rId,
              code: 'dangling_reaction_status_ref',
              summary: `Campaign "${camp.campaignId}" reactions.json[${rId}] apply_status references unknown status "${cons.statusId}".`
            });
          }
        }
      }
    }

    void ctx.knownItemIds;
  }

  return { campaigns, driftEntries };
}
