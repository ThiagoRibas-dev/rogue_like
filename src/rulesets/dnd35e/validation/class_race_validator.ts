import type { ValidationError } from '../../../types/ruleset.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { validatePrerequisiteNodeReferences } from './prerequisite_validator.ts';

export { validatePrerequisiteNodeReferences };

/**
 * Validates classes, domains, races, templates, and legacy archetypes in `DnD35SystemContent`.
 *
 * @param sys The parsed `DnD35SystemContent` object.
 * @param errors Accumulator array for validation errors.
 */
export function validateDnD35eClassesRacesTemplates(
  sys: Readonly<DnD35SystemContent>,
  errors: ValidationError[]
): void {
  // 1. Validate Classes: ID parity, 1..maxLevel progression table continuity, monotonicity, ACFs, prerequisites
  for (const [classKey, classDef] of Object.entries(sys.classes)) {
    if (classDef.id !== classKey) {
      errors.push({
        path: `systemContent.classes.${classKey}.id`,
        message: `Class key "${classKey}" does not match inner id "${classDef.id}".`,
        severity: 'error'
      });
    }
    if (classDef.progression.length !== classDef.maxLevel) {
      errors.push({
        path: `systemContent.classes.${classKey}.progression`,
        message: `Class "${classKey}" progression length (${classDef.progression.length}) must equal maxLevel (${classDef.maxLevel}).`,
        severity: 'error'
      });
    }
    const grantedFeatures = new Set<string>();
    for (let i = 0; i < classDef.progression.length; i++) {
      const row = classDef.progression[i]!;
      const expectedLevel = i + 1;
      if (row.level !== expectedLevel) {
        errors.push({
          path: `systemContent.classes.${classKey}.progression[${i}].level`,
          message: `Class "${classKey}" progression row at index ${i} must have level ${expectedLevel} (got ${row.level}).`,
          severity: 'error'
        });
      }
      if (i > 0) {
        const prev = classDef.progression[i - 1]!;
        const isDecreasing =
          row.bab < prev.bab ||
          row.fortSave < prev.fortSave ||
          row.refSave < prev.refSave ||
          row.willSave < prev.willSave;
        if (isDecreasing) {
          errors.push({
            path: `systemContent.classes.${classKey}.progression[${i}]`,
            message: `Class "${classKey}" level ${row.level} has decreasing BAB or base save compared to level ${prev.level}.`,
            severity: 'error'
          });
        }
      }
      for (const feat of row.features) {
        grantedFeatures.add(feat);
        const hasDetail = classDef.featureDetails && classDef.featureDetails[feat] !== undefined;
        const hasFeat = sys.feats && sys.feats[feat] !== undefined;
        if (!hasDetail && !hasFeat) {
          errors.push({
            path: `systemContent.classes.${classKey}.progression[${i}].features`,
            message: `Class "${classKey}" level ${row.level} grants feature "${feat}" which is missing from both class featureDetails and systemContent.feats.`,
            severity: 'error'
          });
        }
      }
    }

    for (const acf of classDef.acfSwaps) {
      if (acf.level < 1 || acf.level > classDef.maxLevel) {
        errors.push({
          path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.level`,
          message: `ACF "${acf.acfId}" on class "${classKey}" has level ${acf.level} outside 1..${classDef.maxLevel}.`,
          severity: 'error'
        });
      }
      if (!grantedFeatures.has(acf.replacesFeature)) {
        errors.push({
          path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.replacesFeature`,
          message: `ACF "${acf.acfId}" on class "${classKey}" replaces feature "${acf.replacesFeature}" which is never granted in progression.`,
          severity: 'error'
        });
      }
      for (const extraFeat of acf.alsoReplacesFeatures ?? []) {
        if (!grantedFeatures.has(extraFeat)) {
          errors.push({
            path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.alsoReplacesFeatures`,
            message: `ACF "${acf.acfId}" on class "${classKey}" also replaces feature "${extraFeat}" which is never granted in progression.`,
            severity: 'error'
          });
        }
      }
      const hasFeatureDetail = classDef.featureDetails && classDef.featureDetails[acf.grantedFeature] !== undefined;
      const hasFeatEntry = sys.feats && sys.feats[acf.grantedFeature] !== undefined;
      if (!hasFeatureDetail && !hasFeatEntry) {
        errors.push({
          path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.grantedFeature`,
          message: `ACF "${acf.acfId}" on class "${classKey}" grants feature "${acf.grantedFeature}" which is missing from both class featureDetails and systemContent.feats.`,
          severity: 'error'
        });
      }
      for (const [sIdx, stage] of (acf.stagedSwaps ?? []).entries()) {
        if (stage.level < 1 || stage.level > classDef.maxLevel) {
          errors.push({
            path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.stagedSwaps[${sIdx}].level`,
            message: `ACF "${acf.acfId}" stage at index ${sIdx} on class "${classKey}" has level ${stage.level} outside 1..${classDef.maxLevel}.`,
            severity: 'error'
          });
        }
        if (stage.replacesFeature && !grantedFeatures.has(stage.replacesFeature)) {
          errors.push({
            path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.stagedSwaps[${sIdx}].replacesFeature`,
            message: `ACF "${acf.acfId}" stage replaces feature "${stage.replacesFeature}" which is never granted in progression.`,
            severity: 'error'
          });
        }
        const stageHasDetail = classDef.featureDetails && classDef.featureDetails[stage.grantedFeature] !== undefined;
        const stageHasFeat = sys.feats && sys.feats[stage.grantedFeature] !== undefined;
        if (!stageHasDetail && !stageHasFeat) {
          errors.push({
            path: `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.stagedSwaps[${sIdx}].grantedFeature`,
            message: `ACF "${acf.acfId}" stage grants feature "${stage.grantedFeature}" missing from featureDetails and feats.`,
            severity: 'error'
          });
        }
      }
      if (acf.prerequisites) {
        validatePrerequisiteNodeReferences(
          acf.prerequisites,
          `systemContent.classes.${classKey}.acfSwaps.${acf.acfId}.prerequisites`,
          sys,
          errors
        );
      }
    }

    if (classDef.prerequisites) {
      validatePrerequisiteNodeReferences(
        classDef.prerequisites,
        `systemContent.classes.${classKey}.prerequisites`,
        sys,
        errors
      );
    }

    for (const skillId of classDef.classSkills) {
      if (skillId !== 'all' && !sys.skills[skillId]) {
        errors.push({
          path: `systemContent.classes.${classKey}.classSkills`,
          message: `Class "${classKey}" references unknown classSkill "${skillId}".`,
          severity: 'error'
        });
      }
    }

    if (classDef.initiatorProfile) {
      const prof = classDef.initiatorProfile;
      for (const swapLvl of prof.swapManeuverAtLevels) {
        if (swapLvl < 1 || swapLvl > classDef.maxLevel) {
          errors.push({
            path: `systemContent.classes.${classKey}.initiatorProfile.swapManeuverAtLevels`,
            message: `Class "${classKey}" swapManeuverAtLevels contains level ${swapLvl} outside 1..${classDef.maxLevel}.`,
            severity: 'error'
          });
        }
      }
      for (let lvl = 1; lvl <= classDef.maxLevel; lvl++) {
        const key = String(lvl);
        const known = prof.maneuversKnownByLevel[key];
        const readied = prof.maneuversReadiedByLevel[key];
        const granted = prof.maneuversGrantedByLevel?.[key];
        if (known !== undefined && readied !== undefined && readied > known) {
          errors.push({
            path: `systemContent.classes.${classKey}.initiatorProfile.maneuversReadiedByLevel.${key}`,
            message: `Class "${classKey}" level ${lvl} maneuversReadied (${readied}) exceeds maneuversKnown (${known}).`,
            severity: 'error'
          });
        }
        if (readied !== undefined && granted !== undefined && granted > readied) {
          errors.push({
            path: `systemContent.classes.${classKey}.initiatorProfile.maneuversGrantedByLevel.${key}`,
            message: `Class "${classKey}" level ${lvl} maneuversGranted (${granted}) exceeds maneuversReadied (${readied}).`,
            severity: 'error'
          });
        }
      }
    }

    if (classDef.meldshaperProfile) {
      const mp = classDef.meldshaperProfile;
      for (let lvl = 1; lvl <= classDef.maxLevel; lvl++) {
        const key = String(lvl);
        if (mp.soulmeldsByClassLevel[key] === undefined) {
          errors.push({
            path: `systemContent.classes.${classKey}.meldshaperProfile.soulmeldsByClassLevel.${key}`,
            message: `Class "${classKey}" meldshaperProfile is missing soulmeldsByClassLevel entry for level ${lvl}.`,
            severity: 'error'
          });
        }
        if (mp.essentiaByClassLevel[key] === undefined) {
          errors.push({
            path: `systemContent.classes.${classKey}.meldshaperProfile.essentiaByClassLevel.${key}`,
            message: `Class "${classKey}" meldshaperProfile is missing essentiaByClassLevel entry for level ${lvl}.`,
            severity: 'error'
          });
        }
        if (mp.chakraBindsByClassLevel[key] === undefined) {
          errors.push({
            path: `systemContent.classes.${classKey}.meldshaperProfile.chakraBindsByClassLevel.${key}`,
            message: `Class "${classKey}" meldshaperProfile is missing chakraBindsByClassLevel entry for level ${lvl}.`,
            severity: 'error'
          });
        }
      }
      for (const lvlStr of Object.keys(mp.unlockedChakrasByClassLevel)) {
        const lvl = Number(lvlStr);
        if (Number.isNaN(lvl) || lvl < 1 || lvl > classDef.maxLevel) {
          errors.push({
            path: `systemContent.classes.${classKey}.meldshaperProfile.unlockedChakrasByClassLevel.${lvlStr}`,
            message: `Class "${classKey}" meldshaperProfile unlockedChakras level "${lvlStr}" outside 1..${classDef.maxLevel}.`,
            severity: 'error'
          });
        }
      }
    }
  }

  // 2. Validate Domains: ID parity & classSkillsAdded
  for (const [domKey, domDef] of Object.entries(sys.domains)) {
    if (domDef.id !== domKey) {
      errors.push({
        path: `systemContent.domains.${domKey}.id`,
        message: `Domain key "${domKey}" does not match inner id "${domDef.id}".`,
        severity: 'error'
      });
    }
    for (const skillId of domDef.classSkillsAdded) {
      if (!sys.skills[skillId]) {
        errors.push({
          path: `systemContent.domains.${domKey}.classSkillsAdded`,
          message: `Domain "${domKey}" references unknown skill "${skillId}" in classSkillsAdded.`,
          severity: 'error'
        });
      }
    }
    if (Object.keys(sys.spells).length > 0) {
      for (const [lvlKey, spellId] of Object.entries(domDef.domainSpells)) {
        if (!sys.spells[spellId]) {
          errors.push({
            path: `systemContent.domains.${domKey}.domainSpells.${lvlKey}`,
            message: `Domain "${domKey}" level ${lvlKey} references unknown spell "${spellId}".`,
            severity: 'error'
          });
        }
      }
    }
  }

  // 3. Validate Races: ID parity, favoredClass reference, creatureType reference, defaultClassLevels, rhdProgression tiers
  for (const [raceKey, raceDef] of Object.entries(sys.races)) {
    if (raceDef.id !== raceKey) {
      errors.push({
        path: `systemContent.races.${raceKey}.id`,
        message: `Race key "${raceKey}" does not match inner id "${raceDef.id}".`,
        severity: 'error'
      });
    }
    if (raceDef.favoredClass !== 'any' && !sys.classes[raceDef.favoredClass]) {
      errors.push({
        path: `systemContent.races.${raceKey}.favoredClass`,
        message: `Race "${raceKey}" references unknown favoredClass "${raceDef.favoredClass}".`,
        severity: 'error'
      });
    }
    if (!sys.creatureTypes[raceDef.creatureType]) {
      errors.push({
        path: `systemContent.races.${raceKey}.creatureType`,
        message: `Race "${raceKey}" references unknown creatureType "${raceDef.creatureType}".`,
        severity: 'error'
      });
    }
    for (const cl of raceDef.defaultClassLevels) {
      if (!sys.classes[cl.classId]) {
        errors.push({
          path: `systemContent.races.${raceKey}.defaultClassLevels`,
          message: `Race "${raceKey}" references unknown class "${cl.classId}" in defaultClassLevels.`,
          severity: 'error'
        });
      }
    }
    for (const eq of raceDef.defaultEquipment ?? []) {
      if (!sys.items[eq.itemId]) {
        errors.push({
          path: `systemContent.races.${raceKey}.defaultEquipment`,
          message: `Race "${raceKey}" references unknown item "${eq.itemId}" in defaultEquipment.`,
          severity: 'error'
        });
      }
    }
    const tiers = raceDef.rhdProgression?.tiers ?? [];
    for (let i = 0; i < tiers.length; i++) {
      const tier = tiers[i]!;
      if (tier.tierIndex !== i + 1) {
        errors.push({
          path: `systemContent.races.${raceKey}.rhdProgression.tiers[${i}].tierIndex`,
          message: `Race "${raceKey}" progression tier at index ${i} must have tierIndex ${i + 1} (got ${tier.tierIndex}).`,
          severity: 'error'
        });
      }
    }
  }

  // 4. Validate Templates: ID parity, targetCreatureTypes, convertTypeMap & prerequisites references
  for (const [tmplKey, tmplDef] of Object.entries(sys.templates)) {
    if (tmplDef.templateId !== tmplKey) {
      errors.push({
        path: `systemContent.templates.${tmplKey}.templateId`,
        message: `Template key "${tmplKey}" does not match inner templateId "${tmplDef.templateId}".`,
        severity: 'error'
      });
    }
    for (const ct of tmplDef.targetCreatureTypes ?? []) {
      if (!sys.creatureTypes[ct]) {
        errors.push({
          path: `systemContent.templates.${tmplKey}.targetCreatureTypes`,
          message: `Template "${tmplKey}" references unknown targetCreatureType "${ct}".`,
          severity: 'error'
        });
      }
    }
    for (const [fromType, toType] of Object.entries(tmplDef.convertTypeMap ?? {})) {
      if (!sys.creatureTypes[fromType] || !sys.creatureTypes[toType]) {
        errors.push({
          path: `systemContent.templates.${tmplKey}.convertTypeMap`,
          message: `Template "${tmplKey}" convertTypeMap references unknown creatureType (${fromType} -> ${toType}).`,
          severity: 'error'
        });
      }
    }
    if (tmplDef.prerequisites) {
      validatePrerequisiteNodeReferences(
        tmplDef.prerequisites,
        `systemContent.templates.${tmplKey}.prerequisites`,
        sys,
        errors
      );
    }
  }

  // 5. Validate Archetypes (legacy/optional): ID parity, creatureType reference
  for (const [archKey, archDef] of Object.entries(sys.archetypes)) {
    if (archDef.archetypeId !== archKey) {
      errors.push({
        path: `systemContent.archetypes.${archKey}.archetypeId`,
        message: `Archetype key "${archKey}" does not match inner archetypeId "${archDef.archetypeId}".`,
        severity: 'error'
      });
    }
    if (archDef.creatureType && !sys.creatureTypes[archDef.creatureType]) {
      errors.push({
        path: `systemContent.archetypes.${archKey}.creatureType`,
        message: `Archetype "${archKey}" references unknown creatureType "${archDef.creatureType}".`,
        severity: 'error'
      });
    }
    for (const eq of archDef.defaultEquipment ?? []) {
      if (!sys.items[eq.itemId]) {
        errors.push({
          path: `systemContent.archetypes.${archKey}.defaultEquipment`,
          message: `Archetype "${archKey}" references unknown item "${eq.itemId}" in defaultEquipment.`,
          severity: 'error'
        });
      }
    }
  }
}
