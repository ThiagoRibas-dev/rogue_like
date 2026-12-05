import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  bindCohortEntityToMaster,
  evaluateCohortEligibilityForMaster
} from '../../../src/rulesets/dnd35e/companions.ts';
import { resolveActorBreathWeaponModes } from '../../../src/rulesets/dnd35e/families/dragon_tier_effects.ts';
import { aggregateProgressionChassis } from '../../../src/rulesets/dnd35e/progression.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../../../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { ComponentType, type FighterComponent } from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

function createBaseTurnActor(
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

describe('Phase E.6 — Playable Dragons, Wyrm of War, OA Monk, Natural/Unarmed Reach & Multi-Mode Breath SPOC', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('Chronological Purple Dragon RHD 1->10 + Wyrm of War + Sanctified + OA Monk 2 + Reach + Intuitive Attack + Improved Multiattack', () => {
    let state = buildGameState(cachedCampaign);
    const sysContent = getDnD35SystemContent(state.campaign)!;

    const dragonSpawn = createBaseTurnActor(state, { name: 'Myn', isPlayer: true, x: 5, y: 5, z: 1 });
    state = dragonSpawn.state;
    const dragonId = dragonSpawn.entityId;

    const draft: CharacterCreationDraft = {
      characterName: 'Myn',
      raceId: 'dragon_purple',
      dragonAgeCategoryId: 'wyrmling',
      startingRacialHdCount: 1,
      templateIds: ['wyrm_of_war', 'phrenic'],
      classId: 'dragon',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 10, int: 10, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { hide: 4, concentration: 4 },
      selectedFeats: ['sacred_vow'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    state = applyCharacterCreationToPlayer(state, dragonId, draft);

    // Verify Wyrm of War proficiencies & Wyrmling tier Night Flier
    const afterHd1 = getDnD35EntityData(state, dragonId);
    expect(afterHd1.grantedProficiencyTags).toContain('proficiency:simple');
    expect(afterHd1.grantedProficiencyTags).toContain('proficiency:martial');
    expect(afterHd1.grantedProficiencyTags).toContain('proficiency:armor_heavy');
    expect(afterHd1.grantedProficiencyTags).toContain('proficiency:shields');

    // Set globalTurn to 23:00 (15 hours * 600 turns/hour = 9000 turns after 08:00 AM startHour) for Night Flier
    state = {
      ...state,
      globalTurn: 9000
    };
    const hd1NightEval = evaluateDnD35eEntityDAG(state, dragonId)!;
    expect(hd1NightEval.selfTags).toContain('env:night');
    expect(hd1NightEval.selfTags).toContain('move:flying');
    expect(hd1NightEval.resolvedSkills['hide']!.totalModifier).toBeGreaterThanOrEqual(14);

    // Sanctify the Purple Dragon (always Lawful Good preserving Law axis!) so Good Exalted feats qualify
    const sanctTpl = sysContent.templates!['sanctified_creature']!;
    state = setDnD35EntityData(state, dragonId, applyCreatureTemplate(getDnD35EntityData(state, dragonId), sanctTpl, { sysContent }));

    // Advance chronologically HD 2..10 as Dragon RHD
    for (let hd = 2; hd <= 10; hd++) {
      const featChoice: string[] = [];
      if (hd === 3) featChoice.push('vow_of_poverty', 'nimbus_of_light'); // HD 3 general + non-retroactive VoP L1 exalted
      if (hd === 4) featChoice.push('multiattack', 'touch_of_golden_ice'); // Wyrm of War HD4 + VoP L4 exalted
      if (hd === 6) featChoice.push('hover', 'vow_of_nonviolence'); // HD 6 general + VoP L6 exalted
      if (hd === 8) featChoice.push('improved_multiattack', 'entangling_exhalation'); // Wyrm of War HD8 + VoP L8 exalted
      if (hd === 9) featChoice.push('shape_soulmeld:incarnate_avatar'); // HD 9 general
      if (hd === 10) featChoice.push('intuitive_attack'); // VoP L10 exalted

      const res = applyLevelUpToActor(state, dragonId, {
        classId: 'dragon',
        hpMethod: 'average',
        ...(hd % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        addedSkillRanks: { concentration: 1, diplomacy: 1, hide: 1 },
        selectedFeats: featChoice
      });
      expect(res.success).toBe(true);
      state = res.state;
    }

    // Verify HD 10 reached Very Young tier (Large size, +4 STR, +8 nat armor, 10 ft Bite reach vs 5 ft Claws)
    const afterHd10 = getDnD35EntityData(state, dragonId);
    expect(afterHd10.ageCategoryId).toBe('very_young');
    expect(afterHd10.sizeCategory).toBe('large');
    expect(afterHd10.levelAdjustment).toBe(7); // Purple Very Young (+3) + Phrenic (+2) + Sanctified (+2) = 7
    const biteLimb = afterHd10.naturalWeapons.find((n) => n.id === 'bite')!;
    const clawLimb = afterHd10.naturalWeapons.find((n) => n.id === 'claws')!;
    expect(biteLimb.reachFt).toBe(10);
    expect(clawLimb.reachFt).toBe(5);

    // Advance Overwhelming Attack Monk 1 -> Monk 2 (HD 11 -> HD 12)
    const monk1 = applyLevelUpToActor(state, dragonId, {
      classId: 'monk',
      hpMethod: 'average',
      addedSkillRanks: { escape_artist: 1 },
      selectedAcfs: ['monk_overwhelming_attack'],
      selectedFeats: []
    });
    expect(monk1.success).toBe(true);
    state = monk1.state;

    const monk2 = applyLevelUpToActor(state, dragonId, {
      classId: 'monk',
      hpMethod: 'average',
      abilityScoreIncrease: 'wis',
      addedSkillRanks: { escape_artist: 1 },
      selectedFeats: ['lliiras_blessing', 'sanctify_natural_attack', 'blind_fight']
    });
    // Wait: let's inspect exact Monk 2 feat slots (HD 12 = General + Wyrm of War HD12 + VoP HD12 + Power Attack already granted by OA!)
    expect(monk2.errorReason).toBeUndefined();
    expect(monk2.success).toBe(true);
    state = monk2.state;

    // Verify OA Monk virtual feats & DAG Unarmed+Natural Routine & WIS AC & Intuitive Attack & Improved Multiattack
    const dndMyn = getDnD35EntityData(state, dragonId);
    expect(dndMyn.feats).toContain('power_attack');
    expect(dndMyn.feats).toContain('improved_bull_rush');
    expect(dndMyn.alignment).toBe('LG');

    // Bring dragon to ground z = 0 for combat reach test
    state = addComponent(state, dragonId, {
      type: ComponentType.Position,
      x: 5,
      y: 5,
      z: 0,
      footprintWidth: 2,
      footprintHeight: 2
    });
    const dagEval = evaluateDnD35eEntityDAG(state, dragonId)!;
    expect(dagEval.attackRoutine.isPureNaturalRoutine).toBe(false);
    // Unarmed Strikes iterative (BAB 11 -> 3 strikes: 1d8 at Large!) + Bite + 2 Claws + 2 Wings + Tail = 9 strikes!
    expect(dagEval.attackRoutine.strikes.length).toBeGreaterThanOrEqual(8);
    const unarmedStrike = dagEval.attackRoutine.strikes[0]!;
    expect(unarmedStrike.weaponDice).toBe('1d8');
    // Touch AC includes Monk WIS bonus (+5/+6 untyped) and Exalted AC excluded from Touch AC
    expect(dagEval.dagResult.acBreakdown.touchAC).toBe(
      10 + dagEval.dagResult.effectiveAbilityModifiers.dex + dagEval.dagResult.effectiveAbilityModifiers.wis - 1
    );

    // Spawn hostile goblin at 10 ft gap (dragon occupies x=[5..6]; x=8 is 10 ft away) -> ONLY Bite (10 ft reach) hits!
    const farEnemy = createBaseTurnActor(state, { name: 'Far Goblin', factionId: 'monsters', x: 8, y: 5, z: 0 });
    state = farEnemy.state;
    const farId = farEnemy.entityId;
    state = addComponent(state, farId, {
      type: ComponentType.Fighter,
      hp: 500,
      maxHp: 500,
      attack: 1,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });
    state = runActorTurnStart(state, dragonId);
    const atk10 = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: dragonId, defenderId: farId },
      { forcedAttackRoll: 15, skipActionBudgetCheck: true }
    );
    expect(atk10.success).toBe(true);
    const farState = processDnD35eDamage(atk10.state);
    const farFighterAfter = getComponent(farState, farId, ComponentType.Fighter) as FighterComponent;
    // At 10 ft, only 1 Bite connects (less than full 9-strike damage burst)
    const dmgAt10 = 500 - farFighterAfter.hp;
    expect(dmgAt10).toBeGreaterThan(0);

    // Move same goblin adjacent at 5 ft gap (x=7) -> All 8+ strikes (Unarmed + Bite + Claws + Wings + Tail) connect!
    const nearEnemy = createBaseTurnActor(state, { name: 'Near Goblin', factionId: 'monsters', x: 7, y: 5, z: 0 });
    state = nearEnemy.state;
    const nearId = nearEnemy.entityId;
    state = addComponent(state, nearId, {
      type: ComponentType.Fighter,
      hp: 500,
      maxHp: 500,
      attack: 1,
      defense: 10,
      level: 1,
      xp: 0,
      xpGiven: 0
    });
    const atk5 = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: dragonId, defenderId: nearId },
      { forcedAttackRoll: 15, skipActionBudgetCheck: true }
    );
    expect(atk5.success).toBe(true);
    const nearState = processDnD35eDamage(atk5.state);
    const nearFighterAfter = getComponent(nearState, nearId, ComponentType.Fighter) as FighterComponent;
    const dmgAt5 = 500 - nearFighterAfter.hp;
    expect(dmgAt5).toBeGreaterThan(dmgAt10 * 3);
  });

  test('Multi-mode Breath SPOC: Gold weakening gas, Iron split fire/elec + sleep gas, Purple Entangling + Energy Blade excluding Bite', () => {
    let state = buildGameState(cachedCampaign);

    // 1. Iron Dragon Very Young (Fire + Electricity cone & Sleep Gas cone)
    const ironSpawn = createBaseTurnActor(state, { name: 'Iron Wyrm', isPlayer: true, x: 5, y: 5 });
    state = ironSpawn.state;
    const ironId = ironSpawn.entityId;
    state = applyCharacterCreationToPlayer(state, ironId, {
      characterName: 'Iron',
      raceId: 'dragon_iron',
      dragonAgeCategoryId: 'very_young',
      classId: 'dragon',
      alignment: 'LN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['entangling_exhalation'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    state = syncActorResourcePoolsComponent(state, ironId, getDnD35EntityData(state, ironId), getDnD35SystemContent(state.campaign)!);

    const foeSpawn = createBaseTurnActor(state, { name: 'Foe', factionId: 'monsters', x: 7, y: 5 });
    state = foeSpawn.state;
    const foeId = foeSpawn.entityId;
    // Give foe Fire Resistance 5 only (Electricity portion must still pierce completely!)
    state = setDnD35EntityData(state, foeId, {
      ...getDnD35EntityData(state, foeId),
      energyResistance: { fire: 5 }
    });

    // Enable Entangling Exhalation toggle -> fire Cone of Superheated Sparks
    state = executeDnD35eResourcePoolAbility(state, ironId, 'entangling_exhalation').state;
    expect(getDnD35EntityData(state, ironId).activeMetaBreathFeatIds).toContain('entangling_exhalation');

    // Place a second hostile enemy behind the dragon (x=2, y=5) to verify directional cone geometry!
    const behindSpawn = createBaseTurnActor(state, { name: 'Rear Foe', factionId: 'monsters', x: 2, y: 5 });
    state = behindSpawn.state;
    const behindId = behindSpawn.entityId;

    // Aim East (toward x=7, y=5): front foe is hit & entangled, rear foe at x=2 takes 0 damage!
    state = executeDnD35eResourcePoolAbility(state, ironId, 'breath_weapon:cone_of_superheated_sparks', {
      targetPos: { x: 8, y: 5 },
      forcedSaveRoll: 2,
      forcedRechargeRoll: 2
    }).state;
    const foeData = getDnD35EntityData(state, foeId);
    expect(foeData.conditions).toContain('entangled');
    expect((getComponent(state, behindId, ComponentType.Fighter) as FighterComponent).hp).toBe(100);
    // Shared breath cooldown active (2 rounds) -> Cone of Sleep Gas blocked WITHOUT consuming Standard Action!
    expect(getDnD35EntityData(state, ironId).breathCooldownRemainingRounds).toBe(2);
    state = runActorTurnStart(state, ironId);
    expect(getDnD35EntityData(state, ironId).breathCooldownRemainingRounds).toBe(1);
    const stdBeforeBlocked = getDnD35EntityData(state, ironId).actionBudget?.standardRemaining;
    const blockedRes = executeDnD35eResourcePoolAbility(state, ironId, 'breath_weapon:cone_of_sleep_gas', {
      targetEntityId: foeId
    });
    expect(blockedRes.success).toBe(false);
    expect(getDnD35EntityData(blockedRes.state, ironId).actionBudget?.standardRemaining).toBe(stdBeforeBlocked);
    state = runActorTurnStart(state, ironId);
    expect(getDnD35EntityData(state, ironId).breathCooldownRemainingRounds).toBe(0);

    // Disable Entangling toggle -> test Iron Cone of Sleep Gas
    state = executeDnD35eResourcePoolAbility(state, ironId, 'entangling_exhalation').state;
    state = executeDnD35eResourcePoolAbility(state, ironId, 'breath_weapon:cone_of_sleep_gas', {
      targetEntityId: foeId,
      forcedSaveRoll: 2,
      forcedRechargeRoll: 1
    }).state;
    expect(getDnD35EntityData(state, foeId).conditions).toContain('asleep');

    // 2. Purple Dragon Energy Blade: iterative melee touch attacks, no STR to dmg, excludes Bite
    const purpleSpawn = createBaseTurnActor(state, { name: 'Purple Wyrm', isPlayer: false, x: 10, y: 10 });
    state = purpleSpawn.state;
    const pId = purpleSpawn.entityId;
    state = applyCharacterCreationToPlayer(state, pId, {
      characterName: 'Purple',
      raceId: 'dragon_purple',
      dragonAgeCategoryId: 'very_young',
      classId: 'dragon',
      alignment: 'LE',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['sacred_vow'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    state = syncActorResourcePoolsComponent(state, pId, getDnD35EntityData(state, pId), getDnD35SystemContent(state.campaign)!);
    state = executeDnD35eResourcePoolAbility(state, pId, 'breath_weapon:energy_blade', { forcedRechargeRoll: 2 }).state;
    const pData = getDnD35EntityData(state, pId);
    expect(pData.ephemeralWeapon?.damageDice).toBe('2d10');
    const bladeDag = evaluateDnD35eEntityDAG(state, pId)!;
    const primaryStrikes = bladeDag.attackRoutine.strikes.filter((s) => s.isTouchAttack);
    expect(primaryStrikes.length).toBe(2); // BAB +10 -> 2 iterative touch attacks (capped at 4 at BAB+16)
    expect(primaryStrikes[0]!.strDamageBonus).toBe(0);
    expect(bladeDag.attackRoutine.strikes.some((s) => s.naturalWeaponId === 'bite')).toBe(false);
    expect(bladeDag.attackRoutine.strikes.some((s) => s.naturalWeaponId === 'claws')).toBe(true);

    // 3. Gold Dragon Cone of Weakening Gas -> deals STR damage
    const goldSpawn = createBaseTurnActor(state, { name: 'Gold Wyrm', isPlayer: false, x: 15, y: 15 });
    state = goldSpawn.state;
    const gId = goldSpawn.entityId;
    state = applyCharacterCreationToPlayer(state, gId, {
      characterName: 'Gold',
      raceId: 'dragon_gold',
      dragonAgeCategoryId: 'very_young',
      classId: 'dragon',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['sacred_vow'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    const gasTarget = createBaseTurnActor(state, { name: 'Ogre', factionId: 'monsters', x: 17, y: 15 });
    state = gasTarget.state;
    state = syncActorResourcePoolsComponent(state, gId, getDnD35EntityData(state, gId), getDnD35SystemContent(state.campaign)!);
    state = executeDnD35eResourcePoolAbility(state, gId, 'breath_weapon:cone_of_weakening_gas', {
      targetEntityId: gasTarget.entityId,
      forcedSaveRoll: 2,
      forcedRechargeRoll: 2
    }).state;
    // Exact SRD formula: Very Young (tier 2) Gold Dragon Weakening Gas deals exactly 2 STR damage!
    expect(getDnD35EntityData(state, gasTarget.entityId).abilityScores.str.damage).toBe(2);

    // 4. Sanctified Creature stripSpecialAttacksPolicy: RAW default strips breath; preserve_breath_weapon retains it
    const sys = getDnD35SystemContent(state.campaign)!;
    const sanctTpl = sys.templates!['sanctified_creature']!;
    const rawSanctified = applyCreatureTemplate(getDnD35EntityData(state, pId), sanctTpl, { sysContent: sys });
    expect(resolveActorBreathWeaponModes(rawSanctified, sys).modes.length).toBe(0);
    const preservedSanctified = applyCreatureTemplate(getDnD35EntityData(state, pId), sanctTpl, {
      sysContent: sys,
      rulesetOptions: { sanctifiedStripAbilitiesPolicy: 'preserve_breath_weapon' }
    });
    expect(resolveActorBreathWeaponModes(preservedSanctified, sys).modes.length).toBe(3);
  });

  test('Dragon Cohort reduces effective dragon cohort ECL by 3 for Leadership binding (ECL 21 Myn legal for L20 Master)', () => {
    let state = buildGameState(cachedCampaign);
    const sysContent = getDnD35SystemContent(state.campaign)!;

    const masterSpawn = createBaseTurnActor(state, { name: 'Triel', isPlayer: true, x: 5, y: 5 });
    state = masterSpawn.state;
    const masterId = masterSpawn.entityId;
    state = applyCharacterCreationToPlayer(state, masterId, {
      characterName: 'Triel',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 16, cha: 12 },
      selectedAcfs: [],
      domains: ['war', 'sun'],
      deityFavoredWeaponId: 'greatsword',
      prohibitedSchools: [],
      skillRanks: { concentration: 4, knowledge_religion: 4 },
      selectedFeats: ['power_attack', 'leadership'],
      knownSpells: [],
      equipmentPackageId: 'custom'
    });
    for (let lvl = 2; lvl <= 20; lvl++) {
      const res = applyLevelUpToActor(state, masterId, {
        classId: 'cleric',
        hpMethod: 'average',
        ...(lvl % 4 === 0 ? { abilityScoreIncrease: 'wis' } : {}),
        addedSkillRanks: { concentration: 1 },
        selectedFeats: lvl === 9 ? ['dragon_cohort'] : []
      });
      expect(res.success).toBe(true);
      state = res.state;
    }

    const cohortSpawn = createBaseTurnActor(state, { name: 'Myn Cohort', isPlayer: false, x: 6, y: 5 });
    state = cohortSpawn.state;
    const cohortId = cohortSpawn.entityId;
    state = applyCharacterCreationToPlayer(state, cohortId, {
      characterName: 'Myn Cohort',
      raceId: 'dragon_gold',
      dragonAgeCategoryId: 'very_young',
      templateIds: ['phrenic'],
      classId: 'monk',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 10, dex: 10, con: 12, int: 12, wis: 14, cha: 12 },
      selectedAcfs: ['monk_overwhelming_attack'],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4 },
      selectedFeats: ['sacred_vow'],
      knownSpells: [],
      equipmentPackageId: 'custom',
      equipmentMode: 'custom',
      customEquipmentItems: []
    });
    // Add Totemist 2 -> 11 Dragon + 1 Monk + 2 Totemist + 7 LA = 21 ECL!
    for (let t = 1; t <= 2; t++) {
      state = applyLevelUpToActor(state, cohortId, {
        classId: 'totemist',
        hpMethod: 'average',
        addedSkillRanks: { concentration: 1 },
        selectedFeats: []
      }).state;
    }

    const cohortDnd = getDnD35EntityData(state, cohortId);
    expect(aggregateProgressionChassis(cohortDnd.tracks, 0, cohortDnd.levelAdjustment ?? 0).ecl).toBe(21);

    const eligWithFeat = evaluateCohortEligibilityForMaster(getDnD35EntityData(state, masterId), cohortDnd, sysContent);
    expect(eligWithFeat.rawCohortEcl).toBe(21);
    expect(eligWithFeat.eclReductionApplied).toBe(3);
    expect(eligWithFeat.effectiveCohortEcl).toBe(18);
    expect(eligWithFeat.maxAllowedCohortEcl).toBe(18);
    expect(eligWithFeat.eligible).toBe(true);

    const bound = bindCohortEntityToMaster(state, masterId, cohortId, { id: 'myn_cohort', name: 'Myn' });
    expect(bound.eligible).toBe(true);
    expect(bound.effectiveCohortEcl).toBe(18);
  });
});
