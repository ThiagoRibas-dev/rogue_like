import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { resolveEffectiveDamageReduction } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { buildPrerequisiteContextForActor } from '../../src/rulesets/dnd35e/builder/builder_prereq_context.ts';
import { computeActorTacticalLandSpeedFt } from '../../src/rulesets/dnd35e/cartridge/action_budget_hydration.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  doesRangedAttackProvokeAoo,
  resolveDnD35eRangedAttack
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import { resolvePrecisionDamageOnHit } from '../../src/rulesets/dnd35e/combat/combat_acf_riders.ts';
import { DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { computeClassLevelSlotSummaries } from '../../src/rulesets/dnd35e/magic/spellbook_slots.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import {
  aggregateProgressionChassis,
  computeEpicAttackBonus,
  computeEpicSaveBonus
} from '../../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import { ComponentType, type InventoryComponent, toItemInstanceId } from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function equipItemById(state: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, itemEnt] = createEntity(state);
  let s = addComponent(s1, itemEnt, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`${itemId}_${itemEnt}`)
  });
  const inv = getComponent(s, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  s = addComponent(s, actorId, { ...inv, items: [...inv.items, itemEnt] });
  const res = processEquipItemIntent(s, actorId, idx);
  expect(res.success).toBe(true);
  return res.state;
}

const PRESTIGE_11 = [
  'archmage',
  'forestreeve',
  'fortunesfriend',
  'jobber',
  'legendarydreadnought',
  'mamluk',
  'orderofthebowinitiate',
  'ronin',
  'skullclanhunter',
  'urbansavant',
  'wonderworker'
] as const;

describe('Wave 222C-3 — 11 Prestige Classes & Epic HD >= 21 Scaling', () => {
  test('All 11 prestige class definitions load cleanly with RAW HD and prerequisites', () => {
    for (const id of PRESTIGE_11) {
      const cls = sys.classes[id];
      expect(cls).toBeDefined();
      expect(cls?.isPrestige).toBe(true);
      expect(cls?.prerequisites).toBeDefined();
    }
    expect(sys.classes.skullclanhunter?.hitDieSides).toBe(6);
    expect(sys.classes.wonderworker?.hitDieSides).toBe(6);
    expect(sys.classes.archmage?.maxLevel).toBe(5);
    expect(sys.classes.wonderworker?.maxLevel).toBe(3);
  });

  test('SRD Epic attack and save bonuses scale cleanly starting at 21 HD with 4-attack iterative cap', () => {
    expect(computeEpicAttackBonus(20)).toBe(0);
    expect(computeEpicAttackBonus(21)).toBe(1);
    expect(computeEpicAttackBonus(23)).toBe(2);
    expect(computeEpicAttackBonus(30)).toBe(5);
    expect(computeEpicSaveBonus(20)).toBe(0);
    expect(computeEpicSaveBonus(22)).toBe(1);
    expect(computeEpicSaveBonus(30)).toBe(5);

    const chassis = aggregateProgressionChassis(
      [
        {
          trackId: 'fighter',
          trackCategory: 'class',
          levels: 20,
          hitDieSides: 10,
          babCurve: 'full',
          fortCurve: 'good',
          refCurve: 'poor',
          willCurve: 'poor'
        },
        {
          trackId: 'legendarydreadnought',
          trackCategory: 'class',
          levels: 6,
          hitDieSides: 12,
          babCurve: 'zero',
          fortCurve: 'zero',
          refCurve: 'zero',
          willCurve: 'zero'
        }
      ],
      0,
      0
    );
    expect(chassis.totalBab).toBe(23);
    expect(chassis.baseSaves.fort).toBe(15);
    expect(chassis.iterativeBabSequence.length).toBe(4);
  });

  test('Legendary Dreadnought min_bab: 23, Shrug Off Punishment (+24 HP), Thick Skinned (DR 6/-), and Epic 4-shot ranged cap', () => {
    const ldDef = sys.classes.legendarydreadnought!;
    const { state: s0, playerId } = buildOpenArenaState(campaign);
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 44,
      baseAbilityScores: { str: 18, dex: 12, con: 16, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { intimidate: 4 },
      selectedFeats: ['combat_reflexes', 'great_cleave', 'improved_bull_rush', 'improved_critical'],
      knownSpells: []
    });

    for (let lvl = 2; lvl <= 20; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: lvl <= 12 ? { intimidate: 1 } : {},
        selectedFeats: []
      }).state;
    }

    const ctx20 = buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(ldDef.prerequisites!, ctx20)).toBe(false);

    for (let lvl = 1; lvl <= 5; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'barbarian',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const ctx25 = buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(ldDef.prerequisites!, ctx25)).toBe(true);

    // Live ranged full attack at BAB +23 MUST cap at 4 iterative shots (not 5!)
    const enemyTemplateId = Object.keys(campaign.entities).find((id) => id !== 'player')!;
    const [sEnemy, targetId] = spawnEntity(state, enemyTemplateId, 8, 5);
    state = sEnemy;
    const epicFullShot = resolveDnD35eRangedAttack(state, playerId, targetId, {
      distanceFt: 15,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 20,
      isFullAttack: true,
      forcedAttackRoll: 15
    });
    expect(epicFullShot.shotsFired).toBe(4);

    for (let lvl = 1; lvl <= 9; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'legendarydreadnought',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const dag = evaluateDnD35eEntityDAG(state, playerId)!;
    const hpMods = dag.statModifiers
      .filter((m) => m.targetStat === 'max_hp' && m.sourceId.includes('shrug_off_punishment'))
      .reduce((sum, m) => sum + m.value, 0);
    expect(hpMods).toBe(24);
    // Thick Skinned Lv4 (3/-) + Lv9 (6/-) resolves via canonical damageReduction -> DR 6/-
    expect(resolveEffectiveDamageReduction(dag.dndData)).toEqual({ amount: 6, bypassTags: [] });
  });

  test('Skullclan Hunter min_scaling_pool gate & live Divine Strike full sneak attack vs crit-immune Undead', () => {
    const shDef = sys.classes.skullclanhunter!;
    const { state: s0, playerId } = buildOpenArenaState(campaign);
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'rogue',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 12, dex: 16, con: 12, int: 12, wis: 14, cha: 12 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { knowledge_religion: 2 },
      selectedFeats: [],
      knownSpells: []
    });
    // Rogue 1 only has 1d6 sneak attack -> fails min_scaling_pool 2
    const ctx1 = buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(shDef.prerequisites!, ctx1)).toBe(false);

    // Advance authentically: Rogue 3 / Cleric 1 -> meets sneak_attack_dice >= 2, Turn Undead, Know(religion) 8
    for (let lvl = 2; lvl <= 3; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'rogue',
        hpMethod: 'average',
        addedSkillRanks: { knowledge_religion: 2 },
        selectedFeats: []
      }).state;
    }
    state = applyLevelUpToActor(state, playerId, {
      classId: 'cleric',
      hpMethod: 'average',
      addedSkillRanks: { knowledge_religion: 4 },
      selectedFeats: []
    }).state;
    const ctxReady = buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId)!, sys.classes, sys);
    expect(ctxReady.scalingPools?.['sneak_attack_dice']).toBeGreaterThanOrEqual(2);

    // Advance authentically into Skullclan Hunter 2 (Divine Strike) & verify live sneak vs crit-immune Undead
    for (let lvl = 1; lvl <= 2; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'skullclanhunter',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    const shDag = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(shDag.selfTags).toContain('sneak_bypass_crit_immune:type:undead');

    const vsUndead = resolvePrecisionDamageOnHit({
      sneakAttackDice: 2,
      isFlanking: true,
      isTargetDeniedDex: false,
      targetImmuneToCrits: true,
      fortificationNegated: false,
      concealmentMissChance: 0,
      attackerSelfTags: shDag.selfTags,
      targetSelfTags: ['type:undead']
    });
    expect(vsUndead.sneakAttackQualified).toBe(true);
    expect(vsUndead.diceUsed).toBe(2);
    expect(vsUndead.damage).toBeGreaterThanOrEqual(2);

    // Crit-immune construct is NOT bypassed by undead-only Divine Strike
    const vsConstruct = resolvePrecisionDamageOnHit({
      sneakAttackDice: 2,
      isFlanking: true,
      isTargetDeniedDex: false,
      targetImmuneToCrits: true,
      fortificationNegated: false,
      concealmentMissChance: 0,
      attackerSelfTags: shDag.selfTags,
      targetSelfTags: ['type:construct']
    });
    expect(vsConstruct.damage).toBe(0);
  });

  test('Order of the Bow Initiate live Close Combat Shot, Sharp-Shooting, Ranged Precision & Extended Precision via authentic level-ups', () => {
    const { state: s0, playerId: bowId } = buildOpenArenaState(campaign);
    let bowState = applyCharacterCreationToPlayer(s0, bowId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 14, dex: 18, con: 12, int: 12, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { craft_bowmaking: 4, knowledge_religion: 2 },
      selectedFeats: ['point_blank_shot', 'precise_shot', 'rapid_shot', 'weapon_focus:longbow'],
      knownSpells: []
    });
    for (let lvl = 2; lvl <= 5; lvl++) {
      bowState = applyLevelUpToActor(bowState, bowId, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: lvl === 2 ? { craft_bowmaking: 1 } : {},
        selectedFeats: []
      }).state;
    }
    expect(doesRangedAttackProvokeAoo(bowState, bowId)).toBe(true);
    const bowCtx5 = buildPrerequisiteContextForActor(getDnD35EntityData(bowState, bowId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(sys.classes.orderofthebowinitiate!.prerequisites!, bowCtx5)).toBe(true);

    // Authentically level Order of the Bow Initiate 1..10 (zero synthetic track injection!)
    for (let lvl = 1; lvl <= 10; lvl++) {
      bowState = applyLevelUpToActor(bowState, bowId, {
        classId: 'orderofthebowinitiate',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      }).state;
    }
    expect(doesRangedAttackProvokeAoo(bowState, bowId)).toBe(false);

    const enemyTemplateId =
      campaign.entities['orc'] !== undefined ? 'orc' : Object.keys(campaign.entities).find((id) => id !== 'player')!;
    const [sBowEnemy, bowTargetId] = spawnEntity(bowState, enemyTemplateId, 10, 5);
    bowState = sBowEnemy;

    // Live Sharp-Shooting halves +4 cover -> +2; Extended Precision enables 5d8 Ranged Precision at 50 ft (<= 60 ft)
    const precisionShot = resolveDnD35eRangedAttack(bowState, bowId, bowTargetId, {
      distanceFt: 50,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      coverAcBonus: 4,
      ammoRemaining: 20,
      isRangedPrecisionShot: true,
      forcedAttackRoll: 18
    });
    expect(precisionShot.effectiveCoverAcBonus).toBe(2);
    expect(precisionShot.rangedPrecisionDiceUsed).toBe(5);
    expect(precisionShot.shotsFired).toBe(1);
    expect(precisionShot.totalDamage).toBeGreaterThanOrEqual(6); // 1d8 + 5d8 >= 6

    // Full attack does NOT apply Ranged Precision
    const fullShot = resolveDnD35eRangedAttack(bowState, bowId, bowTargetId, {
      distanceFt: 25,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d8',
      ammoRemaining: 20,
      isFullAttack: true,
      isRangedPrecisionShot: true,
      forcedAttackRoll: 18
    });
    expect(fullShot.rangedPrecisionDiceUsed ?? 0).toBe(0);
  });

  test('Mamluk live medium-armor speed (Lv1 Hardened) and heavy-armor speed (Lv7 War-Hardened)', () => {
    const { state: s0, playerId } = buildOpenArenaState(campaign);
    let state = applyCharacterCreationToPlayer(s0, playerId, {
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LN',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { knowledge_history: 2, survival: 2 },
      selectedFeats: ['great_fortitude', 'toughness'],
      knownSpells: []
    });
    for (let lvl = 2; lvl <= 5; lvl++) {
      state = applyLevelUpToActor(state, playerId, {
        classId: 'fighter',
        hpMethod: 'average',
        addedSkillRanks: lvl <= 3 ? { knowledge_history: 1, survival: 1 } : {},
        selectedFeats: []
      }).state;
    }
    const ctx5 = buildPrerequisiteContextForActor(getDnD35EntityData(state, playerId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(sys.classes.mamluk!.prerequisites!, ctx5)).toBe(true);

    // Mamluk Lv1 Hardened: full 30ft speed in breastplate (medium) under Light Load, slowed in full_plate (heavy)
    const mamluk1Res = applyLevelUpToActor(state, playerId, {
      classId: 'mamluk',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    });
    expect(mamluk1Res.success).toBe(true);
    state = mamluk1Res.state;
    // Clear starter pack items so breastplate (30 lbs) and full_plate (50 lbs) test armor speed cleanly within Light Load
    const invBefore = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, { ...invBefore, items: [] });
    const medState = equipItemById(state, playerId, 'breastplate');
    expect(computeActorTacticalLandSpeedFt(medState, playerId, 30)).toBe(30);
    const heavyLv1State = equipItemById(state, playerId, 'full_plate');
    expect(computeActorTacticalLandSpeedFt(heavyLv1State, playerId, 30)).toBe(20);

    // Mamluk Lv7 War-Hardened: trait:unencumbered_speed preserves 30ft even in full_plate
    for (let lvl = 2; lvl <= 7; lvl++) {
      const mRes = applyLevelUpToActor(state, playerId, {
        classId: 'mamluk',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      });
      expect(mRes.success).toBe(true);
      state = mRes.state;
    }
    const heavyLv7State = equipItemById(state, playerId, 'full_plate');
    expect(computeActorTacticalLandSpeedFt(heavyLv7State, playerId, 30)).toBe(30);
  });

  test('Archmage High Arcana slot sacrifice, Wonderworker bonus slots without CL gain, and remaining prestige classes', () => {
    // Archmage High Arcana permanently sacrifices a spell slot on authentic qualified level-up
    const { state: w0, playerId: wizId } = buildOpenArenaState(campaign);
    let wizState = applyCharacterCreationToPlayer(w0, wizId, {
      raceId: 'human',
      classId: 'wizard',
      alignment: 'N',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 8, dex: 12, con: 12, int: 18, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { knowledge_arcana: 4, spellcraft: 4 },
      selectedFeats: ['skill_focus:spellcraft', 'spell_focus:evocation'],
      knownSpells: []
    });
    // Fails Archmage prereq at Lv1 (only 1 Spell Focus school, < 7th-level spells, < 15 ranks)
    const wizCtx1 = buildPrerequisiteContextForActor(getDnD35EntityData(wizState, wizId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(sys.classes.archmage!.prerequisites!, wizCtx1)).toBe(false);

    // Collect 5 distinct schools of 5th+ level wizard spells from real SRD spell registry
    const distinctSchoolHighSpells: string[] = [];
    const seenSchools = new Set<string>();
    for (const sp of Object.values(sys.spells)) {
      const wizLvl = sp.levelByClass['wizard'] ?? sp.levelByClass['sorcerer_wizard'];
      if (wizLvl !== undefined && wizLvl >= 5 && wizLvl <= 7 && !seenSchools.has(sp.school)) {
        seenSchools.add(sp.school);
        distinctSchoolHighSpells.push(sp.id);
        if (distinctSchoolHighSpells.length === 5) break;
      }
    }
    expect(distinctSchoolHighSpells.length).toBe(5);

    for (let lvl = 2; lvl <= 13; lvl++) {
      const wizRes = applyLevelUpToActor(wizState, wizId, {
        classId: 'wizard',
        hpMethod: 'average',
        addedSkillRanks: { knowledge_arcana: 1, spellcraft: 1 },
        selectedFeats: lvl === 3 ? ['spell_focus:conjuration'] : [],
        learnedSpells: lvl === 13 ? distinctSchoolHighSpells : []
      });
      expect(wizRes.success).toBe(true);
      wizState = wizRes.state;
    }
    const wizCtx13 = buildPrerequisiteContextForActor(getDnD35EntityData(wizState, wizId)!, sys.classes, sys);
    expect(evaluatePrerequisiteAST(sys.classes.archmage!.prerequisites!, wizCtx13)).toBe(true);

    const beforeDnd = getDnD35EntityData(wizState, wizId)!;
    const beforeBook = beforeDnd.spellbooksByClass?.['wizard']!;
    const beforeSlots5 = computeClassLevelSlotSummaries(beforeBook, beforeDnd, beforeDnd.abilityScores, sys).find(
      (s) => s.spellLevel === 5
    )!.totalSlots;

    const archRes = applyLevelUpToActor(wizState, wizId, {
      classId: 'archmage',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: [],
      advancedPrestigeTargets: { arcane: 'wizard' },
      sacrificedSpellSlotsByClass: { wizard: { '5': 1 } }
    });
    expect(archRes.success).toBe(true);
    wizState = archRes.state;
    const afterDnd = getDnD35EntityData(wizState, wizId)!;
    const afterBook = afterDnd.spellbooksByClass?.['wizard']!;
    expect(afterBook.effectiveCasterLevel).toBe(beforeBook.effectiveCasterLevel + 1);
    expect(afterBook.sacrificedSlotsByLevel?.['5']).toBe(1);
    // Wizard CL 13 -> CL 14 keeps base 5th-level slots at 3 -> minus 1 High Arcana sacrifice = beforeSlots5 - 1
    const afterSlots5 = computeClassLevelSlotSummaries(afterBook, afterDnd, afterDnd.abilityScores, sys).find(
      (s) => s.spellLevel === 5
    )!.totalSlots;
    expect(afterSlots5).toBe(beforeSlots5 - 1);

    // Wonderworker: live prereq rejection/acceptance + bonusSpellSlotsByClass without CL increase
    const { state: c0, playerId: clId } = buildOpenArenaState(campaign);
    let clState = applyCharacterCreationToPlayer(c0, clId, {
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      baseAbilityScores: { str: 10, dex: 10, con: 12, int: 10, wis: 18, cha: 12 },
      selectedAcfs: [],
      domains: ['good', 'healing'],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: ['favored_of_the_companions'],
      knownSpells: []
    });
    for (let lvl = 2; lvl <= 5; lvl++) {
      const cRes = applyLevelUpToActor(clState, clId, {
        classId: 'cleric',
        hpMethod: 'average',
        addedSkillRanks: {},
        selectedFeats: []
      });
      expect(cRes.success).toBe(true);
      clState = cRes.state;
    }
    // Only 1 Exalted feat -> fails Wonderworker min_feat_count (exalted >= 2)
    expect(
      evaluatePrerequisiteAST(
        sys.classes.wonderworker!.prerequisites!,
        buildPrerequisiteContextForActor(getDnD35EntityData(clState, clId)!, sys.classes, sys)
      )
    ).toBe(false);

    // Take 2nd Exalted feat at Cleric Lv6 (general feat level), then advance to Cleric Lv7 (4th-level divine spells)
    const c6Res = applyLevelUpToActor(clState, clId, {
      classId: 'cleric',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: ['knight_of_stars']
    });
    expect(c6Res.success).toBe(true);
    clState = c6Res.state;
    const c7Res = applyLevelUpToActor(clState, clId, {
      classId: 'cleric',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    });
    expect(c7Res.success).toBe(true);
    clState = c7Res.state;
    // Now Cleric 7 (Will +5, 4th-level divine spells, 2 Exalted feats including patron feat) -> qualifies!
    expect(
      evaluatePrerequisiteAST(
        sys.classes.wonderworker!.prerequisites!,
        buildPrerequisiteContextForActor(getDnD35EntityData(clState, clId)!, sys.classes, sys)
      )
    ).toBe(true);

    const clBefore = getDnD35EntityData(clState, clId)!;
    const clBookBefore = clBefore.spellbooksByClass?.['cleric']!;
    const lv1Before = computeClassLevelSlotSummaries(clBookBefore, clBefore, clBefore.abilityScores, sys).find(
      (s) => s.spellLevel === 1
    )!.totalSlots;
    const wwRes = applyLevelUpToActor(clState, clId, {
      classId: 'wonderworker',
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: [],
      bonusSpellSlotsByClass: { cleric: { '1': 2 } }
    });
    expect(wwRes.success).toBe(true);
    clState = wwRes.state;
    const clAfter = getDnD35EntityData(clState, clId)!;
    const clBookAfter = clAfter.spellbooksByClass?.['cleric']!;
    expect(clBookAfter.effectiveCasterLevel).toBe(clBookBefore.effectiveCasterLevel);
    const lv1After = computeClassLevelSlotSummaries(clBookAfter, clAfter, clAfter.abilityScores, sys).find(
      (s) => s.spellLevel === 1
    )!.totalSlots;
    expect(lv1After).toBe(lv1Before + 2);

    expect(sys.classes.fortunesfriend?.featureDetails.bonus_luck_feat?.bonusFeatAllowedTags).toContain('feat_category:luck');
    expect(sys.classes.jobber?.featureDetails.friendly_smile?.modifiers?.[0]?.value).toBe(5);
    expect(sys.classes.forestreeve?.featureDetails.fast_movement?.modifiers?.[0]?.value).toBe(10);
    expect(sys.classes.ronin?.featureDetails.ronin_bonus_feat?.bonusFeatPool?.length).toBe(12);
    expect(sys.classes.urbansavant?.featureDetails.armored_mage_light?.ruleOverrides?.[0]?.ruleKey).toBe(
      DND35E_RULE_KEY.IgnoreAsfLightArmor
    );
  });
});
