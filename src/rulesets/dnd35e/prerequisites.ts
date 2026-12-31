import { dndFloor } from './math/multipliers.ts';
import { evaluateProficiencyPrerequisite, hasTargetedFeatInList } from './prerequisite_proficiency.ts';
import type { PrerequisiteEvalContext, PrerequisiteNode, ProficiencyPrerequisiteScope } from './prerequisite_types.ts';

export type { PrerequisiteEvalContext, PrerequisiteNode, ProficiencyPrerequisiteScope };

/**
 * Canonical predicate determining whether an actor qualifies as a psionic creature
 * (manifester level >= 1, positive power point pool, psi-like abilities, or psionic tags).
 */
export function isActorPsionicCreature(params: {
  readonly manifesterLevel?: number | undefined;
  readonly scalingPools?: Readonly<Record<string, number>> | undefined;
  readonly psiLikeAbilityCount?: number | undefined;
  readonly tags: ReadonlyArray<string>;
}): boolean {
  return (
    (params.manifesterLevel ?? 0) >= 1 ||
    (params.scalingPools?.['power_points'] ?? 0) >= 1 ||
    (params.psiLikeAbilityCount ?? 0) > 0 ||
    params.tags.includes('subtype:psionic') ||
    params.tags.includes('trait:naturally_psionic') ||
    params.tags.includes('psionic')
  );
}

const FALLBACK_METAMAGIC_CRAFT_FEATS: ReadonlySet<string> = new Set([
  'empower_spell',
  'enlarge_spell',
  'extend_spell',
  'heighten_spell',
  'maximize_spell',
  'quicken_spell',
  'silent_spell',
  'still_spell',
  'widen_spell',
  'brew_potion',
  'craft_magic_arms_and_armor',
  'craft_rod',
  'craft_staff',
  'craft_wand',
  'craft_wondrous_item',
  'forge_ring',
  'scribe_scroll'
]);

/**
 * Expands an actor's owned feat list with any declarative `countsAsFeatIds` equivalences
 * (e.g., *Midnight Dodge* counting as *Dodge*, *Tempting Fate* counting as *Fool's Luck*),
 * preserving parameterized feat suffixes and guarding against cycles.
 */
export function expandOwnedFeatIdsWithEquivalents(
  ownedFeats: ReadonlyArray<string>,
  featCountsAsMap?: Readonly<Record<string, ReadonlyArray<string>>>
): ReadonlyArray<string> {
  if (!featCountsAsMap || ownedFeats.length === 0) return ownedFeats;
  const expanded = new Set<string>(ownedFeats);
  const queue = [...ownedFeats];
  while (queue.length > 0) {
    const raw = queue.shift()!;
    const colonIdx = raw.indexOf(':');
    const baseId = colonIdx !== -1 ? raw.slice(0, colonIdx) : raw;
    const equivalents = featCountsAsMap[raw] ?? featCountsAsMap[baseId];
    if (!equivalents) continue;
    for (const eq of equivalents) {
      if (!expanded.has(eq)) {
        expanded.add(eq);
        queue.push(eq);
      }
      if (colonIdx !== -1) {
        const parameterizedEq = `${eq}${raw.slice(colonIdx)}`;
        if (!expanded.has(parameterizedEq)) {
          expanded.add(parameterizedEq);
          queue.push(parameterizedEq);
        }
      }
    }
  }
  return Array.from(expanded);
}

/** Builds a lookup map of `featId -> countsAsFeatIds` from a loaded feat registry. */
export function buildFeatCountsAsMap(
  featsRegistry?: Readonly<Record<string, { readonly countsAsFeatIds?: ReadonlyArray<string> | undefined }>>
): Readonly<Record<string, ReadonlyArray<string>>> | undefined {
  if (!featsRegistry) return undefined;
  const map: Record<string, ReadonlyArray<string>> = {};
  let hasAny = false;
  for (const [id, def] of Object.entries(featsRegistry)) {
    if (def.countsAsFeatIds && def.countsAsFeatIds.length > 0) {
      map[id] = def.countsAsFeatIds;
      hasAny = true;
    }
  }
  return hasAny ? map : undefined;
}

/**
 * Evaluates a recursive `PrerequisiteNode` AST against an entity's `PrerequisiteEvalContext`.
 * Note: Nonability scores (`null`) never satisfy a positive `min_ability` requirement.
 */
export function evaluatePrerequisiteAST(node: PrerequisiteNode, context: PrerequisiteEvalContext): boolean {
  switch (node.type) {
    case 'and':
      return node.children.every((child) => evaluatePrerequisiteAST(child, context));
    case 'or':
      return node.children.some((child) => evaluatePrerequisiteAST(child, context));
    case 'not':
      return !evaluatePrerequisiteAST(node.child, context);
    case 'min_ability': {
      const score = context.abilityScores[node.ability];
      return score !== null && score >= node.minScore;
    }
    case 'min_bab':
      return context.totalBab >= node.minBab;
    case 'min_base_save':
      return (context.baseSaves?.[node.save] ?? 0) >= node.minValue;
    case 'min_skill_ranks': {
      const wholeRanks = dndFloor(context.skillRanks[node.skillId] ?? 0);
      return wholeRanks >= node.minRanks;
    }
    case 'min_skill_count_at_ranks': {
      let matchingCount = 0;
      for (const [skillId, rawRanks] of Object.entries(context.skillRanks)) {
        if (skillId.startsWith(node.skillPrefix) && dndFloor(rawRanks) >= node.minRanks) {
          matchingCount++;
        }
      }
      return matchingCount >= node.minCount;
    }
    case 'has_feat': {
      const effectiveFeats = context.featCountsAsMap
        ? expandOwnedFeatIdsWithEquivalents(context.feats, context.featCountsAsMap)
        : context.feats;
      if (node.featId.includes(':') || node.targetId !== undefined) {
        const parts = node.featId.split(':');
        const reqTarget = node.targetId ?? parts[1];
        if (reqTarget !== undefined) return hasTargetedFeatInList(effectiveFeats, parts[0]!, reqTarget);
      }
      if (node.targetIdsAny !== undefined && node.targetIdsAny.length > 0) {
        return node.targetIdsAny.some((t) => hasTargetedFeatInList(effectiveFeats, node.featId, t));
      }
      if (node.targetPrefix !== undefined) {
        const colonPrefix = `${node.featId}:${node.targetPrefix}`;
        const underscorePrefix = `${node.featId}_${node.targetPrefix}`;
        return effectiveFeats.some((f) => f.startsWith(colonPrefix) || f.startsWith(underscorePrefix));
      }
      if (context.targetId !== undefined) {
        return (
          hasTargetedFeatInList(effectiveFeats, node.featId, context.targetId) || effectiveFeats.includes(node.featId)
        );
      }
      if (effectiveFeats.includes(node.featId)) return true;
      return effectiveFeats.some((f) => f.startsWith(`${node.featId}:`) || f.startsWith(`${node.featId}_`));
    }
    case 'min_feat_count': {
      if (node.distinctTargetsForFeatId !== undefined) {
        const prefixColon = `${node.distinctTargetsForFeatId}:`;
        const prefixUnder = `${node.distinctTargetsForFeatId}_`;
        const targets = new Set<string>();
        for (const rawFeat of context.feats) {
          if (rawFeat.startsWith(prefixColon)) {
            targets.add(rawFeat.slice(prefixColon.length));
          } else if (rawFeat.startsWith(prefixUnder)) {
            targets.add(rawFeat.slice(prefixUnder.length));
          }
        }
        return targets.size >= node.minCount;
      }
      if (node.featCategory !== undefined) {
        return (context.featCountByCategory?.[node.featCategory] ?? 0) >= node.minCount;
      }
      if (node.featTag !== undefined) {
        return (context.featCountByTag?.[node.featTag] ?? 0) >= node.minCount;
      }
      if (context.metamagicOrItemCreationFeatCount !== undefined) {
        return context.metamagicOrItemCreationFeatCount >= node.minCount;
      }
      const count = context.feats.filter((f) => FALLBACK_METAMAGIC_CRAFT_FEATS.has(f.split(':')[0]!)).length;
      return count >= node.minCount;
    }
    case 'has_tag': {
      if (node.tag.includes('$selected')) {
        if (context.targetId !== undefined) {
          return context.tags.includes(node.tag.replace('$selected', context.targetId));
        }
        const prefix = node.tag.replace('$selected', '');
        return context.tags.some((t) => t.startsWith(prefix));
      }
      return context.tags.includes(node.tag);
    }
    case 'min_caster_level':
      return context.casterLevel >= node.minCasterLevel;
    case 'min_class_level':
      return (context.classLevels?.[node.classId] ?? 0) >= node.minLevel;
    case 'min_character_level':
      return (context.characterLevel ?? 1) >= node.minLevel;
    case 'has_proficiency':
      return evaluateProficiencyPrerequisite(node, context);
    case 'min_natural_attacks': {
      const hasCount = (context.naturalAttackCount ?? 0) >= node.minCount;
      if (!hasCount) return false;
      if (context.targetId !== undefined && context.naturalWeaponIds !== undefined) {
        return context.naturalWeaponIds.includes(context.targetId);
      }
      return true;
    }
    case 'min_hands':
      return (context.handCount ?? 2) >= node.minHands;
    case 'min_natural_armor':
      return (context.naturalArmorBonus ?? 0) >= node.minBonus;
    case 'min_fly_speed':
      return (context.flySpeedFt ?? 0) >= node.minSpeedFt || context.tags.includes('movement:fly');
    case 'min_sla_caster_level':
      return (context.maxSlaCasterLevel ?? 0) >= node.minCasterLevel;
    case 'size_in':
      return node.allowedSizes.includes(context.sizeCategory);
    case 'alignment_in':
      return context.alignment !== undefined && node.allowedAlignments.includes(context.alignment);
    case 'min_spell_level': {
      if (node.school !== undefined) {
        const schoolMaxLevel = context.maxSpellLevelBySchool?.[node.school] ?? -1;
        if (schoolMaxLevel < node.minSpellLevel) return false;
        if (
          node.minSchoolSpellCount !== undefined &&
          (context.spellCountBySchool?.[node.school] ?? 0) < node.minSchoolSpellCount
        ) {
          return false;
        }
      }
      if (node.minDistinctSchools !== undefined) {
        const schoolsMeetingLevel = Object.values(context.maxSpellLevelBySchool ?? {}).filter(
          (maxLvl) => maxLvl !== undefined && maxLvl >= node.minSpellLevel
        ).length;
        if (schoolsMeetingLevel < node.minDistinctSchools) return false;
      }
      const mode = node.castingMode ?? 'any';
      if (mode === 'spontaneous') {
        const spA = context.maxSpontaneousArcaneSpellLevel ?? -1;
        const spD = context.maxSpontaneousDivineSpellLevel ?? -1;
        return (
          (node.tradition === 'arcane' ? spA : node.tradition === 'divine' ? spD : Math.max(spA, spD)) >=
          node.minSpellLevel
        );
      }
      if (mode === 'prepared') {
        const prA = context.maxPreparedArcaneSpellLevel ?? -1;
        const prD = context.maxPreparedDivineSpellLevel ?? -1;
        return (
          (node.tradition === 'arcane' ? prA : node.tradition === 'divine' ? prD : Math.max(prA, prD)) >=
          node.minSpellLevel
        );
      }
      const aMax = context.maxArcaneSpellLevel ?? -1;
      const dMax = context.maxDivineSpellLevel ?? -1;
      return (
        (node.tradition === 'arcane' ? aMax : node.tradition === 'divine' ? dMax : Math.max(aMax, dMax)) >=
        node.minSpellLevel
      );
    }
    case 'race_in':
      return context.raceId !== undefined && node.allowedRaces.includes(context.raceId);
    case 'min_initiator_level':
      return (context.initiatorLevel ?? 0) >= node.minLevel;
    case 'min_discipline_maneuvers': {
      const entries = context.knownManeuverEntries;
      if (entries !== undefined) {
        let matched = 0;
        for (const entry of entries) {
          if (node.discipline !== undefined && entry.discipline !== node.discipline) continue;
          if (
            node.disciplinesAny !== undefined &&
            node.disciplinesAny.length > 0 &&
            !node.disciplinesAny.includes(entry.discipline)
          ) {
            continue;
          }
          if (node.excludeStances === true && entry.maneuverType === 'stance') continue;
          if (
            node.maneuverTypes !== undefined &&
            node.maneuverTypes.length > 0 &&
            !node.maneuverTypes.includes(entry.maneuverType as 'strike' | 'boost' | 'counter' | 'stance')
          ) {
            continue;
          }
          if (node.minManeuverLevel !== undefined && entry.level < node.minManeuverLevel) continue;
          matched += 1;
        }
        return matched >= node.minCount;
      }
      const counts = context.knownManeuverCountByDiscipline ?? {};
      if (node.discipline !== undefined) {
        return (counts[node.discipline] ?? 0) >= node.minCount;
      }
      if (node.disciplinesAny !== undefined && node.disciplinesAny.length > 0) {
        const sum = node.disciplinesAny.reduce((acc, d) => acc + (counts[d] ?? 0), 0);
        return sum >= node.minCount;
      }
      const totalKnown = Object.values(counts).reduce((sum, c) => sum + c, 0);
      return totalKnown >= node.minCount;
    }
    case 'min_distinct_maneuver_disciplines': {
      const counts = context.knownManeuverCountByDiscipline ?? {};
      const distinctCount = Object.values(counts).filter((c) => c > 0).length;
      return distinctCount >= node.minCount;
    }
    case 'min_skills_at_ranks': {
      let metCount = 0;
      for (const skillId of node.skills) {
        if (dndFloor(context.skillRanks[skillId] ?? 0) >= node.minRanks) {
          metCount += 1;
        }
      }
      return metCount >= node.count;
    }
    case 'has_tactical_deck_policy':
      return context.tacticalDeckPolicies?.includes(node.policy) === true;
    case 'min_movement_speed': {
      const modeSpeed = context.movementSpeedsFt?.[node.mode] ?? (node.mode === 'fly' ? (context.flySpeedFt ?? 0) : 0);
      return modeSpeed >= node.minSpeedFt || context.tags.includes(`movement:${node.mode}`);
    }
    case 'min_manifester_level':
      return (context.manifesterLevel ?? 0) >= node.minManifesterLevel;
    case 'min_spell_resistance':
      return (context.effectiveSpellResistance ?? 0) >= node.minSr;
    case 'min_affiliation':
      return (context.affiliations?.[node.affiliationId] ?? 0) >= node.minScore;
    case 'min_scaling_pool':
      return (context.scalingPools?.[node.poolId] ?? 0) >= node.minValue;
    case 'is_psionic_creature':
      return (
        context.isPsionicCreature === true ||
        isActorPsionicCreature({
          manifesterLevel: context.manifesterLevel,
          scalingPools: context.scalingPools,
          tags: context.tags
        })
      );
  }
}
