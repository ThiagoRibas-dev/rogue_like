import type { AbilityScoresRecord } from '../types/stats.types.ts';
import type {
  DnD35AfflictionDefinition,
  DnD35AfflictionMagicClass,
  DnD35AfflictionVector
} from './affliction_schemas.ts';

const IMMUNE_TAG_PREFIX = 'immune:';
const IMMUNITY_TAG_PREFIX = 'immunity:';

/** Result of evaluating an actor's immunities and targeting gates against an affliction definition. */
export interface AfflictionImmunityCheckResult {
  readonly immune: boolean;
  readonly suspendedByWard: boolean;
  readonly reason?: string | undefined;
}

/**
 * Evaluates whether a single immunity token matches the incoming affliction semantic tag set.
 * Supports:
 * - Direct tags (`poison`, `effect:poison`, `disease`, `mind_affecting`)
 * - Origin-gated nonmagical immunities (`disease:nonmagical`, `poison:nonmagical`) matching only `origin:ex`
 * - Compound `+` predicates (e.g., `"effect:poison+vector:inhaled"` on *Necklace of Adaptation*)
 */
export function matchesAfflictionImmunityToken(
  token: string,
  afflictionTags: ReadonlySet<string>,
  bypassSet: ReadonlySet<string>
): boolean {
  const trimmed = token.trim().toLowerCase();
  if (!trimmed) return false;

  if (trimmed.includes('+')) {
    const parts = trimmed
      .split('+')
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (parts.length === 0) return false;
    return parts.every((part) => matchesSingleImmunityTerm(part, afflictionTags, bypassSet));
  }

  return matchesSingleImmunityTerm(trimmed, afflictionTags, bypassSet);
}

function matchesSingleImmunityTerm(
  term: string,
  afflictionTags: ReadonlySet<string>,
  bypassSet: ReadonlySet<string>
): boolean {
  if (bypassSet.has(term)) return false;
  if (term.startsWith('effect:') && bypassSet.has(term.slice('effect:'.length))) return false;
  if (bypassSet.has(`effect:${term}`)) return false;

  if (term === 'disease:nonmagical' || term === 'immunity:disease:nonmagical') {
    return afflictionTags.has('effect:disease') && afflictionTags.has('origin:ex');
  }
  if (term === 'poison:nonmagical' || term === 'immunity:poison:nonmagical') {
    return afflictionTags.has('effect:poison') && afflictionTags.has('origin:ex');
  }
  if (term === 'inhaled_poison') {
    return afflictionTags.has('effect:poison') && afflictionTags.has('vector:inhaled');
  }

  return afflictionTags.has(term) || afflictionTags.has(`effect:${term}`);
}

/**
 * Checks whether an actor is immune to (or ineligible for, or currently warded against) `affliction`,
 * evaluating `requiredTargetTagsAny`, `CON === null` Fortitude exemption (honoring `bypassImmunityTags`),
 * origin classification (`ex` vs `su`/`sp`), compound `+` immunity tokens, and active suspending wards
 * (`Delay Poison` / `Delay Disease`).
 */
export function checkActorAfflictionImmunity(params: {
  readonly affliction: DnD35AfflictionDefinition;
  readonly vector: DnD35AfflictionVector;
  readonly targetSelfTags: ReadonlyArray<string>;
  readonly targetImmunities: ReadonlyArray<string>;
  readonly targetAbilityScores: AbilityScoresRecord;
  readonly originOverride?: DnD35AfflictionMagicClass | undefined;
  readonly extraEffectTags?: ReadonlyArray<string> | undefined;
}): AfflictionImmunityCheckResult {
  const { affliction, vector, targetSelfTags, targetImmunities, targetAbilityScores } = params;
  const effectiveOrigin = params.originOverride ?? affliction.magicClass;
  const targetTagSet = new Set(targetSelfTags.map((t) => t.toLowerCase()));
  const bypassSet = new Set((affliction.targetingAndBypass.bypassImmunityTags ?? []).map((t) => t.toLowerCase()));

  const requiredTargetTags = affliction.targetingAndBypass.requiredTargetTagsAny;
  if (requiredTargetTags && requiredTargetTags.length > 0) {
    const hasMatch = requiredTargetTags.some((req) => targetTagSet.has(req.toLowerCase()));
    if (!hasMatch) {
      return {
        immune: true,
        suspendedByWard: false,
        reason: `Target lacks required tag (${requiredTargetTags.join(' or ')})`
      };
    }
  }

  if (affliction.saveType === 'fort' && targetAbilityScores.con.base === null) {
    const isConstruct = targetTagSet.has('type:construct');
    const isUndead = targetTagSet.has('type:undead');
    const conBypassed =
      bypassSet.has('nonability:con') ||
      bypassSet.has('fortitude') ||
      (isUndead && bypassSet.has('undead')) ||
      (isConstruct && bypassSet.has('construct'));
    if (!conBypassed) {
      return {
        immune: true,
        suspendedByWard: false,
        reason: 'Target has no Constitution score'
      };
    }
  }

  const afflictionTagSet = new Set<string>([
    affliction.kind,
    `effect:${affliction.kind}`,
    `origin:${effectiveOrigin}`,
    `vector:${vector}`,
    ...(params.extraEffectTags ?? []).map((t) => t.toLowerCase())
  ]);

  const suspendTag = `suspend_status_tag:effect:${affliction.kind}`;
  const isSuspendedByWard =
    targetTagSet.has(suspendTag) ||
    (affliction.kind === 'poison' && targetTagSet.has('delay_poison_active')) ||
    (affliction.kind === 'disease' && targetTagSet.has('delay_disease_active'));

  for (const rawImm of targetImmunities) {
    const lowerImm = rawImm.toLowerCase();
    if (matchesAfflictionImmunityToken(lowerImm, afflictionTagSet, bypassSet)) {
      return {
        immune: true,
        suspendedByWard: false,
        reason: `Target is immune (${rawImm})`
      };
    }
  }

  for (const selfTag of targetTagSet) {
    let stripped: string | undefined;
    if (selfTag.startsWith(IMMUNE_TAG_PREFIX)) {
      stripped = selfTag.slice(IMMUNE_TAG_PREFIX.length);
    } else if (selfTag.startsWith(IMMUNITY_TAG_PREFIX)) {
      stripped = selfTag.slice(IMMUNITY_TAG_PREFIX.length);
    }
    if (stripped === undefined) continue;
    if (matchesAfflictionImmunityToken(stripped, afflictionTagSet, bypassSet)) {
      return {
        immune: true,
        suspendedByWard: false,
        reason: `Target has ${selfTag}`
      };
    }
  }

  return {
    immune: false,
    suspendedByWard: isSuspendedByWard
  };
}
