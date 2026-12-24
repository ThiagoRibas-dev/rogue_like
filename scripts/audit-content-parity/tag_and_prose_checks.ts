/**
 * @file Declarative tag validation, RuleOverride key checks, and weighted mechanical-prose
 * signal extraction shared across all D&D 3.5e ruleset registries.
 */

import { validateCoreProtocolTag } from '../shared/protocol_tag_validator.ts';
import {
  CANONICAL_IMMUNITY_TOKENS,
  OPEN_DYNAMIC_TAG_PREFIXES,
  type SrcConsumerIndex
} from './src_consumer_index.ts';
import type { ParityFinding, ParityMilestoneId } from './types.ts';

/** JSON property names that carry semantic protocol tags or immunity tokens. */
const TAG_BEARING_KEYS: ReadonlySet<string> = new Set<string>([
  'grantedTags',
  'tags',
  'immunities',
  'vulnerabilities',
  'selfTagsAll',
  'selfTagsAny',
  'selfTagsNone',
  'targetTagsAll',
  'targetTagsAny',
  'targetTagsNone',
  'effectTagsAll',
  'effectTagsAny',
  'effectTagsNone',
  'requiredTargetTagsAll',
  'requiredTargetTagsAny',
  'forbiddenTargetTagsAny',
  'bypassImmunityTags',
  'suspendWardTags',
  'effectTags',
  'requiredTags',
  'excludeTags',
  'studiedCreatureTags'
]);

/** Weighted mechanical signal patterns indicating rules-bearing prose rather than pure flavor. */
const MECHANICAL_PROSE_PATTERNS: ReadonlyArray<{ readonly label: string; readonly regex: RegExp }> = [
  { label: 'numeric_modifier', regex: /[+-]\d+/ },
  { label: 'dc_check', regex: /\bDC\s*\d+/i },
  { label: 'dice_expression', regex: /\b\d+d\d+\b/i },
  { label: 'immunity', regex: /\bimmun(?:e|ity|ities)\b/i },
  { label: 'resistance', regex: /\bresist(?:ance|s)?\b|\bDR\s*\d+|\bSR\s*\d+|\bspell resistance\b/i },
  { label: 'saving_throw', regex: /\bsaving throws?\b|\bfortitude\b|\breflex\b|\bwill saves?\b/i },
  { label: 'bonus_or_penalty', regex: /\b(?:bonus|penalty|penalties)\b/i },
  { label: 'usage_cadence', regex: /\b\d+\/day\b|\bper day\b|\btimes per day\b|\bat will\b/i },
  { label: 'senses', regex: /\bdarkvision\b|\blow-light vision\b|\bblindsense\b|\bblindsight\b|\btremorsense\b|\bscent\b/i },
  { label: 'combat_rule', regex: /\battack of opportunity\b|\bAoO\b|\bflank(?:ing|ed)?\b|\bflat-footed\b|\bconcealment\b|\bmiss chance\b|\bcritical hit\b|\bsneak attack\b/i },
  { label: 'combat_maneuver', regex: /\bgrapple\b|\btrip\b|\bdisarm\b|\bsunder\b|\bbull rush\b|\boverrun\b|\bfeint\b/i },
  { label: 'condition_or_cure', regex: /\b(?:blinded|deafened|paralyzed|stunned|nauseated|sickened|fatigued|exhausted|shaken|frightened|panicked|dazed|entangled|prone|poison|disease|bleed|daze|stun)\b/i },
  { label: 'healing_or_damage', regex: /\b(?:heal(?:s|ing)?|cure(?:s|d)?|restore(?:s|d)?|damage|hit points?|hp)\b/i },
  { label: 'action_economy', regex: /\b(?:free action|swift action|immediate action|move action|standard action|full-round action)\b/i },
  { label: 'speed_or_range', regex: /\b(?:speed|movement)\b.*\b\d+\s*(?:ft|feet)\b|\b\d+\s*(?:ft|feet)\b/i },
  { label: 'negation_or_bypass', regex: /\b(?:suppress(?:es|ed)?|negate(?:s|d)?|bypass(?:es|ed)?|ignore(?:s|d)?|cannot be)\b/i }
];

/** Extracts matched mechanical prose signal labels from a description string. */
export function extractMechanicalProseSignals(text: string | undefined): ReadonlyArray<string> {
  if (!text || text.trim().length === 0) return [];
  const matched: string[] = [];
  for (const rule of MECHANICAL_PROSE_PATTERNS) {
    if (rule.regex.test(text)) {
      matched.push(rule.label);
    }
  }
  return matched;
}

/** Deterministic finding ID constructor. */
export function buildFindingId(
  milestone: ParityMilestoneId,
  registry: string,
  entryId: string,
  code: string,
  subKey?: string
): string {
  return subKey !== undefined && subKey.length > 0
    ? `${milestone}|${registry}|${entryId}|${subKey}|${code}`
    : `${milestone}|${registry}|${entryId}|${code}`;
}

/** Context required when emitting tag or RuleOverride findings for an entry. */
export interface TagScanContext {
  readonly milestone: ParityMilestoneId;
  readonly registry: string;
  readonly file: string;
  readonly entryId: string;
  readonly subKey?: string;
  readonly srcIndex: SrcConsumerIndex;
}

function inspectAtomicTag(
  rawPart: string,
  fieldKey: string,
  dotPath: string,
  ctx: TagScanContext,
  out: ParityFinding[]
): void {
  const part = rawPart.trim();
  if (part.length === 0) return;

  // 1. Core protocol-tag SPOC check (`trait:`, `armor:`, `load:`, `alignment:`, `lang:`, `bypass:`)
  const coreErr = validateCoreProtocolTag(part, `${ctx.file} (${dotPath})`);
  if (coreErr !== undefined) {
    out.push({
      id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `invalid_core_tag:${part}`, ctx.subKey),
      milestone: ctx.milestone,
      registry: ctx.registry,
      file: ctx.file,
      entryId: ctx.entryId,
      ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
      classification: 'tag-or-schema-mismatch',
      confidence: 'high',
      remediation: 'schema-or-tag-alignment',
      code: 'invalid_core_tag',
      message: coreErr,
      evidence: `${dotPath} = "${rawPart}"`
    });
    return;
  }

  // 2. Dual immunity prefix drift (`immunity:*` vs canonical `immune:*`)
  if (part.startsWith('immunity:')) {
    const inner = part.slice('immunity:'.length);
    const isAfflictionAccepted = inner === 'disease' || inner === 'disease:nonmagical' || inner === 'poison' || inner === 'poison:nonmagical';
    out.push({
      id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `immunity_prefix_drift:${part}`, ctx.subKey),
      milestone: ctx.milestone,
      registry: ctx.registry,
      file: ctx.file,
      entryId: ctx.entryId,
      ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
      classification: 'tag-or-schema-mismatch',
      confidence: 'high',
      remediation: 'schema-or-tag-alignment',
      code: 'immunity_prefix_drift',
      message: isAfflictionAccepted
        ? `Tag "${part}" uses non-canonical "immunity:" alias (canonical prefix is "immune:"; accepted only by affliction_immunity.ts).`
        : `Tag "${part}" uses unregistered "immunity:" prefix with no runtime consumer (use canonical "immune:${inner}" or immunities[]).`,
      evidence: `${dotPath} = "${rawPart}"`
    });
    return;
  }

  // 3. `immune:*` token verification
  if (part.startsWith('immune:')) {
    const token = part.slice('immune:'.length);
    if (!CANONICAL_IMMUNITY_TOKENS.has(token) && !ctx.srcIndex.consumedColonTags.has(part)) {
      out.push({
        id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `unknown_immune_tag:${part}`, ctx.subKey),
        milestone: ctx.milestone,
        registry: ctx.registry,
        file: ctx.file,
        entryId: ctx.entryId,
        ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
        classification: 'tag-or-schema-mismatch',
        confidence: 'high',
        remediation: 'schema-or-tag-alignment',
        code: 'unknown_immune_tag',
        message: `Immunity tag "${part}" has no canonical key or runtime consumer in src/.`,
        evidence: `${dotPath} = "${rawPart}"`
      });
    }
    return;
  }

  // 4. `senses:*` closed-vocabulary check (catches inert `senses:darkvision:30`, `senses:see_in_darkness`)
  if (part.startsWith('senses:')) {
    if (!ctx.srcIndex.consumedColonTags.has(part)) {
      out.push({
        id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `dead_senses_tag:${part}`, ctx.subKey),
        milestone: ctx.milestone,
        registry: ctx.registry,
        file: ctx.file,
        entryId: ctx.entryId,
        ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
        classification: 'tag-or-schema-mismatch',
        confidence: 'high',
        remediation: 'engine-primitive-gap',
        code: 'dead_senses_tag',
        message: `Sense tag "${part}" is not consumed anywhere in src/ (use structured senses/sense_range modifiers or wire consumer).`,
        evidence: `${dotPath} = "${rawPart}"`
      });
    }
    return;
  }

  // 5. Bare tokens in `immunities[]`
  if (fieldKey === 'immunities' && !part.includes(':')) {
    if (!CANONICAL_IMMUNITY_TOKENS.has(part) && !ctx.srcIndex.consumedStringLiterals.has(part)) {
      out.push({
        id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `unrecognized_immunity_token:${part}`, ctx.subKey),
        milestone: ctx.milestone,
        registry: ctx.registry,
        file: ctx.file,
        entryId: ctx.entryId,
        ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
        classification: 'tag-or-schema-mismatch',
        confidence: 'medium',
        remediation: 'schema-or-tag-alignment',
        code: 'unrecognized_immunity_token',
        message: `Immunity token "${part}" in immunities[] has no canonical key or literal consumer in src/.`,
        evidence: `${dotPath} = "${rawPart}"`
      });
    }
    return;
  }

  // 6. Any other colon-prefixed tag: verify prefix is open/dynamic OR exact tag is consumed in src/
  const colonIdx = part.indexOf(':');
  if (colonIdx > 0) {
    const prefix = part.slice(0, colonIdx + 1);
    if (
      prefix === 'trait:' ||
      prefix === 'armor:' ||
      prefix === 'load:' ||
      prefix === 'alignment:' ||
      prefix === 'lang:' ||
      prefix === 'bypass:'
    ) {
      return;
    }
    if (!OPEN_DYNAMIC_TAG_PREFIXES.has(prefix) && !ctx.srcIndex.consumedColonTags.has(part)) {
      out.push({
        id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `dead_tag_no_src_consumer:${part}`, ctx.subKey),
        milestone: ctx.milestone,
        registry: ctx.registry,
        file: ctx.file,
        entryId: ctx.entryId,
        ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
        classification: 'tag-or-schema-mismatch',
        confidence: 'high',
        remediation: 'engine-primitive-gap',
        code: 'dead_tag_no_src_consumer',
        message: `Prefixed tag "${part}" uses unregistered namespace "${prefix}" with zero consumers in src/.`,
        evidence: `${dotPath} = "${rawPart}"`
      });
    }
  }
}

/**
 * Recursively scans tag-bearing fields and `ruleOverrides[].ruleKey` entries within a JSON object.
 * Splits compound `+` tags (e.g. `effect:poison+vector:inhaled`) into atomic parts before checking.
 */
export function scanEntryTagsAndRuleKeys(
  value: unknown,
  dotPath: string,
  ctx: TagScanContext,
  out: ParityFinding[]
): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanEntryTagsAndRuleKeys(value[i], `${dotPath}[${i}]`, ctx, out);
    }
    return;
  }

  const record = value as Record<string, unknown>;
  for (const [key, nested] of Object.entries(record)) {
    const nextPath = `${dotPath}.${key}`;
    if (key === 'ruleOverrides' && Array.isArray(nested)) {
      for (const item of nested) {
        if (!item || typeof item !== 'object') continue;
        const ruleKey = (item as { ruleKey?: unknown }).ruleKey;
        if (typeof ruleKey === 'string' && !ctx.srcIndex.consumedRuleKeys.has(ruleKey)) {
          out.push({
            id: buildFindingId(ctx.milestone, ctx.registry, ctx.entryId, `unknown_rule_key:${ruleKey}`, ctx.subKey),
            milestone: ctx.milestone,
            registry: ctx.registry,
            file: ctx.file,
            entryId: ctx.entryId,
            ...(ctx.subKey !== undefined ? { subKey: ctx.subKey } : {}),
            classification: 'tag-or-schema-mismatch',
            confidence: 'high',
            remediation: 'engine-primitive-gap',
            code: 'unknown_rule_key',
            message: `RuleOverride ruleKey "${ruleKey}" has no consumer in src/rulesets/dnd35e/.`,
            evidence: `${nextPath}.ruleKey = "${ruleKey}"`
          });
        }
      }
      continue;
    }

    if (TAG_BEARING_KEYS.has(key) && Array.isArray(nested)) {
      for (const rawItem of nested) {
        if (typeof rawItem !== 'string') continue;
        for (const atomic of rawItem.split('+')) {
          inspectAtomicTag(atomic, key, nextPath, ctx, out);
        }
      }
      continue;
    }

    scanEntryTagsAndRuleKeys(nested, nextPath, ctx, out);
  }
}
