/**
 * @file Tier 1 Diegetic Descriptor Formatting SPOC (`diegetic_descriptors.ts`).
 * Converts hidden social, psychological, loyalty, reputation, and world-state numbers
 * into evocative diegetic prose labels by default, appending raw numeric parentheticals
 * strictly when Developer Debug Mode (`debugMode === true`) is enabled.
 */

import {
  BROKEN_LOYALTY_THRESHOLD,
  HIGH_LOYALTY_TACTICAL_THRESHOLD,
  STRAINED_LOYALTY_THRESHOLD,
  SUPREME_DEVOTION_LOYALTY_THRESHOLD
} from '../constants/command_authority.constants.ts';
import {
  FACET_DOMINANT_HIGH_THRESHOLD,
  FACET_DOMINANT_LOW_THRESHOLD,
  NEED_CRITICAL_THRESHOLD,
  STRESS_CORE_MEMORY_THRESHOLD
} from '../constants/personality.constants.ts';
import {
  FAME_TIER_KNOWN_THRESHOLD,
  FAME_TIER_LEGENDARY_THRESHOLD,
  FAME_TIER_RENOWNED_THRESHOLD,
  INFAMY_TIER_FEARED_THRESHOLD,
  INFAMY_TIER_NOTORIOUS_THRESHOLD,
  INFAMY_TIER_SHADY_THRESHOLD,
  WANTED_TIER_MARKED_FOR_CAPTURE_THRESHOLD,
  WANTED_TIER_NOTORIOUS_THRESHOLD,
  WANTED_TIER_PETTY_THRESHOLD,
  WANTED_TIER_WANTED_THRESHOLD
} from '../constants/reputation.constants.ts';
import {
  DEITY_FAVOR_ANATHEMA_THRESHOLD,
  DEITY_FAVOR_CHOSEN_THRESHOLD,
  DEITY_FAVOR_DISFAVORED_THRESHOLD,
  DEITY_FAVOR_FAVORED_THRESHOLD
} from '../constants/social.constants.ts';

/** Semantic badge tone aligned with `<Badge tone="..." />`. */
export type DiegeticBadgeTone = 'success' | 'info' | 'neutral' | 'warning' | 'danger';

/** Formatted diegetic stress descriptor with semantic color and badge tone. */
export interface DiegeticStressDisplay {
  readonly label: string;
  readonly color: string;
  readonly tone: DiegeticBadgeTone;
}

/** Formatted diegetic faction standing descriptor with semantic badge tone. */
export interface DiegeticStandingDisplay {
  readonly label: string;
  readonly tone: DiegeticBadgeTone;
}

const STRESS_HIGH_THRESHOLD = 80;
const STRESS_MEDIUM_THRESHOLD = 40;
const STRESS_LOW_THRESHOLD = 15;
const PATIENCE_HIGH_RATIO = 0.7;
const PATIENCE_LOW_RATIO = 0.35;
const BED_QUALITY_EXCELLENT = 1.25;
const BED_QUALITY_GOOD = 1.05;
const BED_QUALITY_POOR = 0.9;
const PROMINENCE_LEGENDARY = 100;
const PROMINENCE_NOTORIOUS = 50;
const PROMINENCE_NOTABLE = 20;
const CROP_NEARLY_READY = 0.75;
const CROP_GROWING = 0.3;
const MOISTURE_SATURATED = 0.7;
const MOISTURE_ADEQUATE = 0.35;
const STRAIN_PRIZED = 1.25;
const STRAIN_HEALTHY = 0.95;
const FORAGE_ABUNDANT = 70;
const FORAGE_SUFFICIENT = 35;

const FAME_BANDS: ReadonlyArray<readonly [number, string]> = [
  [FAME_TIER_LEGENDARY_THRESHOLD, 'Legendary'],
  [FAME_TIER_RENOWNED_THRESHOLD, 'Renowned'],
  [FAME_TIER_KNOWN_THRESHOLD, 'Well-Known']
];
const INFAMY_BANDS: ReadonlyArray<readonly [number, string]> = [
  [INFAMY_TIER_NOTORIOUS_THRESHOLD, 'Notorious'],
  [INFAMY_TIER_FEARED_THRESHOLD, 'Feared'],
  [INFAMY_TIER_SHADY_THRESHOLD, 'Shady']
];
const WANTED_BANDS: ReadonlyArray<readonly [number, string]> = [
  [WANTED_TIER_MARKED_FOR_CAPTURE_THRESHOLD, 'Marked for Capture'],
  [WANTED_TIER_NOTORIOUS_THRESHOLD, 'Heavily Wanted'],
  [WANTED_TIER_WANTED_THRESHOLD, 'Wanted'],
  [WANTED_TIER_PETTY_THRESHOLD, 'Petty Bounty']
];
const PROMINENCE_BANDS: ReadonlyArray<readonly [number, string]> = [
  [PROMINENCE_LEGENDARY, 'Legendary'],
  [PROMINENCE_NOTORIOUS, 'Notorious'],
  [PROMINENCE_NOTABLE, 'Notable']
];

function titleCaseToken(raw: string): string {
  return raw
    .replace(/_/g, ' ')
    .split(' ')
    .filter((part) => part.length > 0)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function appendDebugSuffix(label: string, numericDetail: string, debugMode: boolean): string {
  return debugMode ? `${label} (${numericDetail})` : label;
}

function pickHighBand(value: number, bands: ReadonlyArray<readonly [number, string]>, fallback: string): string {
  for (const [min, label] of bands) {
    if (value >= min) return label;
  }
  return fallback;
}

const STRESS_TIERS: ReadonlyArray<readonly [number, string, string, DiegeticBadgeTone]> = [
  [STRESS_HIGH_THRESHOLD, 'Breaking', '#ff4757', 'danger'],
  [STRESS_MEDIUM_THRESHOLD, 'Strained', '#ffaa00', 'warning'],
  [STRESS_LOW_THRESHOLD, 'Unsettled', '#f1c40f', 'neutral'],
  [0, 'Calm', '#2ed573', 'success']
];

/** Formats an actor's stress level diegetically (`Calm` -> `Unsettled` -> `Strained` -> `Breaking`). */
export function formatDiegeticStress(stress: number, debugMode: boolean): DiegeticStressDisplay {
  const maxStress = STRESS_CORE_MEMORY_THRESHOLD;
  const clamped = Math.min(maxStress, Math.max(0, Math.floor(stress)));
  const [, name, color, tone] = STRESS_TIERS.find(([min]) => clamped >= min) ?? STRESS_TIERS[3]!;
  return { label: appendDebugSuffix(name, `${clamped}/${maxStress}`, debugMode), color, tone };
}

/** Formats an actor's mood tier diegetically, appending the numeric score only in Debug Mode. */
export function formatDiegeticMood(
  moodTier: string,
  moodScore: number | undefined,
  debugMode: boolean
): { readonly label: string; readonly color: string } {
  const color =
    moodTier === 'ecstatic' || moodTier === 'happy'
      ? '#2ed573'
      : moodTier === 'breaking' || moodTier === 'catatonic'
        ? '#ff4757'
        : '#f1c40f';
  const baseLabel = titleCaseToken(moodTier);
  return {
    label: moodScore !== undefined ? appendDebugSuffix(baseLabel, `${Math.round(moodScore)}`, debugMode) : baseLabel,
    color
  };
}

/** Formats conversational patience remaining diegetically, appending `remaining/threshold` only in Debug Mode. */
export function formatDiegeticPatience(remaining: number, threshold: number, debugMode: boolean): string {
  const safeThreshold = Math.max(1, threshold);
  const ratio = remaining / safeThreshold;
  const band =
    remaining <= 0
      ? 'Out of Patience'
      : ratio >= PATIENCE_HIGH_RATIO
        ? 'Patient'
        : ratio >= PATIENCE_LOW_RATIO
          ? 'Wary'
          : 'Short-Tempered';
  return appendDebugSuffix(band, `${remaining}/${safeThreshold}`, debugMode);
}

/** Formats temporary `annoyed` or `grateful` social states without leaking raw turn counts outside Debug Mode. */
export function formatDiegeticDurationState(kind: 'annoyed' | 'grateful', turns: number, debugMode: boolean): string {
  return appendDebugSuffix(
    kind === 'annoyed' ? 'Appears annoyed' : 'Feels grateful',
    `${turns} turns remaining`,
    debugMode
  );
}

/** Formats a dominant personality facet diegetically, appending the numeric facet score only in Debug Mode. */
export function formatDiegeticFacetTrait(facetKey: string, value: number, debugMode: boolean): string {
  const prettyName = titleCaseToken(facetKey);
  const qualifier =
    value >= FACET_DOMINANT_HIGH_THRESHOLD
      ? `Strongly ${prettyName}`
      : value <= FACET_DOMINANT_LOW_THRESHOLD
        ? `Barely ${prettyName}`
        : prettyName;
  return appendDebugSuffix(qualifier, `${Math.round(value)}`, debugMode);
}

/** Formats a low physiological/psychological need without exposing raw percentage outside Debug Mode. */
export function formatDiegeticLowNeed(needKey: string, currentPct: number, debugMode: boolean): string {
  const severity = currentPct <= NEED_CRITICAL_THRESHOLD ? 'Critical' : 'Low';
  return appendDebugSuffix(`${severity} ${titleCaseToken(needKey)}`, `${Math.round(currentPct)}%`, debugMode);
}

/** Formats an active resident labor job diegetically, hiding raw tile coordinates unless Debug Mode is enabled. */
export function formatDiegeticTask(jobKind: string, x: number, y: number, debugMode: boolean): string {
  const base = titleCaseToken(jobKind);
  return debugMode ? `${base} (${x},${y})` : base;
}

/** Formats a resident or companion's loyalty axis diegetically using canonical Command Authority thresholds. */
export function formatDiegeticLoyalty(loyalty: number, debugMode: boolean): string {
  let label = 'Neutral';
  if (loyalty <= BROKEN_LOYALTY_THRESHOLD) label = 'Disloyal';
  else if (loyalty <= STRAINED_LOYALTY_THRESHOLD) label = 'Strained';
  else if (loyalty >= SUPREME_DEVOTION_LOYALTY_THRESHOLD) label = 'Devoted';
  else if (loyalty >= HIGH_LOYALTY_TACTICAL_THRESHOLD) label = 'Loyal';
  return appendDebugSuffix(label, `${Math.round(loyalty)}`, debugMode);
}

/** Formats an actor's bed quality multiplier diegetically, revealing `xN.NN` only in Debug Mode. */
export function formatDiegeticBedQuality(bedMult: number, debugMode: boolean): string {
  const label =
    bedMult >= BED_QUALITY_EXCELLENT
      ? 'Restful Quarters'
      : bedMult >= BED_QUALITY_GOOD
        ? 'Comfortable Bed'
        : bedMult < BED_QUALITY_POOR
          ? 'Harsh Bedding'
          : 'Modest Rest';
  return appendDebugSuffix(label, `x${bedMult.toFixed(2)}`, debugMode);
}

/** Formats a nemesis or notable figure's prominence score (PIS) diegetically. */
export function formatDiegeticProminence(pis: number, debugMode: boolean): string {
  return appendDebugSuffix(pickHighBand(pis, PROMINENCE_BANDS, 'Obscure'), `PIS ${Math.round(pis)}`, debugMode);
}

/** Formats a faction standing value into a semantic tier label and badge tone. */
export function formatDiegeticFactionStanding(
  standing: number,
  friendlyThreshold: number,
  hostileThreshold: number,
  debugMode: boolean
): DiegeticStandingDisplay {
  const [label, tone]: readonly [string, DiegeticBadgeTone] =
    standing >= friendlyThreshold
      ? ['Friendly', 'success']
      : standing <= hostileThreshold
        ? ['Hostile', 'danger']
        : standing < 0
          ? ['Unfriendly', 'warning']
          : standing > 0
            ? ['Amicable', 'info']
            : ['Neutral', 'neutral'];
  return { label: appendDebugSuffix(label, `${Math.round(standing)}`, debugMode), tone };
}

/** Formats non-canceling Fame score into a diegetic renown title. */
export function formatDiegeticFameTier(fame: number, debugMode: boolean): string {
  return appendDebugSuffix(pickHighBand(fame, FAME_BANDS, 'Obscure'), `${Math.round(fame)}`, debugMode);
}

/** Formats non-canceling Infamy score into a diegetic notoriety title. */
export function formatDiegeticInfamyTier(infamy: number, debugMode: boolean): string {
  return appendDebugSuffix(pickHighBand(infamy, INFAMY_BANDS, 'Clean'), `${Math.round(infamy)}`, debugMode);
}

/** Formats jurisdictional Wanted fine units into a diegetic bounty status. */
export function formatDiegeticWantedTier(wanted: number, debugMode: boolean): string {
  return appendDebugSuffix(pickHighBand(wanted, WANTED_BANDS, 'Unwanted'), `${Math.round(wanted)}`, debugMode);
}

/** Formats a worshipper's divine favor score using canonical religion thresholds. */
export function formatDiegeticDivineFavor(favor: number, debugMode: boolean): string {
  let label = 'Neutral';
  if (favor >= DEITY_FAVOR_CHOSEN_THRESHOLD) label = 'Chosen';
  else if (favor >= DEITY_FAVOR_FAVORED_THRESHOLD) label = 'Favored';
  else if (favor <= DEITY_FAVOR_ANATHEMA_THRESHOLD) label = 'Anathema';
  else if (favor <= DEITY_FAVOR_DISFAVORED_THRESHOLD) label = 'Disfavored';
  return appendDebugSuffix(label, `${Math.round(favor)}`, debugMode);
}

/** Formats a crop plot's growth, moisture, and strain diegetically. */
export function formatDiegeticCropStatus(
  growthProgress: number,
  moisture: number,
  strainQuality: number,
  isMature: boolean,
  debugMode: boolean
): string {
  const growth = isMature
    ? 'Mature'
    : growthProgress >= CROP_NEARLY_READY
      ? 'Nearly Ready'
      : growthProgress >= CROP_GROWING
        ? 'Growing'
        : 'Sprouting';
  const soil = moisture >= MOISTURE_SATURATED ? 'Damp' : moisture >= MOISTURE_ADEQUATE ? 'Tended' : 'Dry';
  const strain = strainQuality >= STRAIN_PRIZED ? 'Prized' : strainQuality >= STRAIN_HEALTHY ? 'Hardy' : 'Weak';
  const base = `${growth} · Soil: ${soil} · Strain: ${strain}`;
  return debugMode
    ? `${base} (Growth ${Math.round(growthProgress * 100)}% · Moisture ${Math.round(moisture * 100)}% · x${strainQuality.toFixed(2)})`
    : base;
}

/** Formats a pasture zone's forage level diegetically. */
export function formatDiegeticForageLevel(forageLevel: number, debugMode: boolean): string {
  const label = forageLevel >= FORAGE_ABUNDANT ? 'Lush' : forageLevel >= FORAGE_SUFFICIENT ? 'Fair' : 'Sparse';
  return appendDebugSuffix(label, `${Math.round(forageLevel)}%`, debugMode);
}
