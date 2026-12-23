import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { exposeActorToAffliction } from '../../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { executeCombatStrikeExchange } from '../../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { resolveDipWeaponCoating } from '../../../src/rulesets/dnd35e/combat/weapon_coating_resolver.ts';
import { executeEightHourRest } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import { getNextStatusProgressionJumpCap } from '../../../src/systems/status/status_mutation_helpers.ts';
import { advanceWorldTimeBulk } from '../../../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { createHydratedHero, createHydratedMonster, buildAfflictionArena } from './_affliction_test_helpers.ts';

describe('Phase 64 — Live Poison, Coating, Delay Ward & Ravage Pipelines', () => {
  test('Poison 2-stage + O(stages) jump + Delay Poison ward + double spider bite independent clocks', () => {
    const arena = buildAfflictionArena(23101);
    const heroSetup = createHydratedHero(arena.state, {
      name: 'Poison Test Fighter',
      raceId: 'human',
      classId: 'fighter',
      level: 6,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const clericSetup = createHydratedHero(heroSetup.state, {
      name: 'Ward Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 5,
      factionId: 'player',
      knownSpells: ['delay_poison'],
      x: 5,
      y: 6
    });
    let state = clericSetup.state;
    const heroId = heroSetup.entityId;

    // Cleric casts Delay Poison (CL 5 -> 5 hours = 3000 turns) before spider enters threat range
    const delayCast = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'delay_poison',
      bypassSlotSpend: true
    });
    expect(delayCast.success).toBe(true);
    state = delayCast.state;

    const spiderSetup = createHydratedMonster(state, {
      name: 'Crypt Giant Spider',
      raceId: 'giant_spider',
      x: 6,
      y: 5
    });
    state = spiderSetup.state;
    const spiderId = spiderSetup.entityId;

    // Spider bites warded hero twice -> both independent doses enter without dealing immediate Str damage while warded
    const spiderDag = evaluateDnD35eEntityDAG(state, spiderId)!;
    const biteStrike = spiderDag.attackRoutine.strikes[0]!;
    for (let bite = 0; bite < 2; bite++) {
      const heroDag = evaluateDnD35eEntityDAG(state, heroId)!;
      const strikeRes = executeCombatStrikeExchange({
        state,
        attackerId: spiderId,
        defenderId: heroId,
        strike: biteStrike,
        strikeIndex: 0,
        totalStrikes: 1,
        attackerData: spiderDag.dndData,
        defenderData: heroDag.dndData,
        attackerSelfTags: spiderDag.selfTags,
        defenderSelfTags: heroDag.selfTags,
        attackerEval: spiderDag,
        defenderEval: heroDag,
        defenderHpRemaining: 60,
        cleavesUsedThisTurn: 0,
        forcedAttackRoll: 20,
        forcedRiderSaveRoll: 1
      });
      expect(strikeRes.hit).toBe(true);
      state = strikeRes.state;
    }

    // Warded hero has zero Str damage and 2 independent poison instances waiting in initial_pending
    expect(getDnD35EntityData(state, heroId).abilityScores.str.damage).toBe(0);
    const wardedStatuses = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const poisonInstances = wardedStatuses.activeEffects.filter(
      (e) => e.progressionState?.payloadId === 'medium_spider_venom'
    );
    expect(poisonInstances.length).toBe(2);
    expect(poisonInstances[0]!.effectId).not.toBe(poisonInstances[1]!.effectId);
    expect(poisonInstances[0]!.progressionState?.stage).toBe('initial_pending');
    expect(poisonInstances[1]!.progressionState?.stage).toBe('initial_pending');

    // Clear Delay Poison ward early by setting its remaining duration to 1 turn, then advance 25 turns without
    // early player interrupt so both initial_pending and secondary_pending stages resolve completely
    const shortenedEffects = wardedStatuses.activeEffects.map((e) =>
      e.grantedTags?.includes('suspend_status_tag:effect:poison') ? { ...e, duration: 1 } : e
    );
    state = addComponent(state, heroId, { ...wardedStatuses, activeEffects: shortenedEffects });

    const bulkRes = advanceWorldTimeBulk(state, 25);
    state = bulkRes.state;

    const postPoisonStatuses = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    const remainingPoisons = (postPoisonStatuses?.activeEffects ?? []).filter(
      (e) => e.progressionState?.payloadId === 'medium_spider_venom'
    );
    expect(remainingPoisons.length).toBe(0);
  });

  test('Coated weapon (drow_poison) natural-1 mishap without Poison Use and live coated combat delivery', () => {
    const arena = buildAfflictionArena(23102);
    const baseCampaign = arena.state.campaign;
    const patchedCampaign = {
      ...baseCampaign,
      items: {
        ...baseCampaign.items,
        test_drow_poison_vial: {
          ...baseCampaign.items['antitoxin']!,
          id: 'test_drow_poison_vial',
          name: 'Drow Poison Vial',
          category: 'tool' as const,
          tags: ['poison', 'coating'],
          coating: {
            statusId: 'poison',
            charges: 1,
            duration: 10,
            isPoison: true,
            poisonId: 'drow_poison'
          }
        },
        test_shortsword: {
          ...(Object.values(baseCampaign.items).find((it) => it.category === 'weapon')!),
          id: 'test_shortsword',
          name: 'Test Shortsword',
          category: 'weapon' as const,
          equippable: {
            slot: 'main_hand' as const,
            attackBonus: 1,
            defenseBonus: 0,
            maxHpBonus: 0,
            carryBonus: 0
          },
          tags: ['weapon', 'melee', 'piercing']
        }
      }
    };

    let state = { ...arena.state, campaign: patchedCampaign };
    const rogueSetup = createHydratedHero(state, {
      name: 'Clumsy Fighter',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 8, int: 10, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });
    const banditSetup = createHydratedHero(rogueSetup.state, {
      name: 'Target Bandit',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      factionId: 'monster',
      abilityScores: { str: 12, dex: 10, con: 8, int: 10, wis: 10, cha: 10 },
      x: 6,
      y: 5
    });
    state = banditSetup.state;
    const heroId = rogueSetup.entityId;
    const banditId = banditSetup.entityId;

    const [s1, swordId] = spawnItem(state, 'test_shortsword');
    const [s2, vial1Id] = spawnItem(s1, 'test_drow_poison_vial');
    const [s3, vial2Id] = spawnItem(s2, 'test_drow_poison_vial');
    state = s3;

    const inv = getComponent(state, heroId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, heroId, {
      ...inv,
      items: [swordId, vial1Id, vial2Id]
    });

    // Natural-1 mishap without Poison Use exposes the applicator themselves to drow_poison
    const mishapRes = resolveDipWeaponCoating({
      state,
      actorId: heroId,
      targetItemEntityId: swordId,
      coatingSourceEntityId: vial1Id,
      forcedMishapD20: 1
    });
    expect(mishapRes.poisonMishap).toBe(true);
    expect(mishapRes.success).toBe(false);
    state = mishapRes.state;

    // Clean application on non-1 d20 equips CoatingComponent and delivers drow_poison in live combat
    const dipRes = resolveDipWeaponCoating({
      state,
      actorId: heroId,
      targetItemEntityId: swordId,
      coatingSourceEntityId: vial2Id,
      forcedMishapD20: 15
    });
    expect(dipRes.success).toBe(true);
    const equipRes = processEquipItemIntent(dipRes.state, heroId, 0);
    expect(equipRes.success).toBe(true);
    state = equipRes.state;

    const heroDag = evaluateDnD35eEntityDAG(state, heroId)!;
    const banditDag = evaluateDnD35eEntityDAG(state, banditId)!;
    const swordStrike = heroDag.attackRoutine.strikes.find((s) => s.weaponId === 'test_shortsword')!;
    expect(swordStrike).toBeDefined();

    const strikeRes = executeCombatStrikeExchange({
      state,
      attackerId: heroId,
      defenderId: banditId,
      strike: swordStrike,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: heroDag.dndData,
      defenderData: banditDag.dndData,
      attackerSelfTags: heroDag.selfTags,
      defenderSelfTags: banditDag.selfTags,
      attackerEval: heroDag,
      defenderEval: banditDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    expect(strikeRes.hit).toBe(true);
    const banditEffects = getComponent(strikeRes.state, banditId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(banditEffects.activeEffects.some((e) => e.progressionState?.payloadId === 'drow_poison')).toBe(true);
    expect(getDnD35EntityData(strikeRes.state, banditId).conditions).toContain('unconscious');
  });

  test('Touch of Golden Ice unified ravage + prevent_natural_ability_healing blocks 8h rest recovery', () => {
    const arena = buildAfflictionArena(23103);
    const monkSetup = createHydratedHero(arena.state, {
      name: 'Exalted Monk',
      raceId: 'human',
      classId: 'monk',
      level: 4,
      isPlayer: true,
      alignment: 'LG',
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 16 },
      feats: ['sacred_vow', 'touch_of_golden_ice'],
      x: 5,
      y: 5
    });
    const evilSetup = createHydratedHero(monkSetup.state, {
      name: 'Evil Cultist',
      raceId: 'human',
      classId: 'fighter',
      level: 2,
      factionId: 'monster',
      alignment: 'LE',
      abilityScores: { str: 12, dex: 16, con: 10, int: 10, wis: 10, cha: 10 },
      x: 6,
      y: 5
    });

    let state = evilSetup.state;
    const monkId = monkSetup.entityId;
    const evilId = evilSetup.entityId;

    // Give evil foe poison immunity via DnDData to verify golden_ice_ravage bypasses poison immunity!
    const evilBaseDnd = getDnD35EntityData(state, evilId);
    state = setDnD35EntityData(state, evilId, { ...evilBaseDnd, immunities: [...evilBaseDnd.immunities, 'poison'] });

    const monkDag = evaluateDnD35eEntityDAG(state, monkId)!;
    const evilDag = evaluateDnD35eEntityDAG(state, evilId)!;
    const unarmedStrike = {
      ...monkDag.attackRoutine.strikes[0]!,
      weaponId: 'unarmed_strike',
      baseWeaponId: 'unarmed_strike'
    };

    const strikeRes = executeCombatStrikeExchange({
      state,
      attackerId: monkId,
      defenderId: evilId,
      strike: unarmedStrike,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: monkDag.dndData,
      defenderData: evilDag.dndData,
      attackerSelfTags: monkDag.selfTags,
      defenderSelfTags: evilDag.selfTags,
      attackerEval: monkDag,
      defenderEval: evilDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    expect(strikeRes.hit).toBe(true);
    state = strikeRes.state;

    const initialDexDmg = getDnD35EntityData(state, evilId).abilityScores.dex.damage;
    expect(initialDexDmg).toBeGreaterThanOrEqual(4); // 1d6 + CHA(+3)

    // Advance 10 turns -> unified status progression triggers secondary stage!
    const secondaryJump = advanceWorldTimeBulk(state, 10);
    state = secondaryJump.state;
    const evilEffectsAfter = getComponent(state, evilId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect((evilEffectsAfter?.activeEffects ?? []).some((e) => e.progressionState?.payloadId === 'golden_ice_ravage')).toBe(
      false
    );

    // Verify prevent_natural_ability_healing blocks 8h rest ability damage healing on mummy_rot victim
    const patientSetup = createHydratedHero(state, {
      name: 'Cursed Rest Patient',
      raceId: 'human',
      classId: 'fighter',
      level: 6,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      x: 5,
      y: 6
    });
    const mummySetup = createHydratedMonster(patientSetup.state, {
      name: 'Guardian Mummy',
      raceId: 'mummy',
      x: 6,
      y: 6
    });
    state = mummySetup.state;
    // Clear hostile monsters so rest is safe, after delivering mummy rot with mummy slam
    const mummyDag = evaluateDnD35eEntityDAG(state, mummySetup.entityId)!;
    const patientDag = evaluateDnD35eEntityDAG(state, patientSetup.entityId)!;
    const rotHit = executeCombatStrikeExchange({
      state,
      attackerId: mummySetup.entityId,
      defenderId: patientSetup.entityId,
      strike: mummyDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: mummyDag.dndData,
      defenderData: patientDag.dndData,
      attackerSelfTags: mummyDag.selfTags,
      defenderSelfTags: patientDag.selfTags,
      attackerEval: mummyDag,
      defenderEval: patientDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    state = rotHit.state;
    // Advance 10 rounds so Mummy Rot breaks out of incubation
    state = advanceWorldTimeBulk(state, 10, patientSetup.entityId).state;
    const preRestConDmg = getDnD35EntityData(state, patientSetup.entityId).abilityScores.con.damage;
    expect(preRestConDmg).toBeGreaterThan(0);

    // Move patient safely or clear evil/mummy attitude to friendly so rest evaluates rest recovery without ambush interruption
    state = addComponent(state, mummySetup.entityId, { type: ComponentType.Faction, factionId: 'player' });
    state = addComponent(state, mummySetup.entityId, { type: ComponentType.Attitude, attitude: 'friendly' });
    state = addComponent(state, evilId, { type: ComponentType.Faction, factionId: 'player' });
    state = addComponent(state, evilId, { type: ComponentType.Attitude, attitude: 'friendly' });

    const rested = executeEightHourRest(state, patientSetup.entityId, 0.99);
    // Natural ability healing MUST remain blocked by prevent_natural_ability_healing
    expect(getDnD35EntityData(rested, patientSetup.entityId).abilityScores.con.damage).toBe(preRestConDmg);
  });

  test('Audit regressions: O(stages) jump cap, secondary interrupt, RAW Delay Poison initial_pending, Periapt, Neutralize Poison, Ability Focus scoping, and dose key uniqueness', () => {
    const arena = buildAfflictionArena(23104);
    const victimSetup = createHydratedHero(arena.state, {
      name: 'Regression Victim',
      raceId: 'human',
      classId: 'wizard',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 6, int: 14, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });
    const clericSetup = createHydratedHero(victimSetup.state, {
      name: 'Support Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 5,
      knownSpells: ['delay_poison', 'neutralize_poison'],
      x: 5,
      y: 6
    });
    let state = clericSetup.state;
    const victimId = victimSetup.entityId;
    const initialHp = (getComponent(state, victimId, ComponentType.Fighter) as FighterComponent).hp;

    // 1. High-DC poison exposure: O(stages) jump cap must be 10 turns (not legacy 1-turn DoT),
    //    must deal 0 legacy HP perTurnDamage, and secondary failure MUST interrupt bulk time-skip.
    const exp1 = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    expect(exp1.contracted).toBe(true);
    state = exp1.state;
    expect(getNextStatusProgressionJumpCap(state, victimId)).toBe(10);

    const secondaryJump = advanceWorldTimeBulk(state, 20, victimId);
    state = secondaryJump.state;
    expect(secondaryJump.turnsAdvanced).toBe(10);
    expect(secondaryJump.interruptedReason).toBeDefined();
    expect((getComponent(state, victimId, ComponentType.Fighter) as FighterComponent).hp).toBe(initialHp);
    const postSecondaryComp = getComponent(state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const secondaryHist = postSecondaryComp.expiredHistory?.find(
      (h) => h.effectId === 'poison:medium_spider_venom' && h.reason === 'secondary_resolved'
    );
    expect(secondaryHist).toBeDefined();
    expect(secondaryHist?.interruptReason).toBeDefined();

    // 2. Stacked poison dose expiry + re-exposure never creates colliding #2#2 keys
    const doseA = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    const doseB = exposeActorToAffliction({
      state: doseA.state,
      targetId: victimId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    state = doseB.state;
    const twoDosesComp = getComponent(state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent;
    // Remove base dose (#1), leaving #2 active, then add a third exposure -> must NOT collide with #2
    state = addComponent(state, victimId, {
      ...twoDosesComp,
      activeEffects: twoDosesComp.activeEffects.filter((e) => e.effectId !== 'poison:medium_spider_venom')
    });
    const doseC = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    state = doseC.state;
    const stackedIds = (
      getComponent(state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects
      .filter((e) => e.progressionState?.payloadId === 'medium_spider_venom')
      .map((e) => e.effectId);
    expect(stackedIds.length).toBe(2);
    expect(new Set(stackedIds).size).toBe(2);
    expect(stackedIds.every((id) => !id.includes('#2#2'))).toBe(true);

    // 3. Neutralize Poison cures active poison AND grants temporary poison immunity for 10 min/level
    const neutCast = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'neutralize_poison',
      bypassSlotSpend: true
    });
    expect(neutCast.success).toBe(true);
    state = neutCast.state;
    const afterNeutComp = getComponent(state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(afterNeutComp.activeEffects.some((e) => e.progressionState?.kind === 'poison')).toBe(false);
    const neutDag = evaluateDnD35eEntityDAG(state, victimId)!;
    expect(neutDag.selfTags).toContain('neutralize_poison_active');
    expect(neutDag.dndData.immunities).toContain('poison');
    const blockedByNeut = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    expect(blockedByNeut.immuneReason).toBeDefined();
    expect(blockedByNeut.contracted).toBe(false);

    // Clear Neutralize Poison before testing Delay Poison + Periapt and RAW initial_pending
    state = addComponent(state, victimId, {
      ...afterNeutComp,
      activeEffects: afterNeutComp.activeEffects.filter((e) => !e.grantedTags?.includes('neutralize_poison_active'))
    });

    // 4. Delay Poison + Periapt of Proof Against Poison: permanent immunity MUST remain active!
    const delayCast = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'delay_poison',
      bypassSlotSpend: true
    });
    expect(delayCast.success).toBe(true);
    state = delayCast.state;
    const [sPer, periaptId] = spawnItem(state, 'periapt_of_proof_against_poison');
    state = sPer;
    const vInv = getComponent(state, victimId, ComponentType.Inventory) as InventoryComponent;
    const perIdx = vInv.items.length;
    state = addComponent(state, victimId, { ...vInv, items: [...vInv.items, periaptId] });
    const equipPer = processEquipItemIntent(state, victimId, perIdx);
    expect(equipPer.success).toBe(true);
    state = equipPer.state;
    const periaptAndDelay = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    expect(periaptAndDelay.immuneReason).toBeDefined();
    expect(periaptAndDelay.contracted).toBe(false);

    // 5. RAW Delay Poison (without Periapt) preserves initial save & initial damage on ward expiry,
    //    even for a single-stage (maxStages: 1) poison!
    const unwardedVictim = createHydratedHero(state, {
      name: 'Delay Poison Patient',
      raceId: 'human',
      classId: 'wizard',
      level: 1,
      abilityScores: { str: 14, dex: 12, con: 8, int: 14, wis: 10, cha: 10 },
      x: 4,
      y: 5
    });
    state = unwardedVictim.state;
    const pId = unwardedVictim.entityId;
    state = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 4, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'delay_poison',
      bypassSlotSpend: true
    }).state;
    const delayedExp = exposeActorToAffliction({
      state,
      targetId: pId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    expect(delayedExp.contracted).toBe(true);
    state = delayedExp.state;
    expect(getDnD35EntityData(state, pId).abilityScores.str.damage).toBe(0);
    const pStatusBefore = getComponent(state, pId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const pendingVenom = pStatusBefore.activeEffects.find((e) => e.progressionState?.payloadId === 'medium_spider_venom');
    expect(pendingVenom?.progressionState?.stage).toBe('initial_pending');
    expect(pendingVenom?.progressionState?.turnsUntilNextCheck).toBe(1);

    // Shorten Delay Poison to 1 turn and advance 2 turns -> ward expires on turn 1, initial_pending fires on turn 2!
    state = addComponent(state, pId, {
      ...pStatusBefore,
      activeEffects: pStatusBefore.activeEffects.map((e) =>
        e.grantedTags?.includes('suspend_status_tag:effect:poison') ? { ...e, duration: 1 } : e
      )
    });
    state = advanceWorldTimeBulk(state, 2).state;
    expect(getDnD35EntityData(state, pId).abilityScores.str.damage).toBeGreaterThan(0);
    const pStatusAfterInit = getComponent(state, pId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const postInitVenom = pStatusAfterInit.activeEffects.find(
      (e) => e.progressionState?.payloadId === 'medium_spider_venom'
    );
    expect(postInitVenom?.progressionState?.stage).toBe('secondary_pending');
    expect(postInitVenom?.progressionState?.turnsUntilNextCheck).toBe(10);

    // 6. Ability Focus: poison applies to innate natural weapon riders (applySourceAbilityFocus: true),
    //    but NOT to manufactured weapon coatings (applySourceAbilityFocus omitted/false).
    const sysPoisons = getDnD35SystemContent(state.campaign)!.poisons!;
    const venomBaseDc = sysPoisons['medium_spider_venom']!.defaultDc;
    const focusedSpider = createHydratedMonster(state, {
      name: 'Focused Spider',
      raceId: 'giant_spider',
      x: 6,
      y: 6
    });
    state = focusedSpider.state;
    const spDnd = getDnD35EntityData(state, focusedSpider.entityId);
    state = setDnD35EntityData(state, focusedSpider.entityId, {
      ...spDnd,
      feats: [...spDnd.feats, 'ability_focus:poison']
    });
    const innateRes = exposeActorToAffliction({
      state,
      targetId: pId,
      afflictionId: 'medium_spider_venom',
      sourceEntityId: focusedSpider.entityId,
      applySourceAbilityFocus: true,
      forcedSaveRoll: 1
    });
    const coatedRes = exposeActorToAffliction({
      state,
      targetId: pId,
      afflictionId: 'medium_spider_venom',
      sourceEntityId: focusedSpider.entityId,
      forcedSaveRoll: 1
    });
    const innateProg = (
      getComponent(innateRes.state, pId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.overrideDc === venomBaseDc + 2);
    const coatedProg = (
      getComponent(coatedRes.state, pId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.overrideDc === venomBaseDc);
    expect(innateProg).toBeDefined();
    expect(coatedProg).toBeDefined();
  });
});
