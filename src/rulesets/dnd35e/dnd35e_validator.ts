import type { CampaignData } from '../../types/campaign.types.ts';
import { VALID_INVARIANT_CONDITION_RULES } from '../../types/components/actor_components.types.ts';
import type { ValidationError } from '../../types/ruleset.types.ts';
import { getDnD35Archetype } from './archetype_resolver.ts';
import { isDnD35PoisonQualityToken } from './afflictions/affliction_qualities.ts';
import { STARTING_EQUIPMENT_PACKAGES } from './builder/starting_packages.ts';
import { type DnD35SystemContent, DnD35SystemContentSchema } from './types/dnd35e_system.types.ts';
import {
  validateDnD35eClassesRacesTemplates,
  validatePrerequisiteNodeReferences
} from './validation/class_race_validator.ts';

export * from './validation/class_race_validator.ts';

/**
 * Validates inner ID parity and structural/referential integrity across parsed `DnD35SystemContent`.
 *
 * @param sys The parsed `DnD35SystemContent` object.
 * @returns Array of validation errors.
 */
export function validateDnD35eSystemContentIntegrity(
  sys: Readonly<DnD35SystemContent>
): ReadonlyArray<ValidationError> {
  const errors: ValidationError[] = [];

  const aliasClassIds = new Set<string>();
  for (const clsDef of Object.values(sys.classes)) {
    for (const aliasId of clsDef.spellListAliasIds) {
      aliasClassIds.add(aliasId);
    }
  }

  validateDnD35eClassesRacesTemplates(sys, errors);

  // 6. Validate Feats, Spells, Skills, CreatureTypes & Subtypes: ID parity & Prerequisite AST
  for (const [featKey, featDef] of Object.entries(sys.feats)) {
    if (featDef.id !== featKey) {
      errors.push({
        path: `systemContent.feats.${featKey}.id`,
        message: `Feat key "${featKey}" does not match inner id "${featDef.id}".`,
        severity: 'error'
      });
    }
    if (featDef.prerequisites) {
      validatePrerequisiteNodeReferences(
        featDef.prerequisites,
        `systemContent.feats.${featKey}.prerequisites`,
        sys,
        errors
      );
    }
    if (featDef.skillCheckCombatBonus && Object.keys(sys.skills).length > 0) {
      const prefix = featDef.skillCheckCombatBonus.skillPrefix;
      const hasMatchingStudiedSkill = Object.values(sys.skills).some(
        (s) => s.id.startsWith(prefix) && s.studiedCreatureTags.length > 0
      );
      if (!hasMatchingStudiedSkill) {
        errors.push({
          path: `systemContent.feats.${featKey}.skillCheckCombatBonus.skillPrefix`,
          message: `Feat "${featKey}" skillCheckCombatBonus skillPrefix "${prefix}" matches no skills with studiedCreatureTags.`,
          severity: 'error'
        });
      }
    }
    const ravageAffId = featDef.ravageEffect?.afflictionId;
    if (
      ravageAffId !== undefined &&
      (Object.keys(sys.diseases ?? {}).length > 0 || Object.keys(sys.poisons ?? {}).length > 0) &&
      !sys.diseases?.[ravageAffId] &&
      !sys.poisons?.[ravageAffId]
    ) {
      errors.push({
        path: `systemContent.feats.${featKey}.ravageEffect.afflictionId`,
        message: `Feat "${featKey}" ravageEffect references unknown affliction "${ravageAffId}".`,
        severity: 'error'
      });
    }
    validateFeatExpansionsAndSkillOverrides(featKey, featDef, aliasClassIds, sys, errors);
  }

  for (const [trickKey, trickDef] of Object.entries(sys.skillTricks ?? {})) {
    if (trickDef.id !== trickKey) {
      errors.push({
        path: `systemContent.skillTricks.${trickKey}.id`,
        message: `SkillTrick key "${trickKey}" does not match inner id "${trickDef.id}".`,
        severity: 'error'
      });
    }
    if (trickDef.prerequisites) {
      validatePrerequisiteNodeReferences(
        trickDef.prerequisites,
        `systemContent.skillTricks.${trickKey}.prerequisites`,
        sys,
        errors
      );
    }
  }

  for (const [maneuverKey, maneuverDef] of Object.entries(sys.maneuvers ?? {})) {
    if (maneuverDef.id !== maneuverKey) {
      errors.push({
        path: `systemContent.maneuvers.${maneuverKey}.id`,
        message: `Maneuver key "${maneuverKey}" does not match inner id "${maneuverDef.id}".`,
        severity: 'error'
      });
    }
    if (maneuverDef.prerequisites) {
      validatePrerequisiteNodeReferences(
        maneuverDef.prerequisites,
        `systemContent.maneuvers.${maneuverKey}.prerequisites`,
        sys,
        errors
      );
    }
  }

  for (const [enhKey, enhDef] of Object.entries(sys.itemEnhancements ?? {})) {
    if (enhDef.id !== enhKey) {
      errors.push({
        path: `systemContent.itemEnhancements.${enhKey}.id`,
        message: `Item enhancement key "${enhKey}" does not match inner id "${enhDef.id}".`,
        severity: 'error'
      });
    }
    for (const synId of enhDef.synergyPrerequisiteIds ?? []) {
      if (!sys.itemEnhancements?.[synId]) {
        errors.push({
          path: `systemContent.itemEnhancements.${enhKey}.synergyPrerequisiteIds`,
          message: `Item enhancement "${enhKey}" references missing synergy prerequisite "${synId}".`,
          severity: 'error'
        });
      }
    }
  }

  for (const [itemKey, itemDef] of Object.entries(sys.items ?? {})) {
    if (itemDef.id !== itemKey) {
      errors.push({
        path: `systemContent.items.${itemKey}.id`,
        message: `Item key "${itemKey}" does not match inner id "${itemDef.id}".`,
        severity: 'error'
      });
    }
    if (itemDef.baseItemId !== undefined) {
      if (!sys.items[itemDef.baseItemId]) {
        errors.push({
          path: `systemContent.items.${itemKey}.baseItemId`,
          message: `Item "${itemKey}" references non-existent baseItemId "${itemDef.baseItemId}".`,
          severity: 'error'
        });
      }
    }
    const enhancements = itemDef.magicalProperties?.enhancements ?? [];
    for (const enhId of enhancements) {
      if (sys.itemEnhancements && !sys.itemEnhancements[enhId]) {
        errors.push({
          path: `systemContent.items.${itemKey}.magicalProperties.enhancements`,
          message: `Item "${itemKey}" references non-existent item enhancement "${enhId}".`,
          severity: 'error'
        });
      }
    }
    const coatingPoisonId = itemDef.coating?.poisonId;
    if (coatingPoisonId !== undefined && Object.keys(sys.poisons ?? {}).length > 0 && !sys.poisons?.[coatingPoisonId]) {
      errors.push({
        path: `systemContent.items.${itemKey}.coating.poisonId`,
        message: `Item "${itemKey}" references unknown poison "${coatingPoisonId}".`,
        severity: 'error'
      });
    }
  }

  for (const [spellKey, spellDef] of Object.entries(sys.spells)) {
    if (spellDef.id !== spellKey) {
      errors.push({
        path: `systemContent.spells.${spellKey}.id`,
        message: `Spell key "${spellKey}" does not match inner id "${spellDef.id}".`,
        severity: 'error'
      });
    }
    for (const classId of Object.keys(spellDef.levelByClass)) {
      if (!sys.classes[classId]) {
        errors.push({
          path: `systemContent.spells.${spellKey}.levelByClass.${classId}`,
          message: `Spell "${spellKey}" references unknown class "${classId}" in levelByClass.`,
          severity: 'error'
        });
      }
    }
    for (const domId of Object.keys(spellDef.levelByDomain)) {
      if (!sys.domains[domId]) {
        errors.push({
          path: `systemContent.spells.${spellKey}.levelByDomain.${domId}`,
          message: `Spell "${spellKey}" references unknown domain "${domId}" in levelByDomain.`,
          severity: 'error'
        });
      }
    }
    for (const accessTag of Object.keys(spellDef.levelByAccessTag ?? {})) {
      if (accessTag.startsWith('class:')) {
        const clsId = accessTag.slice('class:'.length);
        if (!sys.classes[clsId]) {
          errors.push({
            path: `systemContent.spells.${spellKey}.levelByAccessTag.${accessTag}`,
            message: `Spell "${spellKey}" references unknown class "${clsId}" in levelByAccessTag.`,
            severity: 'error'
          });
        }
      } else if (accessTag.startsWith('domain:')) {
        const domId = accessTag.slice('domain:'.length);
        if (!sys.domains[domId]) {
          errors.push({
            path: `systemContent.spells.${spellKey}.levelByAccessTag.${accessTag}`,
            message: `Spell "${spellKey}" references unknown domain "${domId}" in levelByAccessTag.`,
            severity: 'error'
          });
        }
      }
    }
    for (const unit of spellDef.effectUnits) {
      if (unit.type === 'summon') {
        for (const entry of unit.summonPool) {
          const entryRaceId = entry.raceId;
          if (entryRaceId && Object.keys(sys.races).length > 0 && !sys.races[entryRaceId]) {
            errors.push({
              path: `systemContent.spells.${spellKey}.effectUnits.${unit.unitId}.summonPool`,
              message: `Spell "${spellKey}" summon unit "${unit.unitId}" references unknown race "${entryRaceId}".`,
              severity: 'error'
            });
          }
          const tplIds = [...(entry.templateIds ?? []), ...(entry.templateId ? [entry.templateId] : [])];
          for (const tplId of tplIds) {
            if (Object.keys(sys.templates).length > 0 && !sys.templates[tplId]) {
              errors.push({
                path: `systemContent.spells.${spellKey}.effectUnits.${unit.unitId}.summonPool`,
                message: `Spell "${spellKey}" summon unit "${unit.unitId}" references unknown template "${tplId}".`,
                severity: 'error'
              });
            }
          }
        }
      } else if (unit.type === 'form_overlay') {
        for (const ct of unit.allowedCreatureTypes) {
          if (Object.keys(sys.creatureTypes).length > 0 && !sys.creatureTypes[ct]) {
            errors.push({
              path: `systemContent.spells.${spellKey}.effectUnits.${unit.unitId}.allowedCreatureTypes`,
              message: `Spell "${spellKey}" form_overlay unit "${unit.unitId}" references unknown creatureType "${ct}".`,
              severity: 'error'
            });
          }
        }
      } else if (unit.type === 'resurrection') {
        if (unit.reincarnateTableId && !sys.reincarnateTables?.[unit.reincarnateTableId]) {
          errors.push({
            path: `systemContent.spells.${spellKey}.effectUnits.${unit.unitId}.reincarnateTableId`,
            message: `Spell "${spellKey}" resurrection unit "${unit.unitId}" references unknown reincarnateTable "${unit.reincarnateTableId}".`,
            severity: 'error'
          });
        }
      } else if (unit.type === 'condition' && unit.afflictionId !== undefined) {
        const hasDiseases = Object.keys(sys.diseases ?? {}).length > 0;
        const hasPoisons = Object.keys(sys.poisons ?? {}).length > 0;
        if ((hasDiseases || hasPoisons) && !sys.diseases?.[unit.afflictionId] && !sys.poisons?.[unit.afflictionId]) {
          errors.push({
            path: `systemContent.spells.${spellKey}.effectUnits.${unit.unitId}.afflictionId`,
            message: `Spell "${spellKey}" condition unit "${unit.unitId}" references unknown affliction "${unit.afflictionId}".`,
            severity: 'error'
          });
        }
      }
    }
    validateWishAndLifecycleDescriptors(
      `systemContent.spells.${spellKey}`,
      `Spell "${spellKey}"`,
      spellDef.wishDescriptor,
      spellDef.effectLifecycle,
      sys,
      errors
    );
  }

  const D100_MIN = 1;
  const D100_MAX = 100;
  for (const [tableKey, tableDef] of Object.entries(sys.reincarnateTables ?? {})) {
    if (tableDef.id !== tableKey) {
      errors.push({
        path: `systemContent.reincarnateTables.${tableKey}.id`,
        message: `Reincarnate table key "${tableKey}" does not match inner id "${tableDef.id}".`,
        severity: 'error'
      });
    }
    const coveredRolls = new Set<number>();
    for (let idx = 0; idx < tableDef.entries.length; idx++) {
      const entry = tableDef.entries[idx]!;
      if (entry.minRoll > entry.maxRoll) {
        errors.push({
          path: `systemContent.reincarnateTables.${tableKey}.entries[${idx}]`,
          message: `Reincarnate table "${tableKey}" entry "${entry.label}" has minRoll (${entry.minRoll}) > maxRoll (${entry.maxRoll}).`,
          severity: 'error'
        });
      }
      if (Object.keys(sys.races).length > 0 && !sys.races[entry.raceId]) {
        errors.push({
          path: `systemContent.reincarnateTables.${tableKey}.entries[${idx}].raceId`,
          message: `Reincarnate table "${tableKey}" entry "${entry.label}" references unknown race "${entry.raceId}".`,
          severity: 'error'
        });
      }
      for (let roll = entry.minRoll; roll <= entry.maxRoll; roll++) {
        if (coveredRolls.has(roll)) {
          errors.push({
            path: `systemContent.reincarnateTables.${tableKey}.entries[${idx}]`,
            message: `Reincarnate table "${tableKey}" has overlapping d100 roll ${roll}.`,
            severity: 'error'
          });
          break;
        }
        coveredRolls.add(roll);
      }
    }
    for (let roll = D100_MIN; roll <= D100_MAX; roll++) {
      if (!coveredRolls.has(roll)) {
        errors.push({
          path: `systemContent.reincarnateTables.${tableKey}.entries`,
          message: `Reincarnate table "${tableKey}" is missing d100 roll coverage for ${roll}.`,
          severity: 'error'
        });
        break;
      }
    }
  }

  for (const [skillKey, skillDef] of Object.entries(sys.skills)) {
    if (skillDef.id !== skillKey) {
      errors.push({
        path: `systemContent.skills.${skillKey}.id`,
        message: `Skill key "${skillKey}" does not match inner id "${skillDef.id}".`,
        severity: 'error'
      });
    }
    for (const synSkillId of skillDef.synergyFromSkills) {
      if (!sys.skills[synSkillId]) {
        errors.push({
          path: `systemContent.skills.${skillKey}.synergyFromSkills`,
          message: `Skill "${skillKey}" references unknown synergy source skill "${synSkillId}".`,
          severity: 'error'
        });
      }
    }
    for (const action of skillDef.actions) {
      if (action.opposedBySkill && !sys.skills[action.opposedBySkill]) {
        errors.push({
          path: `systemContent.skills.${skillKey}.actions.${action.actionId}.opposedBySkill`,
          message: `Skill "${skillKey}" action "${action.actionId}" references unknown opposedBySkill "${action.opposedBySkill}".`,
          severity: 'error'
        });
      }
    }
  }

  for (const [ctKey, ctDef] of Object.entries(sys.creatureTypes)) {
    if (ctDef.typeId !== ctKey) {
      errors.push({
        path: `systemContent.creatureTypes.${ctKey}.typeId`,
        message: `CreatureType key "${ctKey}" does not match inner typeId "${ctDef.typeId}".`,
        severity: 'error'
      });
    }
  }

  for (const [subKey, subDef] of Object.entries(sys.subtypes)) {
    if (subDef.subtypeId !== subKey) {
      errors.push({
        path: `systemContent.subtypes.${subKey}.subtypeId`,
        message: `Subtype key "${subKey}" does not match inner subtypeId "${subDef.subtypeId}".`,
        severity: 'error'
      });
    }
  }

  for (const [meldKey, meldDef] of Object.entries(sys.soulmelds ?? {})) {
    if (meldDef.id !== meldKey) {
      errors.push({
        path: `systemContent.soulmelds.${meldKey}.id`,
        message: `Soulmeld key "${meldKey}" does not match inner id "${meldDef.id}".`,
        severity: 'error'
      });
    }
    if (meldDef.classLists.length === 0) {
      errors.push({
        path: `systemContent.soulmelds.${meldKey}.classLists`,
        message: `Soulmeld "${meldKey}" must belong to at least one meldshaping class list.`,
        severity: 'error'
      });
    }
    for (const boundChakra of Object.keys(meldDef.boundEffectsByChakra ?? {})) {
      if (!meldDef.chakras.includes(boundChakra as (typeof meldDef.chakras)[number])) {
        errors.push({
          path: `systemContent.soulmelds.${meldKey}.boundEffectsByChakra.${boundChakra}`,
          message: `Soulmeld "${meldKey}" defines bound effect for "${boundChakra}" which is not in its bindable chakras list.`,
          severity: 'error'
        });
      }
    }
  }

  for (const [powerKey, powerDef] of Object.entries(sys.psionicPowers ?? {})) {
    if (powerDef.id !== powerKey) {
      errors.push({
        path: `systemContent.psionicPowers.${powerKey}.id`,
        message: `Psionic power key "${powerKey}" does not match inner id "${powerDef.id}".`,
        severity: 'error'
      });
    }
    validateWishAndLifecycleDescriptors(
      `systemContent.psionicPowers.${powerKey}`,
      `Psionic power "${powerKey}"`,
      powerDef.wishDescriptor,
      powerDef.effectLifecycle,
      sys,
      errors
    );
  }

  for (const [vestigeKey, vestigeDef] of Object.entries(sys.vestiges ?? {})) {
    if (vestigeDef.id !== vestigeKey) {
      errors.push({
        path: `systemContent.vestiges.${vestigeKey}.id`,
        message: `Vestige key "${vestigeKey}" does not match inner id "${vestigeDef.id}".`,
        severity: 'error'
      });
    }
  }

  for (const [mysteryKey, mysteryDef] of Object.entries(sys.shadowMysteries ?? {})) {
    if (mysteryDef.id !== mysteryKey) {
      errors.push({
        path: `systemContent.shadowMysteries.${mysteryKey}.id`,
        message: `Shadow mystery key "${mysteryKey}" does not match inner id "${mysteryDef.id}".`,
        severity: 'error'
      });
    }
  }

  for (const [utteranceKey, utteranceDef] of Object.entries(sys.truenameUtterances ?? {})) {
    if (utteranceDef.id !== utteranceKey) {
      errors.push({
        path: `systemContent.truenameUtterances.${utteranceKey}.id`,
        message: `Truename utterance key "${utteranceKey}" does not match inner id "${utteranceDef.id}".`,
        severity: 'error'
      });
    }
  }

  for (const [tplKey, tplDef] of Object.entries(sys.templates)) {
    for (const grants of Object.values(tplDef.plaUnlocksByHd ?? {})) {
      for (const grant of grants) {
        if (!sys.psionicPowers?.[grant.powerId]) {
          errors.push({
            path: `systemContent.templates.${tplKey}.plaUnlocksByHd`,
            message: `Template "${tplKey}" references unknown psionic power "${grant.powerId}" in plaUnlocksByHd.`,
            severity: 'error'
          });
        }
      }
    }
    if (Object.keys(sys.spells).length > 0) {
      for (const [hdKey, grants] of Object.entries(tplDef.slaUnlocksByHd ?? {})) {
        for (const grant of grants) {
          if (!sys.spells[grant.spellId]) {
            errors.push({
              path: `systemContent.templates.${tplKey}.slaUnlocksByHd.${hdKey}`,
              message: `Template "${tplKey}" references unknown spell "${grant.spellId}" in slaUnlocksByHd.`,
              severity: 'error'
            });
          }
        }
      }
    }
    if (tplDef.invariantProfile) {
      validateInvariantRuleList(
        tplDef.invariantProfile.watchedRules,
        `systemContent.templates.${tplKey}.invariantProfile.watchedRules`,
        errors
      );
      validateInvariantRuleList(
        tplDef.invariantProfile.temporaryScopeRules,
        `systemContent.templates.${tplKey}.invariantProfile.temporaryScopeRules`,
        errors
      );
      validateInvariantRuleList(
        tplDef.invariantProfile.fullScopeRules,
        `systemContent.templates.${tplKey}.invariantProfile.fullScopeRules`,
        errors
      );
    }
  }

  for (const [raceKey, raceDef] of Object.entries(sys.races)) {
    if (Object.keys(sys.spells).length > 0) {
      for (const [tierKey, grants] of Object.entries(raceDef.slaUnlocksByTier ?? {})) {
        for (const grant of grants) {
          if (!sys.spells[grant.spellId]) {
            errors.push({
              path: `systemContent.races.${raceKey}.slaUnlocksByTier.${tierKey}`,
              message: `Race "${raceKey}" references unknown spell "${grant.spellId}" in slaUnlocksByTier.`,
              severity: 'error'
            });
          }
        }
      }
      if (raceDef.innateSpellLoadout) {
        for (const sId of raceDef.innateSpellLoadout.guaranteedSpells) {
          if (!sys.spells[sId]) {
            errors.push({
              path: `systemContent.races.${raceKey}.innateSpellLoadout.guaranteedSpells`,
              message: `Race "${raceKey}" innateSpellLoadout.guaranteedSpells references unknown spell "${sId}".`,
              severity: 'error'
            });
          }
        }
        for (const entry of raceDef.innateSpellLoadout.weightedPool) {
          if (!sys.spells[entry.spellId]) {
            errors.push({
              path: `systemContent.races.${raceKey}.innateSpellLoadout.weightedPool`,
              message: `Race "${raceKey}" innateSpellLoadout.weightedPool references unknown spell "${entry.spellId}".`,
              severity: 'error'
            });
          }
        }
      }
    }
    const hasAfflictions = Object.keys(sys.poisons ?? {}).length > 0 || Object.keys(sys.diseases ?? {}).length > 0;
    if (hasAfflictions) {
      const raceRiders = raceDef.naturalWeapons.flatMap((nw) => nw.riders ?? []);
      for (const rider of raceRiders) {
        const refId = rider.afflictionId ?? rider.poisonId ?? rider.diseaseId;
        if (refId !== undefined && !sys.poisons?.[refId] && !sys.diseases?.[refId]) {
          errors.push({
            path: `systemContent.races.${raceKey}.naturalWeapons.riders.${rider.riderId}`,
            message: `Race "${raceKey}" rider "${rider.riderId}" references unknown affliction "${refId}".`,
            severity: 'error'
          });
        }
      }
    }
  }

  for (const [diseaseKey, diseaseDef] of Object.entries(sys.diseases ?? {})) {
    if (diseaseDef.id !== diseaseKey) {
      errors.push({
        path: `systemContent.diseases.${diseaseKey}.id`,
        message: `Disease key "${diseaseKey}" does not match inner id "${diseaseDef.id}".`,
        severity: 'error'
      });
    }
  }
  for (const [poisonKey, poisonDef] of Object.entries(sys.poisons ?? {})) {
    if (poisonDef.id !== poisonKey) {
      errors.push({
        path: `systemContent.poisons.${poisonKey}.id`,
        message: `Poison key "${poisonKey}" does not match inner id "${poisonDef.id}".`,
        severity: 'error'
      });
    }
    if (poisonDef.qualities) {
      for (const quality of poisonDef.qualities) {
        if (!isDnD35PoisonQualityToken(quality)) {
          errors.push({
            path: `systemContent.poisons.${poisonKey}.qualities`,
            message: `Poison "${poisonKey}" contains unknown quality token "${quality}".`,
            severity: 'error'
          });
        }
      }
    }
  }

  for (const [classKey, classDef] of Object.entries(sys.classes)) {
    for (const [featKey, detail] of Object.entries(classDef.featureDetails ?? {})) {
      if (!detail.invariantProfile) continue;
      validateInvariantRuleList(
        detail.invariantProfile.watchedRules,
        `systemContent.classes.${classKey}.featureDetails.${featKey}.invariantProfile.watchedRules`,
        errors
      );
      validateInvariantRuleList(
        detail.invariantProfile.temporaryScopeRules,
        `systemContent.classes.${classKey}.featureDetails.${featKey}.invariantProfile.temporaryScopeRules`,
        errors
      );
      validateInvariantRuleList(
        detail.invariantProfile.fullScopeRules,
        `systemContent.classes.${classKey}.featureDetails.${featKey}.invariantProfile.fullScopeRules`,
        errors
      );
    }
  }

  for (const [featKey, featDef] of Object.entries(sys.feats)) {
    if (!featDef.invariantProfile) continue;
    validateInvariantRuleList(
      featDef.invariantProfile.watchedRules,
      `systemContent.feats.${featKey}.invariantProfile.watchedRules`,
      errors
    );
    validateInvariantRuleList(
      featDef.invariantProfile.temporaryScopeRules,
      `systemContent.feats.${featKey}.invariantProfile.temporaryScopeRules`,
      errors
    );
    validateInvariantRuleList(
      featDef.invariantProfile.fullScopeRules,
      `systemContent.feats.${featKey}.invariantProfile.fullScopeRules`,
      errors
    );
  }

  for (const [spellKey, spellDef] of Object.entries(sys.spells)) {
    for (const unit of spellDef.effectUnits) {
      if (unit.type === 'penance_assignment') {
        validateInvariantRuleList(
          unit.watchedRules,
          `systemContent.spells.${spellKey}.effectUnits.${unit.unitId}.watchedRules`,
          errors
        );
      }
    }
  }

  /**
   * Epistemic Provenance Verification (`LifecycleProvenanceSchema` vs. `ContentSourceOriginSchema`):
   * `stageTables` and `speciesCompatibility` carry `LifecycleProvenanceSchema`
   * (`'canonical' | 'simulation_assumption' | 'homebrew'`) separately from copyright/source
   * metadata (`'srd' | 'non_srd' | 'homebrew'`). Canonical lifecycle tables MUST cite a concrete
   * `sourceReference` (e.g. `'SRD PHB p. 109'`, `'Draconomicon p. 142'`).
   */
  for (const [tableKey, tableDef] of Object.entries(sys.stageTables ?? {})) {
    if (
      tableDef.provenance === 'canonical' &&
      (!tableDef.sourceReference || tableDef.sourceReference.trim().length === 0)
    ) {
      errors.push({
        path: `systemContent.stageTables.${tableKey}.sourceReference`,
        message: `Stage table "${tableKey}" marked provenance="canonical" requires a non-empty sourceReference.`,
        severity: 'error'
      });
    }
  }
  for (const [ruleKey, ruleDef] of Object.entries(sys.speciesCompatibility ?? {})) {
    if (
      ruleDef.provenance === 'canonical' &&
      (!ruleDef.sourceReference || ruleDef.sourceReference.trim().length === 0)
    ) {
      errors.push({
        path: `systemContent.speciesCompatibility.${ruleKey}.sourceReference`,
        message: `Species compatibility rule "${ruleKey}" marked provenance="canonical" requires a non-empty sourceReference.`,
        severity: 'error'
      });
    }
  }

  return errors;
}

function validateInvariantRuleList(
  rules: ReadonlyArray<string> | undefined,
  path: string,
  errors: ValidationError[]
): void {
  if (!rules) return;
  for (const rule of rules) {
    if (!VALID_INVARIANT_CONDITION_RULES.has(rule)) {
      errors.push({
        path,
        message: `Unknown InvariantConditionRule "${rule}" (expected canonical entry from VALID_INVARIANT_CONDITION_RULES).`,
        severity: 'error'
      });
    }
  }
}

function validateFeatExpansionsAndSkillOverrides(
  featKey: string,
  featDef: DnD35SystemContent['feats'][string],
  aliasClassIds: ReadonlySet<string>,
  sys: Readonly<DnD35SystemContent>,
  errors: ValidationError[]
): void {
  const expansions = [...(featDef.spellListExpansions ?? []), ...(featDef.effectBundle?.spellListExpansions ?? [])];
  const hasDomains = Object.keys(sys.domains).length > 0;
  const hasClasses = Object.keys(sys.classes).length > 0;
  const hasSpells = Object.keys(sys.spells).length > 0;
  for (const exp of expansions) {
    if (hasDomains) {
      for (const domId of exp.sourceDomainIds) {
        if (!sys.domains[domId]) {
          errors.push({
            path: `systemContent.feats.${featKey}.spellListExpansions`,
            message: `Feat "${featKey}" spellListExpansions references unknown domain "${domId}".`,
            severity: 'error'
          });
        }
      }
    }
    if (hasClasses) {
      for (const clsId of exp.targetClassIds) {
        if (!sys.classes[clsId] && !aliasClassIds.has(clsId)) {
          errors.push({
            path: `systemContent.feats.${featKey}.spellListExpansions`,
            message: `Feat "${featKey}" spellListExpansions references unknown class "${clsId}".`,
            severity: 'error'
          });
        }
      }
    }
    if (hasSpells) {
      for (const spellList of Object.values(exp.spellIdsByLevel)) {
        for (const sId of spellList) {
          if (!sys.spells[sId]) {
            errors.push({
              path: `systemContent.feats.${featKey}.spellListExpansions`,
              message: `Feat "${featKey}" spellListExpansions references unknown spell "${sId}".`,
              severity: 'error'
            });
          }
        }
      }
    }
  }
  if (Object.keys(sys.skills).length > 0) {
    const overrides = [
      ...(featDef.skillActionCostOverrides ?? []),
      ...(featDef.effectBundle?.skillActionCostOverrides ?? [])
    ];
    for (const ovr of overrides) {
      if (!sys.skills[ovr.skillId]) {
        errors.push({
          path: `systemContent.feats.${featKey}.skillActionCostOverrides`,
          message: `Feat "${featKey}" skillActionCostOverrides references unknown skill "${ovr.skillId}".`,
          severity: 'error'
        });
      }
    }
  }
}

function validateWishAndLifecycleDescriptors(
  basePath: string,
  ownerLabel: string,
  wishDescriptor: DnD35SystemContent['spells'][string]['wishDescriptor'],
  effectLifecycle: DnD35SystemContent['spells'][string]['effectLifecycle'],
  sys: Readonly<DnD35SystemContent>,
  errors: ValidationError[]
): void {
  if (wishDescriptor) {
    const seenOptions = new Set<string>();
    for (const opt of wishDescriptor.options) {
      if (opt.optionId.trim().length === 0) {
        errors.push({
          path: `${basePath}.wishDescriptor.options`,
          message: `${ownerLabel} wishDescriptor contains an empty optionId.`,
          severity: 'error'
        });
      } else if (seenOptions.has(opt.optionId)) {
        errors.push({
          path: `${basePath}.wishDescriptor.options`,
          message: `${ownerLabel} wishDescriptor has duplicate optionId "${opt.optionId}".`,
          severity: 'error'
        });
      }
      seenOptions.add(opt.optionId);
    }
    if (
      wishDescriptor.defaultOptionId !== undefined &&
      wishDescriptor.options.length > 0 &&
      !seenOptions.has(wishDescriptor.defaultOptionId)
    ) {
      errors.push({
        path: `${basePath}.wishDescriptor.defaultOptionId`,
        message: `${ownerLabel} wishDescriptor defaultOptionId "${wishDescriptor.defaultOptionId}" matches no declared option.`,
        severity: 'error'
      });
    }
  }
  const rel = effectLifecycle?.triggerRelease;
  if (
    rel?.releasePowerId !== undefined &&
    Object.keys(sys.psionicPowers ?? {}).length > 0 &&
    !sys.psionicPowers?.[rel.releasePowerId]
  ) {
    errors.push({
      path: `${basePath}.effectLifecycle.triggerRelease.releasePowerId`,
      message: `${ownerLabel} triggerRelease references unknown psionic power "${rel.releasePowerId}".`,
      severity: 'error'
    });
  }
  if (rel?.releaseSpellId !== undefined && Object.keys(sys.spells).length > 0 && !sys.spells[rel.releaseSpellId]) {
    errors.push({
      path: `${basePath}.effectLifecycle.triggerRelease.releaseSpellId`,
      message: `${ownerLabel} triggerRelease references unknown spell "${rel.releaseSpellId}".`,
      severity: 'error'
    });
  }
}

/**
 * Validates a D&D 3.5e campaign and its hydrated System Content registries.
 *
 * @param campaign The campaign document being validated.
 * @returns Array of ruleset-specific validation errors or warnings.
 */
export function checkDnD35eRuleset(campaign: Readonly<CampaignData>): ReadonlyArray<ValidationError> {
  const errors: ValidationError[] = [];
  if (!campaign.systemContent) {
    errors.push({
      path: 'campaign.systemContent',
      message: 'D&D 3.5e campaign requires systemContent (loaded from public/data/rulesets/dnd35e/)',
      severity: 'error'
    });
    return errors;
  }

  const parseRes = DnD35SystemContentSchema.safeParse(campaign.systemContent);
  if (!parseRes.success) {
    for (const issue of parseRes.error.issues) {
      errors.push({
        path: `systemContent.${issue.path.join('.')}`,
        message: issue.message,
        severity: 'error'
      });
    }
    return errors;
  }

  const sys = parseRes.data;
  errors.push(...validateDnD35eSystemContentIntegrity(sys));

  for (const [entityId, entity] of Object.entries(campaign.entities)) {
    if (entity.archetypeId && !getDnD35Archetype(sys, entity.archetypeId)) {
      errors.push({
        path: `entities.${entityId}.archetypeId`,
        message: `Entity template "${entityId}" references unknown system archetype "${entity.archetypeId}"`,
        severity: 'error'
      });
    }
  }

  const mergedItems = { ...(sys.items ?? {}), ...campaign.items };
  for (const pkg of STARTING_EQUIPMENT_PACKAGES) {
    if (pkg.freeOutfitId && !mergedItems[pkg.freeOutfitId]) {
      errors.push({
        path: `STARTING_EQUIPMENT_PACKAGES.${pkg.id}.freeOutfitId`,
        message: `Starting equipment package "${pkg.id}" references missing freeOutfitId "${pkg.freeOutfitId}".`,
        severity: 'error'
      });
    }
    for (const entry of pkg.items ?? []) {
      if (!mergedItems[entry.itemId]) {
        errors.push({
          path: `STARTING_EQUIPMENT_PACKAGES.${pkg.id}.items.${entry.itemId}`,
          message: `Starting equipment package "${pkg.id}" references missing item "${entry.itemId}".`,
          severity: 'error'
        });
      }
    }
  }
  for (const classDef of Object.values(sys.classes)) {
    if (
      classDef.defaultStartingPackageId &&
      !STARTING_EQUIPMENT_PACKAGES.some((pkg) => pkg.id === classDef.defaultStartingPackageId)
    ) {
      errors.push({
        path: `systemContent.classes.${classDef.id}.defaultStartingPackageId`,
        message: `Class "${classDef.id}" references unknown defaultStartingPackageId "${classDef.defaultStartingPackageId}".`,
        severity: 'error'
      });
    }
  }

  const mergedSettlementCategories = {
    ...(sys.settlementCategories ?? {}),
    ...(campaign.settlementCategories ?? {})
  };
  if (Object.keys(mergedSettlementCategories).length > 0) {
    for (const [spellKey, spellDef] of Object.entries(sys.spells)) {
      if (
        spellDef.minSettlementCategoryId !== undefined &&
        !mergedSettlementCategories[spellDef.minSettlementCategoryId]
      ) {
        errors.push({
          path: `systemContent.spells.${spellKey}.minSettlementCategoryId`,
          message: `Spell "${spellKey}" references unknown minSettlementCategoryId "${spellDef.minSettlementCategoryId}".`,
          severity: 'error'
        });
      }
    }
  }

  return errors;
}
