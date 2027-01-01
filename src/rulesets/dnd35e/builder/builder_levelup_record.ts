import { evaluateDiceExpression } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import type { DnD35CharacterLevelRecord, DnD35EntityData } from '../types/dnd35e.types.ts';
import type { DnD35ClassDefinition, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { LevelUpChoice } from './builder_core.ts';

/**
 * Rolls HP, constructs the new `DnD35CharacterLevelRecord`, and appends it to synthesized/prior history.
 */
export function buildLevelUpRecordAndUpdatedHistory(
  dndData: DnD35EntityData,
  classDef: DnD35ClassDefinition,
  isRacialHd: boolean,
  nextClassLevel: number,
  nextCharLevel: number,
  choice: LevelUpChoice,
  sysContent: DnD35SystemContent
): { readonly rawRoll: number; readonly updatedHistory: ReadonlyArray<DnD35CharacterLevelRecord> } {
  const rawRoll =
    choice.hpMethod === 'roll'
      ? evaluateDiceExpression(`1d${classDef.hitDieSides}`).total
      : dndFloor(classDef.hitDieSides / 2) + 1;

  const flatLearnedSpells = new Set<string>(choice.learnedSpells ?? []);
  if (choice.learnedSpellsByClass) {
    for (const spList of Object.values(choice.learnedSpellsByClass)) {
      for (const spId of spList) flatLearnedSpells.add(spId);
    }
  }
  const flatSelectedPsionicPowers = new Set<string>(choice.selectedPsionicPowers ?? []);
  if (choice.selectedPsionicPowersByClass) {
    for (const pList of Object.values(choice.selectedPsionicPowersByClass)) {
      for (const pId of pList) flatSelectedPsionicPowers.add(pId);
    }
  }

  const newRecord: DnD35CharacterLevelRecord = {
    characterLevel: nextCharLevel,
    classId: classDef.id,
    classLevel: nextClassLevel,
    entryKind: isRacialHd ? 'racial_hd' : 'class',
    hpRolled: rawRoll,
    ...(choice.abilityScoreIncrease !== undefined ? { abilityScoreIncrease: choice.abilityScoreIncrease } : {}),
    addedSkillRanks: choice.addedSkillRanks,
    ...(choice.selectedSkillTricks !== undefined && choice.selectedSkillTricks.length > 0
      ? { selectedSkillTricks: choice.selectedSkillTricks }
      : {}),
    selectedFeats: choice.selectedFeats,
    selectedAcfs: choice.selectedAcfs ?? [],
    learnedSpells: Array.from(flatLearnedSpells),
    ...(choice.combatStyle !== undefined ? { combatStyle: choice.combatStyle } : {}),
    ...(choice.favoredEnemyAdded !== undefined ? { favoredEnemyAdded: choice.favoredEnemyAdded } : {}),
    ...(choice.favoredEnemyBoosted !== undefined ? { favoredEnemyBoosted: choice.favoredEnemyBoosted } : {}),
    ...(choice.rogueSpecialAbility !== undefined ? { rogueSpecialAbility: choice.rogueSpecialAbility } : {}),
    ...(choice.animalCompanionId !== undefined ? { animalCompanionId: choice.animalCompanionId } : {}),
    ...(choice.advancedPrestigeTargets !== undefined && Object.keys(choice.advancedPrestigeTargets).length > 0
      ? { advancedPrestigeTargets: choice.advancedPrestigeTargets }
      : {}),
    ...(choice.learnedSpellsByClass !== undefined ? { learnedSpellsByClass: choice.learnedSpellsByClass } : {}),
    ...(choice.addedDomains !== undefined && choice.addedDomains.length > 0
      ? {
          addedDomains: choice.addedDomains,
          domainGrantSources: Object.fromEntries(
            choice.addedDomains.map((d) => [d, choice.domainGrantSources?.[d] ?? `class:${classDef.id}`])
          )
        }
      : {}),
    ...(choice.favoredEnemyAdded !== undefined || choice.favoredEnemyBoosted !== undefined
      ? {
          favoredEnemyGrantSources: {
            ...(choice.favoredEnemyGrantSources ?? {}),
            ...(choice.favoredEnemyAdded !== undefined
              ? {
                  [choice.favoredEnemyAdded]:
                    choice.favoredEnemyGrantSources?.[choice.favoredEnemyAdded] ?? `class:${classDef.id}`
                }
              : {}),
            ...(choice.favoredEnemyBoosted !== undefined
              ? {
                  [choice.favoredEnemyBoosted]:
                    choice.favoredEnemyGrantSources?.[choice.favoredEnemyBoosted] ?? `class:${classDef.id}`
                }
              : {})
          }
        }
      : {}),
    ...(choice.tradedDomainPowers !== undefined && choice.tradedDomainPowers.length > 0
      ? { tradedDomainPowers: choice.tradedDomainPowers }
      : {}),
    ...(choice.tradedDomainsForDevotion !== undefined && choice.tradedDomainsForDevotion.length > 0
      ? { tradedDomainsForDevotion: choice.tradedDomainsForDevotion }
      : {}),
    ...(choice.selectedManeuvers !== undefined && choice.selectedManeuvers.length > 0
      ? { selectedManeuvers: choice.selectedManeuvers }
      : {}),
    ...(choice.selectedStances !== undefined && choice.selectedStances.length > 0
      ? { selectedStances: choice.selectedStances }
      : {}),
    ...(choice.readiedManeuvers !== undefined && choice.readiedManeuvers.length > 0
      ? { readiedManeuvers: choice.readiedManeuvers }
      : {}),
    ...(choice.swappedManeuver !== undefined ? { swappedManeuver: choice.swappedManeuver } : {}),
    ...(choice.featManeuverClassBindings !== undefined && Object.keys(choice.featManeuverClassBindings).length > 0
      ? { featManeuverClassBindings: choice.featManeuverClassBindings }
      : {}),
    ...(choice.sacrificedSpellSlotsByClass !== undefined && Object.keys(choice.sacrificedSpellSlotsByClass).length > 0
      ? { sacrificedSpellSlotsByClass: choice.sacrificedSpellSlotsByClass }
      : {}),
    ...(choice.bonusSpellSlotsByClass !== undefined && Object.keys(choice.bonusSpellSlotsByClass).length > 0
      ? { bonusSpellSlotsByClass: choice.bonusSpellSlotsByClass }
      : {}),
    ...(choice.classFeatureChoiceValues !== undefined && Object.keys(choice.classFeatureChoiceValues).length > 0
      ? { classFeatureChoiceValues: choice.classFeatureChoiceValues }
      : {}),
    ...(flatSelectedPsionicPowers.size > 0 ? { selectedPsionicPowers: Array.from(flatSelectedPsionicPowers) } : {}),
    ...(choice.selectedPsionicPowersByClass !== undefined && Object.keys(choice.selectedPsionicPowersByClass).length > 0
      ? { selectedPsionicPowersByClass: choice.selectedPsionicPowersByClass }
      : {}),
    ...(choice.selectedMantles !== undefined && choice.selectedMantles.length > 0
      ? { selectedMantles: choice.selectedMantles }
      : {})
  };

  let prevHistory = dndData.levelHistory ?? [];
  if (prevHistory.length === 0) {
    let charLvl = 1;
    const synthesized: DnD35CharacterLevelRecord[] = [];
    for (const track of dndData.tracks) {
      if (track.trackCategory === 'racial_hd' || sysContent.classes[track.trackId]) {
        const isRhd = track.trackCategory === 'racial_hd' || sysContent.classes[track.trackId] === undefined;
        for (let l = 1; l <= track.levels; l++) {
          const isFirst = synthesized.length === 0;
          synthesized.push({
            characterLevel: charLvl++,
            classId: track.trackId,
            classLevel: l,
            entryKind: isRhd ? 'racial_hd' : 'class',
            hpRolled: track.hitDieSides,
            addedSkillRanks: {},
            selectedFeats: [],
            selectedAcfs: [],
            learnedSpells: [],
            ...(isFirst &&
            dndData.knownPsionicPowersByClass &&
            Object.keys(dndData.knownPsionicPowersByClass).length > 0
              ? { selectedPsionicPowersByClass: dndData.knownPsionicPowersByClass }
              : {}),
            ...(isFirst && dndData.mantles && dndData.mantles.length > 0 ? { selectedMantles: dndData.mantles } : {})
          });
        }
      }
    }
    prevHistory = synthesized;
  }

  return { rawRoll, updatedHistory: [...prevHistory, newRecord] };
}
