import { isSpellOpposedToActorAlignmentPolicy } from '../combat/invariant_scaling.ts';
import type { DnD35Alignment, DnD35SpellSchool } from '../types/dnd35e.types.ts';
import {
  getLastLoadedDnD35SystemContent,
  type DnD35ClassDefinition,
  type DnD35SpellDefinition
} from '../types/dnd35e_system.types.ts';

/**
 * Checks whether a spell's alignment descriptors (`good`, `evil`, `lawful`, `chaotic`)
 * are permitted for a caster under `classDef.forbidOpposedAlignmentSpells` relative to actor
 * and optional deity alignment (PHB p. 33).
 */
export function isSpellAlignmentAllowedForActor(
  spell: DnD35SpellDefinition,
  classId: string,
  alignment?: DnD35Alignment,
  options?: {
    readonly classDef?: DnD35ClassDefinition | undefined;
    readonly deityAlignment?: DnD35Alignment | undefined;
  }
): { readonly allowed: boolean; readonly reason?: string } {
  const resolvedClassDef = options?.classDef ?? getLastLoadedDnD35SystemContent()?.classes?.[classId];
  return isSpellOpposedToActorAlignmentPolicy(spell, alignment, resolvedClassDef, options?.deityAlignment);
}

/**
 * Returns the spell level of a spell for a given class (or any owned domain), or `null` if not on the class list.
 */
export function getSpellLevelForClass(
  spell: DnD35SpellDefinition,
  classId: string,
  domainIds: ReadonlyArray<string> = [],
  actorAccessTags: ReadonlyArray<string> = [],
  domainRegistry?: Readonly<Record<string, { readonly domainSpells?: Readonly<Record<string, string>> } | undefined>>,
  expandedSpellLevels?: Readonly<Record<string, number>>,
  spellListAliasIds?: ReadonlyArray<string>
): number | null {
  let classLevel = spell.levelByClass[classId];
  if (classLevel === undefined) {
    const aliases = spellListAliasIds ?? getLastLoadedDnD35SystemContent()?.classes?.[classId]?.spellListAliasIds;
    if (aliases) {
      for (const aliasId of aliases) {
        const aliasLvl = spell.levelByClass[aliasId];
        if (aliasLvl !== undefined) {
          classLevel = aliasLvl;
          break;
        }
      }
    }
  }
  classLevel = classLevel ?? expandedSpellLevels?.[spell.id];
  if (classLevel !== undefined) return classLevel;
  if (domainIds.length > 0) {
    for (const domId of domainIds) {
      const domLvl = spell.levelByDomain[domId] ?? spell.levelByAccessTag?.[`domain:${domId}`];
      if (domLvl !== undefined) return domLvl;
      const domSpells = domainRegistry?.[domId]?.domainSpells;
      if (domSpells) {
        for (const [lvlKey, spId] of Object.entries(domSpells)) {
          if (spId === spell.id) {
            const parsed = Number(lvlKey);
            if (!Number.isNaN(parsed)) return parsed;
          }
        }
      }
    }
  }
  const classTagLvl = spell.levelByAccessTag?.[`class:${classId}`];
  if (classTagLvl !== undefined) return classTagLvl;
  if (actorAccessTags.length > 0 && spell.levelByAccessTag) {
    for (const tag of actorAccessTags) {
      const tagLvl = spell.levelByAccessTag[tag];
      if (tagLvl !== undefined) return tagLvl;
    }
  }
  return null;
}

/**
 * Checks whether a spell is legal for a character creation draft or level-up.
 */
export function isSpellSelectableForDraft(
  spell: DnD35SpellDefinition,
  classId: string,
  maxCastableLevel: number,
  prohibitedSchools: ReadonlyArray<DnD35SpellSchool> = [],
  domainIds: ReadonlyArray<string> = [],
  alignment?: DnD35Alignment,
  domainRegistry?: Readonly<Record<string, { readonly domainSpells?: Readonly<Record<string, string>> } | undefined>>,
  options?: {
    readonly classDef?: DnD35ClassDefinition | undefined;
    readonly deityAlignment?: DnD35Alignment | undefined;
    readonly expandedSpellLevels?: Readonly<Record<string, number>> | undefined;
  }
): { readonly selectable: boolean; readonly effectiveLevel: number | null; readonly reason?: string } {
  const effectiveLevel = getSpellLevelForClass(
    spell,
    classId,
    domainIds,
    [],
    domainRegistry,
    options?.expandedSpellLevels,
    options?.classDef?.spellListAliasIds
  );
  if (effectiveLevel === null) {
    return { selectable: false, effectiveLevel: null, reason: 'Not on class spell list' };
  }
  if (effectiveLevel > maxCastableLevel) {
    return { selectable: false, effectiveLevel, reason: `Requires spell level ${effectiveLevel} slots` };
  }
  if (prohibitedSchools.includes(spell.school as DnD35SpellSchool)) {
    return { selectable: false, effectiveLevel, reason: `Prohibited school (${spell.school})` };
  }
  const alignCheck = isSpellAlignmentAllowedForActor(spell, classId, alignment, options);
  if (!alignCheck.allowed) {
    return {
      selectable: false,
      effectiveLevel,
      ...(alignCheck.reason !== undefined ? { reason: alignCheck.reason } : {})
    };
  }
  return { selectable: true, effectiveLevel };
}

/**
 * Resolves the canonical spell acquisition mode for a class.
 */
export function resolveClassSpellAcquisitionMode(
  classDef: DnD35ClassDefinition | undefined
): 'none' | 'spellbook_scribed' | 'spontaneous_known' | 'prayerbook_full_list' | 'spontaneous_full_list' {
  if (!classDef || classDef.castingMode === 'none' || classDef.castingTradition === 'none') {
    return 'none';
  }
  if (classDef.spellAcquisitionMode) return classDef.spellAcquisitionMode;
  if (classDef.castingTradition === 'divine' && classDef.castingMode === 'prepared') {
    return 'prayerbook_full_list';
  }
  if (classDef.castingMode === 'spontaneous') return 'spontaneous_known';
  return 'spellbook_scribed';
}
