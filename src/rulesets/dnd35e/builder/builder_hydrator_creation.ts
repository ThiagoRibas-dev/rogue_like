import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { spawnItem } from '../../../core/ecs/ecs_item_promoter.ts';
import { DEFAULT_ACTOR_INVENTORY_CAPACITY } from '../../../core/ecs/ecs_spawner_equipment.ts';
import { resolveCurrencyConfig, toBaseUnits } from '../../../systems/currency.system.ts';
import { selectActorPrimaryAmbition } from '../../../systems/ending/ambition_state.ts';
import {
  createLifeCycleComponentForActor,
  resolveLifeStageTable
} from '../../../systems/lifecycle/age_stage.system.ts';
import { upsertActorReligion } from '../../../systems/religion.system.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type RenderableComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import {
  syncActorTacticalDecksAndDelayedBuffer,
  validateActorManeuverAndStanceSelections
} from '../combat/initiator.ts';
import { FAVORED_ENEMY_BONUS_STEP, syncActorCompanionsAndFamiliars } from '../companions.ts';
import {
  buildClassAndDomainEffectModifiers,
  collectActiveGrantedAndVirtualFeats,
  rebuildActorStateFromLevelHistory,
  syncActorResourcePoolsComponent
} from '../level_ledger.ts';
import { aggregateProgressionChassis, buildHitDieTrackFromClass } from '../progression.ts';
import { DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { applyRaceToActorChassis } from '../races.ts';
import { resolveRaceDefaultStageTableId } from '../families/tiered_race_synthesizer.ts';
import { applyCreatureTemplate } from '../templates.ts';
import { syncActorIncarnumState } from '../magic/incarnum.ts';
import {
  evaluateActorAlignmentInvariants,
  evaluateActorGearInvariants,
  syncActorInvariantTracksFromEntityData
} from '../combat/invariant_enforcement.ts';
import { projectDnD35ActorSemanticTags } from '../semantic_tags.ts';
import { getDnD35EntityData, resolveDnD35eRulesetOptions, setDnD35EntityData } from '../srd_registry.ts';
import type {
  AbilityScoresRecord,
  DnD35CharacterLevelRecord,
  DnD35EntityData,
  HitDieTrack
} from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  type CharacterCreationDraft,
  INVENTORY_CAPACITY_HEADROOM,
  resolveClassOrRacialHdDefinition,
  STARTING_EQUIPMENT_PACKAGES,
  type StartingPackageItemEntry,
  computeCustomKitCostCp,
  resolveClassStartingWealthCp
} from './builder_core.ts';
import { buildCreationDraftPrerequisiteContext } from './builder_prereq_context.ts';

/**
 * Applies a completed 7-Step `CharacterCreationDraft` to an entity in `GameState`.
 */
export function applyCharacterCreationToPlayer(
  state: GameState,
  entityId: EntityId,
  draft: CharacterCreationDraft
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) return state;

  const raceDef = sysContent.races[draft.raceId];
  const { classDef, isRacialHd } = resolveClassOrRacialHdDefinition(draft.classId, raceDef, sysContent);
  if (!raceDef || !classDef) return state;

  const currentData = getDnD35EntityData(state, entityId);
  const makeAb = (base: number): AbilityScoresRecord['str'] => ({
    base,
    inherentBonus: 0,
    damage: 0,
    drain: 0,
    tempPenalty: 0
  });
  const rawBaseScores: AbilityScoresRecord = {
    str: makeAb(draft.baseAbilityScores.str),
    dex: makeAb(draft.baseAbilityScores.dex),
    con: makeAb(draft.baseAbilityScores.con),
    int: makeAb(draft.baseAbilityScores.int),
    wis: makeAb(draft.baseAbilityScores.wis),
    cha: makeAb(draft.baseAbilityScores.cha)
  };

  const withBaseAbilities: DnD35EntityData = {
    ...currentData,
    ...(draft.affiliations !== undefined ? { affiliations: draft.affiliations } : {}),
    abilityScores: rawBaseScores,
    naturalArmorBonus: 0,
    tracks: [],
    feats: []
  };
  const creatureTypeEngine = sysContent.creatureTypes[raceDef.creatureType];
  const withRaceResult = applyRaceToActorChassis(withBaseAbilities, raceDef, creatureTypeEngine, {
    ...(draft.dragonAgeCategoryId !== undefined ? { tierId: draft.dragonAgeCategoryId } : {}),
    ...(draft.startingRacialHdCount !== undefined ? { startingRacialHdCount: draft.startingRacialHdCount } : {}),
    subtypesRegistry: sysContent.subtypes
  });
  let withRace = withRaceResult.entityData;
  const rulesetOptions = resolveDnD35eRulesetOptions(state.campaign);
  for (const tplId of draft.templateIds ?? []) {
    const tplDef = sysContent.templates?.[tplId];
    if (tplDef) {
      withRace = applyCreatureTemplate(withRace, tplDef, { sysContent, rulesetOptions });
    }
  }
  const existingRhdCount = withRace.tracks
    .filter((t) => t.trackCategory === 'racial_hd' || sysContent.classes[t.trackId] === undefined)
    .reduce((sum, t) => sum + t.levels, 0);
  const nextTracks: ReadonlyArray<HitDieTrack> = isRacialHd
    ? withRace.tracks
    : [...withRace.tracks, buildHitDieTrackFromClass(classDef, 1)];
  const suppressedIds = Array.from(
    new Set([...(currentData.suppressedBundleIds ?? []), ...(withRace.suppressedBundleIds ?? [])])
  );
  const activeTags = projectDnD35ActorSemanticTags(
    withRace,
    [],
    undefined,
    sysContent.classes,
    sysContent.skills,
    sysContent.domains
  );
  const classAndDomainMods = buildClassAndDomainEffectModifiers(
    nextTracks,
    draft.selectedAcfs,
    draft.domains,
    sysContent.classes,
    sysContent.domains,
    suppressedIds,
    activeTags,
    [],
    undefined,
    [],
    draft.classFeatureChoiceValues
  );

  const equipPkg =
    STARTING_EQUIPMENT_PACKAGES.find((p) => p.id === draft.equipmentPackageId) ?? STARTING_EQUIPMENT_PACKAGES[0]!;
  const hasPounce = activeTags.includes(DND35E_TRAIT_TAG.Pounce) || withRace.hasPounce === true;
  const grantedFeats = collectActiveGrantedAndVirtualFeats(
    nextTracks,
    draft.selectedAcfs,
    draft.domains,
    sysContent.classes,
    sysContent.domains,
    suppressedIds,
    activeTags,
    [],
    undefined,
    draft.classFeatureChoiceValues
  );
  const mergedFeats = Array.from(new Set([...withRace.feats, ...draft.selectedFeats, ...grantedFeats]));

  const rawSelectedManeuvers = draft.selectedManeuvers ?? [];
  const rawSelectedStances = draft.selectedStances ?? [];
  let validSelectedManeuvers: string[] = [...rawSelectedManeuvers];
  let validSelectedStances: string[] = [...rawSelectedStances];
  if (rawSelectedManeuvers.length > 0 || rawSelectedStances.length > 0) {
    const fullCheck = validateActorManeuverAndStanceSelections({
      classDef,
      prevClassLevel: 0,
      nextClassLevel: 1,
      existingKnownManeuvers: [],
      existingKnownStances: [],
      selectedManeuvers: rawSelectedManeuvers,
      selectedStances: rawSelectedStances,
      requireFullQuota: false,
      buildPrereqContext: (accM, accS) =>
        buildCreationDraftPrerequisiteContext(draft, sysContent, draft.selectedFeats, accM, accS),
      sysContent
    });
    if (!fullCheck.valid) {
      validSelectedStances = [];
      for (const sId of rawSelectedStances) {
        const check = validateActorManeuverAndStanceSelections({
          classDef,
          prevClassLevel: 0,
          nextClassLevel: 1,
          existingKnownManeuvers: [],
          existingKnownStances: [],
          selectedManeuvers: [],
          selectedStances: [...validSelectedStances, sId],
          requireFullQuota: false,
          buildPrereqContext: (accM, accS) =>
            buildCreationDraftPrerequisiteContext(draft, sysContent, draft.selectedFeats, accM, accS),
          sysContent
        });
        if (check.valid) validSelectedStances.push(sId);
      }
      validSelectedManeuvers = [];
      for (const mId of rawSelectedManeuvers) {
        const check = validateActorManeuverAndStanceSelections({
          classDef,
          prevClassLevel: 0,
          nextClassLevel: 1,
          existingKnownManeuvers: [],
          existingKnownStances: [],
          selectedManeuvers: [...validSelectedManeuvers, mId],
          selectedStances: validSelectedStances,
          requireFullQuota: false,
          buildPrereqContext: (accM, accS) =>
            buildCreationDraftPrerequisiteContext(draft, sysContent, draft.selectedFeats, accM, accS),
          sysContent
        });
        if (check.valid) validSelectedManeuvers.push(mId);
      }
    }
  }
  const validReadiedManeuvers = (draft.readiedManeuvers ?? []).filter((id) => validSelectedManeuvers.includes(id));

  const rawDeityId = draft.deityId?.trim();
  const selectedDeity = rawDeityId && rawDeityId.length > 0 ? sysContent.deities?.[rawDeityId] : undefined;
  const effectiveFavoredWeaponId = draft.deityFavoredWeaponId ?? selectedDeity?.favoredWeaponId;

  const initialHistory: DnD35CharacterLevelRecord[] = [];
  const initialDomainGrantSources: Record<string, string> = {};
  for (const domId of draft.domains) {
    initialDomainGrantSources[domId] = `class:${classDef.id}`;
  }
  const initialFavoredEnemySources: Record<string, string> =
    draft.favoredEnemyType !== undefined ? { [draft.favoredEnemyType]: `class:${classDef.id}` } : {};

  if (isRacialHd) {
    const totalInitRhd = Math.max(1, existingRhdCount);
    for (let hdIdx = 1; hdIdx <= totalInitRhd; hdIdx++) {
      initialHistory.push({
        characterLevel: hdIdx,
        classId: raceDef.creatureType,
        classLevel: hdIdx,
        entryKind: 'racial_hd',
        ...(draft.dragonAgeCategoryId !== undefined ? { ageCategoryId: draft.dragonAgeCategoryId } : {}),
        hpRolled: classDef.hitDieSides,
        addedSkillRanks: hdIdx === 1 ? draft.skillRanks : {},
        selectedFeats: hdIdx === 1 ? draft.selectedFeats : [],
        selectedAcfs: [],
        learnedSpells: [],
        ...(hdIdx === 1 && draft.selectedPsionicPowers && draft.selectedPsionicPowers.length > 0
          ? {
              selectedPsionicPowers: [...draft.selectedPsionicPowers],
              selectedPsionicPowersByClass: { [classDef.id]: [...draft.selectedPsionicPowers] }
            }
          : {}),
        ...(hdIdx === 1 && draft.selectedMantles && draft.selectedMantles.length > 0
          ? { selectedMantles: [...draft.selectedMantles] }
          : {})
      });
    }
  } else {
    for (let hdIdx = 1; hdIdx <= existingRhdCount; hdIdx++) {
      initialHistory.push({
        characterLevel: hdIdx,
        classId: raceDef.creatureType,
        classLevel: hdIdx,
        entryKind: 'racial_hd',
        ...(draft.dragonAgeCategoryId !== undefined ? { ageCategoryId: draft.dragonAgeCategoryId } : {}),
        hpRolled: creatureTypeEngine?.hitDieSides ?? 8,
        addedSkillRanks: {},
        selectedFeats: [],
        selectedAcfs: [],
        learnedSpells: []
      });
    }
    initialHistory.push({
      characterLevel: existingRhdCount + 1,
      classId: classDef.id,
      classLevel: 1,
      entryKind: 'class',
      hpRolled: classDef.hitDieSides,
      addedSkillRanks: draft.skillRanks,
      selectedFeats: draft.selectedFeats,
      selectedAcfs: draft.selectedAcfs,
      learnedSpells: draft.knownSpells,
      learnedSpellsByClass: { [classDef.id]: draft.knownSpells },
      ...(validSelectedManeuvers.length > 0 ? { selectedManeuvers: validSelectedManeuvers } : {}),
      ...(validSelectedStances.length > 0 ? { selectedStances: validSelectedStances } : {}),
      ...(validReadiedManeuvers.length > 0 ? { readiedManeuvers: validReadiedManeuvers } : {}),
      ...(effectiveFavoredWeaponId !== undefined ? { deityFavoredWeaponId: effectiveFavoredWeaponId } : {}),
      ...(draft.combatStyle !== undefined ? { combatStyle: draft.combatStyle } : {}),
      ...(draft.favoredEnemyType !== undefined
        ? {
            favoredEnemyAdded: draft.favoredEnemyType,
            favoredEnemyGrantSources: initialFavoredEnemySources
          }
        : {}),
      ...(draft.domains.length > 0 ? { domainGrantSources: initialDomainGrantSources } : {}),
      ...(draft.familiarId !== undefined ? { familiarId: draft.familiarId } : {}),
      ...(draft.animalCompanionId !== undefined ? { animalCompanionId: draft.animalCompanionId } : {}),
      ...(draft.classFeatureChoiceValues !== undefined && Object.keys(draft.classFeatureChoiceValues).length > 0
        ? { classFeatureChoiceValues: draft.classFeatureChoiceValues }
        : {}),
      ...(draft.selectedPsionicPowers !== undefined && draft.selectedPsionicPowers.length > 0
        ? {
            selectedPsionicPowers: [...draft.selectedPsionicPowers],
            selectedPsionicPowersByClass: { [classDef.id]: [...draft.selectedPsionicPowers] }
          }
        : {}),
      ...(draft.selectedMantles !== undefined && draft.selectedMantles.length > 0
        ? { selectedMantles: [...draft.selectedMantles] }
        : {})
    });
  }

  const basePreRebuildData: DnD35EntityData = {
    ...withRace,
    raceId: raceDef.id,
    alignment: draft.alignment,
    favoredClass: raceDef.favoredClass,
    tracks: nextTracks,
    selectedAcfs: draft.selectedAcfs,
    baseDomains: draft.domains,
    domains: draft.domains,
    ...(draft.domains.length > 0 ? { domainGrantSources: initialDomainGrantSources } : {}),
    ...(draft.favoredEnemyType !== undefined ? { favoredEnemyGrantSources: initialFavoredEnemySources } : {}),
    ...(rawDeityId && rawDeityId.length > 0 ? { deityId: rawDeityId } : {}),
    ...(effectiveFavoredWeaponId !== undefined ? { deityFavoredWeaponId: effectiveFavoredWeaponId } : {}),
    ...(draft.familiarId !== undefined ? { familiarId: draft.familiarId } : {}),
    ...(draft.animalCompanionId !== undefined ? { animalCompanionId: draft.animalCompanionId } : {}),
    companions: [
      ...(draft.animalCompanionId
        ? [
            {
              id: `comp_${draft.animalCompanionId}`,
              raceId: draft.animalCompanionId,
              tags: ['animal_companion']
            }
          ]
        : []),
      ...(draft.familiarId
        ? [
            {
              id: `fam_${draft.familiarId}`,
              raceId: draft.familiarId,
              tags: ['familiar']
            }
          ]
        : [])
    ],
    ...(draft.arcaneSchool !== undefined ? { arcaneSchool: draft.arcaneSchool } : {}),
    prohibitedSchools: draft.prohibitedSchools,
    ...(draft.favoredEnemyType !== undefined
      ? { favoredEnemies: [{ creatureType: draft.favoredEnemyType, bonus: FAVORED_ENEMY_BONUS_STEP }] }
      : {}),
    ...(draft.combatStyle !== undefined ? { combatStyle: draft.combatStyle } : {}),
    ...(draft.classFeatureChoiceValues !== undefined && Object.keys(draft.classFeatureChoiceValues).length > 0
      ? { classFeatureChoiceValues: draft.classFeatureChoiceValues }
      : {}),
    skillRanks: draft.skillRanks,
    feats: mergedFeats,
    knownSpells: draft.knownSpells,
    preparedSpells: draft.knownSpells,
    ...(draft.selectedShadowMysteries && draft.selectedShadowMysteries.length > 0
      ? { knownShadowMysteriesByClass: { [classDef.id]: [...draft.selectedShadowMysteries] } }
      : {}),
    ...(draft.selectedPsionicPowers && draft.selectedPsionicPowers.length > 0
      ? { knownPsionicPowersByClass: { [classDef.id]: [...draft.selectedPsionicPowers] } }
      : {}),
    ...(draft.selectedMantles && draft.selectedMantles.length > 0 ? { mantles: [...draft.selectedMantles] } : {}),
    weaponDice: draft.equipmentMode === 'custom' ? '1d3' : equipPkg.weaponDice,
    weaponDamageType: draft.equipmentMode === 'custom' ? 'bludgeoning' : equipPkg.weaponDamageType,
    armorBonus: draft.equipmentMode === 'custom' ? 0 : equipPkg.armorBonus,
    shieldBonus: draft.equipmentMode === 'custom' ? 0 : equipPkg.shieldBonus,
    hasPounce,
    levelHistory: initialHistory,
    statModifiers: [...(withRace.statModifiers ?? []), ...classAndDomainMods]
  };

  const rebuiltData = rebuildActorStateFromLevelHistory(basePreRebuildData, initialHistory, sysContent);
  const updatedData: DnD35EntityData = {
    ...rebuiltData,
    feats: Array.from(new Set([...withRace.feats, ...rebuiltData.feats])),
    preparedSpells: rebuiltData.knownSpells
  };

  const conMod = computeAbilityModifier(computeEffectiveAbilityScore(updatedData.abilityScores.con));
  const chassis = aggregateProgressionChassis(updatedData.tracks, conMod, updatedData.levelAdjustment ?? 0);
  let runningState = setDnD35EntityData(state, entityId, updatedData);
  const resolvedCharName = (draft.characterName ?? '').trim() || 'Adventurer';
  const resolvedTitle = draft.characterTitle?.trim();
  const existingIdentity = getComponent(runningState, entityId, ComponentType.Identity);
  const { title: _oldTitle, colorOverride: _oldColor, ...preservedIdentity } = existingIdentity ?? {};
  const nextColorOverride = draft.glyphColor ?? existingIdentity?.colorOverride;
  runningState = addComponent(runningState, entityId, {
    ...preservedIdentity,
    type: ComponentType.Identity,
    name: resolvedCharName,
    ...(resolvedTitle ? { title: resolvedTitle } : {}),
    mannerisms: draft.mannerisms !== undefined ? [...draft.mannerisms] : (existingIdentity?.mannerisms ?? []),
    ...(nextColorOverride !== undefined ? { colorOverride: nextColorOverride } : {})
  });
  const existingRenderable = getComponent(runningState, entityId, ComponentType.Renderable) as
    RenderableComponent | undefined;
  if (existingRenderable && (draft.spriteId !== undefined || draft.glyphColor !== undefined)) {
    const nextSpriteId = draft.spriteId ?? existingRenderable.spriteId;
    runningState = addComponent(runningState, entityId, {
      ...existingRenderable,
      fg: draft.glyphColor ?? existingRenderable.fg,
      ...(nextSpriteId !== undefined ? { spriteId: nextSpriteId } : {})
    });
  }
  const dataWithSoulmelds: DnD35EntityData =
    draft.selectedSoulmelds && draft.selectedSoulmelds.length > 0
      ? {
          ...updatedData,
          shapedSoulmelds: Array.from(new Set([...(updatedData.shapedSoulmelds ?? []), ...draft.selectedSoulmelds]))
        }
      : updatedData;
  if (dataWithSoulmelds !== updatedData) {
    runningState = setDnD35EntityData(runningState, entityId, dataWithSoulmelds);
  }
  if (rawDeityId && rawDeityId.length > 0) {
    runningState = upsertActorReligion(runningState, entityId, rawDeityId);
  }
  runningState = syncActorResourcePoolsComponent(runningState, entityId, dataWithSoulmelds, sysContent);
  runningState = syncActorTacticalDecksAndDelayedBuffer(runningState, entityId, dataWithSoulmelds, sysContent);
  runningState = syncActorIncarnumState(runningState, entityId, dataWithSoulmelds, sysContent);
  runningState = syncActorInvariantTracksFromEntityData(runningState, entityId);

  const inventory = getComponent(runningState, entityId, ComponentType.Inventory) as InventoryComponent | undefined;
  const equipment = getComponent(runningState, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const currencyCfg = resolveCurrencyConfig(runningState);
  const goldDenomId = currencyCfg.defaultValueDenominationId ?? currencyCfg.baseUnitId;

  const isCustomEquipment = draft.equipmentMode === 'custom';
  const baseItemsToSpawn: ReadonlyArray<StartingPackageItemEntry> = isCustomEquipment
    ? (draft.customEquipmentItems ?? [])
    : (equipPkg.items ?? []);
  const freeOutfitId = isCustomEquipment ? draft.customFreeOutfitId : equipPkg.freeOutfitId;
  const itemsToSpawn: StartingPackageItemEntry[] =
    freeOutfitId &&
    runningState.campaign.items[freeOutfitId] &&
    !baseItemsToSpawn.some((entry) => entry.itemId === freeOutfitId)
      ? [{ itemId: freeOutfitId }, ...baseItemsToSpawn]
      : [...baseItemsToSpawn];
  const startingCp = isCustomEquipment
    ? Math.max(
        0,
        (draft.customStartingBudgetCp ?? resolveClassStartingWealthCp(classDef, currencyCfg)) -
          computeCustomKitCostCp(baseItemsToSpawn, runningState.campaign.items, currencyCfg)
      )
    : Math.max(0, toBaseUnits(equipPkg.startingGoldGp, goldDenomId, currencyCfg));

  if (inventory && itemsToSpawn.length > 0) {
    const spawnedItemIds: EntityId[] = [];
    const updatedSlots = equipment ? equipment.slots.map((s) => ({ ...s })) : [];

    for (const itemEntry of itemsToSpawn) {
      if (!runningState.campaign.items[itemEntry.itemId]) continue;
      const qty = Math.max(1, Math.floor(itemEntry.quantity ?? 1));
      for (let copyIdx = 0; copyIdx < qty; copyIdx++) {
        let itemEntityId: EntityId;
        [runningState, itemEntityId] = spawnItem(runningState, itemEntry.itemId, 0, 0);
        runningState = removeComponent(runningState, itemEntityId, ComponentType.Position);
        spawnedItemIds.push(itemEntityId);

        if (copyIdx === 0 && itemEntry.equipSlot && updatedSlots.length > 0) {
          const targetSlotType = itemEntry.equipSlot;
          const slot = updatedSlots.find((s) => {
            if (s.equippedItem !== null) return false;
            if (targetSlotType === 'main_hand' || targetSlotType === 'off_hand') {
              return s.slotType === targetSlotType || s.slotType === 'hand' || s.slotType === 'held';
            }
            if (targetSlotType === 'torso') {
              return s.slotType === 'torso' || s.slotType === 'body';
            }
            if (targetSlotType === 'back') {
              return s.slotType === 'back' || s.slotType === 'shoulders';
            }
            return s.slotType === targetSlotType;
          });
          if (slot) (slot as { equippedItem: EntityId | null }).equippedItem = itemEntityId;
        }
      }
    }

    const latestInventory = getComponent(runningState, entityId, ComponentType.Inventory) as
      InventoryComponent | undefined;
    const baseBalance = latestInventory?.currencyBalance ?? 0;
    if (latestInventory) {
      runningState = addComponent(runningState, entityId, {
        ...latestInventory,
        baseCapacity: Math.max(
          latestInventory.baseCapacity,
          DEFAULT_ACTOR_INVENTORY_CAPACITY,
          latestInventory.items.length + spawnedItemIds.length + INVENTORY_CAPACITY_HEADROOM
        ),
        items: spawnedItemIds.length > 0 ? [...latestInventory.items, ...spawnedItemIds] : latestInventory.items,
        currencyBalance: baseBalance + startingCp
      });
    }
    if (equipment && updatedSlots.length > 0) {
      runningState = addComponent(runningState, entityId, { ...equipment, slots: updatedSlots });
    }
  } else if (inventory) {
    runningState = addComponent(runningState, entityId, {
      ...inventory,
      baseCapacity: Math.max(inventory.baseCapacity, DEFAULT_ACTOR_INVENTORY_CAPACITY),
      currencyBalance: (inventory.currencyBalance ?? 0) + startingCp
    });
  }

  runningState = syncActorCompanionsAndFamiliars(runningState, entityId);
  runningState = evaluateActorAlignmentInvariants(runningState, entityId);
  runningState = evaluateActorGearInvariants(runningState, entityId);

  if (getComponent(runningState, entityId, ComponentType.LifeCycle) === undefined) {
    const candidateStageTableId = resolveRaceDefaultStageTableId(raceDef, sysContent, draft.raceId);
    if (
      candidateStageTableId !== undefined &&
      resolveLifeStageTable(runningState, candidateStageTableId) !== undefined
    ) {
      const createdDnd = getDnD35EntityData(runningState, entityId);
      runningState = addComponent(
        runningState,
        entityId,
        createLifeCycleComponentForActor(runningState, candidateStageTableId, {
          ...(createdDnd.ageCategoryId !== undefined ? { initialStageId: createdDnd.ageCategoryId } : {})
        })
      );
    }
  }

  if (draft.primaryAmbitionId !== undefined && draft.primaryAmbitionId.trim().length > 0) {
    runningState = selectActorPrimaryAmbition(runningState, entityId, draft.primaryAmbitionId.trim());
  }

  const fighter = getComponent(runningState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return runningState;

  const customDefenseBonus = isCustomEquipment
    ? baseItemsToSpawn.reduce((sum, entry) => {
        if (!entry.equipSlot) return sum;
        const def = runningState.campaign.items[entry.itemId];
        return sum + (def?.equippable?.defenseBonus ?? 0);
      }, 0)
    : equipPkg.armorBonus + equipPkg.shieldBonus;

  return addComponent(runningState, entityId, {
    ...fighter,
    level: chassis.ecl,
    hp: chassis.maxHp,
    maxHp: chassis.maxHp,
    attack: chassis.totalBab,
    defense: customDefenseBonus
  });
}
