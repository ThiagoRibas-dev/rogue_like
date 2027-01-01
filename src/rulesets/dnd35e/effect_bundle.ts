import type {
  DnD35ActivatedAbilityDescriptor,
  DnD35ClassDefinition,
  DnD35ClassFeatureDetail,
  DnD35DeclarativeModifier,
  DnD35EffectBundle,
  DnD35FeatDefinition,
  DnD35FeatGrantDescriptor,
  DnD35RuleOverrideEntry,
  DnD35SpecialAttackUnit,
  DnD35SystemContent
} from './types/dnd35e_system.types.ts';
import { appendSourcePath } from './modifiers.ts';
import type { DnD35EntityData, StatModifier, StatModifierCondition } from './types/dnd35e.types.ts';
import { resolveActiveProgressionTier } from './families/progression_tier_lookup.ts';
import { DISCIPLINE_KEY_SKILL_MAP } from './constants/martial_disciplines.constants.ts';
import type { DnD35WeaponStrikeRider } from './types/system/effect_system.types.ts';

const SAVE_MODIFIER_TARGETS: ReadonlySet<string> = new Set(['save_all', 'saves', 'fort', 'ref', 'will']);

/** Replaces all occurrences of `token` in a string array when present. */
export function substituteTokenInStrings(items: ReadonlyArray<string>, token: string, replacement: string): string[] {
  return items.map((item) => (item.includes(token) ? item.replaceAll(token, replacement) : item));
}

function substituteTargetToken(tags: ReadonlyArray<string>, targetId: string): string[] {
  return substituteTokenInStrings(tags, '{target}', targetId);
}

/** Replaces all occurrences of `token` across tag arrays inside a tag-matching condition object. */
export function substituteTokenInCondition<
  T extends {
    readonly selfTagsAll?: ReadonlyArray<string> | undefined;
    readonly selfTagsAny?: ReadonlyArray<string> | undefined;
    readonly selfTagsNone?: ReadonlyArray<string> | undefined;
    readonly targetTagsAll?: ReadonlyArray<string> | undefined;
    readonly targetTagsAny?: ReadonlyArray<string> | undefined;
    readonly targetTagsNone?: ReadonlyArray<string> | undefined;
    readonly effectTagsAll?: ReadonlyArray<string> | undefined;
    readonly effectTagsAny?: ReadonlyArray<string> | undefined;
    readonly effectTagsNone?: ReadonlyArray<string> | undefined;
  }
>(condition: T, token: string, replacement: string): T {
  const next: Record<string, unknown> = { ...condition };
  const keys = [
    'selfTagsAll',
    'selfTagsAny',
    'selfTagsNone',
    'targetTagsAll',
    'targetTagsAny',
    'targetTagsNone',
    'effectTagsAll',
    'effectTagsAny',
    'effectTagsNone'
  ] as const;
  let changed = false;
  for (const key of keys) {
    const arr = condition[key];
    if (arr && arr.some((t) => t.includes(token))) {
      next[key] = substituteTokenInStrings(arr, token, replacement);
      changed = true;
    }
  }
  return changed ? (next as T) : condition;
}

function substituteTargetInCondition<
  T extends {
    readonly selfTagsAll?: ReadonlyArray<string> | undefined;
    readonly selfTagsAny?: ReadonlyArray<string> | undefined;
    readonly selfTagsNone?: ReadonlyArray<string> | undefined;
    readonly targetTagsAll?: ReadonlyArray<string> | undefined;
    readonly targetTagsAny?: ReadonlyArray<string> | undefined;
    readonly targetTagsNone?: ReadonlyArray<string> | undefined;
    readonly effectTagsAll?: ReadonlyArray<string> | undefined;
    readonly effectTagsAny?: ReadonlyArray<string> | undefined;
    readonly effectTagsNone?: ReadonlyArray<string> | undefined;
  }
>(condition: T, targetId: string): T {
  return substituteTokenInCondition(condition, '{target}', targetId);
}

function substituteTargetInWeaponRider(rider: DnD35WeaponStrikeRider, targetId: string): DnD35WeaponStrikeRider {
  if (rider.kind === 'per_weapon_extra_attack') {
    if (!rider.requiredWeaponTagsAny.some((t) => t.includes('{target}'))) return rider;
    return {
      ...rider,
      requiredWeaponTagsAny: substituteTargetToken(rider.requiredWeaponTagsAny, targetId)
    };
  }
  if (rider.kind === 'knockback_on_hit') {
    const nextAtkCond = rider.attackerCondition
      ? substituteTargetInCondition(rider.attackerCondition, targetId)
      : undefined;
    return nextAtkCond !== undefined ? { ...rider, attackerCondition: nextAtkCond } : rider;
  }
  const nextWeaponCond = rider.weaponCondition
    ? substituteTargetInCondition(rider.weaponCondition, targetId)
    : undefined;
  if (rider.kind === 'crit_gated_save') {
    const nextEffectTags = rider.effectTags.some((t) => t.includes('{target}'))
      ? substituteTargetToken(rider.effectTags, targetId)
      : rider.effectTags;
    const nextTargetCond = rider.targetCondition
      ? substituteTargetInCondition(rider.targetCondition, targetId)
      : undefined;
    return {
      ...rider,
      effectTags: nextEffectTags,
      ...(nextWeaponCond !== undefined ? { weaponCondition: nextWeaponCond } : {}),
      ...(nextTargetCond !== undefined ? { targetCondition: nextTargetCond } : {})
    };
  }
  return nextWeaponCond !== undefined ? { ...rider, weaponCondition: nextWeaponCond } : rider;
}

/**
 * Resolves candidate choice options for a `parameterizedChoice` class feature, filtering out
 * any options already selected by features listed in `excludePriorChoicesFromFeatureIds`.
 */
export function resolveParameterizedClassFeatureOptions(
  detail: DnD35ClassFeatureDetail,
  classDef: DnD35ClassDefinition,
  priorChoiceValues?: Readonly<Record<string, string>>
): ReadonlyArray<string> {
  const spec = detail.parameterizedChoice;
  if (!spec) return [];
  const baseCandidates: ReadonlyArray<string> =
    spec.kind === 'martial_discipline'
      ? spec.options && spec.options.length > 0
        ? spec.options
        : (classDef.initiatorProfile?.disciplines ?? Object.keys(DISCIPLINE_KEY_SKILL_MAP))
      : (spec.options ?? []);
  const excluded = new Set<string>();
  for (const prevFeatId of spec.excludePriorChoicesFromFeatureIds ?? []) {
    const chosen = priorChoiceValues?.[prevFeatId];
    if (chosen) excluded.add(chosen);
  }
  return baseCandidates.filter((opt) => !excluded.has(opt));
}

/**
 * Resolves a class feature's parameterized token placeholders (e.g. `{choice}`) using the actor's
 * chosen value, or strips unbound token-containing entries if no choice is recorded yet.
 */
export function resolveClassFeatureParameterizedDetail(
  detail: DnD35ClassFeatureDetail,
  chosenValue: string | undefined
): DnD35ClassFeatureDetail {
  const spec = detail.parameterizedChoice;
  if (!spec) return detail;
  const token = spec.replaceToken || '{choice}';
  if (!chosenValue) {
    return {
      ...detail,
      modifiers: detail.modifiers.filter(
        (m) =>
          !m.id.includes(token) &&
          !m.target.includes(token) &&
          !(m.effectTags?.some((t) => t.includes(token)) ?? false) &&
          !(m.condition ? JSON.stringify(m.condition).includes(token) : false)
      ),
      ruleOverrides: detail.ruleOverrides.filter(
        (ro) =>
          !ro.id.includes(token) &&
          !(typeof ro.value === 'string' && ro.value.includes(token)) &&
          !(ro.condition ? JSON.stringify(ro.condition).includes(token) : false)
      ),
      grantedTags: detail.grantedTags.filter((t) => !t.includes(token)),
      grantedFeats: detail.grantedFeats.filter((f) => !f.includes(token)),
      virtualFeatGrants: detail.virtualFeatGrants.filter((g) => !g.featId.includes(token))
    };
  }
  return {
    ...detail,
    modifiers: detail.modifiers.map((mod) => ({
      ...mod,
      id: mod.id.includes(token) ? mod.id.replaceAll(token, chosenValue) : mod.id,
      target: mod.target.includes(token) ? mod.target.replaceAll(token, chosenValue) : mod.target,
      ...(mod.effectTags !== undefined
        ? { effectTags: substituteTokenInStrings(mod.effectTags, token, chosenValue) }
        : {}),
      ...(mod.condition !== undefined
        ? { condition: substituteTokenInCondition(mod.condition, token, chosenValue) }
        : {})
    })),
    ruleOverrides: detail.ruleOverrides.map((ro) => ({
      ...ro,
      id: ro.id.includes(token) ? ro.id.replaceAll(token, chosenValue) : ro.id,
      value:
        typeof ro.value === 'string' && ro.value.includes(token) ? ro.value.replaceAll(token, chosenValue) : ro.value,
      ...(ro.condition !== undefined ? { condition: substituteTokenInCondition(ro.condition, token, chosenValue) } : {})
    })),
    grantedTags: substituteTokenInStrings(detail.grantedTags, token, chosenValue),
    grantedFeats: substituteTokenInStrings(detail.grantedFeats, token, chosenValue),
    virtualFeatGrants: detail.virtualFeatGrants.map((g) =>
      g.featId.includes(token) ? { ...g, featId: g.featId.replaceAll(token, chosenValue) } : g
    )
  };
}

function mergeTags(a?: ReadonlyArray<string>, b?: ReadonlyArray<string>): string[] | undefined {
  if (!a && !b) return undefined;
  return Array.from(new Set([...(a ?? []), ...(b ?? [])]));
}

/** Result of evaluating a universal `DnD35EffectBundle`. */
export interface EvaluatedEffectBundleResult {
  readonly isActive: boolean;
  readonly statModifiers: ReadonlyArray<StatModifier>;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
  readonly grantedTags: ReadonlyArray<string>;
  readonly grantedFeats: ReadonlyArray<string>;
  readonly virtualFeatGrants: ReadonlyArray<DnD35FeatGrantDescriptor>;
  readonly classSkillsAdded: ReadonlyArray<string>;
  readonly immunities: ReadonlyArray<string>;
  readonly vulnerabilities: ReadonlyArray<string>;
  readonly energyResistances: Readonly<Record<string, number>>;
  readonly energyAbsorption: Readonly<Record<string, number>>;
  readonly activatedAbilities: ReadonlyArray<DnD35ActivatedAbilityDescriptor>;
}

/**
 * Checks whether an Effect Bundle's `activationCondition` passes against an actor's active semantic self-tags.
 *
 * @param activationCondition Optional tag condition on the bundle or class feature.
 * @param activeSelfTags Optional array of active semantic tags on the actor.
 * @returns True if the bundle is active.
 */
export function isActivationConditionMet(
  activationCondition:
    | {
        readonly selfTagsAll?: ReadonlyArray<string> | undefined;
        readonly selfTagsAny?: ReadonlyArray<string> | undefined;
        readonly selfTagsNone?: ReadonlyArray<string> | undefined;
      }
    | undefined,
  activeSelfTags?: ReadonlyArray<string>
): boolean {
  if (!activationCondition || !activeSelfTags) return true;
  if (activationCondition.selfTagsAll && activationCondition.selfTagsAll.length > 0) {
    for (const reqTag of activationCondition.selfTagsAll) {
      if (!activeSelfTags.includes(reqTag)) return false;
    }
  }
  if (activationCondition.selfTagsAny && activationCondition.selfTagsAny.length > 0) {
    if (!activationCondition.selfTagsAny.some((t) => activeSelfTags.includes(t))) return false;
  }
  if (activationCondition.selfTagsNone && activationCondition.selfTagsNone.length > 0) {
    if (activationCondition.selfTagsNone.some((t) => activeSelfTags.includes(t))) return false;
  }
  return true;
}

/**
 * Evaluates a universal `DnD35EffectBundle` (`DnD35EffectBundleSchema`), checking atomic bundle
 * suppression (`suppressedBundleIds`), evaluating `activationCondition`, and tagging all emitted
 * `StatModifier`s with hierarchical `sourcePath` provenance (`"<parentSourcePath>/bundle:<bundleId>/<modId>"`).
 *
 * @param bundle The Effect Bundle definition.
 * @param parentSourcePath Parent provenance path (e.g. `"class:cleric/domain:war"` or `"race:dwarf"`).
 * @param suppressedBundleIds Optional array of suppressed bundle IDs on the actor (e.g. traded domain power).
 * @param activeSelfTags Optional active semantic self-tags on the actor for `activationCondition` gating.
 * @returns `EvaluatedEffectBundleResult`.
 */
export function evaluateEffectBundle(
  bundle: DnD35EffectBundle,
  parentSourcePath: string,
  suppressedBundleIds: ReadonlyArray<string> = [],
  activeSelfTags?: ReadonlyArray<string>
): EvaluatedEffectBundleResult {
  if (
    suppressedBundleIds.includes(bundle.bundleId) ||
    !isActivationConditionMet(bundle.activationCondition, activeSelfTags)
  ) {
    return {
      isActive: false,
      statModifiers: [],
      ruleOverrides: [],
      grantedTags: [],
      grantedFeats: [],
      virtualFeatGrants: [],
      classSkillsAdded: [],
      immunities: [],
      vulnerabilities: [],
      energyResistances: {},
      energyAbsorption: {},
      activatedAbilities: []
    };
  }

  const bundlePath = appendSourcePath(parentSourcePath, `bundle:${bundle.bundleId}`);
  const origin =
    bundle.category === 'su' || bundle.category === 'domain_power' ? 'su' : bundle.category === 'sp' ? 'sp' : 'ex';

  const statModifiers: StatModifier[] = bundle.modifiers.map((mod) => {
    const actCond = bundle.activationCondition;
    const modCond = mod.condition;
    const mergedCondition: StatModifierCondition | undefined =
      actCond || modCond
        ? {
            ...(modCond ?? {}),
            ...(mergeTags(actCond?.selfTagsAll, modCond?.selfTagsAll)
              ? { selfTagsAll: mergeTags(actCond?.selfTagsAll, modCond?.selfTagsAll) }
              : {}),
            ...(mergeTags(actCond?.selfTagsAny, modCond?.selfTagsAny)
              ? { selfTagsAny: mergeTags(actCond?.selfTagsAny, modCond?.selfTagsAny) }
              : {}),
            ...(mergeTags(actCond?.selfTagsNone, modCond?.selfTagsNone)
              ? { selfTagsNone: mergeTags(actCond?.selfTagsNone, modCond?.selfTagsNone) }
              : {})
          }
        : undefined;

    return {
      targetStat: mod.target,
      value: mod.value,
      ...(mod.valueFormula !== undefined ? { valueFormula: mod.valueFormula } : {}),
      ...(mod.capByActorMetric !== undefined ? { capByActorMetric: mod.capByActorMetric } : {}),
      ...(mod.sameSourceStackKey !== undefined ? { sameSourceStackKey: mod.sameSourceStackKey } : {}),
      ...(mod.stackWithSameTypeGroup !== undefined ? { stackWithSameTypeGroup: mod.stackWithSameTypeGroup } : {}),
      ...(mod.targetPoolTag !== undefined ? { targetPoolTag: mod.targetPoolTag } : {}),
      bonusType: mod.type,
      sourceId: `${bundle.bundleId}:${mod.id}`,
      sourcePath: appendSourcePath(bundlePath, mod.id),
      origin,
      ...(mod.effectTags !== undefined ? { effectTags: mod.effectTags } : {}),
      ...(mergedCondition !== undefined ? { condition: mergedCondition } : {})
    };
  });

  return {
    isActive: true,
    statModifiers,
    ruleOverrides: bundle.ruleOverrides,
    grantedTags: bundle.grantedTags,
    grantedFeats: bundle.grantedFeats,
    virtualFeatGrants: bundle.virtualFeatGrants,
    classSkillsAdded: bundle.classSkillsAdded,
    immunities: bundle.immunities,
    vulnerabilities: bundle.vulnerabilities,
    energyResistances: bundle.energyResistances ?? {},
    energyAbsorption: bundle.energyAbsorption ?? {},
    activatedAbilities: bundle.activatedAbilities
  };
}

/**
 * Splits a potentially parameterized feat ID (e.g. `"weapon_focus:longsword"`)
 * into its canonical `baseFeatId` and optional `targetId`.
 *
 * @param rawFeatId The raw or parameterized feat ID string.
 * @returns Object with baseFeatId and optional targetId.
 */
export function parseParameterizedFeatId(rawFeatId: string): {
  readonly baseFeatId: string;
  readonly targetId?: string;
} {
  const colonIdx = rawFeatId.indexOf(':');
  if (colonIdx !== -1) {
    const baseFeatId = rawFeatId.slice(0, colonIdx);
    const targetId = rawFeatId.slice(colonIdx + 1);
    return targetId.length > 0 ? { baseFeatId, targetId } : { baseFeatId };
  }
  return { baseFeatId: rawFeatId };
}

/**
 * Normalizes any `DnD35FeatDefinition` into a universal `DnD35EffectBundle` (`category: 'feat'`).
 * When `targetId` is provided (e.g. for targeted feats like `weapon_focus`, `weapon_specialization`,
 * `improved_critical`, `skill_focus`, `spell_focus`, `ability_focus`), binds the target into the bundle's modifiers,
 * conditions (`effectTagsAll`), or granted tags.
 *
 * @param featDef The feat definition.
 * @param targetId Optional target identifier (weapon ID, skill ID, spell school, or special ability).
 * @returns Universal `DnD35EffectBundle`.
 */
function mergeById<T extends { readonly id: string }>(primary: ReadonlyArray<T>, secondary: ReadonlyArray<T>): T[] {
  if (secondary.length === 0) return [...primary];
  if (primary.length === 0) return [...secondary];
  const seen = new Set(primary.map((e) => e.id));
  const extras = secondary.filter((e) => !seen.has(e.id));
  return extras.length === 0 ? [...primary] : [...primary, ...extras];
}

export function resolveFeatEffectBundle(featDef: DnD35FeatDefinition, targetId?: string): DnD35EffectBundle {
  const baseBundle: DnD35EffectBundle = featDef.effectBundle
    ? {
        ...featDef.effectBundle,
        modifiers: mergeById(featDef.effectBundle.modifiers, featDef.modifiers ?? []),
        mountModifiers: mergeById(featDef.effectBundle.mountModifiers, featDef.mountModifiers ?? []),
        ruleOverrides: mergeById(featDef.effectBundle.ruleOverrides, featDef.ruleOverrides ?? []),
        activatedAbilities: [...featDef.effectBundle.activatedAbilities, ...(featDef.activatedAbilities ?? [])],
        specialAttacks: [...featDef.effectBundle.specialAttacks, ...(featDef.specialAttacks ?? [])],
        weaponStrikeRiders: [...featDef.effectBundle.weaponStrikeRiders, ...(featDef.weaponStrikeRiders ?? [])],
        sneakAttackRiders: [...featDef.effectBundle.sneakAttackRiders, ...(featDef.sneakAttackRiders ?? [])],
        tacticalOptions: [...featDef.effectBundle.tacticalOptions, ...(featDef.tacticalOptions ?? [])],
        spellListExpansions: [...featDef.effectBundle.spellListExpansions, ...(featDef.spellListExpansions ?? [])],
        skillActionCostOverrides: [
          ...featDef.effectBundle.skillActionCostOverrides,
          ...(featDef.skillActionCostOverrides ?? [])
        ],
        substanceDetectionProfiles: [
          ...featDef.effectBundle.substanceDetectionProfiles,
          ...(featDef.substanceDetectionProfiles ?? [])
        ],
        skillSubstitutions: [...featDef.effectBundle.skillSubstitutions, ...(featDef.skillSubstitutions ?? [])],
        classLevelStackingOverrides: [
          ...featDef.effectBundle.classLevelStackingOverrides,
          ...(featDef.classLevelStackingOverrides ?? [])
        ],
        ...(featDef.effectBundle.essentiaPoolBonus !== undefined || featDef.essentiaPoolBonus !== undefined
          ? {
              essentiaPoolBonus: (featDef.effectBundle.essentiaPoolBonus ?? 0) + (featDef.essentiaPoolBonus ?? 0)
            }
          : {}),
        ...(featDef.effectBundle.essentiaPoolBonusIfMeldshaper !== undefined ||
        featDef.essentiaPoolBonusIfMeldshaper !== undefined
          ? {
              essentiaPoolBonusIfMeldshaper:
                (featDef.effectBundle.essentiaPoolBonusIfMeldshaper ?? 0) + (featDef.essentiaPoolBonusIfMeldshaper ?? 0)
            }
          : {}),
        ...(featDef.effectBundle.essentiaReceptacle === undefined && featDef.essentiaReceptacle !== undefined
          ? { essentiaReceptacle: featDef.essentiaReceptacle }
          : {}),
        ...(featDef.effectBundle.manifestedWeaponProfile === undefined && featDef.manifestedWeaponProfile !== undefined
          ? { manifestedWeaponProfile: featDef.manifestedWeaponProfile }
          : {}),
        ...(featDef.effectBundle.itemCreationProfile === undefined && featDef.itemCreationProfile !== undefined
          ? { itemCreationProfile: featDef.itemCreationProfile }
          : {}),
        ...(featDef.effectBundle.ritualProfile === undefined && featDef.ritualProfile !== undefined
          ? { ritualProfile: featDef.ritualProfile }
          : {}),
        ...(featDef.effectBundle.stealArcanaDomains === undefined && featDef.stealArcanaDomains !== undefined
          ? { stealArcanaDomains: featDef.stealArcanaDomains }
          : {})
      }
    : {
        bundleId: featDef.id,
        name: featDef.name,
        category: 'feat',
        usageMode: 'passive',
        description: featDef.description,
        modifiers: featDef.modifiers ?? [],
        mountModifiers: featDef.mountModifiers ?? [],
        ruleOverrides: featDef.ruleOverrides ?? [],
        grantedTags: [],
        grantedFeats: [],
        virtualFeatGrants: [],
        classSkillsAdded: [],
        immunities: [],
        vulnerabilities: [],
        energyResistances: {},
        energyAbsorption: {},
        interactionWards: [],
        activatedAbilities: featDef.activatedAbilities ?? [],
        specialAttacks: featDef.specialAttacks ?? [],
        proximityAuras: [],
        weaponStrikeRiders: featDef.weaponStrikeRiders ?? [],
        incomingDamageRiders: [],
        incomingDamageMultipliers: [],
        grantedLanguages: [],
        poolActionCostOverrides: [],
        performanceEligibilityOverrides: [],
        performanceDurationModifiers: [],
        grantedSocialActions: [],
        sneakAttackRiders: featDef.sneakAttackRiders ?? [],
        tacticalOptions: featDef.tacticalOptions ?? [],
        spellListExpansions: featDef.spellListExpansions ?? [],
        skillActionCostOverrides: featDef.skillActionCostOverrides ?? [],
        substanceDetectionProfiles: featDef.substanceDetectionProfiles ?? [],
        skillSubstitutions: featDef.skillSubstitutions ?? [],
        classLevelStackingOverrides: featDef.classLevelStackingOverrides ?? [],
        reactiveTriggers: [],
        rollSubstitutions: [],
        plaGrants: [],
        additionalManifestedWeaponForms: [],
        ...(featDef.essentiaPoolBonus !== undefined ? { essentiaPoolBonus: featDef.essentiaPoolBonus } : {}),
        ...(featDef.essentiaPoolBonusIfMeldshaper !== undefined
          ? { essentiaPoolBonusIfMeldshaper: featDef.essentiaPoolBonusIfMeldshaper }
          : {}),
        ...(featDef.essentiaReceptacle !== undefined ? { essentiaReceptacle: featDef.essentiaReceptacle } : {}),
        ...(featDef.manifestedWeaponProfile !== undefined
          ? { manifestedWeaponProfile: featDef.manifestedWeaponProfile }
          : {}),
        ...(featDef.itemCreationProfile !== undefined ? { itemCreationProfile: featDef.itemCreationProfile } : {}),
        ...(featDef.ritualProfile !== undefined ? { ritualProfile: featDef.ritualProfile } : {}),
        ...(featDef.stealArcanaDomains !== undefined ? { stealArcanaDomains: featDef.stealArcanaDomains } : {})
      };

  if (!targetId) {
    const hasUnboundGrantedTags = baseBundle.grantedTags.some((t) => t.includes('{target}'));
    const hasUnboundRuleOverrides = baseBundle.ruleOverrides.some((ro) =>
      ro.condition ? JSON.stringify(ro.condition).includes('{target}') : false
    );
    if (hasUnboundGrantedTags || hasUnboundRuleOverrides) {
      return {
        ...baseBundle,
        ...(hasUnboundGrantedTags
          ? { grantedTags: baseBundle.grantedTags.filter((t) => !t.includes('{target}')) }
          : {}),
        ...(hasUnboundRuleOverrides
          ? {
              ruleOverrides: baseBundle.ruleOverrides.map((ro) => {
                if (!ro.condition || !JSON.stringify(ro.condition).includes('{target}')) return ro;
                const { condition: _dropped, ...rest } = ro;
                return rest;
              })
            }
          : {})
      };
    }
    return baseBundle;
  }

  const targetCategory = featDef.repeatable?.targetCategory;
  const isWeaponTargeted = targetCategory === 'weapon' || targetCategory === 'natural_weapon';
  const isSkillTargeted = targetCategory === 'skill';
  const isSchoolTargeted = targetCategory === 'school';
  const isAbilityTargeted = targetCategory === 'ability';
  const isClassTargeted = targetCategory === 'class';
  const isDisciplineTargeted = targetCategory === 'discipline';

  const transformedModifiers: DnD35DeclarativeModifier[] = baseBundle.modifiers.map((rawMod) => {
    const mod: DnD35DeclarativeModifier = rawMod.condition
      ? {
          ...rawMod,
          condition: substituteTargetInCondition(rawMod.condition, targetId)
        }
      : rawMod;

    if (isDisciplineTargeted && mod.target === 'discipline_key_skill') {
      const disciplineSkills: Readonly<Partial<Record<string, string>>> = DISCIPLINE_KEY_SKILL_MAP;
      const keySkill = disciplineSkills[targetId];
      if (keySkill) {
        return {
          ...mod,
          target: `skill:${keySkill}`
        };
      }
    }

    if (isClassTargeted) {
      if (mod.target === 'caster_level') {
        const existingTags = mod.condition?.effectTagsAll ?? [];
        const classTag = `casting_class:${targetId}`;
        const effectTagsAll = existingTags.includes(classTag) ? existingTags : [...existingTags, classTag];
        return {
          ...mod,
          condition: {
            ...(mod.condition ?? {}),
            effectTagsAll
          }
        };
      }
      if (mod.target === 'manifester_level') {
        return {
          ...mod,
          target: `manifester_level:${targetId}`
        };
      }
    } else if (isWeaponTargeted) {
      const isAttackMod = mod.target === 'attack' || mod.target === 'strike_attack';
      const isDamageMod = mod.target === 'damage' || mod.target === 'strike_damage';
      const isCritMod = mod.target === 'crit_threat_doubling';
      const isNaturalStepMod = mod.target === 'natural_damage_size_step';

      if (isAttackMod || isDamageMod || isCritMod || isNaturalStepMod) {
        const nextTarget = isAttackMod ? 'strike_attack' : isDamageMod ? 'strike_damage' : mod.target;
        const existingTags = mod.condition?.effectTagsAll ?? [];
        const weaponTag = `weapon:${targetId}`;
        const effectTagsAll = existingTags.includes(weaponTag) ? existingTags : [...existingTags, weaponTag];

        return {
          ...mod,
          target: nextTarget,
          condition: {
            ...(mod.condition ?? {}),
            effectTagsAll
          }
        };
      }
    } else if (isSkillTargeted) {
      if (mod.target === 'skill_all' || mod.target === 'skill') {
        return {
          ...mod,
          target: `skill:${targetId}`
        };
      }
    } else if (isSchoolTargeted) {
      if (mod.target === 'spell_save_dc' || mod.target === 'spell_dc') {
        const existingTags = mod.condition?.effectTagsAll ?? [];
        const schoolTag = `school:${targetId}`;
        const effectTagsAll = existingTags.includes(schoolTag) ? existingTags : [...existingTags, schoolTag];
        return {
          ...mod,
          target: 'spell_save_dc',
          condition: {
            ...(mod.condition ?? {}),
            effectTagsAll
          }
        };
      }
      if (SAVE_MODIFIER_TARGETS.has(mod.target)) {
        const existingTags = mod.condition?.effectTagsAll ?? [];
        const schoolTag = `school:${targetId}`;
        const effectTagsAll = existingTags.includes(schoolTag) ? existingTags : [...existingTags, schoolTag];
        return {
          ...mod,
          condition: {
            ...(mod.condition ?? {}),
            effectTagsAll
          }
        };
      }
    } else if (isAbilityTargeted) {
      if (mod.target === 'special_ability_save_dc' || mod.target === 'ability_save_dc') {
        const existingTags = mod.condition?.effectTagsAll ?? [];
        const abilityTag = `ability:${targetId}`;
        const effectTagsAll = existingTags.includes(abilityTag) ? existingTags : [...existingTags, abilityTag];
        return {
          ...mod,
          target: 'special_ability_save_dc',
          condition: {
            ...(mod.condition ?? {}),
            effectTagsAll
          }
        };
      }
    }
    return mod;
  });

  const nextGrantedTags = substituteTargetToken(baseBundle.grantedTags, targetId);
  if (isWeaponTargeted && baseBundle.category === 'proficiency') {
    nextGrantedTags.push(`proficiency:weapon:${targetId}`);
  }
  const nextWeaponStrikeRiders = baseBundle.weaponStrikeRiders.map((rider) =>
    substituteTargetInWeaponRider(rider, targetId)
  );
  const nextRuleOverrides = baseBundle.ruleOverrides.map((ro) =>
    ro.condition ? { ...ro, condition: substituteTargetInCondition(ro.condition, targetId) } : ro
  );

  return {
    ...baseBundle,
    bundleId: `${baseBundle.bundleId}:${targetId}`,
    modifiers: transformedModifiers,
    ruleOverrides: nextRuleOverrides,
    grantedTags: nextGrantedTags,
    weaponStrikeRiders: nextWeaponStrikeRiders
  };
}

/** Single active `DnD35EffectBundle` collected from an actor with its canonical slash-delimited provenance prefix. */
export interface CollectedActorEffectBundle {
  readonly bundle: DnD35EffectBundle;
  readonly sourcePathPrefix: string;
}

/**
 * Single-Point-of-Control collector for all unsuppressed `DnD35EffectBundle` entries active on an actor
 * across race trait bundles, unlocked RHD progression tiers, subtypes, templates, and feats.
 *
 * @param dndData Actor's `DnD35EntityData`.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Ordered, unsuppressed list of active effect bundles with provenance prefixes.
 */
export function collectActorEffectBundles(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined
): ReadonlyArray<CollectedActorEffectBundle> {
  if (!sysContent) return [];
  const suppressed = dndData.suppressedBundleIds ?? [];
  const out: CollectedActorEffectBundle[] = [];
  const push = (bundle: DnD35EffectBundle | undefined, sourcePathPrefix: string): void => {
    if (!bundle || suppressed.includes(bundle.bundleId)) return;
    out.push({ bundle, sourcePathPrefix });
  };

  if (dndData.raceId) {
    const raceDef = sysContent.races[dndData.raceId];
    if (raceDef) {
      for (const tb of raceDef.traitBundles ?? []) {
        push(tb, `race:${raceDef.id}/${tb.bundleId}`);
      }
      const tiers = raceDef.rhdProgression?.tiers ?? [];
      const curTier = resolveActiveProgressionTier(dndData, raceDef, sysContent.classes);
      if (curTier) {
        for (const t of tiers) {
          if (t.tierIndex > curTier.tierIndex) continue;
          for (const ub of t.unlockedBundles ?? []) {
            push(ub, `race:${raceDef.id}/${ub.bundleId}`);
          }
        }
      }
    }
  }

  for (const subId of dndData.subtypes ?? []) {
    if (suppressed.includes(subId)) continue;
    for (const tb of sysContent.subtypes?.[subId]?.traitBundles ?? []) {
      push(tb, `subtype:${subId}/${tb.bundleId}`);
    }
  }

  for (const tplId of dndData.appliedTemplateIds ?? []) {
    if (suppressed.includes(tplId)) continue;
    for (const sq of sysContent.templates?.[tplId]?.specialQualityBundles ?? []) {
      push(sq, `template:${tplId}/${sq.bundleId}`);
    }
  }

  for (const rawFeatId of dndData.feats ?? []) {
    const baseId = rawFeatId.split(':')[0] ?? rawFeatId;
    const fDef = sysContent.feats[rawFeatId] ?? sysContent.feats[baseId];
    if (fDef?.effectBundle) {
      push(fDef.effectBundle, `feat:${fDef.id}`);
    }
  }

  for (const track of dndData.tracks ?? []) {
    if (track.levels <= 0) continue;
    const clsDef = sysContent.classes[track.trackId];
    if (!clsDef?.featureDetails) continue;
    const seenFeatures = new Set<string>();
    for (const row of clsDef.progression) {
      if (row.level > track.levels) continue;
      for (const fid of row.features) {
        if (seenFeatures.has(fid)) continue;
        seenFeatures.add(fid);
        const fDetail = clsDef.featureDetails[fid];
        if (fDetail?.effectBundle) {
          push(fDetail.effectBundle, `class:${track.trackId}/feature:${fid}`);
        }
      }
    }
  }

  return out;
}

/**
 * Collects all deduplicated `DnD35SpecialAttackUnit` entries available to an actor across
 * `race.specialAttacks` and every unsuppressed active `DnD35EffectBundle`.
 *
 * @param dndData Actor's `DnD35EntityData`.
 * @param sysContent Loaded D&D 3.5e system content.
 * @returns Deduplicated array of active special attack units.
 */
export function collectActorSpecialAttackUnits(
  dndData: DnD35EntityData,
  sysContent: Readonly<DnD35SystemContent> | undefined
): ReadonlyArray<DnD35SpecialAttackUnit> {
  if (!sysContent) return [];
  const out: DnD35SpecialAttackUnit[] = [];
  const seen = new Set<string>();
  const push = (unit: DnD35SpecialAttackUnit): void => {
    if (seen.has(unit.id)) return;
    seen.add(unit.id);
    out.push(unit);
  };

  if (dndData.raceId) {
    const raceDef = sysContent.races[dndData.raceId];
    for (const sa of raceDef?.specialAttacks ?? []) {
      push(sa);
    }
  }
  for (const { bundle } of collectActorEffectBundles(dndData, sysContent)) {
    for (const sa of bundle.specialAttacks ?? []) {
      push(sa);
    }
  }
  return out;
}
