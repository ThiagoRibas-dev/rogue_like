import type { StatusProgressionState } from '../../../types/components.types.ts';
import type {
  DnD35AfflictionDefinition,
  DnD35AfflictionKind,
  DnD35AfflictionMagicClass,
  DnD35AfflictionRecoveryMode,
  DnD35AfflictionVector
} from './affliction_schemas.ts';

/** Resolved orthogonal behavioral traits governing exposure, stacking, curing, suspension, and UI labels. */
export interface AfflictionBehaviorProfile {
  readonly effectTags: ReadonlyArray<string>;
  readonly suspendWardTags: ReadonlyArray<string>;
  readonly primaryCureTag: string;
  readonly stackingMode: 'unique_per_id' | 'stack_independent';
  readonly concealableDuringIncubation: boolean;
  readonly diagnosableByHeal: boolean;
  readonly asymptomaticCarrierEligible: boolean;
  readonly craftableAsToxin: boolean;
  readonly baseStatusId: 'diseased' | 'poison';
  readonly keyPrefix: string;
  readonly sourceLabel: string;
}

/**
 * Single-point taxonomy preset map (`AGENTS.md` Rule 21).
 * `kind` is treated strictly as display metadata + default preset here; all downstream
 * resolvers read the projected orthogonal behavioral traits rather than switching on `kind`.
 */
const AFFLICTION_KIND_PRESETS: Readonly<Record<DnD35AfflictionKind, AfflictionBehaviorProfile>> = {
  disease: {
    effectTags: ['disease', 'effect:disease'],
    suspendWardTags: ['suspend_status_tag:effect:disease', 'delay_disease_active'],
    primaryCureTag: 'effect:disease',
    stackingMode: 'unique_per_id',
    concealableDuringIncubation: true,
    diagnosableByHeal: true,
    asymptomaticCarrierEligible: true,
    craftableAsToxin: false,
    baseStatusId: 'diseased',
    keyPrefix: 'disease',
    sourceLabel: 'Disease'
  },
  affliction: {
    effectTags: ['affliction', 'effect:affliction', 'disease', 'effect:disease', 'exalted', 'good'],
    suspendWardTags: [
      'suspend_status_tag:effect:affliction',
      'suspend_status_tag:effect:disease',
      'delay_disease_active'
    ],
    primaryCureTag: 'effect:disease',
    stackingMode: 'unique_per_id',
    concealableDuringIncubation: true,
    diagnosableByHeal: true,
    asymptomaticCarrierEligible: true,
    craftableAsToxin: false,
    baseStatusId: 'diseased',
    keyPrefix: 'disease',
    sourceLabel: 'Affliction'
  },
  poison: {
    effectTags: ['poison', 'effect:poison'],
    suspendWardTags: ['suspend_status_tag:effect:poison', 'delay_poison_active'],
    primaryCureTag: 'effect:poison',
    stackingMode: 'stack_independent',
    concealableDuringIncubation: false,
    diagnosableByHeal: false,
    asymptomaticCarrierEligible: false,
    craftableAsToxin: true,
    baseStatusId: 'poison',
    keyPrefix: 'poison',
    sourceLabel: 'Poison'
  },
  ravage: {
    effectTags: ['ravage', 'effect:ravage', 'poison', 'effect:poison', 'exalted', 'good'],
    suspendWardTags: ['suspend_status_tag:effect:ravage', 'suspend_status_tag:effect:poison', 'delay_poison_active'],
    primaryCureTag: 'effect:poison',
    stackingMode: 'stack_independent',
    concealableDuringIncubation: false,
    diagnosableByHeal: false,
    asymptomaticCarrierEligible: false,
    craftableAsToxin: false,
    baseStatusId: 'poison',
    keyPrefix: 'poison',
    sourceLabel: 'Ravage'
  },
  positoxin: {
    effectTags: ['positoxin', 'effect:positoxin', 'poison', 'effect:poison', 'positive_energy'],
    suspendWardTags: ['suspend_status_tag:effect:positoxin', 'suspend_status_tag:effect:poison', 'delay_poison_active'],
    primaryCureTag: 'effect:poison',
    stackingMode: 'stack_independent',
    concealableDuringIncubation: false,
    diagnosableByHeal: false,
    asymptomaticCarrierEligible: false,
    craftableAsToxin: true,
    baseStatusId: 'poison',
    keyPrefix: 'poison',
    sourceLabel: 'Positoxin'
  }
};

const FALLBACK_AFFLICTION_PROFILE: AfflictionBehaviorProfile = AFFLICTION_KIND_PRESETS.poison;

/**
 * Looks up the default behavioral profile for a progression `kind` string when only runtime
 * `StatusProgressionState` is available (e.g., UI projection or diagnosis without a loaded definition).
 */
export function resolveAfflictionPresetByKind(kind: string): AfflictionBehaviorProfile | undefined {
  if (kind in AFFLICTION_KIND_PRESETS) {
    return AFFLICTION_KIND_PRESETS[kind as DnD35AfflictionKind];
  }
  return undefined;
}

/**
 * Resolves the effective orthogonal behavioral profile for `def` by merging its `kind` preset
 * with any JSON-authored `def.behaviorProfile` overrides.
 */
export function resolveAfflictionBehaviorProfile(def: DnD35AfflictionDefinition): AfflictionBehaviorProfile {
  const preset = AFFLICTION_KIND_PRESETS[def.kind] ?? FALLBACK_AFFLICTION_PROFILE;
  const ov = def.behaviorProfile;
  if (!ov) return preset;

  const effectTags = ov.effectTags ? Array.from(new Set(ov.effectTags.map((t) => t.toLowerCase()))) : preset.effectTags;
  const suspendWardTags = ov.suspendWardTags
    ? Array.from(new Set(ov.suspendWardTags.map((t) => t.toLowerCase())))
    : preset.suspendWardTags;
  const primaryCureTag = effectTags.find((t) => t.startsWith('effect:')) ?? preset.primaryCureTag;

  return {
    effectTags,
    suspendWardTags,
    primaryCureTag,
    stackingMode: ov.stackingMode ?? preset.stackingMode,
    concealableDuringIncubation: ov.concealableDuringIncubation ?? preset.concealableDuringIncubation,
    diagnosableByHeal: ov.diagnosableByHeal ?? preset.diagnosableByHeal,
    asymptomaticCarrierEligible: ov.asymptomaticCarrierEligible ?? preset.asymptomaticCarrierEligible,
    craftableAsToxin: ov.craftableAsToxin ?? preset.craftableAsToxin,
    baseStatusId: ov.baseStatusId ?? preset.baseStatusId,
    keyPrefix: ov.keyPrefix ?? preset.keyPrefix,
    sourceLabel: ov.sourceLabel ?? preset.sourceLabel
  };
}

/**
 * Builds the canonical lowercase semantic effect-tag list for an affliction exposure or save check,
 * combining the behavioral profile's `effectTags`, `origin:<magicClass>`, `vector:<vector>`, and any extras.
 */
export function buildAfflictionEffectTags(
  def: DnD35AfflictionDefinition,
  origin: DnD35AfflictionMagicClass,
  vector?: DnD35AfflictionVector | undefined,
  extraTags?: ReadonlyArray<string> | undefined
): ReadonlyArray<string> {
  const profile = resolveAfflictionBehaviorProfile(def);
  return Array.from(
    new Set<string>([
      ...profile.effectTags,
      `origin:${origin}`,
      ...(vector !== undefined ? [`vector:${vector}`] : []),
      ...(extraTags ?? []).map((t) => t.toLowerCase())
    ])
  );
}

/**
 * Single SPOC evaluating whether any active ward tag on an actor suspends an affliction
 * (honoring `antimagic` bypass).
 */
export function isAfflictionSuspendedByTags(
  profile: AfflictionBehaviorProfile,
  activeTargetTags: ReadonlySet<string>,
  isAntimagic = false
): boolean {
  if (isAntimagic) return false;
  return profile.suspendWardTags.some((tag) => activeTargetTags.has(tag));
}

/**
 * Macro temporal cadence helper: determines whether the stage after an initial hit is a bounded
 * single-stage secondary check (`'secondary_pending'`) or an ongoing periodic cycle (`'repeating'`).
 */
export function resolvePostInitialAfflictionStage(def: DnD35AfflictionDefinition): StatusProgressionState['stage'] {
  return def.recovery.mode === 'single_stage' ? 'secondary_pending' : 'repeating';
}

/** Input passed to the macro recovery strategy map after a successful periodic saving throw. */
export interface AfflictionRecoveryCheckInput {
  readonly nextConsecutiveSuccesses: number;
  readonly nextTotalSuccesses: number;
  readonly savesRequired: number;
  readonly nextStageIndex: number;
  readonly maxStages?: number | undefined;
}

type RecoveryStrategyFn = (input: AfflictionRecoveryCheckInput) => boolean;

const RECOVERY_STRATEGIES: Readonly<Record<DnD35AfflictionRecoveryMode, RecoveryStrategyFn>> = {
  single_stage: () => true,
  consecutive_saves: (input) =>
    (input.savesRequired > 0 && input.nextConsecutiveSuccesses >= input.savesRequired) ||
    (input.maxStages !== undefined && input.nextStageIndex >= input.maxStages),
  total_saves: (input) =>
    (input.savesRequired > 0 && input.nextTotalSuccesses >= input.savesRequired) ||
    (input.maxStages !== undefined && input.nextStageIndex >= input.maxStages),
  magic_only: () => false
};

/**
 * Dispatches recovery evaluation through the typed macro-behavior `RECOVERY_STRATEGIES` map.
 */
export function evaluateAfflictionRecoveryStrategy(
  mode: DnD35AfflictionRecoveryMode,
  input: AfflictionRecoveryCheckInput
): boolean {
  return RECOVERY_STRATEGIES[mode](input);
}
