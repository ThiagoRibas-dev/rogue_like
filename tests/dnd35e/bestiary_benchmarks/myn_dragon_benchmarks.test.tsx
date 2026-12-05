import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import renderToString from 'preact-render-to-string';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { CharBuilderClassStep } from '../../../src/rendering/ui/cartridges/dnd35e/CharBuilderClassStep.tsx';
import { CharBuilderRaceStep } from '../../../src/rendering/ui/cartridges/dnd35e/CharBuilderRaceAbilitiesStep.tsx';
import { DnD35eLevelUpModal } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eLevelUpModal.tsx';
import { DnD35eQuickcastOverlay } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx';
import { DnD35eSheetCompanionsTab } from '../../../src/rendering/ui/cartridges/dnd35e/DnD35eSheetCompanionsTab.tsx';
import { dnd35eUIDefinition } from '../../../src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx';
import {
  processDnD35eDamage,
  resolveDnD35eMeleeAttack
} from '../../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft,
  computeCreationDraftEclSummary
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { bindCohortEntityToMaster } from '../../../src/rulesets/dnd35e/companions.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import {
  bindActorSoulmeldToChakra,
  reallocateActorEssentia,
  shapeActorSoulmeld
} from '../../../src/rulesets/dnd35e/magic/incarnum.ts';
import { aggregateProgressionChassis } from '../../../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildDnD35eQuickcastModel } from '../../../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { buildActorHotbarSlots } from '../../../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent
} from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

function spawnActor(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x?: number;
    readonly y?: number;
    readonly z?: number;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state = { ...stateIn, engineMode: EngineMode.TurnBased };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) {
    state = addComponent(state, entityId, { type: ComponentType.Player });
  }
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 5,
    y: opts.y ?? 5,
    z: opts.z ?? 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId ?? 'player' });
  if (opts.factionId === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 100,
    maxHp: 100,
    attack: 5,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  return { state, entityId };
}

function advanceTotemist2WithGirallonAndIncarnate(
  stateIn: GameState,
  actorId: EntityId,
  featsLv14: ReadonlyArray<string>
): GameState {
  let state = stateIn;
  const tot1 = applyLevelUpToActor(state, actorId, {
    classId: 'totemist',
    hpMethod: 'average',
    addedSkillRanks: { concentration: 1, knowledge_nature: 2 },
    selectedFeats: [],
    selectedSoulmelds: ['girallon_arms', 'blink_shirt']
  });
  expect(tot1.errorReason).toBeUndefined();
  expect(tot1.success).toBe(true);
  state = tot1.state;

  const tot2 = applyLevelUpToActor(state, actorId, {
    classId: 'totemist',
    hpMethod: 'average',
    addedSkillRanks: { concentration: 1, knowledge_nature: 2 },
    selectedFeats: featsLv14,
    selectedSoulmelds: ['unicorn_horn']
  });
  expect(tot2.errorReason).toBeUndefined();
  expect(tot2.success).toBe(true);
  state = tot2.state;

  const dndPreMeld = getDnD35EntityData(state, actorId);
  if (!(dndPreMeld.shapedSoulmelds ?? []).includes('girallon_arms')) {
    state = shapeActorSoulmeld(state, actorId, 'girallon_arms').state;
  }
  const bindRes = bindActorSoulmeldToChakra(state, actorId, 'girallon_arms', 'totem');
  expect(bindRes.success).toBe(true);
  state = bindRes.state;

  state = runActorTurnStart(state, actorId);
  const essRes = reallocateActorEssentia(state, actorId, { incarnate_avatar: 2 });
  expect(essRes.success).toBe(true);
  return essRes.state;
}

describe('Phase E.7 — 3-Chassis Myn Benchmarks (Gold / Purple / Iron Dragons) & UI Integration', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Classic Gold Dragon Myn (11 HD Gold + Phrenic + Wyrm of War + OA Monk 1 + Totemist 2 -> ECL 21) + Quickcast Breath UI', () => {
    let state = buildGameState(cachedCampaign);
    const sys = getDnD35SystemContent(state.campaign)!;

    const spawned = spawnActor(state, { name: 'Myn (Gold)', isPlayer: true, x: 5, y: 5, z: 0 });
    state = spawned.state;
    const mynId = spawned.entityId;

    const goldDraft: CharacterCreationDraft = {
      characterName: 'Myn',
      raceId: 'dragon_gold',
      dragonAgeCategoryId: 'wyrmling',
      startingRacialHdCount: 1,
      templateIds: ['phrenic', 'wyrm_of_war'],
      classId: 'dragon',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 11, dex: 10, con: 13, int: 12, wis: 15, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, diplomacy: 4, heal: 4, disguise: 2, swim: 2 },
      selectedFeats: ['sacred_vow'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    state = applyCharacterCreationToPlayer(state, mynId, goldDraft);

    for (let hd = 2; hd <= 11; hd++) {
      const featChoice: string[] = [];
      if (hd === 3) featChoice.push('vow_of_poverty', 'nimbus_of_light');
      if (hd === 4) featChoice.push('multiattack', 'vow_of_nonviolence');
      if (hd === 6) featChoice.push('improved_multiattack', 'intuitive_attack');
      if (hd === 8) featChoice.push('blind_fight', 'vow_of_peace');
      if (hd === 9) featChoice.push('shape_soulmeld:incarnate_avatar');
      if (hd === 10) featChoice.push('sanctify_natural_attack');

      const res = applyLevelUpToActor(state, mynId, {
        classId: 'dragon',
        hpMethod: 'average',
        ...(hd % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        addedSkillRanks: { concentration: 1, diplomacy: 1, heal: 1 },
        selectedFeats: featChoice
      });
      expect(res.errorReason).toBeUndefined();
      expect(res.success).toBe(true);
      state = res.state;
    }

    // OA Monk 1 (HD 12) + Entangling Exhalation + Combat Expertise + Touch of Golden Ice
    const monk1 = applyLevelUpToActor(state, mynId, {
      classId: 'monk',
      hpMethod: 'average',
      abilityScoreIncrease: 'wis',
      addedSkillRanks: { concentration: 1, diplomacy: 1 },
      selectedAcfs: ['monk_overwhelming_attack'],
      selectedFeats: ['entangling_exhalation', 'dodge', 'touch_of_golden_ice']
    });
    expect(monk1.errorReason).toBeUndefined();
    expect(monk1.success).toBe(true);
    state = monk1.state;

    // Totemist 1..2 (HD 13..14) + VoP Stigmata + Girallon Arms (Totem bind) + Incarnate Avatar (Essentia 2)
    state = advanceTotemist2WithGirallonAndIncarnate(state, mynId, ['stigmata']);

    const finalDnd = getDnD35EntityData(state, mynId);
    expect(finalDnd.ageCategoryId).toBe('very_young');
    expect(finalDnd.sizeCategory).toBe('large');
    expect(finalDnd.alignment).toBe('LG');
    expect(finalDnd.levelAdjustment).toBe(7); // Gold Very Young (5) + Phrenic (2)
    expect(finalDnd.powerResistance).toBe(24);
    expect(finalDnd.movementModes?.fly).toBe(200);
    expect(finalDnd.movementModes?.swim).toBe(60);
    expect(finalDnd.immunities).toContain('fire');
    expect(finalDnd.vulnerabilities).toContain('cold');
    expect(finalDnd.feats).toContain('power_attack');
    expect(finalDnd.feats).toContain('entangling_exhalation');

    const chassis = aggregateProgressionChassis(finalDnd.tracks, 0, finalDnd.levelAdjustment ?? 0);
    expect(chassis.totalHD).toBe(14);
    expect(chassis.ecl).toBe(21);
    expect(chassis.totalBab).toBe(12); // 11 (Dragon) + 0 (Monk 1) + 1 (Totemist 2)
    expect(chassis.baseSaves.fort).toBe(12); // 7 + 2 + 3
    expect(chassis.baseSaves.ref).toBe(12);
    expect(chassis.baseSaves.will).toBe(9); // 7 + 2 + 0

    const dag = evaluateDnD35eEntityDAG(state, mynId)!;
    // Large size (-1) + Exalted AC (+8 + +2 VoPeace) + Natural Armor + Deflection (+2) + Monk WIS + Incarnate Avatar (+2 insight)
    expect(dag.dagResult.acBreakdown.fullAC).toBeGreaterThanOrEqual(38);
    expect(dag.dagResult.touchAcResolution.activeModifiers.some((m) => m.bonusType === 'deflection' && m.value === 2)).toBe(
      true
    );
    expect(dag.dagResult.touchAcResolution.activeModifiers.some((m) => m.bonusType === 'insight' && m.value >= 1)).toBe(
      true
    );
    expect(dag.dagResult.acBreakdown.touchAC).toBe(
      10 + dag.dagResult.effectiveAbilityModifiers.dex + dag.dagResult.touchAcResolution.total
    );
    // Unarmed iterative (3 strikes @ +12/+7/+2 -> 1d8 Large) + Bite + 2 Claws + 2 Wings + Tail + 2 Girallon Arms claws = 11 strikes!
    expect(dag.attackRoutine.strikes.some((s) => s.label === 'Unarmed Strike' && s.weaponDice === '1d8')).toBe(true);
    expect(dag.attackRoutine.strikes.filter((s) => s.label.includes('Girallon')).length).toBe(2);

    // Quickcast dock availability + Quickcast model + SSR verification
    const quickcastCmd = dnd35eUIDefinition.dockCommands!.find((c) => c.id === 'dnd35e_quickcast')!;
    expect(quickcastCmd.isAvailable!(state, mynId)).toBe(true);

    const qcModel = buildDnD35eQuickcastModel(state, mynId, {
      activeModifierIds: [],
      collapsedClassIds: []
    });
    expect(qcModel.breath).toBeDefined();
    expect(qcModel.breath!.modes.map((m) => m.modeId)).toEqual(['cone_of_fire', 'cone_of_weakening_gas']);
    expect(qcModel.breath!.metaToggles.some((t) => t.featId === 'entangling_exhalation')).toBe(true);

    const fireTile = qcModel.breath!.modes.find((m) => m.modeId === 'cone_of_fire')!;
    const gasTile = qcModel.breath!.modes.find((m) => m.modeId === 'cone_of_weakening_gas')!;
    // Vow of Nonviolence adds +4 DC to Weakening Gas (save_or_disable), NOT to lethal Cone of Fire!
    expect(gasTile.saveDc - fireTile.saveDc).toBe(4);
    expect(fireTile.damageLabel).toContain('4d10 fire');
    expect(gasTile.damageLabel).toBe('2 STR dmg');

    const qcHtml = renderToString(h(DnD35eQuickcastOverlay, { state }));
    expect(qcHtml).toContain('BREATH WEAPONS');
    expect(qcHtml).toContain('Cone of Fire');
    expect(qcHtml).toContain('Cone of Weakening Gas');
    expect(qcHtml).toContain('Entangling Exhalation');
    expect(qcHtml).toContain('Breath Ready');
    expect(qcHtml).toContain('INCARNUM');
    expect(qcHtml).toContain('PSIONICS');

    // Arm Entangling Exhalation + fire Cone of Fire -> Hotbar reflects cooldown & disabled breath modes
    state = executeDnD35eResourcePoolAbility(state, mynId, 'entangling_exhalation').state;
    const hotbarArmed = buildActorHotbarSlots(
      getDnD35EntityData(state, mynId),
      state,
      mynId,
      getComponent(state, mynId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined
    );
    expect(hotbarArmed.some((s) => s.label.includes('Entangling') && s.label.includes('(ON)'))).toBe(true);

    state = executeDnD35eResourcePoolAbility(state, mynId, 'breath_weapon:cone_of_fire', {
      forcedRechargeRoll: 3
    }).state;
    const hotbarCd = buildActorHotbarSlots(
      getDnD35EntityData(state, mynId),
      state,
      mynId,
      getComponent(state, mynId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined
    );
    const cdSlot = hotbarCd.find((s) => s.label.includes('Cone of Fire'));
    expect(cdSlot?.label).toContain('(CD 3r)');
    expect(cdSlot?.isDisabled).toBe(true);
    const qcCdHtml = renderToString(h(DnD35eQuickcastOverlay, { state }));
    expect(qcCdHtml).toContain('Recharge: 3 rd(s)');
  });

  test('2. Purple Dragon Myn (10 HD Purple + Phrenic + Sanctified Creature + Wyrm of War + OA Monk 2 + Totemist 2 -> ECL 21)', () => {
    let state = buildGameState(cachedCampaign);
    const sys = getDnD35SystemContent(state.campaign)!;

    const spawned = spawnActor(state, { name: 'Myn (Purple)', isPlayer: true, x: 5, y: 5, z: 0 });
    state = spawned.state;
    const mynId = spawned.entityId;

    state = applyCharacterCreationToPlayer(state, mynId, {
      characterName: 'Myn',
      raceId: 'dragon_purple',
      dragonAgeCategoryId: 'wyrmling',
      startingRacialHdCount: 1,
      templateIds: ['phrenic', 'wyrm_of_war'],
      classId: 'dragon',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 12, dex: 10, con: 14, int: 12, wis: 14, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { hide: 4, concentration: 4, diplomacy: 4 },
      selectedFeats: ['sacred_vow'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });

    // Verify BoED RAW default ('all_su_and_sla') strips racial breath weapons, while 'preserve_breath_weapon' keeps them!
    const rawSanctifiedPreview = applyCreatureTemplate(
      getDnD35EntityData(state, mynId),
      sys.templates!['sanctified_creature']!,
      { sysContent: sys }
    );
    expect(rawSanctifiedPreview.suppressedBundleIds).toContain('racial_breath_weapons');

    // Sanctify LE -> LG preserving Law under campaign 'preserve_breath_weapon' house-rule to exercise Purple tri-mode breath!
    state = setDnD35EntityData(
      state,
      mynId,
      applyCreatureTemplate(getDnD35EntityData(state, mynId), sys.templates!['sanctified_creature']!, {
        sysContent: sys,
        rulesetOptions: { sanctifiedStripAbilitiesPolicy: 'preserve_breath_weapon' }
      })
    );
    expect(getDnD35EntityData(state, mynId).alignment).toBe('LG');

    for (let hd = 2; hd <= 10; hd++) {
      const featChoice: string[] = [];
      if (hd === 3) featChoice.push('vow_of_poverty', 'nimbus_of_light');
      if (hd === 4) featChoice.push('multiattack', 'vow_of_nonviolence');
      if (hd === 6) featChoice.push('improved_multiattack', 'intuitive_attack');
      if (hd === 8) featChoice.push('blind_fight', 'vow_of_peace');
      if (hd === 9) featChoice.push('shape_soulmeld:incarnate_avatar');
      if (hd === 10) featChoice.push('sanctify_natural_attack');

      const res = applyLevelUpToActor(state, mynId, {
        classId: 'dragon',
        hpMethod: 'average',
        ...(hd % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        addedSkillRanks: { concentration: 1, diplomacy: 1, hide: 1 },
        selectedFeats: featChoice
      });
      expect(res.errorReason).toBeUndefined();
      expect(res.success).toBe(true);
      state = res.state;
    }

    // OA Monk 1..2 (HD 11..12)
    const monk1 = applyLevelUpToActor(state, mynId, {
      classId: 'monk',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 1 },
      selectedAcfs: ['monk_overwhelming_attack'],
      selectedFeats: []
    });
    expect(monk1.success).toBe(true);
    state = monk1.state;

    const monk2 = applyLevelUpToActor(state, mynId, {
      classId: 'monk',
      hpMethod: 'average',
      abilityScoreIncrease: 'wis',
      addedSkillRanks: { concentration: 1 },
      selectedFeats: ['entangling_exhalation', 'dodge', 'touch_of_golden_ice']
    });
    expect(monk2.errorReason).toBeUndefined();
    expect(monk2.success).toBe(true);
    state = monk2.state;

    state = advanceTotemist2WithGirallonAndIncarnate(state, mynId, ['stigmata']);

    const finalDnd = getDnD35EntityData(state, mynId);
    expect(finalDnd.ageCategoryId).toBe('very_young');
    expect(finalDnd.alignment).toBe('LG');
    expect(finalDnd.levelAdjustment).toBe(7); // Purple Very Young (3) + Phrenic (2) + Sanctified (2)
    expect(finalDnd.powerResistance).toBe(24);
    expect(finalDnd.feats).toContain('power_attack');
    expect(finalDnd.feats).toContain('improved_bull_rush');

    const chassis = aggregateProgressionChassis(finalDnd.tracks, 0, finalDnd.levelAdjustment ?? 0);
    expect(chassis.totalHD).toBe(14);
    expect(chassis.ecl).toBe(21);
    expect(chassis.totalBab).toBe(12); // 10 + 1 + 1

    // Tri-Mode Breath in Quickcast & Energy Blade excludes Bite while replacing iterative attacks
    const qcModel = buildDnD35eQuickcastModel(state, mynId, {
      activeModifierIds: [],
      collapsedClassIds: []
    });
    expect(qcModel.breath?.modes.map((m) => m.modeId)).toEqual([
      'cone_of_searing_energy',
      'burst_of_blinding_power',
      'energy_blade'
    ]);
    const blindMode = qcModel.breath!.modes.find((m) => m.modeId === 'burst_of_blinding_power')!;
    const searingMode = qcModel.breath!.modes.find((m) => m.modeId === 'cone_of_searing_energy')!;
    expect(blindMode.saveDc - searingMode.saveDc).toBe(4); // Vow of Nonviolence +4 nonlethal DC

    const bladeState = executeDnD35eResourcePoolAbility(state, mynId, 'breath_weapon:energy_blade', {
      forcedRechargeRoll: 2
    }).state;
    const bladeDag = evaluateDnD35eEntityDAG(bladeState, mynId)!;
    expect(bladeDag.attackRoutine.strikes.some((s) => s.label === 'Energy Blade' && s.isTouchAttack === true)).toBe(
      true
    );
    expect(bladeDag.attackRoutine.strikes.some((s) => s.label === 'Bite')).toBe(false);
  });

  test('3. Iron Dragon Myn (10 HD Iron + Phrenic + Wyrm of War + OA Monk 2 + Totemist 2 -> ECL 21), Reach, Cohort Binding & UI SSR', () => {
    let state = buildGameState(cachedCampaign);
    const sys = getDnD35SystemContent(state.campaign)!;

    // Step 3A: Verify CharBuilder & LevelUp UI SSR for Dragon Age-Tier, Templates, ECL Breakdown, and RHD
    const dragonPreviewDraft: CharacterCreationDraft = {
      characterName: 'Myn',
      raceId: 'dragon_iron',
      dragonAgeCategoryId: 'wyrmling',
      startingRacialHdCount: 1,
      templateIds: ['phrenic', 'wyrm_of_war'],
      classId: 'dragon',
      alignment: 'LN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 12, dex: 10, con: 14, int: 12, wis: 14, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4 },
      selectedFeats: ['power_attack'],
      knownSpells: [],
      equipmentPackageId: 'custom'
    };
    const eclSum = computeCreationDraftEclSummary(dragonPreviewDraft, sys);
    expect(eclSum.startingRacialHd).toBe(1);
    expect(eclSum.classHd).toBe(0);
    expect(eclSum.raceLa).toBe(4);
    expect(eclSum.templateLa).toBe(2);
    expect(eclSum.ecl).toBe(7);

    const raceStepHtml = renderToString(
      h(CharBuilderRaceStep, {
        state,
        draft: dragonPreviewDraft,
        showMonstrousRaces: true,
        onToggleMonstrousRaces: () => undefined,
        onUpdateDraft: () => undefined
      })
    );
    expect(raceStepHtml).toContain('Age Category / Progression Tier');
    expect(raceStepHtml).toContain('Very Young (10 HD, LA +5)');
    expect(raceStepHtml).toContain('Phrenic Creature (LA +2)');
    expect(raceStepHtml).toContain('Wyrm of War (LA +0)');
    expect(raceStepHtml).toContain('Starting ECL 7 = 1 Racial HD + 0 Class HD + 6 LA');

    const classStepHtml = renderToString(
      h(CharBuilderClassStep, {
        state,
        draft: dragonPreviewDraft,
        showNpcClasses: false,
        onToggleNpcClasses: () => undefined,
        onUpdateDraft: () => undefined
      })
    );
    expect(classStepHtml).toContain('Iron Dragon (Dragon HD)');
    expect(classStepHtml).toContain('ECL 7 (1 RHD + 0 Class + 6 LA)');

    // Step 3B: Build complete 14 HD / ECL 21 Iron Dragon Myn chronologically (LN alignment!)
    const spawned = spawnActor(state, { name: 'Myn (Iron)', isPlayer: true, x: 5, y: 5, z: 0 });
    state = spawned.state;
    const mynId = spawned.entityId;

    state = applyCharacterCreationToPlayer(state, mynId, dragonPreviewDraft);

    for (let hd = 2; hd <= 10; hd++) {
      const featChoice: string[] = [];
      if (hd === 3) featChoice.push('multiattack');
      if (hd === 4) featChoice.push('improved_multiattack');
      if (hd === 6) featChoice.push('intuitive_attack');
      if (hd === 8) featChoice.push('blind_fight');
      if (hd === 9) featChoice.push('shape_soulmeld:incarnate_avatar');

      const res = applyLevelUpToActor(state, mynId, {
        classId: 'dragon',
        hpMethod: 'average',
        ...(hd % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        addedSkillRanks: { concentration: 1 },
        selectedFeats: featChoice
      });
      expect(res.errorReason).toBeUndefined();
      expect(res.success).toBe(true);
      state = res.state;
    }

    // Verify Level-Up Modal SSR shows Racial HD advancement & ECL breakdown at HD 10 -> 11
    const fighterBeforeMonk = getComponent(state, mynId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, mynId, { ...fighterBeforeMonk, xp: 999999 });
    const levelUpHtml = renderToString(h(DnD35eLevelUpModal, { state }));
    expect(levelUpHtml).toContain('ECL 18'); // Hit Die 11 + LA 7 = ECL 18
    expect(levelUpHtml).toContain('Racial HD');

    // OA Monk 1..2 (HD 11..12) + Totemist 1..2 (HD 13..14)
    const monk1 = applyLevelUpToActor(state, mynId, {
      classId: 'monk',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 1 },
      selectedAcfs: ['monk_overwhelming_attack'],
      selectedFeats: []
    });
    expect(monk1.success).toBe(true);
    state = monk1.state;

    const monk2 = applyLevelUpToActor(state, mynId, {
      classId: 'monk',
      hpMethod: 'average',
      abilityScoreIncrease: 'wis',
      addedSkillRanks: { concentration: 1 },
      selectedFeats: ['entangling_exhalation', 'dodge']
    });
    expect(monk2.errorReason).toBeUndefined();
    expect(monk2.success).toBe(true);
    state = monk2.state;

    state = advanceTotemist2WithGirallonAndIncarnate(state, mynId, []);

    const ironDnd = getDnD35EntityData(state, mynId);
    expect(ironDnd.alignment).toBe('LN');
    expect(ironDnd.ageCategoryId).toBe('very_young');
    expect(ironDnd.levelAdjustment).toBe(7); // Iron Very Young (5) + Phrenic (2)
    expect(ironDnd.powerResistance).toBe(24);
    expect(ironDnd.immunities).toContain('fire');
    expect(ironDnd.vulnerabilities).toContain('cold');
    expect(ironDnd.movementModes?.burrow).toBe(40);
    expect(aggregateProgressionChassis(ironDnd.tracks, 0, 7).ecl).toBe(21);

    // Put Large 2x2 dragon on map & verify Per-Weapon Reach (10 ft Bite only vs 5 ft full routine)
    state = addComponent(state, mynId, {
      type: ComponentType.Position,
      x: 5,
      y: 5,
      z: 0,
      footprintWidth: 2,
      footprintHeight: 2
    });
    const farEnemy = spawnActor(state, { name: 'Far Orc', factionId: 'monsters', x: 8, y: 5, z: 0 });
    state = farEnemy.state;
    const farId = farEnemy.entityId;
    state = addComponent(state, farId, {
      type: ComponentType.Fighter,
      hp: 400,
      maxHp: 400,
      attack: 1,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });

    state = runActorTurnStart(state, mynId);
    const atk10 = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: mynId, defenderId: farId },
      { forcedAttackRoll: 15, skipActionBudgetCheck: true }
    );
    expect(atk10.success).toBe(true);
    const farHpAfter = (getComponent(processDnD35eDamage(atk10.state), farId, ComponentType.Fighter) as FighterComponent)
      .hp;
    const biteOnlyDmg = 400 - farHpAfter;
    expect(biteOnlyDmg).toBeGreaterThan(0);

    // Adjacent enemy at x=7 receives Bite + Unarmed + 2 Claws + 2 Wings + Tail + 2 Girallon Claws!
    const nearEnemy = spawnActor(state, { name: 'Near Orc', factionId: 'monsters', x: 7, y: 5, z: 0 });
    state = nearEnemy.state;
    const nearId = nearEnemy.entityId;
    state = addComponent(state, nearId, {
      type: ComponentType.Fighter,
      hp: 400,
      maxHp: 400,
      attack: 1,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });
    const atk5 = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: mynId, defenderId: nearId },
      { forcedAttackRoll: 15, skipActionBudgetCheck: true }
    );
    expect(atk5.success).toBe(true);
    const nearHpAfter = (getComponent(processDnD35eDamage(atk5.state), nearId, ComponentType.Fighter) as FighterComponent)
      .hp;
    expect(400 - nearHpAfter).toBeGreaterThan(biteOnlyDmg * 2);

    // Breath test: Entangling Exhalation applies entangled + burn ONLY to damaging breath (Superheated Sparks), NOT non-damaging Sleep Gas (RotD p. 101)!
    state = executeDnD35eResourcePoolAbility(state, mynId, 'entangling_exhalation').state;
    const sparksRes = executeDnD35eResourcePoolAbility(state, mynId, 'breath_weapon:cone_of_superheated_sparks', {
      targetEntityId: nearId,
      forcedSaveRoll: 1,
      forcedRechargeRoll: 1
    });
    expect(sparksRes.success).toBe(true);
    state = sparksRes.state;
    expect(getDnD35EntityData(state, nearId).conditions).toContain('entangled');

    // Tick recharge (1 round) and fire non-damaging Cone of Sleep Gas on Far Orc while Entangling Exhalation is still armed -> asleep ONLY (not entangled)
    state = runActorTurnStart(state, mynId);
    const sleepGasRes = executeDnD35eResourcePoolAbility(state, mynId, 'breath_weapon:cone_of_sleep_gas', {
      targetEntityId: farId,
      forcedSaveRoll: 1,
      forcedRechargeRoll: 2
    });
    expect(sleepGasRes.success).toBe(true);
    const farDndAfterSleep = getDnD35EntityData(sleepGasRes.state, farId);
    expect(farDndAfterSleep.conditions).toContain('asleep');
    expect(farDndAfterSleep.conditions).not.toContain('entangled');

    // Cohort binding: L20 Master with Leadership + Dragon Cohort binds ECL 21 Iron Dragon Myn -> ACL 18 <= 18!
    const masterSpawn = spawnActor(state, { name: 'Triel', isPlayer: true, x: 4, y: 5, z: 0 });
    state = masterSpawn.state;
    const masterId = masterSpawn.entityId;
    state = applyCharacterCreationToPlayer(state, masterId, {
      characterName: 'Triel',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 16 },
      selectedAcfs: [],
      domains: ['war', 'sun'],
      prohibitedSchools: [],
      skillRanks: { diplomacy: 4 },
      selectedFeats: ['leadership'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    for (let lv = 2; lv <= 20; lv++) {
      const lRes = applyLevelUpToActor(state, masterId, {
        classId: 'cleric',
        hpMethod: 'average',
        addedSkillRanks: { diplomacy: 1 },
        selectedFeats: lv === 9 ? ['dragon_cohort'] : []
      });
      expect(lRes.success).toBe(true);
      state = lRes.state;
    }

    // Re-register Iron Myn cleanly as non-player cohort
    state = removeEntity(state, mynId);
    const cohortSpawn = spawnActor(state, { name: 'Myn (Cohort)', isPlayer: false, factionId: 'player', x: 5, y: 5, z: 0 });
    state = cohortSpawn.state;
    const cohortId = cohortSpawn.entityId;
    state = setDnD35EntityData(state, cohortId, ironDnd);
    state = syncActorResourcePoolsComponent(state, cohortId, ironDnd, sys);

    const bindCohort = bindCohortEntityToMaster(state, masterId, cohortId);
    expect(bindCohort.reason).toBeUndefined();
    expect(bindCohort.eligible).toBe(true);
    expect(bindCohort.effectiveCohortEcl).toBe(18);
    state = bindCohort.state;

    const compTabHtml = renderToString(h(DnD35eSheetCompanionsTab, { state, playerId: masterId }));
    expect(compTabHtml).toContain('Myn (Cohort)');
    expect(compTabHtml).toContain('Cohort ACL 18 (Dragon Cohort)');
    expect(compTabHtml).toContain('BAB +12');
    expect(compTabHtml).toContain('PR 24');
    expect(compTabHtml).toContain('Cone of Superheated Sparks');
  });
});
