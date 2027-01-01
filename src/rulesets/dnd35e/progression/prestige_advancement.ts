import { DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import { dndFloor } from '../math/multipliers.ts';
import type { DnD35CharacterLevelRecord, HitDieTrack, PrestigeAdvancementSlotKey } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35ClassLevelRow } from '../types/dnd35e_system.types.ts';

export type { PrestigeAdvancementSlotKey };

/**
 * Looks up the exact progression row for a class at `classLevel` (1..maxLevel).
 *
 * @param classDef Class definition from System Content.
 * @param classLevel Target class level (1-indexed).
 * @returns The matching `DnD35ClassLevelRow`, or `undefined` if out of bounds.
 */
export function getClassLevelRow(classDef: DnD35ClassDefinition, classLevel: number): DnD35ClassLevelRow | undefined {
  const clamped = dndFloor(classLevel);
  if (clamped < 1) return undefined;
  return classDef.progression.find((row) => row.level === clamped);
}

/**
 * Builds a `HitDieTrack` for a character class at `classLevel`, reading exact BAB and base saves
 * from the class's level-by-level progression table.
 *
 * @param classDef Class definition from System Content.
 * @param classLevel Class level achieved (>= 1).
 * @returns Populated `HitDieTrack` with explicit table BAB and saves.
 */
export function buildHitDieTrackFromClass(classDef: DnD35ClassDefinition, classLevel: number): HitDieTrack {
  const clamped = Math.max(1, Math.min(classDef.maxLevel, dndFloor(classLevel)));
  const row = getClassLevelRow(classDef, clamped) ?? classDef.progression[classDef.progression.length - 1]!;
  const trackCategory: 'pc' | 'npc' | 'prestige' = classDef.isPrestige
    ? 'prestige'
    : classDef.isNpcClass
      ? 'npc'
      : 'pc';
  return {
    trackId: classDef.id,
    levels: clamped,
    hitDieSides: classDef.hitDieSides,
    babCurve: 'half',
    fortCurve: 'poor',
    refCurve: 'poor',
    willCurve: 'poor',
    skillPointsPerLevel: classDef.skillPointsPerLevel,
    explicitBab: row.bab,
    explicitFort: row.fortSave,
    explicitRef: row.refSave,
    explicitWill: row.willSave,
    trackCategory
  };
}

/** Describes a subsystem advancement choice slot required when taking a Prestige Class level. */
export interface PrestigeAdvancementSlot {
  readonly slotKey: PrestigeAdvancementSlotKey;
  readonly label: string;
  readonly eligibleClassIds: ReadonlyArray<string>;
}

const SUBSYSTEM_SLOT_LABEL: Readonly<Record<PrestigeAdvancementSlotKey, string>> = {
  arcane: 'Arcane Spellcasting Class (+1 Effective Level)',
  divine: 'Divine Spellcasting Class (+1 Effective Level)',
  any_spellcasting: 'Spellcasting Class (+1 Effective Level)',
  martial_initiator: 'Martial Initiator Class (Attaches Maneuvers / Readied Slots)',
  psionics: 'Psionic Manifesting Class (+1 Effective Level)',
  shadow_magic: 'Shadow Magic Class (+1 Effective Level)',
  pact_binding: 'Pact Binding Class (+1 Effective Level)',
  truenaming: 'Truenaming Class (+1 Effective Level)',
  incarnum: 'Meldshaping Class (+1 Effective Level)'
};

function isClassEligibleForSubsystemSlot(cls: DnD35ClassDefinition, slotKey: PrestigeAdvancementSlotKey): boolean {
  switch (slotKey) {
    case 'arcane':
      return cls.castingMode !== 'none' && cls.castingTradition === 'arcane';
    case 'divine':
      return cls.castingMode !== 'none' && cls.castingTradition === 'divine';
    case 'any_spellcasting':
      return cls.castingMode !== 'none' && cls.castingTradition !== 'none';
    case 'martial_initiator':
      return cls.initiatorProfile !== undefined && cls.initiatorProfile.deckMode !== 'attaches_to_existing';
    case 'psionics':
      return (
        cls.psionicProfile !== undefined ||
        Object.values(cls.featureDetails ?? {}).some(
          (detail) =>
            detail.scalingPoolContribution?.poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId ||
            detail.scalingPoolContribution?.poolId === DND35E_PSIONICS_KEY.ManifesterLevelPoolId ||
            detail.resourcePool?.poolId === DND35E_PSIONICS_KEY.PowerPointsPoolId
        )
      );
    case 'shadow_magic':
      return cls.shadowMagicProfile !== undefined;
    case 'pact_binding':
      return cls.pactBinderProfile !== undefined;
    case 'truenaming':
      return cls.truenamerProfile !== undefined;
    case 'incarnum':
      return cls.meldshaperProfile !== undefined;
  }
}

/** Extracts normalized subsystem slot keys advanced by a Prestige Class progression row. */
export function resolveRowSubsystemSlotKeys(
  row: DnD35ClassLevelRow | undefined
): ReadonlyArray<PrestigeAdvancementSlotKey> {
  if (!row) return [];
  const keys: PrestigeAdvancementSlotKey[] = [];
  if (row.advancesSubsystems) {
    for (const k of row.advancesSubsystems) {
      if (!keys.includes(k)) keys.push(k);
    }
  }
  const legacySpellMode = row.advancesSpellcasting;
  if (legacySpellMode === 'arcane' && !keys.includes('arcane')) {
    keys.push('arcane');
  } else if (legacySpellMode === 'divine' && !keys.includes('divine')) {
    keys.push('divine');
  } else if (legacySpellMode === 'both') {
    if (!keys.includes('arcane')) keys.push('arcane');
    if (!keys.includes('divine')) keys.push('divine');
  } else if (legacySpellMode === 'any' && !keys.includes('any_spellcasting')) {
    keys.push('any_spellcasting');
  }
  return keys;
}

/**
 * Resolves the required subsystem class selection slots for a Prestige Class at `nextPrcLevel`
 * across all D&D 3.5e subsystems (`arcane`, `divine`, `any_spellcasting`, `martial_initiator`,
 * `psionics`, `shadow_magic`, `pact_binding`, `truenaming`, `incarnum`).
 *
 * Includes both base classes and standalone-progression Prestige Classes (e.g. Assassin, Blackguard,
 * War Mind, Fist of Zuoken) while preventing a Prestige Class from advancing itself.
 *
 * @param tracks Owned HitDieTracks on the actor prior to or including the level.
 * @param prcDef Prestige Class definition.
 * @param nextPrcLevel Target class level in the Prestige Class (1..maxLevel).
 * @param classRegistry Full class registry.
 * @returns Array of advancement slots requiring a target subsystem class.
 */
export function getEligiblePrestigeAdvancementSlots(
  tracks: ReadonlyArray<{ readonly trackId: string; readonly levels: number }>,
  prcDef: DnD35ClassDefinition,
  nextPrcLevel: number,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>
): ReadonlyArray<PrestigeAdvancementSlot> {
  if (!prcDef.isPrestige) return [];
  const row = getClassLevelRow(prcDef, nextPrcLevel);
  const slotKeys = resolveRowSubsystemSlotKeys(row);
  if (slotKeys.length === 0) return [];

  const ownedOtherClasses = tracks
    .filter((t) => t.levels > 0 && t.trackId !== prcDef.id)
    .map((t) => classRegistry[t.trackId])
    .filter((c): c is DnD35ClassDefinition => c !== undefined);

  return slotKeys.map((slotKey) => ({
    slotKey,
    label: SUBSYSTEM_SLOT_LABEL[slotKey],
    eligibleClassIds: ownedOtherClasses.filter((c) => isClassEligibleForSubsystemSlot(c, slotKey)).map((c) => c.id)
  }));
}

/**
 * Computes the effective subsystem class level for a standalone subsystem class across all tracks,
 * adding the class's own levels plus any levels in other Prestige Classes whose `advancedPrestigeTargets`
 * (or auto-inferred single eligible slot) advance that class.
 *
 * @param tracks All active tracks on the actor.
 * @param baseClassDef The standalone class definition (base class or standalone-progression Prestige Class).
 * @param classRegistry The full class registry.
 * @param levelHistory Optional chronological level history with explicit Prestige target choices.
 * @param subsystemKey Optional specific slot key to filter matches against.
 * @returns Total effective level in this class's subsystem progression.
 */
export function computeEffectiveSubsystemClassLevel(
  tracks: ReadonlyArray<Pick<HitDieTrack, 'trackId' | 'levels'>>,
  baseClassDef: DnD35ClassDefinition,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  levelHistory?: ReadonlyArray<DnD35CharacterLevelRecord>,
  subsystemKey?: PrestigeAdvancementSlotKey | ReadonlyArray<PrestigeAdvancementSlotKey>
): number {
  const allowedKeys: ReadonlyArray<PrestigeAdvancementSlotKey> | undefined =
    subsystemKey === undefined ? undefined : Array.isArray(subsystemKey) ? subsystemKey : [subsystemKey];
  let effectiveLevel = 0;
  for (const track of tracks) {
    if (track.trackId === baseClassDef.id) {
      effectiveLevel += track.levels;
      continue;
    }
    const prcDef = classRegistry[track.trackId];
    if (!prcDef || !prcDef.isPrestige) continue;
    for (let lvl = 1; lvl <= track.levels; lvl++) {
      const row = getClassLevelRow(prcDef, lvl);
      const rowSlotKeys = resolveRowSubsystemSlotKeys(row);
      if (rowSlotKeys.length === 0) continue;
      if (allowedKeys !== undefined && !rowSlotKeys.some((k) => allowedKeys.includes(k))) continue;

      const explicitRec = levelHistory?.find((rec) => rec.classId === prcDef.id && rec.classLevel === lvl);
      const explicitTargets = explicitRec?.advancedPrestigeTargets;
      if (explicitTargets && Object.keys(explicitTargets).length > 0) {
        if (allowedKeys !== undefined) {
          if (allowedKeys.some((k) => explicitTargets[k] === baseClassDef.id)) {
            effectiveLevel += 1;
          }
        } else if (Object.values(explicitTargets).includes(baseClassDef.id)) {
          effectiveLevel += 1;
        }
        continue;
      }

      const slots = getEligiblePrestigeAdvancementSlots(tracks, prcDef, lvl, classRegistry);
      for (const slot of slots) {
        if (allowedKeys !== undefined && !allowedKeys.includes(slot.slotKey)) continue;
        if (slot.eligibleClassIds[0] === baseClassDef.id) {
          effectiveLevel += 1;
        }
      }
    }
  }
  return effectiveLevel;
}

const SPELLCASTING_SLOT_KEYS: ReadonlyArray<PrestigeAdvancementSlotKey> = ['arcane', 'divine', 'any_spellcasting'];

/**
 * Computes the effective class casting level for a base casting class across all tracks,
 * adding base class levels plus any levels in Prestige Classes that advance this class's spellcasting.
 *
 * @param tracks All active tracks on the actor.
 * @param baseClassDef The base casting class definition.
 * @param classRegistry The full class registry.
 * @param levelHistory Optional chronological level history with explicit Prestige target choices.
 * @returns Total effective caster level in this class's spell progression.
 */
export function computeEffectiveClassCastingLevel(
  tracks: ReadonlyArray<HitDieTrack>,
  baseClassDef: DnD35ClassDefinition,
  classRegistry: Readonly<Record<string, DnD35ClassDefinition>>,
  levelHistory?: ReadonlyArray<DnD35CharacterLevelRecord>
): number {
  if (baseClassDef.castingTradition === 'none' || baseClassDef.castingMode === 'none') {
    return 0;
  }
  const castingKeys: ReadonlyArray<PrestigeAdvancementSlotKey> =
    baseClassDef.castingTradition === 'arcane'
      ? ['arcane', 'any_spellcasting']
      : baseClassDef.castingTradition === 'divine'
        ? ['divine', 'any_spellcasting']
        : SPELLCASTING_SLOT_KEYS;
  return computeEffectiveSubsystemClassLevel(tracks, baseClassDef, classRegistry, levelHistory, castingKeys);
}
