import { projectConsoleStanceSelfTags } from '../../systems/stance.system.ts';
import { resolveActiveMartialStancesFromDoctrine } from './combat/maneuver_stance_helpers.ts';
import {
  DND35E_ALIGNMENT_TAG,
  DND35E_CREATURE_TYPE_TAG,
  DND35E_FEATURE_TAG,
  DND35E_MARTIAL_STANCE_TAG,
  DND35E_STEAL_ARCANA_TAG,
  DND35E_SUBTYPE_TAG,
  DND35E_TAG_PREFIX,
  DND35E_TERRAIN_TAG,
  DND35E_TRAIT_TAG
} from './constants/protocol_keys.constants.ts';
import {
  evaluateEffectBundle,
  isActivationConditionMet,
  parseParameterizedFeatId,
  resolveClassFeatureParameterizedDetail
} from './effect_bundle.ts';
import { resolveActorTaintSummary } from './magic/taint_summary.ts';
import { appendSourcePath } from './modifiers.ts';
import {
  HEAVY_ARMOR_BONUS_THRESHOLD,
  MEDIUM_ARMOR_BONUS_THRESHOLD,
  type SituationalTagContext
} from './semantic_tags_context.ts';
import type { CreatureSizeCategory, DnD35EntityData, StatModifier } from './types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35ConditionDefinition,
  DnD35CreatureTypeEngine,
  DnD35DomainDefinition,
  DnD35FeatDefinition,
  DnD35ManeuverDefinition,
  DnD35SkillDefinition,
  DnD35SubtypeDefinition,
  DnD35Template
} from './types/dnd35e_system.types.ts';

export * from './semantic_tags_context.ts';

/** Canonical SRD Construct Bonus HP by Size emitted by the `type:construct` Effect Provider. */
export const CONSTRUCT_BONUS_HP_BY_SIZE: Readonly<Partial<Record<CreatureSizeCategory, number>>> = {
  small: 10,
  medium: 20,
  large: 30,
  huge: 40,
  gargantuan: 60,
  colossal: 80
};

/** Standard 5-rank threshold for Balance/Tumble acrobatics trait projection when skillRegistry is omitted. */
export const DEFAULT_ACROBATIC_SKILL_THRESHOLD_RANKS = 5;

/** Default semantic tags emitted by on-hit rider descriptors when omitted in JSON. */
const DEFAULT_RIDER_SPECIAL_ATTACK_TAGS: ReadonlyArray<string> = [DND35E_TRAIT_TAG.SpecialAttack];

/**
 * Emits declarative `StatModifier` entries for an actor's Creature Type (`type:construct` bonus HP by size)
 * and Subtypes (`subtype:incorporeal` Charisma deflection AC bonus, min +1, plus any declarative subtype modifiers),
 * tagging each modifier with its hierarchical `sourcePath` lineage.
 *
 * @param creatureType Canonical creature type string.
 * @param subtypes Array of creature subtypes.
 * @param chaModifier Actor Charisma modifier (for incorporeal deflection).
 * @param parentSourcePath Hierarchical parent source path.
 * @param systemContent System content dictionary for creature types/subtypes.
 * @returns Array of generated `StatModifier`s.
 */
export function buildCreatureTypeAndSubtypeModifiers(
  creatureType: string | undefined,
  subtypes: ReadonlyArray<string> | undefined,
  chaModifier = 0,
  parentSourcePath?: string,
  systemContent?: Record<string, unknown>
): ReadonlyArray<StatModifier> {
  const mods: StatModifier[] = [];

  if (creatureType === 'construct') {
    const typePath = appendSourcePath(
      parentSourcePath,
      `${DND35E_CREATURE_TYPE_TAG.Construct}/${DND35E_TRAIT_TAG.ConstructBonusHp}`
    );
    const customBonusTable =
      (systemContent?.['creatureTypes'] as Record<string, DnD35CreatureTypeEngine> | undefined)?.['construct']
        ?.constructBonusHpBySize ?? CONSTRUCT_BONUS_HP_BY_SIZE;
    for (const [sizeKey, bonusHp] of Object.entries(customBonusTable)) {
      if (bonusHp !== undefined && bonusHp > 0) {
        mods.push({
          targetStat: 'max_hp',
          value: bonusHp,
          bonusType: 'untyped',
          sourceId: `type:construct:bonus_hp:${sizeKey}`,
          sourcePath: typePath,
          origin: 'ex',
          condition: { selfTagsAll: [DND35E_CREATURE_TYPE_TAG.Construct, `size:${sizeKey}`] }
        });
      }
    }
  }

  if (subtypes && subtypes.includes('incorporeal')) {
    const incorporealDeflection = Math.max(1, chaModifier);
    const subtypePath = appendSourcePath(parentSourcePath, `${DND35E_SUBTYPE_TAG.Incorporeal}/deflection_ac`);
    mods.push({
      targetStat: 'ac',
      value: incorporealDeflection,
      bonusType: 'deflection',
      sourceId: 'subtype:incorporeal:deflection_ac',
      sourcePath: subtypePath,
      origin: 'su',
      condition: { selfTagsAll: [DND35E_SUBTYPE_TAG.Incorporeal] }
    });
  }

  const subtypeRegistry = systemContent?.['subtypes'] as Record<string, DnD35SubtypeDefinition> | undefined;
  if (subtypeRegistry && subtypes) {
    for (const subId of subtypes) {
      const subDef = subtypeRegistry[subId];
      if (!subDef) continue;
      const subRoot = appendSourcePath(parentSourcePath, `subtype:${subId}`);
      for (const m of subDef.modifiers) {
        mods.push({
          targetStat: m.target,
          value: m.value,
          bonusType: m.type,
          sourceId: `subtype:${subId}:${m.id}`,
          sourcePath: appendSourcePath(subRoot, m.id),
          origin: 'ex',
          ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
          ...(m.condition !== undefined ? { condition: m.condition } : {})
        });
      }
      for (const bundle of subDef.traitBundles) {
        const evalRes = evaluateEffectBundle(bundle, subRoot);
        mods.push(...evalRes.statModifiers);
      }
    }
  }

  return mods;
}

/**
 * Resolves effective dragon/racial age category and numeric rank from `ageCategoryId` on the entity
 * or any active class feature declaring `ageCategoryProjection` (e.g., Dragon Disciple half-level progression).
 *
 * @param dndData Entity data containing tracks, `activeClassFeatures`, and optional `ageCategoryId`.
 * @param classRegistry Optional loaded class definitions.
 * @returns Resolved `{ ageCategoryId?, ageCategoryRank? }`.
 */
export function resolveActorAgeCategoryProjection(
  dndData: Pick<DnD35EntityData, 'tracks' | 'activeClassFeatures' | 'ageCategoryId'>,
  classRegistry?: Readonly<Record<string, DnD35ClassDefinition>>
): { readonly ageCategoryId?: string | undefined; readonly ageCategoryRank?: number | undefined } {
  let ageCategoryId = dndData.ageCategoryId;
  let ageCategoryRank: number | undefined;

  if (classRegistry) {
    const activeSet = new Set(dndData.activeClassFeatures ?? []);
    for (const track of dndData.tracks ?? []) {
      const classDef = classRegistry[track.trackId];
      if (!classDef) continue;
      for (const featId of activeSet) {
        const detail = classDef.featureDetails?.[featId];
        const proj = detail?.ageCategoryProjection;
        if (!proj) continue;
        const rawRank = proj.formula === 'half_class_level' ? Math.floor(track.levels / 2) : track.levels;
        const effectiveRank = rawRank + (proj.bonusTierOffset ?? 0);
        if (ageCategoryRank === undefined || effectiveRank > ageCategoryRank) {
          ageCategoryRank = effectiveRank;
          const directMatch = proj.rankToAgeCategoryId[String(effectiveRank)];
          if (directMatch !== undefined) {
            ageCategoryId = directMatch;
          } else {
            const numericKeys = Object.keys(proj.rankToAgeCategoryId)
              .map((k) => Number(k))
              .filter((n) => !Number.isNaN(n) && n <= effectiveRank)
              .sort((a, b) => a - b);
            const highestKey = numericKeys.length > 0 ? numericKeys[numericKeys.length - 1] : undefined;
            if (highestKey !== undefined) {
              ageCategoryId = proj.rankToAgeCategoryId[String(highestKey)];
            }
          }
        }
      }
    }
  }

  return {
    ...(ageCategoryId !== undefined ? { ageCategoryId } : {}),
    ...(ageCategoryRank !== undefined ? { ageCategoryRank } : {})
  };
}

/**
 * Projects semantic creature type, subtype, size, literacy, active class feature, and situational
 * equipment/load tags (`type:<creatureType>`, `subtype:<subtype>`, `size:<sizeCategory>`,
 * `trait:literate`, `trait:illiterate`, `feature:<id>`, `armor:<category>`, `load:<category>`)
 * from `DnD35EntityData`, merging them deduplicated with any existing tags on the entity.
 *
 * @param dndData Actor's `DnD35EntityData`.
 * @param existingTags Existing tags already on the actor or from ControllerLink.
 * @param situationalContext Live situational equipment and encumbrance context.
 * @param classRegistry Optional loaded class definitions.
 * @param skillRegistry Optional loaded skill definitions.
 * @param domainRegistry Optional loaded domain definitions.
 * @param featRegistry Optional loaded feat definitions.
 * @param conditionRegistry Optional loaded condition definitions (`conditionEffects`).
 * @param maneuverRegistry Optional loaded maneuver definitions (`maneuvers`).
 * @param creatureTypeRegistry Optional loaded creature type engine definitions (`creatureTypes`).
 * @param subtypeRegistry Optional loaded creature subtype definitions (`subtypes`).
 * @param templateRegistry Optional loaded creature template definitions (`templates`).
 * @returns Deduplicated array of projected semantic tags.
 */
export function projectDnD35ActorSemanticTags(
  dndData: DnD35EntityData,
  existingTags: ReadonlyArray<string> = [],
  situationalContext?: SituationalTagContext,
  classRegistry?: Readonly<Record<string, DnD35ClassDefinition>>,
  skillRegistry?: Readonly<Record<string, DnD35SkillDefinition>>,
  domainRegistry?: Readonly<Record<string, DnD35DomainDefinition>>,
  featRegistry?: Readonly<Record<string, DnD35FeatDefinition>>,
  conditionRegistry?: Readonly<Record<string, DnD35ConditionDefinition>>,
  maneuverRegistry?: Readonly<Record<string, DnD35ManeuverDefinition>>,
  creatureTypeRegistry?: Readonly<Record<string, DnD35CreatureTypeEngine>>,
  subtypeRegistry?: Readonly<Record<string, DnD35SubtypeDefinition>>,
  templateRegistry?: Readonly<Record<string, DnD35Template>>
): ReadonlyArray<string> {
  const tags = new Set<string>(existingTags);
  const suppressedBundles = dndData.suppressedBundleIds ?? [];
  tags.add(`${DND35E_TAG_PREFIX.Size}${dndData.sizeCategory}`);
  if (dndData.raceId) {
    tags.add(`race:${dndData.raceId}`);
  }

  let effectiveCreatureType = dndData.creatureType;
  const classGrantedSubtypes: string[] = [];
  if (classRegistry) {
    const preClassTagSnapshot = Array.from(tags);
    for (const featId of dndData.activeClassFeatures ?? []) {
      if (suppressedBundles.includes(featId)) continue;
      for (const track of dndData.tracks) {
        const detail = classRegistry[track.trackId]?.featureDetails?.[featId];
        if (!detail) continue;
        if (!isActivationConditionMet(detail.activationCondition, preClassTagSnapshot)) continue;
        if (detail.creatureTypeOverride) {
          effectiveCreatureType = detail.creatureTypeOverride;
        }
        for (const sub of detail.grantedSubtypes ?? []) {
          if (!classGrantedSubtypes.includes(sub)) {
            classGrantedSubtypes.push(sub);
          }
        }
      }
    }
  }
  const effectiveSubtypes = Array.from(new Set([...(dndData.subtypes ?? []), ...classGrantedSubtypes]));

  if (effectiveCreatureType) {
    tags.add(effectiveCreatureType);
    tags.add(`${DND35E_TAG_PREFIX.Type}${effectiveCreatureType}`);
    const ctDef = creatureTypeRegistry?.[effectiveCreatureType];
    if (ctDef) {
      const ctSnapshot = Array.from(tags);
      for (const tb of ctDef.traitBundles) {
        if (suppressedBundles.includes(tb.bundleId)) continue;
        if (!isActivationConditionMet(tb.activationCondition, ctSnapshot)) continue;
        for (const gTag of tb.grantedTags) {
          tags.add(gTag);
        }
      }
    }
  }
  for (const subtype of effectiveSubtypes) {
    tags.add(subtype);
    tags.add(`${DND35E_TAG_PREFIX.Subtype}${subtype}`);
    if (suppressedBundles.includes(subtype)) continue;
    const subDef = subtypeRegistry?.[subtype];
    if (!subDef) continue;
    for (const gTag of subDef.grantedTags) {
      tags.add(gTag);
    }
    const subSnapshot = Array.from(tags);
    for (const tb of subDef.traitBundles) {
      if (suppressedBundles.includes(tb.bundleId)) continue;
      if (!isActivationConditionMet(tb.activationCondition, subSnapshot)) continue;
      for (const gTag of tb.grantedTags) {
        tags.add(gTag);
      }
    }
  }
  for (const tplId of dndData.appliedTemplateIds ?? []) {
    if (suppressedBundles.includes(tplId)) continue;
    const tplDef = templateRegistry?.[tplId];
    if (!tplDef) continue;
    const tplSnapshot = Array.from(tags);
    for (const sq of tplDef.specialQualityBundles ?? []) {
      if (suppressedBundles.includes(sq.bundleId)) continue;
      if (!isActivationConditionMet(sq.activationCondition, tplSnapshot)) continue;
      for (const gTag of sq.grantedTags) {
        tags.add(gTag);
      }
    }
  }

  if (dndData.alignment) {
    const alignUpper = dndData.alignment.toUpperCase();
    tags.add(`${DND35E_TAG_PREFIX.Alignment}${alignUpper.toLowerCase()}`);
    tags.add(`${DND35E_TAG_PREFIX.Alignment}${alignUpper}`);
    if (alignUpper.includes('L')) tags.add(DND35E_ALIGNMENT_TAG.Lawful);
    if (alignUpper.includes('C')) tags.add(DND35E_ALIGNMENT_TAG.Chaotic);
    if (alignUpper.includes('G')) tags.add(DND35E_ALIGNMENT_TAG.Good);
    if (alignUpper.includes('E')) tags.add(DND35E_ALIGNMENT_TAG.Evil);
    if (alignUpper === 'N' || alignUpper.includes('N')) tags.add(DND35E_ALIGNMENT_TAG.Neutral);
  }

  if (dndData.deityId) {
    tags.add(`${DND35E_TAG_PREFIX.Deity}${dndData.deityId}`);
  }
  for (const offeredDom of dndData.deityOfferedDomains ?? []) {
    tags.add(`${DND35E_TAG_PREFIX.DeityOffersDomain}${offeredDom}`);
  }
  if (dndData.deityFavoredWeaponId) {
    tags.add(`${DND35E_TAG_PREFIX.DeityFavoredWeapon}${dndData.deityFavoredWeaponId}`);
  }
  if (dndData.arcaneSchool && dndData.arcaneSchool !== 'universal') {
    tags.add(`${DND35E_TAG_PREFIX.School}${dndData.arcaneSchool}`);
  }

  const hasClassTracks = dndData.tracks?.some((t) => t.levels > 0 && t.trackCategory !== 'racial_hd') ?? false;
  const hasLiterateClass =
    dndData.tracks?.some((t) => {
      if (t.levels <= 0 || t.trackCategory === 'racial_hd') return false;
      if (classRegistry && classRegistry[t.trackId]) {
        return classRegistry[t.trackId]!.grantsLiteracy !== false;
      }
      return true;
    }) ?? false;

  if (dndData.spentLiteracySkillPoints === true || hasLiterateClass || !hasClassTracks) {
    tags.add(DND35E_TRAIT_TAG.Literate);
  }

  for (const pTag of dndData.grantedProficiencyTags ?? []) {
    tags.add(pTag);
  }
  for (const lang of dndData.languages ?? []) {
    tags.add(`language:${lang.toLowerCase()}`);
  }

  const hasExplicitArmorTag = Array.from(tags).some((t) => t.startsWith(DND35E_TAG_PREFIX.Armor));
  if (!hasExplicitArmorTag) {
    const armorCat =
      situationalContext?.armorCategory ??
      (dndData.armorBonus >= HEAVY_ARMOR_BONUS_THRESHOLD
        ? 'heavy'
        : dndData.armorBonus >= MEDIUM_ARMOR_BONUS_THRESHOLD
          ? 'medium'
          : dndData.armorBonus >= 1
            ? 'light'
            : 'none');
    tags.add(`${DND35E_TAG_PREFIX.Armor}${armorCat}`);
  }
  const hasExplicitShieldTag = tags.has('shield:equipped') || tags.has('shield:none');
  if (!hasExplicitShieldTag) {
    const hasShield = situationalContext?.hasShield ?? dndData.shieldBonus > 0;
    tags.add(hasShield ? 'shield:equipped' : 'shield:none');
  }

  const hasExplicitLoadTag = Array.from(tags).some((t) => t.startsWith(DND35E_TAG_PREFIX.Load));
  if (!hasExplicitLoadTag && situationalContext?.loadCategory) {
    tags.add(`${DND35E_TAG_PREFIX.Load}${situationalContext.loadCategory}`);
  }

  for (const featId of dndData.activeClassFeatures ?? []) {
    const chosenValue = dndData.classFeatureChoiceValues?.[featId];
    if (classRegistry) {
      const currentTagSnapshot = Array.from(tags);
      let matchingDetailFound = false;
      let anyDetailActivated = false;
      for (const track of dndData.tracks) {
        const rawDetail = classRegistry[track.trackId]?.featureDetails?.[featId];
        if (!rawDetail) continue;
        matchingDetailFound = true;
        const detail = resolveClassFeatureParameterizedDetail(rawDetail, chosenValue);
        if (!isActivationConditionMet(detail.activationCondition, currentTagSnapshot)) {
          continue;
        }
        anyDetailActivated = true;
        if (rawDetail.parameterizedChoice && chosenValue) {
          tags.add(`${DND35E_FEATURE_TAG.ClassFeatureChoicePrefix}${featId}:${chosenValue}`);
        }
        for (const gTag of detail.grantedTags ?? []) {
          tags.add(gTag);
        }
        if (dndData.alignment && detail.grantedTagsByAlignment?.[dndData.alignment]) {
          for (const gTag of detail.grantedTagsByAlignment[dndData.alignment] ?? []) {
            tags.add(gTag);
          }
        }
        for (const act of detail.activatedAbilities ?? []) {
          if (!act.toggleGroup || act.isDefaultInGroup !== true) continue;
          if (act.minClassLevel !== undefined && track.levels < act.minClassLevel) continue;
          if (
            act.requiredSelfTagsAny &&
            !act.requiredSelfTagsAny.some((t) => currentTagSnapshot.includes(t) || tags.has(t))
          ) {
            continue;
          }
          const explicitGroup = situationalContext?.doctrine?.activeStanceGroups?.[act.toggleGroup];
          if (!explicitGroup || explicitGroup.length === 0) {
            tags.add(`stance:${act.toggleGroup}:${act.abilityId}`);
            if (act.grantsSelfTag) tags.add(act.grantsSelfTag);
          }
        }
      }
      if (!matchingDetailFound || anyDetailActivated) {
        tags.add(`${DND35E_TAG_PREFIX.Feature}${featId}`);
      }
    } else {
      tags.add(`${DND35E_TAG_PREFIX.Feature}${featId}`);
    }
  }

  for (const selId of dndData.classFeatureSelections ?? dndData.rogueSpecialAbilities ?? []) {
    tags.add(`${DND35E_FEATURE_TAG.Prefix}${selId}`);
    tags.add(`${DND35E_FEATURE_TAG.ClassSelectionPrefix}${selId}`);
  }

  const ageProjection = resolveActorAgeCategoryProjection(dndData, classRegistry);
  if (ageProjection.ageCategoryId !== undefined) {
    tags.add(`${DND35E_TAG_PREFIX.AgeCategory}${ageProjection.ageCategoryId}`);
  }
  if (ageProjection.ageCategoryRank !== undefined) {
    tags.add(`${DND35E_TAG_PREFIX.AgeCategoryRank}${ageProjection.ageCategoryRank}`);
  }

  const tradedPowers = dndData.tradedDomainPowers ?? [];
  for (const domId of dndData.domains ?? []) {
    tags.add(`${DND35E_TAG_PREFIX.Domain}${domId}`);
    tags.add(`${DND35E_TAG_PREFIX.DeityOffersDomain}${domId}`);
    if (tradedPowers.includes(domId)) continue;
    const domDef = domainRegistry?.[domId];
    for (const gTag of domDef?.grantedPowerBundle?.grantedTags ?? []) {
      tags.add(gTag);
    }
  }
  for (const mantleId of dndData.mantles ?? []) {
    tags.add(`mantle:${mantleId}`);
  }

  if (featRegistry) {
    const featTagSnapshot = Array.from(tags);
    const suppressed = dndData.suppressedBundleIds ?? [];
    for (const rawFeatId of dndData.feats ?? []) {
      const parsed = parseParameterizedFeatId(rawFeatId);
      tags.add(`feat:${rawFeatId}`);
      tags.add(`feat:${parsed.baseFeatId}`);
      const featDef = featRegistry[rawFeatId] ?? featRegistry[parsed.baseFeatId];
      if (featDef?.featCategory) {
        tags.add(`feat_category:${featDef.featCategory}`);
      }
      const bundle = featDef?.effectBundle;
      if (!bundle || suppressed.includes(bundle.bundleId)) continue;
      if (!isActivationConditionMet(bundle.activationCondition, featTagSnapshot)) continue;
      for (const gTag of bundle.grantedTags ?? []) {
        tags.add(gTag);
      }
    }
    const actorTotalHd = Math.max(
      1,
      (dndData.tracks ?? []).reduce((sum, t) => sum + t.levels, 0)
    );
    for (const rawFeatId of dndData.feats ?? []) {
      const parsed = parseParameterizedFeatId(rawFeatId);
      const featDef = featRegistry[rawFeatId] ?? featRegistry[parsed.baseFeatId];
      if (!featDef || featDef.hdTieredEffects.length === 0) continue;
      if (
        suppressed.includes(rawFeatId) ||
        suppressed.includes(featDef.id) ||
        (featDef.invariantProfile && suppressed.includes(featDef.invariantProfile.trackId))
      ) {
        continue;
      }
      for (const tier of featDef.hdTieredEffects) {
        if (actorTotalHd >= tier.minHd && (tier.maxHd === undefined || actorTotalHd <= tier.maxHd)) {
          for (const gTag of tier.grantedTags) {
            tags.add(gTag);
          }
        }
      }
    }
  } else {
    for (const rawFeatId of dndData.feats ?? []) {
      const parsed = parseParameterizedFeatId(rawFeatId);
      tags.add(`feat:${rawFeatId}`);
      tags.add(`feat:${parsed.baseFeatId}`);
    }
  }

  if ((dndData.movementModes?.fly ?? 0) > 0) {
    tags.add('movement:fly');
  }

  if (dndData.hasPounce === true || tags.has(DND35E_TRAIT_TAG.Pounce)) {
    tags.add(DND35E_TRAIT_TAG.Pounce);
    tags.add(DND35E_TRAIT_TAG.SpecialAttack);
    tags.add('special_attack:pounce');
  }

  for (const nw of dndData.naturalWeapons ?? []) {
    for (const rider of nw.riders ?? []) {
      for (const rTag of rider.grantedTags ?? DEFAULT_RIDER_SPECIAL_ATTACK_TAGS) {
        tags.add(rTag);
      }
      tags.add(`special_attack:${rider.type}`);
      tags.add(`special_attack:${rider.riderId}`);
    }
  }

  if (skillRegistry) {
    for (const [skillId, rawRanks] of Object.entries(dndData.skillRanks ?? {})) {
      const wholeRanks = Math.floor(Math.max(0, rawRanks));
      if (wholeRanks < 1) continue;
      const skillDef = skillRegistry[skillId];
      if (!skillDef) continue;
      for (const entry of skillDef.rankThresholdModifiers) {
        if (wholeRanks < entry.minRanks) continue;
        for (const tag of entry.grantedTags ?? []) tags.add(tag);
        for (const tag of entry.effectBundle?.grantedTags ?? []) tags.add(tag);
      }
    }
  } else {
    if (Math.floor(dndData.skillRanks?.['balance'] ?? 0) >= DEFAULT_ACROBATIC_SKILL_THRESHOLD_RANKS) {
      tags.add(DND35E_TRAIT_TAG.BalanceUncannyFlatFooted);
    }
    if (Math.floor(dndData.skillRanks?.['tumble'] ?? 0) >= DEFAULT_ACROBATIC_SKILL_THRESHOLD_RANKS) {
      tags.add(DND35E_TRAIT_TAG.TumbleAcrobaticDefense);
    }
  }

  for (const comp of dndData.companions ?? []) {
    for (const cTag of comp.tags) {
      tags.add(`has_companion:${cTag}`);
    }
    const isAwaitingRespawn = comp.awaitingRespawnSinceDay !== undefined || comp.awaitingRespawnUntilTurn !== undefined;
    const isManifestedAway = comp.manifestedAwayUntilTurn !== undefined && comp.manifestedAwayUntilTurn > 0;
    const isEntityDeadOrMissing =
      comp.entityId !== undefined &&
      situationalContext?.liveAliveCompanionEntityIds !== undefined &&
      !situationalContext.liveAliveCompanionEntityIds.has(comp.entityId);
    if (!isAwaitingRespawn && !isManifestedAway && !isEntityDeadOrMissing) {
      tags.add(`companion:${comp.id}:active`);
    }
  }

  for (const t of existingTags) {
    if (['animal_companion', 'familiar', 'mount', 'cohort', 'hireling', 'summon', 'temporary_ally'].includes(t)) {
      tags.add(`companion:${t}`);
    }
  }

  if (situationalContext?.doctrine) {
    for (const stanceTag of projectConsoleStanceSelfTags(situationalContext.doctrine)) {
      tags.add(stanceTag);
    }
    for (const [featureId, phaseState] of Object.entries(situationalContext.doctrine.featurePhases ?? {})) {
      tags.add(`phase:${featureId}:${phaseState.phase}`);
    }
    const activeStances = resolveActiveMartialStancesFromDoctrine(
      situationalContext.doctrine,
      maneuverRegistry ? { maneuvers: maneuverRegistry } : undefined,
      situationalContext.inAntimagicField === true
    );
    for (const activeStanceDef of activeStances) {
      tags.add(DND35E_MARTIAL_STANCE_TAG.Active);
      tags.add(`${DND35E_MARTIAL_STANCE_TAG.DisciplinePrefix}${activeStanceDef.discipline}`);
      for (const sTag of activeStanceDef.stanceProfile?.grantedTags ?? []) {
        tags.add(sTag);
      }
    }
  }

  for (const condId of dndData.conditions ?? []) {
    tags.add(`condition:${condId}`);
    tags.add(`status:cond_${condId}`);
    for (const cTag of conditionRegistry?.[condId]?.grantedTags ?? []) {
      tags.add(cTag);
    }
  }

  for (const statusId of situationalContext?.activeStatusEffectIds ?? []) {
    tags.add(`status:${statusId}`);
    if (statusId === 'invisible_active') {
      tags.add(DND35E_TRAIT_TAG.Invisible);
    } else if (statusId === 'squeezing') {
      tags.add('condition:squeezing');
    }
  }
  for (const grantedTag of situationalContext?.activeStatusGrantedTags ?? []) {
    tags.add(grantedTag);
  }
  for (const poolId of situationalContext?.activePoolIds ?? []) {
    tags.add(`pool_active:${poolId}`);
  }

  if (situationalContext?.environmentType) {
    tags.add(`env:${situationalContext.environmentType}`);
    if (situationalContext.environmentType === 'outdoors' || situationalContext.environmentType === 'indoors') {
      tags.add('env:aboveground');
    }
  }

  if (situationalContext?.phaseId) {
    tags.add(`time:${situationalContext.phaseId}`);
    if (situationalContext.phaseId.toLowerCase().includes('night')) {
      tags.add('env:night');
    }
  }

  if (situationalContext?.lightReading) {
    tags.add(`light:${situationalContext.lightReading.level}`);
    if (situationalContext.lightReading.isSunlight) {
      tags.add('light:sunlight');
    }
    const triggeredDazzled =
      (tags.has(DND35E_TRAIT_TAG.LightBlindness) && situationalContext.lightReading.isBright) ||
      (tags.has(DND35E_TRAIT_TAG.LightSensitivity) && situationalContext.lightReading.isSunlight);
    if (triggeredDazzled) {
      tags.add('condition:dazzled');
    }
  }

  if (situationalContext?.terrainSurface === 'airborne') {
    tags.add(DND35E_TERRAIN_TAG.Airborne);
    if ((dndData.movementModes?.fly ?? 0) > 0) {
      tags.add('move:flying');
    }
  } else if (situationalContext?.terrainSurface === 'swimming') {
    tags.add(DND35E_TERRAIN_TAG.Swimming);
  } else if (situationalContext?.terrainSurface === 'solid_ground') {
    tags.add(DND35E_TERRAIN_TAG.SolidGround);
  }

  for (const envTag of situationalContext?.environmentContextTags ?? []) {
    tags.add(envTag);
  }

  const taintSummary = resolveActorTaintSummary(dndData, undefined, Array.from(tags));
  for (const tTag of taintSummary.emittedTags) {
    tags.add(tTag);
  }
  for (const entry of dndData.stolenArcana ?? []) {
    if (entry.kind === 'spell') tags.add(DND35E_STEAL_ARCANA_TAG.HasStolenSpell);
    else if (entry.kind === 'power') tags.add(DND35E_STEAL_ARCANA_TAG.HasStolenPower);
    else if (entry.kind === 'spell_effect') tags.add(DND35E_STEAL_ARCANA_TAG.HasStolenEffect);
    else if (entry.kind === 'energy_resistance') tags.add(DND35E_STEAL_ARCANA_TAG.HasStolenEnergyRes);
  }

  if (situationalContext?.hasAdjacentAlly === true) {
    tags.add(DND35E_TRAIT_TAG.AdjacentAlly);
  }

  return Array.from(tags);
}

/**
 * Checks whether an actor possesses immunity `key` via either its structured `immunities` list
 * or a projected `immune:<key>` semantic tag on `selfTags`.
 */
export function hasActorImmunity(
  immunities: ReadonlyArray<string>,
  selfTags: ReadonlyArray<string>,
  key: string
): boolean {
  return immunities.includes(key) || selfTags.includes(`immune:${key}`);
}
