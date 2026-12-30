import { rng } from '../../../core/rng.ts';
import { isSpellAlignmentAllowedForActor } from '../builder/builder_spell_eligibility.ts';
import { resolveSpellLevelForActorClass } from '../progression/ledger_features_spells.ts';
import { getClassLevelRow } from '../progression/prestige_advancement.ts';
import type { DnD35Alignment, DnD35SpellSchool } from '../types/dnd35e.types.ts';
import type {
  DnD35ClassDefinition,
  DnD35SpellDefinition,
  DnD35SpellLoadoutSpec,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Parameters for resolving a deterministic NPC spell loadout (`guaranteedSpells` + `weightedPool`). */
export interface ResolveWeightedSpellLoadoutParams {
  readonly spec?: DnD35SpellLoadoutSpec | undefined;
  readonly classDef: DnD35ClassDefinition;
  readonly effectiveCasterLevel: number;
  readonly sysContent: DnD35SystemContent;
  readonly alignment?: DnD35Alignment | undefined;
  readonly deityAlignment?: DnD35Alignment | undefined;
  readonly prohibitedSchools?: ReadonlyArray<DnD35SpellSchool> | undefined;
  readonly expandedSpellLevels?: Readonly<Record<string, number>> | undefined;
  readonly maxSpellLevelOverride?: number | undefined;
}

/** Deterministic resolved spell loadout result. */
export interface ResolvedSpellLoadoutResult {
  readonly knownSpellIds: ReadonlyArray<string>;
}

/**
 * Deterministically selects an NPC caster's `knownSpellIds` from an optional
 * `DnD35SpellLoadoutSpec` (`guaranteedSpells` + `weightedPool` + optional `schoolWeights`
 * and `fallbackToClassList`), bounded strictly by the class progression row's `spellsKnown`
 * (or `spellsPerDay` fallback) at `effectiveCasterLevel` using seeded `rng.getWeightedValue`.
 */
export function resolveWeightedSpellLoadout(params: ResolveWeightedSpellLoadoutParams): ResolvedSpellLoadoutResult {
  const {
    spec,
    classDef,
    effectiveCasterLevel,
    sysContent,
    alignment,
    deityAlignment,
    prohibitedSchools = [],
    expandedSpellLevels,
    maxSpellLevelOverride
  } = params;

  if (effectiveCasterLevel <= 0 || classDef.castingMode === 'none' || classDef.castingTradition === 'none') {
    return { knownSpellIds: [] };
  }

  const clampedLevel = Math.max(1, Math.min(classDef.maxLevel, Math.floor(effectiveCasterLevel)));
  const row = getClassLevelRow(classDef, clampedLevel);
  const rawQuotas = row?.spellsKnown ?? row?.spellsPerDay;
  if (!rawQuotas) {
    return { knownSpellIds: [] };
  }

  const quotasByLevel = new Map<number, number>();
  let maxLvl = -1;
  for (const [lvlKey, rawCount] of Object.entries(rawQuotas)) {
    const lvl = Number(lvlKey);
    if (Number.isNaN(lvl) || lvl < 0 || rawCount <= 0) continue;
    if (maxSpellLevelOverride !== undefined && lvl > maxSpellLevelOverride) continue;
    quotasByLevel.set(lvl, rawCount);
    if (lvl > maxLvl) maxLvl = lvl;
  }
  if (maxLvl < 0) {
    return { knownSpellIds: [] };
  }

  const isSpellEligible = (spell: DnD35SpellDefinition): number | undefined => {
    if (prohibitedSchools.includes(spell.school as DnD35SpellSchool)) return undefined;
    const alignRes = isSpellAlignmentAllowedForActor(spell, classDef.id, alignment, {
      classDef,
      ...(deityAlignment !== undefined ? { deityAlignment } : {})
    });
    if (!alignRes.allowed) return undefined;
    const spellLvl = resolveSpellLevelForActorClass(
      spell,
      classDef.id,
      expandedSpellLevels,
      classDef.spellListAliasIds
    );
    if (spellLvl === undefined || (quotasByLevel.get(spellLvl) ?? 0) <= 0) return undefined;
    return spellLvl;
  };

  const pickedSet = new Set<string>();
  const pickedByLevel = new Map<number, string[]>();
  const addPicked = (spellId: string, spellLvl: number): boolean => {
    if (pickedSet.has(spellId)) return false;
    const quota = quotasByLevel.get(spellLvl) ?? 0;
    const bucket = pickedByLevel.get(spellLvl) ?? [];
    if (bucket.length >= quota) return false;
    pickedSet.add(spellId);
    bucket.push(spellId);
    pickedByLevel.set(spellLvl, bucket);
    return true;
  };

  for (const guaranteedId of spec?.guaranteedSpells ?? []) {
    const spell = sysContent.spells[guaranteedId];
    if (!spell) continue;
    const spellLvl = isSpellEligible(spell);
    if (spellLvl === undefined) continue;
    addPicked(guaranteedId, spellLvl);
  }

  const schoolWeights = spec?.schoolWeights;
  const fallbackToClassList = spec?.fallbackToClassList ?? true;
  const levelsAsc = Array.from(quotasByLevel.keys()).sort((a, b) => a - b);

  for (const lvl of levelsAsc) {
    const quota = quotasByLevel.get(lvl) ?? 0;
    const currentCount = (): number => pickedByLevel.get(lvl)?.length ?? 0;
    if (currentCount() >= quota) continue;

    const weights: Record<string, number> = {};
    for (const entry of spec?.weightedPool ?? []) {
      const spell = sysContent.spells[entry.spellId];
      if (!spell || pickedSet.has(spell.id)) continue;
      const spellLvl = isSpellEligible(spell);
      if (spellLvl !== lvl) continue;
      const schoolFactor = schoolWeights?.[spell.school] ?? 1;
      const effectiveWeight = entry.weight * schoolFactor;
      if (effectiveWeight > 0) {
        weights[spell.id] = Math.max(weights[spell.id] ?? 0, effectiveWeight);
      }
    }

    if (fallbackToClassList) {
      const allSpellsSorted = Object.values(sysContent.spells).sort((a, b) => a.id.localeCompare(b.id));
      for (const spell of allSpellsSorted) {
        if (pickedSet.has(spell.id) || weights[spell.id] !== undefined) continue;
        const spellLvl = isSpellEligible(spell);
        if (spellLvl !== lvl) continue;
        const fallbackWeight = schoolWeights?.[spell.school] ?? 1;
        if (fallbackWeight > 0) {
          weights[spell.id] = fallbackWeight;
        }
      }
    }

    while (currentCount() < quota) {
      const candidateIds = Object.keys(weights);
      if (candidateIds.length === 0) break;
      const chosenId = rng.getWeightedValue(weights) ?? candidateIds[0]!;
      delete weights[chosenId];
      addPicked(chosenId, lvl);
    }
  }

  const sortedIds: string[] = [];
  for (const lvl of levelsAsc) {
    const bucket = [...(pickedByLevel.get(lvl) ?? [])].sort((a, b) => a.localeCompare(b));
    sortedIds.push(...bucket);
  }
  return { knownSpellIds: sortedIds };
}
