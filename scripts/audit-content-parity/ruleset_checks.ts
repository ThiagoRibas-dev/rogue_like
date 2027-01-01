/**
 * @file D&D 3.5e ruleset content scanner covering all 21 subdirectories and 12 top-level
 * JSON files, reusing `validateDnD35eSystemContentIntegrity` and `resolveAfflictionBehaviorProfile`.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { resolveAfflictionBehaviorProfile } from '../../src/rulesets/dnd35e/afflictions/affliction_profile.ts';
import { DnD35AfflictionDefinitionSchema } from '../../src/rulesets/dnd35e/afflictions/affliction_schemas.ts';
import { validateDnD35eSystemContentIntegrity } from '../../src/rulesets/dnd35e/dnd35e_validator.ts';
import { DND35E_SYSTEM_CONTENT_FILES } from '../../src/rulesets/dnd35e/system_content_files.ts';
import { DnD35SystemContentSchema, type DnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { mergeSystemContentEntry } from '../../src/utils/content_bundle.ts';
import { resolveMilestoneForEntry, type MilestoneRoutingContext } from './milestone_router.ts';
import type { SrcConsumerIndex } from './src_consumer_index.ts';
import { buildFindingId, extractMechanicalProseSignals, scanEntryTagsAndRuleKeys } from './tag_and_prose_checks.ts';
import type { ParityClassification, ParityFinding, ParityMilestoneId, RegistrySummary } from './types.ts';

/** Result returned by scanning all D&D 3.5e ruleset registries on disk. */
export interface RulesetScanOutput {
  readonly rulesetFilesScanned: number;
  readonly rulesetDirCount: number;
  readonly rulesetTopLevelCount: number;
  readonly unitsEvaluated: number;
  readonly registrySummaries: ReadonlyArray<RegistrySummary>;
  readonly findings: ReadonlyArray<ParityFinding>;
  readonly knownConditionAndStatusIds: ReadonlySet<string>;
  readonly knownItemIds: ReadonlySet<string>;
  readonly knownEffectIds: ReadonlySet<string>;
  readonly baseStatusMap: Readonly<Record<string, unknown>>;
  readonly baseEffectsMap: Readonly<Record<string, unknown>>;
  readonly baseItemsMap: Readonly<Record<string, unknown>>;
}

interface MutableRegistryStats {
  fileCount: number;
  unitsScanned: number;
  counts: Record<ParityClassification, number>;
}

const VIRTUAL_CONDITION_TOKENS: ReadonlySet<string> = new Set<string>([
  'asleep',
  'blinded',
  'confused',
  'curse',
  'cursed',
  'dazed',
  'deafened',
  'diseased',
  'disease',
  'exhausted',
  'fatigued',
  'feebleminded',
  'frightened',
  'heal_restoration',
  'insanity',
  'lock:curse',
  'nauseated',
  'panicked',
  'paralyzed',
  'petrified',
  'poison',
  'poisoned',
  'shaken',
  'sickened',
  'sleeping',
  'stunned',
  'unconscious'
]);

function makeStats(fileCount: number): MutableRegistryStats {
  return {
    fileCount,
    unitsScanned: 0,
    counts: {
      wired: 0,
      'prose-only': 0,
      'tag-or-schema-mismatch': 0,
      'missing-reference': 0,
      'intentionally-narrative': 0
    }
  };
}

function nonEmptyArray(v: unknown): boolean {
  return Array.isArray(v) && v.length > 0;
}

function nonEmptyObject(v: unknown): boolean {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v as Record<string, unknown>).length > 0);
}

const VERIFIED_ITEM_TOOL_TAGS: ReadonlySet<string> = new Set<string>([
  'fire_starter',
  'pry_tool',
  'battering_ram',
  'repair_tool',
  'restraints',
  'rope',
  'thieves_tools',
  'reach_probe',
  'permanent_light',
  'marbles_hazard'
]);

function hasVerifiedItemToolTag(dirName: string, entry: Record<string, unknown>): boolean {
  return (
    dirName === 'items' &&
    Array.isArray(entry['tags']) &&
    (entry['tags'] as unknown[]).some((t) => typeof t === 'string' && VERIFIED_ITEM_TOOL_TAGS.has(t))
  );
}

function hasActivatedAbilityPayload(abilities: unknown): boolean {
  if (!Array.isArray(abilities) || abilities.length === 0) return false;
  return abilities.some((raw) => {
    if (!raw || typeof raw !== 'object') return false;
    const ab = raw as Record<string, unknown>;
    return (
      nonEmptyArray(ab['effectUnits']) ||
      nonEmptyArray(ab['modifiers']) ||
      nonEmptyArray(ab['ruleOverrides']) ||
      nonEmptyArray(ab['grantedTags']) ||
      nonEmptyArray(ab['grantedOverlayModifiers']) ||
      nonEmptyArray(ab['grantedOverlayTags']) ||
      typeof ab['spellId'] === 'string' ||
      typeof ab['spellLikeSpellId'] === 'string' ||
      typeof ab['powerId'] === 'string' ||
      typeof ab['verb'] === 'string' ||
      typeof ab['damageDice'] === 'string' ||
      nonEmptyObject(ab['variableDial']) ||
      nonEmptyObject(ab['poolAction']) ||
      nonEmptyObject(ab['effect'])
    );
  });
}

function hasPoolActionPayload(pool: unknown, actionBackedPoolIds?: ReadonlySet<string>): boolean {
  if (!pool || typeof pool !== 'object') return false;
  const p = pool as Record<string, unknown>;
  if (nonEmptyObject(p['poolAction']) || nonEmptyArray(p['grantedTags']) || nonEmptyArray(p['modifiers'])) {
    return true;
  }
  if (
    actionBackedPoolIds &&
    typeof p['poolId'] === 'string' &&
    actionBackedPoolIds.has(p['poolId']) &&
    ((typeof p['maxBase'] === 'number' && p['maxBase'] > 0) ||
      (typeof p['perClassLevel'] === 'number' && p['perClassLevel'] > 0))
  ) {
    return true;
  }
  return false;
}

function hasEffectBundleMechanics(bundle: unknown, actionBackedPoolIds?: ReadonlySet<string>): boolean {
  if (!bundle || typeof bundle !== 'object') return false;
  const b = bundle as Record<string, unknown>;
  return (
    nonEmptyArray(b['modifiers']) ||
    nonEmptyArray(b['ruleOverrides']) ||
    nonEmptyArray(b['grantedTags']) ||
    nonEmptyArray(b['grantedFeats']) ||
    nonEmptyArray(b['virtualFeatGrants']) ||
    nonEmptyArray(b['classSkillsAdded']) ||
    nonEmptyArray(b['immunities']) ||
    nonEmptyArray(b['vulnerabilities']) ||
    nonEmptyObject(b['energyResistances']) ||
    nonEmptyArray(b['spellListExpansions']) ||
    nonEmptyArray(b['skillActionCostOverrides']) ||
    nonEmptyArray(b['scalingPools']) ||
    nonEmptyArray(b['auraEffects']) ||
    nonEmptyObject(b['passiveAura']) ||
    nonEmptyObject(b['chargeProfile']) ||
    nonEmptyArray(b['weaponStrikeRiders']) ||
    nonEmptyObject(b['essentiaReceptacle']) ||
    nonEmptyObject(b['itemCreationProfile']) ||
    nonEmptyArray(b['tacticalDeckModifiers']) ||
    nonEmptyArray(b['tacticalOptions']) ||
    nonEmptyArray(b['grantedSocialActions']) ||
    nonEmptyArray(b['poolActionCostOverrides']) ||
    nonEmptyArray(b['skillSubstitutions']) ||
    nonEmptyArray(b['classLevelStackingOverrides']) ||
    nonEmptyArray(b['interactionWards']) ||
    nonEmptyArray(b['plaGrants']) ||
    nonEmptyArray(b['additionalManifestedWeaponForms']) ||
    nonEmptyObject(b['abilityDamageAbsorption']) ||
    (typeof b['spellResistance'] === 'number' && b['spellResistance'] > 0) ||
    (typeof b['essentiaPoolBonus'] === 'number' && b['essentiaPoolBonus'] !== 0) ||
    (typeof b['essentiaPoolBonusIfMeldshaper'] === 'number' && b['essentiaPoolBonusIfMeldshaper'] !== 0) ||
    hasActivatedAbilityPayload(b['activatedAbilities']) ||
    hasPoolActionPayload(b['resourcePool'], actionBackedPoolIds)
  );
}

function hasGeneralBackingMechanics(
  obj: Record<string, unknown>,
  actionBackedPoolIds?: ReadonlySet<string>
): boolean {
  const directKeys = [
    'modifiers',
    'conditionalModifiers',
    'ruleOverrides',
    'grantedTags',
    'grantedFeats',
    'virtualFeatGrants',
    'bonusFeatPool',
    'classSkillsAdded',
    'immunities',
    'vulnerabilities',
    'effectUnits',
    'spellEffectUnits',
    'traitBundles',
    'actions',
    'rankThresholdModifiers',
    'naturalWeapons',
    'grantedNaturalWeapons',
    'defaultTraits',
    'slaUnlocks',
    'slaUnlocksByTier',
    'slaUnlocksByHd',
    'plaUnlocksByHd',
    'grantedAbilities',
    'deedReactionRules',
    'customStatModifiers',
    'saveModifiers',
    'statModifiers',
    'spellListExpansions',
    'skillActionCostOverrides',
    'scalingPools',
    'metamagicProfile',
    'metamagicDescriptor',
    'metamagicRodDescriptor',
    'wishDescriptor',
    'effectLifecycle',
    'passiveAura',
    'damageRiders',
    'combatOption',
    'stanceProfile',
    'boostProfile',
    'counterProfile',
    'teleportAbility',
    'boundEffectsByChakra',
    'normalEffect',
    'reverseEffect',
    'ravageEffect',
    'skillCheckCombatBonus',
    'invariantProfile',
    'damageReduction',
    'spellResistanceFormula',
    'abilityAdjustments',
    'abilityScoreModifiers',
    'weaponProfile',
    'armorProfile',
    'equippable',
    'consumable',
    'coating',
    'magicalProperties',
    'onUseEffectId',
    'useEffect',
    'augmentation',
    'baseDamageDiceCount',
    'baseHealDiceCount',
    'appliesStatusId',
    'planarTransit',
    'flags',
    'conditionFlags',
    'movementSpeedMultiplier',
    'perTurnDamage',
    'damageDice',
    'healingDice',
    'healAmount',
    'statusId',
    'statusEffectId',
    'type',
    'energyResistances',
    'favorTierBoons',
    'prayerInterventions',
    'classList',
    'grantsBonusDomain',
    'companionUpgradeTags',
    'domainPowerTradeOption',
    'nextRoundSaveRetry',
    'bonusFeatSlotCategory',
    'grantsChoiceKind',
    'spontaneousConversionMode',
    'scalingPoolContribution',
    'companionGrant',
    'combatStyleFeatByChoice',
    'milestoneOfFeatureId',
    'creatureTypeOverride',
    'delayedDamageCapacityByLevel',
    'sneakAttackRiders',
    'effectiveClassLevelContribution',
    'bonusFeatAllowedCategories',
    'psionicFocusRider',
    'metaSlaDescriptor',
    'metaBreathProfile',
    'essentiaPoolBonus',
    'essentiaPoolBonusIfMeldshaper',
    'essentiaReceptacle',
    'tacticalDeckModifiers',
    'itemCreationProfile',
    'chargeProfile',
    'weaponStrikeRiders',
    'cohortEclReduction',
    'resourceSubstitutedMetamagic',
    'poolActionCostOverrides',
    'metapsionicDescriptor',
    'variableDialAdjustments',
    'performanceEligibilityOverrides',
    'performanceDurationModifiers',
    'grantsSoulmeldSelection',
    'grantsPsionicPowerSelection',
    'plaGrants',
    'additionalManifestedWeaponForms',
    'tacticalOptions',
    'grantedSocialActions',
    'skillSubstitutions',
    'classLevelStackingOverrides',
    'interactionWards',
    'abilityDamageAbsorption',
    'throwable',
    'zappable',
    'crossingRecipe',
    'conditionalPoolBonuses',
    'deployment',
    'spellStorageProfile',
    'matterShaping',
    'probeReachFt',
    'conditionalEnhancementBonusDelta',
    'conditionalExtraDamageDice',
    'grantsThrownRangeIncrementFt',
    'grantsFreeDraw',
    'callRangeFt',
    'grantsReturning',
    'spellResistance'
  ];
  for (const k of directKeys) {
    const val = obj[k];
    if (k === 'type') continue;
    if (nonEmptyArray(val) || nonEmptyObject(val)) return true;
    if (typeof val === 'number' && val !== 0) return true;
    if (typeof val === 'string' && val.length > 0 && k !== 'id' && k !== 'name' && k !== 'description') return true;
  }
  const strikeProfile = obj['strikeProfile'];
  if (strikeProfile !== null && typeof strikeProfile === 'object' && !Array.isArray(strikeProfile)) {
    const sp = strikeProfile as Record<string, unknown>;
    if (
      (typeof sp['extraDamageDice'] === 'string' && sp['extraDamageDice'].length > 0) ||
      (typeof sp['extraFlatDamage'] === 'number' && sp['extraFlatDamage'] !== 0) ||
      (typeof sp['damageMultiplier'] === 'number' && sp['damageMultiplier'] !== 1) ||
      (typeof sp['attackBonusAll'] === 'number' && sp['attackBonusAll'] !== 0) ||
      (typeof sp['attackPenaltyAll'] === 'number' && sp['attackPenaltyAll'] !== 0) ||
      (typeof sp['attackRoutineMode'] === 'string' && sp['attackRoutineMode'] !== 'single') ||
      (typeof sp['multiTargetMode'] === 'string' && sp['multiTargetMode'] !== 'single') ||
      (typeof sp['aoeDamageDice'] === 'string' && sp['aoeDamageDice'].length > 0) ||
      sp['bypassesAllDrAndHardness'] === true ||
      sp['touchAttackOnly'] === true ||
      sp['rangedTouchAttack'] === true ||
      sp['dealsNoHpDamage'] === true ||
      sp['targetManufacturedWeaponOnly'] === true ||
      sp['aoeUseMeleeAttackRollAsReflexDc'] === true ||
      sp['aoeIncludeFullWeaponDamage'] === true ||
      sp['targetFlatFooted'] === true ||
      (typeof sp['extraFullBabAttacks'] === 'number' && sp['extraFullBabAttacks'] > 0) ||
      sp['bendableGroundPath'] === true ||
      sp['enclosingTrailBurst'] === true ||
      (typeof sp['convertsAllWeaponDamageType'] === 'string' && sp['convertsAllWeaponDamageType'].length > 0) ||
      nonEmptyObject(sp['dualD20ChoiceBonus']) ||
      nonEmptyObject(sp['multiMoveThrow']) ||
      nonEmptyObject(sp['pathMoveStrike']) ||
      nonEmptyObject(sp['chargeProfile']) ||
      nonEmptyObject(sp['skillReplacesDamage']) ||
      nonEmptyObject(sp['woundedTargetBonusDice']) ||
      nonEmptyObject(sp['postHitAoe']) ||
      nonEmptyObject(sp['willHalfPenaltyBundle']) ||
      nonEmptyObject(sp['onHitTargetStatus']) ||
      nonEmptyObject(sp['onHitHeal']) ||
      nonEmptyArray(sp['weaponStrikeRiders']) ||
      nonEmptyArray(sp['reactiveTriggers']) ||
      nonEmptyObject(sp['preAttackSkillCheck']) ||
      nonEmptyObject(sp['dualWeaponStrike']) ||
      nonEmptyObject(sp['trampleMoveStrike']) ||
      nonEmptyArray(sp['conditionalTargetBonuses']) ||
      nonEmptyObject(sp['voluntaryConSacrifice']) ||
      nonEmptyObject(sp['onInitiateSelfStatusBundle']) ||
      sp['occupyLargerTargetSquare'] === true ||
      sp['allowStructuralTarget'] === true
    ) {
      return true;
    }
  }
  if (hasEffectBundleMechanics(obj['effectBundle'], actionBackedPoolIds)) return true;
  if (hasPoolActionPayload(obj['resourcePool'], actionBackedPoolIds)) return true;
  if (hasActivatedAbilityPayload(obj['activatedAbilities'])) return true;
  if (typeof obj['darkvisionFt'] === 'number' && obj['darkvisionFt'] > 0) return true;
  if (obj['lowLightVision'] === true || obj['hasPounce'] === true || obj['unencumberedSpeedInHeavyArmor'] === true) {
    return true;
  }
  return false;
}

function classifyUnitFromFindings(
  unitFindings: ReadonlyArray<ParityFinding>,
  fallback: ParityClassification
): ParityClassification {
  if (unitFindings.some((f) => f.classification === 'missing-reference')) return 'missing-reference';
  if (unitFindings.some((f) => f.classification === 'tag-or-schema-mismatch')) return 'tag-or-schema-mismatch';
  if (unitFindings.some((f) => f.classification === 'prose-only')) return 'prose-only';
  return fallback;
}

function routeValidatorPath(path: string, sys: DnD35SystemContent): {
  readonly registry: string;
  readonly entryId: string;
  readonly milestone: ParityMilestoneId;
} {
  const segs = path.split('.');
  const rawBucket = segs[1] ?? 'unknown';
  const entryId = segs[2] ?? 'unknown';
  const bucketToRegistry: Readonly<Record<string, string>> = {
    classes: 'classes',
    domains: 'domains',
    deities: 'deities',
    diseases: 'diseases',
    poisons: 'poisons',
    skills: 'skills',
    skillTricks: 'skill_tricks',
    soulmelds: 'soulmelds',
    feats: 'feats',
    maneuvers: 'maneuvers',
    psionicPowers: 'psionic_powers',
    mantles: 'mantles',
    vestiges: 'vestiges',
    shadowMysteries: 'shadow_mysteries',
    truenameUtterances: 'truename_utterances',
    spells: 'spells',
    templates: 'templates',
    races: 'races',
    creatureTypes: 'creature_types',
    subtypes: 'subtypes',
    items: 'items',
    itemEnhancements: 'item_enhancements.json',
    reincarnateTables: 'reincarnate_tables.json',
    stageTables: 'stage_tables.json',
    speciesCompatibility: 'species_compatibility.json'
  };
  const registry = bucketToRegistry[rawBucket] ?? rawBucket;
  const ctx: MilestoneRoutingContext =
    registry === 'classes' && sys.classes[entryId]
      ? { isPrestige: sys.classes[entryId]!.isPrestige }
      : registry === 'races' && sys.races[entryId]
        ? { creatureType: sys.races[entryId]!.creatureType }
        : registry === 'spells' && sys.spells[entryId]
          ? { school: sys.spells[entryId]!.school }
          : {};
  return { registry, entryId, milestone: resolveMilestoneForEntry(registry, entryId, ctx) };
}

/**
 * Scans all D&D 3.5e ruleset JSON files on disk (21 directories + 12 top-level files).
 *
 * @param projectRoot Absolute repository root path.
 * @param srcIndex Static `src/` tag/feature/ruleKey consumer index.
 * @returns Full ruleset scan metrics, findings, and reference sets for campaign drift analysis.
 */
export function scanDnD35eRuleset(projectRoot: string, srcIndex: SrcConsumerIndex): RulesetScanOutput {
  const rulesetRoot = join(projectRoot, 'public', 'data', 'rulesets', 'dnd35e');
  const rawSystemContent: Record<string, Record<string, unknown>> = {};
  for (const desc of DND35E_SYSTEM_CONTENT_FILES) {
    const fullPath = join(rulesetRoot, desc.filename);
    if (!existsSync(fullPath)) continue;
    const parsed = JSON.parse(readFileSync(fullPath, 'utf-8')) as Record<string, unknown>;
    mergeSystemContentEntry(rawSystemContent, desc.key, parsed);
  }

  const parsedSys = DnD35SystemContentSchema.safeParse(rawSystemContent);
  const sys: DnD35SystemContent | undefined = parsedSys.success ? parsedSys.data : undefined;

  const baseStatusMap = existsSync(join(rulesetRoot, 'status.json'))
    ? (JSON.parse(readFileSync(join(rulesetRoot, 'status.json'), 'utf-8')) as Record<string, unknown>)
    : {};
  const baseEffectsMap = existsSync(join(rulesetRoot, 'effects.json'))
    ? (JSON.parse(readFileSync(join(rulesetRoot, 'effects.json'), 'utf-8')) as Record<string, unknown>)
    : {};
  const rawBaseItems = rawSystemContent['items'];
  const baseItemsMap: Readonly<Record<string, unknown>> =
    rawBaseItems && typeof rawBaseItems === 'object' && !Array.isArray(rawBaseItems)
      ? (rawBaseItems as Record<string, unknown>)
      : {};

  const knownConditionAndStatusIds = new Set<string>([
    ...VIRTUAL_CONDITION_TOKENS,
    ...Object.keys(baseStatusMap),
    ...(sys ? Object.keys(sys.conditionEffects ?? {}) : [])
  ]);
  const knownItemIds = new Set<string>(sys ? Object.keys(sys.items ?? {}) : []);
  const knownEffectIds = new Set<string>(Object.keys(baseEffectsMap));

  const findings: ParityFinding[] = [];
  const statsByRegistry = new Map<string, MutableRegistryStats>();

  // 0. Fail-closed schema validation: never silently skip integrity checks on malformed system content
  if (!parsedSys.success) {
    const sortedIssues = [...parsedSys.error.issues].sort((a, b) => {
      const pA = a.path.join('.');
      const pB = b.path.join('.');
      return pA.localeCompare(pB) || a.message.localeCompare(b.message);
    });
    for (const issue of sortedIssues) {
      const pathStr = issue.path.length > 0 ? issue.path.join('.') : '<root>';
      const topBucket = typeof issue.path[0] === 'string' ? issue.path[0] : 'system_content';
      const entryId = typeof issue.path[1] === 'string' ? issue.path[1] : topBucket;
      findings.push({
        id: buildFindingId('M236', topBucket, entryId, `system_content_schema_invalid:${pathStr}`),
        milestone: 'M236',
        registry: topBucket,
        file: `rulesets/dnd35e/${topBucket}`,
        entryId,
        classification: 'tag-or-schema-mismatch',
        confidence: 'high',
        remediation: 'schema-or-tag-alignment',
        code: 'system_content_schema_invalid',
        message: `DnD35SystemContentSchema validation failed at "${pathStr}": ${issue.message}`,
        evidence: pathStr
      });
    }
  }

  // 1. Reuse canonical SPOC `validateDnD35eSystemContentIntegrity`
  if (sys) {
    for (const err of validateDnD35eSystemContentIntegrity(sys)) {
      const routed = routeValidatorPath(err.path, sys);
      findings.push({
        id: buildFindingId(routed.milestone, routed.registry, routed.entryId, `validator:${err.path}`),
        milestone: routed.milestone,
        registry: routed.registry,
        file: `rulesets/dnd35e/${routed.registry}/${routed.entryId}.json`,
        entryId: routed.entryId,
        classification: err.message.includes('unknown') || err.message.includes('missing')
          ? 'missing-reference'
          : 'tag-or-schema-mismatch',
        confidence: 'high',
        remediation: 'json-only',
        code: 'system_content_validator_error',
        message: err.message,
        evidence: err.path
      });
    }
  }

  // 2. Discover all subdirectories and top-level JSON files directly from disk
  const diskEntries = readdirSync(rulesetRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  const subdirs = diskEntries.filter((e) => e.isDirectory()).map((e) => e.name);
  const topFiles = diskEntries.filter((e) => e.isFile() && e.name.endsWith('.json')).map((e) => e.name);

  let rulesetFilesScanned = 0;
  let unitsEvaluated = 0;

  for (const dirName of subdirs) {
    const dirPath = join(rulesetRoot, dirName);
    const jsonFiles = readdirSync(dirPath).filter((f) => f.endsWith('.json')).sort();
    const stats = makeStats(jsonFiles.length);
    statsByRegistry.set(dirName, stats);
    rulesetFilesScanned += jsonFiles.length;

    for (const filename of jsonFiles) {
      const stem = filename.replace(/\.json$/, '');
      const relFile = `rulesets/dnd35e/${dirName}/${filename}`;
      const raw = JSON.parse(readFileSync(join(dirPath, filename), 'utf-8')) as Record<string, unknown>;
      const inner = (raw[stem] ?? Object.values(raw)[0]) as Record<string, unknown>;
      const routingCtx: MilestoneRoutingContext = {
        ...(typeof inner['isPrestige'] === 'boolean' ? { isPrestige: inner['isPrestige'] } : {}),
        ...(typeof inner['creatureType'] === 'string' ? { creatureType: inner['creatureType'] } : {}),
        ...(typeof inner['school'] === 'string' ? { school: inner['school'] } : {})
      };
      const milestone = resolveMilestoneForEntry(dirName, stem, routingCtx);

      // Special granular handling: classes evaluate each `featureDetails` entry as its own unit
      if (dirName === 'classes') {
        const classFindings: ParityFinding[] = [];
        scanEntryTagsAndRuleKeys(
          inner,
          stem,
          { milestone, registry: dirName, file: relFile, entryId: stem, srcIndex },
          classFindings
        );
        findings.push(...classFindings);

        const featureDetails = (inner['featureDetails'] ?? {}) as Record<string, Record<string, unknown>>;
        const featureKeys = Object.keys(featureDetails).sort();
        if (featureKeys.length === 0) {
          unitsEvaluated++;
          stats.unitsScanned++;
          stats.counts[classifyUnitFromFindings(classFindings, 'wired')]++;
          continue;
        }

        const classActionBackedPoolIds = new Set<string>();
        for (const fKey of featureKeys) {
          const detail = featureDetails[fKey]!;
          const rp = detail['resourcePool'];
          if (rp && typeof rp === 'object' && hasPoolActionPayload(rp)) {
            const poolId = (rp as Record<string, unknown>)['poolId'];
            if (typeof poolId === 'string' && poolId.length > 0) {
              classActionBackedPoolIds.add(poolId);
            }
          }
          const smiteProfile = detail['smiteProfile'];
          if (smiteProfile && typeof smiteProfile === 'object') {
            const smitePoolId = (smiteProfile as Record<string, unknown>)['poolId'];
            if (typeof smitePoolId === 'string' && smitePoolId.length > 0) {
              classActionBackedPoolIds.add(smitePoolId);
            }
          }
          const abilities = detail['activatedAbilities'];
          if (Array.isArray(abilities)) {
            for (const rawAb of abilities) {
              if (!rawAb || typeof rawAb !== 'object') continue;
              const ab = rawAb as Record<string, unknown>;
              const limitPoolId = ab['usageLimitPoolId'];
              if (
                typeof limitPoolId === 'string' &&
                limitPoolId.length > 0 &&
                (hasActivatedAbilityPayload([ab]) || typeof ab['doctrineToggleKey'] === 'string')
              ) {
                classActionBackedPoolIds.add(limitPoolId);
              }
            }
          }
        }

        const progressionRows = Array.isArray(inner['progression'])
          ? (inner['progression'] as ReadonlyArray<Record<string, unknown>>)
          : [];
        const casterAdvancementFeatureIds = new Set<string>();
        for (const pRow of progressionRows) {
          const hasSubsystemAdvancement =
            typeof pRow['advancesSpellcasting'] === 'string' ||
            (Array.isArray(pRow['advancesSubsystems']) && pRow['advancesSubsystems'].length > 0);
          if (!hasSubsystemAdvancement) continue;
          const rowFeatures = Array.isArray(pRow['features']) ? pRow['features'] : [];
          for (const rf of rowFeatures) {
            if (typeof rf === 'string') casterAdvancementFeatureIds.add(rf);
          }
        }

        for (const fKey of featureKeys) {
          const detail = featureDetails[fKey]!;
          const unitFindings: ParityFinding[] = [];
          const isBackedCasterAdvancement =
            detail['category'] === 'caster_advancement' && casterAdvancementFeatureIds.has(fKey);
          const backing =
            isBackedCasterAdvancement || hasGeneralBackingMechanics(detail, classActionBackedPoolIds);
          const desc = typeof detail['description'] === 'string' ? detail['description'] : undefined;
          const proseSignals = extractMechanicalProseSignals(desc);

          // Collect tag findings scoped to this featureDetail
          const featureTagFindings = classFindings.filter((f) => f.evidence?.includes(`.featureDetails.${fKey}.`));

          if (!backing) {
            if (proseSignals.length === 0) {
              unitsEvaluated++;
              stats.unitsScanned++;
              stats.counts[classifyUnitFromFindings(featureTagFindings, 'intentionally-narrative')]++;
              continue;
            }
            const idWired =
              srcIndex.consumedFeatureIds.has(fKey) ||
              srcIndex.consumedStringLiterals.has(fKey) ||
              srcIndex.consumedColonTags.has(`feature:${fKey}`);
            unitFindings.push({
              id: buildFindingId(milestone, dirName, stem, idWired ? 'feature_id_wired_no_json' : 'prose_only_feature', fKey),
              milestone,
              registry: dirName,
              file: relFile,
              entryId: stem,
              subKey: fKey,
              classification: 'prose-only',
              confidence: idWired ? 'likely-id-wired-in-ts' : 'high',
              remediation: idWired ? 'manual-review' : 'json-only',
              code: idWired ? 'feature_id_wired_no_json' : 'prose_only_feature',
              message: idWired
                ? `Class feature "${stem}.${fKey}" has no JSON modifiers/tags/pools, though "${fKey}" is referenced in src/ (verify live projection).`
                : `Class feature "${stem}.${fKey}" describes mechanics (${proseSignals.slice(0, 4).join(', ')}) with no backing modifiers, ruleOverrides, tags, or poolAction.`,
              ...(desc !== undefined ? { evidence: desc.slice(0, 140) } : {})
            });
          }

          findings.push(...unitFindings);
          unitsEvaluated++;
          stats.unitsScanned++;
          stats.counts[classifyUnitFromFindings([...featureTagFindings, ...unitFindings], 'wired')]++;
        }
        continue;
      }

      // Standard single-entry registries
      const unitFindings: ParityFinding[] = [];
      scanEntryTagsAndRuleKeys(
        inner,
        stem,
        { milestone, registry: dirName, file: relFile, entryId: stem, srcIndex },
        unitFindings
      );

      // Registry-specific checks
      if (dirName === 'diseases' || dirName === 'poisons') {
        const affRes = DnD35AfflictionDefinitionSchema.safeParse(inner);
        if (!affRes.success) {
          unitFindings.push({
            id: buildFindingId(milestone, dirName, stem, 'affliction_schema_invalid'),
            milestone,
            registry: dirName,
            file: relFile,
            entryId: stem,
            classification: 'tag-or-schema-mismatch',
            confidence: 'high',
            remediation: 'schema-or-tag-alignment',
            code: 'affliction_schema_invalid',
            message: `Affliction "${stem}" failed DnD35AfflictionDefinitionSchema validation.`
          });
        } else {
          // Rule 21 SPOC: validate through single-point behavior profile + payload presence
          const profile = resolveAfflictionBehaviorProfile(affRes.data);
          const hasPayload =
            affRes.data.initialEffects !== undefined ||
            affRes.data.periodicEffects !== undefined ||
            affRes.data.reactiveSpellTrigger !== undefined;
          if (!hasPayload || profile.effectTags.length === 0) {
            unitFindings.push({
              id: buildFindingId(milestone, dirName, stem, 'affliction_missing_payload'),
              milestone,
              registry: dirName,
              file: relFile,
              entryId: stem,
              classification: 'prose-only',
              confidence: 'high',
              remediation: 'json-only',
              code: 'affliction_missing_payload',
              message: `Affliction "${stem}" lacks initialEffects/periodicEffects/reactiveSpellTrigger payload.`
            });
          }
        }
      } else if (dirName === 'domains') {
        const gpDesc = typeof inner['grantedPowerDescription'] === 'string' ? inner['grantedPowerDescription'] : undefined;
        const bundle = inner['grantedPowerBundle'] as Record<string, unknown> | undefined;
        const bundleTags = Array.isArray(bundle?.['grantedTags'])
          ? (bundle['grantedTags'] as unknown[]).filter((t): t is string => typeof t === 'string' && !t.startsWith('domain:'))
          : [];
        const hasDomainPowerMechanics =
          bundleTags.length > 0 ||
          nonEmptyArray(bundle?.['modifiers']) ||
          nonEmptyArray(bundle?.['ruleOverrides']) ||
          nonEmptyArray(bundle?.['grantedFeats']) ||
          nonEmptyArray(bundle?.['virtualFeatGrants']) ||
          nonEmptyArray(bundle?.['classSkillsAdded']) ||
          nonEmptyArray(bundle?.['immunities']) ||
          hasActivatedAbilityPayload(bundle?.['activatedAbilities']) ||
          hasPoolActionPayload(bundle?.['resourcePool']) ||
          nonEmptyArray(inner['modifiers']) ||
          nonEmptyArray(inner['featGrants']) ||
          nonEmptyArray(inner['classSkillsAdded']) ||
          hasPoolActionPayload(inner['resourcePool']);
        const signals = extractMechanicalProseSignals(gpDesc);
        if (!hasDomainPowerMechanics && signals.length > 0) {
          unitFindings.push({
            id: buildFindingId(milestone, dirName, stem, 'prose_only_domain_power'),
            milestone,
            registry: dirName,
            file: relFile,
            entryId: stem,
            subKey: 'grantedPowerBundle',
            classification: 'prose-only',
            confidence: 'high',
            remediation: 'json-only',
            code: 'prose_only_domain_power',
            message: `Domain "${stem}" granted power describes mechanics (${signals.slice(0, 4).join(', ')}) but grantedPowerBundle has no modifiers, ruleOverrides, or executable ability payload.`,
            ...(gpDesc !== undefined ? { evidence: gpDesc.slice(0, 140) } : {})
          });
        }
      } else if (dirName === 'deities' && sys) {
        const domains = Array.isArray(inner['domains']) ? (inner['domains'] as unknown[]) : [];
        for (const d of domains) {
          if (typeof d === 'string' && !sys.domains[d]) {
            unitFindings.push({
              id: buildFindingId(milestone, dirName, stem, `missing_domain_ref:${d}`),
              milestone,
              registry: dirName,
              file: relFile,
              entryId: stem,
              classification: 'missing-reference',
              confidence: 'high',
              remediation: 'json-only',
              code: 'missing_domain_ref',
              message: `Deity "${stem}" references unknown domain "${d}".`
            });
          }
        }
        const favWep = inner['favoredWeaponId'];
        if (typeof favWep === 'string' && favWep.length > 0 && !sys.items[favWep]) {
          unitFindings.push({
            id: buildFindingId(milestone, dirName, stem, `missing_favored_weapon:${favWep}`),
            milestone,
            registry: dirName,
            file: relFile,
            entryId: stem,
            classification: 'missing-reference',
            confidence: 'high',
            remediation: 'json-only',
            code: 'missing_favored_weapon',
            message: `Deity "${stem}" references unknown favoredWeaponId "${favWep}".`
          });
        }
      } else if (dirName === 'spells') {
        const units = Array.isArray(inner['effectUnits']) ? (inner['effectUnits'] as Array<Record<string, unknown>>) : [];
        if (units.length === 0 && !hasGeneralBackingMechanics(inner)) {
          const desc = typeof inner['description'] === 'string' ? inner['description'] : undefined;
          const signals = extractMechanicalProseSignals(desc);
          if (signals.length > 0) {
            unitFindings.push({
              id: buildFindingId(milestone, dirName, stem, 'prose_only_spell'),
              milestone,
              registry: dirName,
              file: relFile,
              entryId: stem,
              classification: 'prose-only',
              confidence: 'high',
              remediation: 'engine-primitive-gap',
              code: 'prose_only_spell',
              message: `Spell "${stem}" has empty effectUnits despite mechanical prose (${signals.slice(0, 4).join(', ')}).`,
              ...(desc !== undefined ? { evidence: desc.slice(0, 140) } : {})
            });
          }
        }
        for (const u of units) {
          const cures = Array.isArray(u['curesConditions']) ? (u['curesConditions'] as unknown[]) : [];
          for (const c of cures) {
            if (typeof c === 'string' && !knownConditionAndStatusIds.has(c)) {
              unitFindings.push({
                id: buildFindingId(milestone, dirName, stem, `unknown_cured_condition:${c}`),
                milestone,
                registry: dirName,
                file: relFile,
                entryId: stem,
                classification: 'missing-reference',
                confidence: 'high',
                remediation: 'json-only',
                code: 'unknown_cured_condition',
                message: `Spell "${stem}" curesConditions references unknown condition/status "${c}".`
              });
            }
          }
        }
      } else if (dirName === 'races') {
        // Flag unconditional blanket +2/+2/+2 save bonuses on humanoids alongside conditional save modifiers
        const sb = inner['saveBonuses'] as { fort?: unknown; ref?: unknown; will?: unknown } | undefined;
        const condMods = Array.isArray(inner['conditionalModifiers']) ? inner['conditionalModifiers'] : [];
        if (
          inner['creatureType'] === 'humanoid' &&
          sb &&
          typeof sb.fort === 'number' &&
          sb.fort >= 2 &&
          typeof sb.ref === 'number' &&
          sb.ref >= 2 &&
          typeof sb.will === 'number' &&
          sb.will >= 2 &&
          condMods.length > 0
        ) {
          unitFindings.push({
            id: buildFindingId(milestone, dirName, stem, 'broad_unconditional_race_save_bonus'),
            milestone,
            registry: dirName,
            file: relFile,
            entryId: stem,
            subKey: 'saveBonuses',
            classification: 'tag-or-schema-mismatch',
            confidence: 'medium',
            remediation: 'manual-review',
            code: 'broad_unconditional_race_save_bonus',
            message: `Humanoid race "${stem}" grants unconditional saveBonuses (+${sb.fort}/+${sb.ref}/+${sb.will}) while also defining conditionalModifiers — verify SRD scoping (e.g., vs. spells/SLAs/poison only).`
          });
        }
      } else {
        // Generic prose-only check for feats, items, conditions, skill_tricks, maneuvers, psionics, soulmelds, shadow_mysteries, truename_utterances, vestiges, skills, subtypes, templates, creature_types
        const desc = typeof inner['description'] === 'string' ? inner['description'] : undefined;
        const backing = hasGeneralBackingMechanics(inner) || hasVerifiedItemToolTag(dirName, inner);
        if (!backing) {
          const signals = extractMechanicalProseSignals(desc);
          if (signals.length > 0) {
            const idWired =
              srcIndex.consumedFeatureIds.has(stem) ||
              srcIndex.consumedStringLiterals.has(stem) ||
              srcIndex.consumedColonTags.has(`feat:${stem}`);
            unitFindings.push({
              id: buildFindingId(milestone, dirName, stem, idWired ? 'entry_id_wired_no_json' : 'prose_only_entry'),
              milestone,
              registry: dirName,
              file: relFile,
              entryId: stem,
              classification: 'prose-only',
              confidence: idWired ? 'likely-id-wired-in-ts' : 'high',
              remediation: idWired ? 'manual-review' : 'json-only',
              code: idWired ? 'entry_id_wired_no_json' : 'prose_only_entry',
              message: idWired
                ? `Entry "${dirName}/${stem}" has no JSON mechanical fields, though "${stem}" appears in src/ (verify wiring).`
                : `Entry "${dirName}/${stem}" describes mechanics (${signals.slice(0, 4).join(', ')}) with no backing modifiers, ruleOverrides, tags, or profiles.`,
              ...(desc !== undefined ? { evidence: desc.slice(0, 140) } : {})
            });
          }
        }
      }

      const fallbackClass: ParityClassification =
        dirName === 'races' || dirName === 'creature_types' || dirName === 'subtypes' || dirName === 'templates' || dirName === 'deities' || dirName === 'diseases' || dirName === 'poisons'
          ? 'wired'
          : hasGeneralBackingMechanics(inner) || hasVerifiedItemToolTag(dirName, inner)
            ? 'wired'
            : extractMechanicalProseSignals(typeof inner['description'] === 'string' ? inner['description'] : undefined).length === 0
              ? 'intentionally-narrative'
              : 'wired';

      findings.push(...unitFindings);
      unitsEvaluated++;
      stats.unitsScanned++;
      stats.counts[classifyUnitFromFindings(unitFindings, fallbackClass)]++;
    }
  }

  // 3. Scan all 12 top-level ruleset JSON files
  for (const filename of topFiles) {
    const fullPath = join(rulesetRoot, filename);
    const relFile = `rulesets/dnd35e/${filename}`;
    const raw = JSON.parse(readFileSync(fullPath, 'utf-8')) as unknown;
    const stats = makeStats(1);
    statsByRegistry.set(filename, stats);
    rulesetFilesScanned += 1;

    const milestone = resolveMilestoneForEntry(filename, filename);
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const entries = Object.entries(raw as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
      for (const [entryKey, entryVal] of entries) {
        const unitFindings: ParityFinding[] = [];
        scanEntryTagsAndRuleKeys(
          entryVal,
          entryKey,
          { milestone, registry: filename, file: relFile, entryId: entryKey, srcIndex },
          unitFindings
        );
        if (entryVal && typeof entryVal === 'object' && !Array.isArray(entryVal)) {
          const obj = entryVal as Record<string, unknown>;
          if (filename === 'status.json') {
            const resisted = Array.isArray(obj['resistedByStatusIds']) ? (obj['resistedByStatusIds'] as unknown[]) : [];
            for (const rId of resisted) {
              if (typeof rId === 'string' && !knownConditionAndStatusIds.has(rId)) {
                unitFindings.push({
                  id: buildFindingId(milestone, filename, entryKey, `missing_status_ref:${rId}`),
                  milestone,
                  registry: filename,
                  file: relFile,
                  entryId: entryKey,
                  classification: 'missing-reference',
                  confidence: 'high',
                  remediation: 'json-only',
                  code: 'missing_status_ref',
                  message: `Status "${entryKey}" resistedByStatusIds references unknown status "${rId}".`
                });
              }
            }
            const desc = typeof obj['description'] === 'string' ? obj['description'] : undefined;
            const signals = extractMechanicalProseSignals(desc);
            if (!hasGeneralBackingMechanics(obj) && signals.length > 0) {
              unitFindings.push({
                id: buildFindingId(milestone, filename, entryKey, 'prose_only_status'),
                milestone,
                registry: filename,
                file: relFile,
                entryId: entryKey,
                classification: 'prose-only',
                confidence: 'high',
                remediation: 'json-only',
                code: 'prose_only_status',
                message: `Status "${entryKey}" describes mechanics (${signals.slice(0, 4).join(', ')}) with no statModifiers/saveModifiers/customStatModifiers/flags/perTurnDamage.`,
                ...(desc !== undefined ? { evidence: desc.slice(0, 140) } : {})
              });
            }
          } else if (filename === 'effects.json') {
            const sId = obj['statusId'];
            if (typeof sId === 'string' && !knownConditionAndStatusIds.has(sId)) {
              unitFindings.push({
                id: buildFindingId(milestone, filename, entryKey, `missing_effect_status_ref:${sId}`),
                milestone,
                registry: filename,
                file: relFile,
                entryId: entryKey,
                classification: 'missing-reference',
                confidence: 'high',
                remediation: 'json-only',
                code: 'missing_effect_status_ref',
                message: `Effect "${entryKey}" references unknown statusId "${sId}".`
              });
            }
          } else if (filename === 'familiars.json' && sys) {
            const rId = obj['raceId'];
            if (typeof rId === 'string' && !sys.races[rId]) {
              unitFindings.push({
                id: buildFindingId(milestone, filename, entryKey, `missing_familiar_race:${rId}`),
                milestone,
                registry: filename,
                file: relFile,
                entryId: entryKey,
                classification: 'missing-reference',
                confidence: 'high',
                remediation: 'json-only',
                code: 'missing_familiar_race',
                message: `Familiar "${entryKey}" references unknown raceId "${rId}".`
              });
            }
          } else if (filename === 'item_enhancements.json') {
            const desc = typeof obj['description'] === 'string' ? obj['description'] : undefined;
            const signals = extractMechanicalProseSignals(desc);
            const hasEnhMechanics =
              hasGeneralBackingMechanics(obj) ||
              typeof obj['enhancementBonusEquivalent'] === 'number' ||
              typeof obj['bonusDamageDice'] === 'string' ||
              nonEmptyArray(obj['damageRiders']) ||
              nonEmptyArray(obj['damageBonusDice']);
            if (!hasEnhMechanics && signals.length > 0) {
              unitFindings.push({
                id: buildFindingId(milestone, filename, entryKey, 'prose_only_item_enhancement'),
                milestone,
                registry: filename,
                file: relFile,
                entryId: entryKey,
                classification: 'prose-only',
                confidence: 'high',
                remediation: 'json-only',
                code: 'prose_only_item_enhancement',
                message: `Item enhancement "${entryKey}" describes mechanics (${signals.slice(0, 4).join(', ')}) without structured backing.`,
                ...(desc !== undefined ? { evidence: desc.slice(0, 140) } : {})
              });
            }
          }
        }
        findings.push(...unitFindings);
        unitsEvaluated++;
        stats.unitsScanned++;
        stats.counts[classifyUnitFromFindings(unitFindings, 'wired')]++;
      }
    } else {
      unitsEvaluated++;
      stats.unitsScanned++;
      stats.counts.wired++;
    }
  }

  const registrySummaries: RegistrySummary[] = Array.from(statsByRegistry.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([registry, s]) => ({
      registry,
      fileCount: s.fileCount,
      unitsScanned: s.unitsScanned,
      countsByClassification: s.counts
    }));

  // Ensure deterministic stat check on rulesetRoot itself (avoid unused statSync import)
  void statSync(rulesetRoot);

  return {
    rulesetFilesScanned,
    rulesetDirCount: subdirs.length,
    rulesetTopLevelCount: topFiles.length,
    unitsEvaluated,
    registrySummaries,
    findings,
    knownConditionAndStatusIds,
    knownItemIds,
    knownEffectIds,
    baseStatusMap,
    baseEffectsMap,
    baseItemsMap
  };
}
