import { AUTHORING_LEVELS } from '../../constants/campaign.constants.ts';
import { DEFAULT_THOUGHT_DEFINITIONS } from '../../constants/personality.constants.ts';
import { type ReferenceTargetKind, resolveFieldReferenceKind } from '../../editor/reference_index.ts';
import {
  formatSystemContentSelectOptions,
  resolveCartridgeReferenceOptions,
  resolveRulesetHookReferenceOptions
} from '../../editor/ruleset_editor_bridge.ts';
import { resolveJobTypes } from '../../systems/labor/job_registry.ts';
import {
  resolveMergedDemographicProfilesForCampaign,
  resolveMergedSettlementCategoriesForCampaign
} from '../../systems/macro/settlement_registry.ts';
import { resolveNeedDefinitions } from '../../systems/psychology/needs.system.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import { type CoreEditorReferenceKind, isCoreEditorReferenceKind } from '../../types/editor_metadata.types.ts';
import { resolveMergedDeitiesForCampaign } from '../../systems/religion/deity_registry.ts';
import { GameEventType } from '../../types/events.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { resolveThemeSpriteSheets } from '../../utils/sprite_pack.ts';

/**
 * Type-safe generic wrapper for querying a DOM element within a parent node.
 */
export function querySelectorTyped<T extends HTMLElement = HTMLElement>(
  parent: ParentNode,
  selector: string
): T | null {
  return parent.querySelector<T>(selector);
}

function getBadge(category: keyof CampaignData, id: string, doc: CampaignData): string {
  let level: 'Static' | 'Blueprint' | 'Dynamic' = AUTHORING_LEVELS[category] ?? 'Static';
  if (category === 'areas' && doc.areas[id]?.generatorType && doc.areas[id].generatorType !== 'static') {
    level = 'Blueprint';
  }
  return level === 'Blueprint' ? ' [BP]' : level === 'Dynamic' ? ' [DYN]' : ' [ST]';
}

function mapRecordOptions(
  record: Readonly<Record<string, unknown>> | undefined,
  labelFn: (key: string, val: Record<string, unknown> | undefined) => string
): Array<{ value: string; label: string }> {
  if (!record) return [];
  return Object.keys(record).map((k) => {
    const raw = record[k];
    const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
    return { value: k, label: labelFn(k, obj) };
  });
}

function resolveCoreOptionsByKind(
  kind: CoreEditorReferenceKind,
  doc: CampaignData,
  jsonPath: string
): Array<{ value: string; label: string }> | null {
  switch (kind) {
    case 'archetype':
      return formatSystemContentSelectOptions(doc, 'archetype');
    case 'skill':
      return formatSystemContentSelectOptions(doc, 'skill');
    case 'faction':
      return Object.keys(doc.factions || {}).map((k) => ({ value: k, label: `${k} [ST]` }));
    case 'area':
      return Object.keys(doc.areas || {}).map((k) => ({
        value: k,
        label: `${doc.areas[k]?.name || k}${getBadge('areas', k, doc)}`
      }));
    case 'tile':
      return mapRecordOptions(doc.tiles, (k, obj) => `${String(obj?.name ?? k)} [ST]`);
    case 'entity':
      return mapRecordOptions(doc.entities, (k, obj) => `Entity: ${String(obj?.name ?? k)} [ST]`);
    case 'item':
      return mapRecordOptions(doc.items, (k, obj) => `Item: ${String(obj?.name ?? k)} [ST]`);
    case 'effect':
      return Object.keys(doc.effects || {}).map((k) => ({ value: k, label: `${k} [ST]` }));
    case 'status':
      return Object.keys(doc.status || {}).map((k) => ({ value: k, label: `${k} [ST]` }));
    case 'ai':
      return Object.keys(doc.ai || {}).map((k) => ({ value: k, label: `${k} [BP]` }));
    case 'dialogue':
      return Object.keys(doc.dialogues || {}).map((k) => ({ value: k, label: `${k} [ST]` }));
    case 'dialogueNode': {
      const segments = jsonPath.split('/').filter(Boolean);
      const dialogueId = segments[0] === 'dialogues' ? segments[1] : undefined;
      const nodes = dialogueId ? doc.dialogues?.[dialogueId]?.nodes : undefined;
      if (!nodes) return null;
      return Object.keys(nodes).map((nId) => ({ value: nId, label: `Node: ${nId}` }));
    }
    case 'quest':
      return mapRecordOptions(doc.quests, (k, obj) => `Quest: ${String(obj?.title ?? k)} [ST]`);
    case 'questTemplate':
      return Object.keys(doc.questTemplates || {}).map((k) => ({ value: k, label: `Quest Template: ${k} [BP]` }));
    case 'trigger':
      return Object.keys(doc.triggers || {}).map((k) => ({ value: k, label: `Trigger: ${k} [DYN]` }));
    case 'triggerTemplate':
      return Object.keys(doc.triggerTemplates || {}).map((k) => ({
        value: k,
        label: `Trigger Template: ${k} [BP]`
      }));
    case 'spawnPool':
      return mapRecordOptions(doc.spawnPools, (k, obj) => `Spawn Pool: ${String(obj?.name ?? k)} [BP]`);
    case 'encounterProfile':
      return mapRecordOptions(doc.encounterProfiles, (k, obj) => `${String(obj?.name ?? k)} [BP]`);
    case 'villain':
      return mapRecordOptions(doc.villains, (k, obj) => `Villain: ${String(obj?.name ?? k)} [BP]`);
    case 'schemeRecipe':
      return mapRecordOptions(doc.schemeRecipes, (k, obj) => `Scheme: ${String(obj?.name ?? k)} [BP]`);
    case 'phaseBlock':
      return mapRecordOptions(doc.phaseBlocks, (k, obj) => `Phase Block: ${String(obj?.label ?? obj?.name ?? k)} [BP]`);
    case 'agreement':
      return mapRecordOptions(doc.agreements, (k, obj) => `Agreement: ${String(obj?.name ?? obj?.label ?? k)} [ST]`);
    case 'nemesisHierarchy':
      return mapRecordOptions(
        doc.nemesisHierarchies,
        (k, obj) => `Nemesis Hierarchy: ${String(obj?.label ?? obj?.name ?? k)} [BP]`
      );
    case 'field':
      return mapRecordOptions(doc.fields, (k, obj) => `Field: ${String(obj?.name ?? k)} [DYN]`);
    case 'material': {
      const materials = (doc.rules as { readonly materials?: Record<string, unknown> }).materials;
      return mapRecordOptions(materials, (k, obj) => `Material: ${String(obj?.name ?? k)} [ST]`);
    }
    case 'thought': {
      const thoughts = {
        ...DEFAULT_THOUGHT_DEFINITIONS,
        ...(doc.rules.psychology?.thoughtDefinitions ?? {})
      };
      return mapRecordOptions(thoughts, (k) => `Thought: ${k} [BP]`);
    }
    case 'currency': {
      const currency = doc.rules.currency as
        | {
            readonly denominations?: ReadonlyArray<{ readonly id: string; readonly name?: string }>;
            readonly units?: ReadonlyArray<{ readonly id: string; readonly name?: string }>;
          }
        | undefined;
      const entries = currency?.denominations ?? currency?.units ?? [];
      return entries.map((u) => ({ value: u.id, label: `Currency: ${u.name ?? u.id} [ST]` }));
    }
    case 'need':
      return mapRecordOptions(resolveNeedDefinitions(doc), (k, obj) => `Need: ${String(obj?.label ?? k)} [ST]`);
    case 'jobType':
      return mapRecordOptions(resolveJobTypes(doc), (k, obj) => `Job: ${String(obj?.label ?? k)} [ST]`);
    case 'occupation':
      return mapRecordOptions(doc.occupations, (k, obj) => `Occupation: ${String(obj?.label ?? k)} [BP]`);
    case 'schedule':
      return mapRecordOptions(doc.schedules, (k, obj) => `Schedule: ${String(obj?.name ?? k)} [BP]`);
    case 'preferencePool':
      return mapRecordOptions(doc.preferencePools, (k) => `Preference Pool: ${k} [BP]`);
    case 'entity_or_item': {
      const ents = mapRecordOptions(doc.entities, (k, obj) => `Entity: ${String(obj?.name ?? k)} [ST]`);
      const itms = mapRecordOptions(doc.items, (k, obj) => `Item: ${String(obj?.name ?? k)} [ST]`);
      const qtmps = Object.keys(doc.questTemplates || {}).map((k) => ({
        value: k,
        label: `Quest Template: ${k} [BP]`
      }));
      return [...ents, ...itms, ...qtmps];
    }
    case 'eventType':
      return Object.values(GameEventType).map((val) => ({
        value: val,
        label: `${val.replace(/([A-Z])/g, ' $1').trim()} [DYN]`
      }));
    case 'tag':
      return Object.keys(doc.tagRegistry || {}).map((k) => ({
        value: k,
        label: `${doc.tagRegistry[k]?.category || 'Tag'}: ${k} [DYN]`
      }));
    case 'trait':
      return mapRecordOptions(doc.traitRegistry, (k, obj) => `Trait: ${String(obj?.name ?? k)} [ST]`);
    case 'rumor':
      return (doc.rumorPropagation || []).map((r) => ({ value: r.id, label: `Rumor: ${r.id} [BP]` }));
    case 'bondType':
      return mapRecordOptions(doc.bondTypes, (k, obj) => `Bond: ${String(obj?.label ?? k)} [ST]`);
    case 'lawProfile':
      return mapRecordOptions(doc.lawProfiles, (k, obj) => `Law Profile: ${String(obj?.name ?? obj?.label ?? k)} [ST]`);
    case 'deity':
      return Object.entries(resolveMergedDeitiesForCampaign(doc)).map(([k, obj]) => ({
        value: k,
        label: `Deity: ${String(obj?.name ?? k)}${doc.deities?.[k] ? ' [ST]' : ' [RS]'}`
      }));
    case 'socialAction':
      return mapRecordOptions(doc.socialActions, (k, obj) => `Social Action: ${String(obj?.label ?? k)} [ST]`);
    case 'dialoguePool':
      return mapRecordOptions(doc.dialoguePools, (k) => `Dialogue Pool: ${k} [BP]`);
    case 'policy':
      return mapRecordOptions(doc.policies, (k, obj) => `Policy: ${String(obj?.label ?? k)} [ST]`);
    case 'crop':
      return mapRecordOptions(doc.crops, (k, obj) => `Crop: ${String(obj?.name ?? obj?.label ?? k)} [ST]`);
    case 'stageTable':
      return mapRecordOptions(doc.stageTables, (k, obj) => `Stage Table: ${String(obj?.label ?? k)} [BP]`);
    case 'speciesCompatibility':
      return mapRecordOptions(doc.speciesCompatibility, (k) => `Crossbreeding: ${k} [BP]`);
    case 'gender':
      return mapRecordOptions(doc.genders, (k, obj) => `Gender: ${String(obj?.label ?? k)} [ST]`);
    case 'ambition':
      return mapRecordOptions(doc.ambitions, (k, obj) => `Ambition: ${String(obj?.label ?? obj?.name ?? k)} [BP]`);
    case 'endCondition':
      return mapRecordOptions(
        doc.endConditions,
        (k, obj) => `End Condition: ${String(obj?.title ?? obj?.label ?? k)} [BP]`
      );
    case 'settlementCategory':
      return mapRecordOptions(
        resolveMergedSettlementCategoriesForCampaign(doc),
        (k, obj) => `${String(obj?.label ?? k)} [ST]`
      );
    case 'demographicProfile':
      return mapRecordOptions(
        resolveMergedDemographicProfilesForCampaign(doc),
        (k, obj) => `${String(obj?.label ?? k)} [BP]`
      );
    case 'identityTable':
      return mapRecordOptions(doc.identityGeneration, (k) => `Identity Table: ${k} [BP]`);
    case 'personalityTable':
      return mapRecordOptions(doc.personalityGeneration, (k) => `Personality Table: ${k} [BP]`);
    case 'triggerPredicate':
      return mapRecordOptions(
        doc.triggerPredicates,
        (k, obj) => `Trigger Predicate: ${String(obj?.description ?? k)} [BP]`
      );
    case 'triggerConsequence':
      return mapRecordOptions(
        doc.triggerConsequences,
        (k, obj) => `Trigger Consequence: ${String(obj?.description ?? k)} [BP]`
      );
    case 'commandDomain':
      return mapRecordOptions(doc.commandDomains, (k, obj) => `Command Domain: ${String(obj?.label ?? k)} [ST]`);
    case 'farmingVerb':
      return mapRecordOptions(doc.farmingVerbs, (k, obj) => `Farming Verb: ${String(obj?.label ?? k)} [ST]`);
    case 'husbandryVerb':
      return mapRecordOptions(doc.husbandryVerbs, (k, obj) => `Husbandry Verb: ${String(obj?.label ?? k)} [ST]`);
    case 'settlementRole':
      return mapRecordOptions(doc.settlementRoles, (k, obj) => `Settlement Role: ${String(obj?.label ?? k)} [ST]`);
    case 'stanceGroup':
      return mapRecordOptions(doc.stanceGroups, (k, obj) => `Stance Group: ${String(obj?.label ?? k)} [ST]`);
    case 'anatomyBodyPlan':
      return mapRecordOptions(doc.anatomyBodyPlans, (k, obj) => `Body Plan: ${String(obj?.label ?? k)} [BP]`);
    case 'slotAlias':
      return mapRecordOptions(doc.slotAliases, (k, obj) => `Slot Alias: ${String(obj?.requestedType ?? k)} [ST]`);
    case 'slotOverlayOwner':
      return mapRecordOptions(doc.slotOverlayOwners, (k, obj) => `Overlay Owner: ${String(obj?.label ?? k)} [ST]`);
    case 'needRecoveryDriver':
      return mapRecordOptions(doc.needRecoveryDrivers, (k, obj) => `Need Driver: ${String(obj?.label ?? k)} [BP]`);
    case 'language':
      return mapRecordOptions(doc.languages, (k, obj) => `Language: ${String(obj?.displayName ?? k)} [ST]`);
    case 'scheduleActivityKind':
      return mapRecordOptions(doc.scheduleActivityKinds, (k, obj) => `Activity Kind: ${String(obj?.label ?? k)} [ST]`);
    case 'utilityConsideration':
      return mapRecordOptions(doc.utilityConsiderations, (k, obj) => `Consideration: ${String(obj?.label ?? k)} [BP]`);
    case 'conditionFlag':
      return mapRecordOptions(doc.conditionFlags, (k, obj) => `Condition Flag: ${String(obj?.label ?? k)} [ST]`);
    case 'aiBehavior':
      return mapRecordOptions(doc.aiBehaviors, (k, obj) => `AI Behavior: ${String(obj?.label ?? k)} [BP]`);
    case 'mentalBreakKind':
      return mapRecordOptions(doc.mentalBreakKinds, (k, obj) => `Mental Break: ${String(obj?.label ?? k)} [ST]`);
    case 'inspirationKind':
      return mapRecordOptions(doc.inspirationKinds, (k, obj) => `Inspiration: ${String(obj?.label ?? k)} [ST]`);
    case 'investigationRule':
      return mapRecordOptions(doc.investigationRules, (k, obj) => `Investigation Rule: ${String(obj?.id ?? k)} [BP]`);
    case 'sprite': {
      const sheets = resolveThemeSpriteSheets(doc.theme);
      const options = [{ value: '', label: 'None [ASCII]' }];
      if (sheets) {
        for (const sheet of Object.values(sheets)) {
          if (sheet?.tileMap) {
            for (const spriteKey of Object.keys(sheet.tileMap)) {
              options.push({ value: spriteKey, label: `${spriteKey} [SPRITE]` });
            }
          }
        }
      }
      return options;
    }
    default:
      return assertNever(kind);
  }
}

function mergeHookOptions(
  baseOptions: Array<{ value: string; label: string }> | null,
  extraValues: ReadonlyArray<string> | null,
  kind: string
): Array<{ value: string; label: string }> | null {
  if (!extraValues || extraValues.length === 0) return baseOptions;
  const result = baseOptions ? [...baseOptions] : [];
  const seen = new Set(result.map((o) => o.value));
  const badge = kind.toUpperCase();
  for (const val of extraValues) {
    if (!seen.has(val)) {
      seen.add(val);
      result.push({ value: val, label: `${val} [${badge}]` });
    }
  }
  return result;
}

/**
 * Resolves drop-down choices from a field key, JSON pointer path, or explicit `EditorReferenceKind`
 * using the unified `resolveFieldReferenceKind`, AST metadata resolver, generic `systemContent`
 * auto-indexer, and active ruleset `getReferenceOptions` hook.
 */
export function getReferenceOptions(
  key: string,
  doc: CampaignData,
  jsonPath = '',
  explicitKind?: ReferenceTargetKind
): { value: string; label: string }[] | null {
  const kind = explicitKind ?? resolveFieldReferenceKind(key, jsonPath, doc);
  if (!kind) return null;
  if (isCoreEditorReferenceKind(kind)) {
    const coreOpts = resolveCoreOptionsByKind(kind, doc, jsonPath);
    const hookExtra = resolveRulesetHookReferenceOptions(doc, kind);
    return mergeHookOptions(coreOpts, hookExtra, kind);
  }
  const cartridgeIds = resolveCartridgeReferenceOptions(doc, kind);
  if (!cartridgeIds) return null;
  return formatSystemContentSelectOptions(doc, kind, cartridgeIds);
}
