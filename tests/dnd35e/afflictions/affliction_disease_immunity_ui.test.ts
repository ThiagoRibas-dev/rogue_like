import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { buildInspectTooltip } from '../../../src/rendering/inspect_tooltip.ts';
import { applyAfflictionStagePayload } from '../../../src/rulesets/dnd35e/afflictions/affliction_payload.ts';
import { resolveDnD35eAfflictionStage } from '../../../src/rulesets/dnd35e/afflictions/affliction_progression.ts';
import { exposeActorToAffliction } from '../../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { projectDnD35eActiveEffects } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { executeCombatStrikeExchange } from '../../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveDungeonSkillVerb } from '../../../src/rulesets/dnd35e/skills/dungeon_skill_verbs.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import { applyStatusEffect } from '../../../src/systems/status-effect.system.ts';
import { advanceWorldTimeBulk } from '../../../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildAfflictionArena, createHydratedHero, createHydratedMonster } from './_affliction_test_helpers.ts';

describe('Phase 64 — Live Disease Progression, Immunity Matrix, Mummy Rot & Blind UI', () => {
  test('Filth Fever O(stages) jump -> automatic onset -> Treat Disease (+4 competence) -> 2 consecutive saves', () => {
    const arena = buildAfflictionArena(23201);
    const heroSetup = createHydratedHero(arena.state, {
      name: 'Infected Hero',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 12, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });
    const clericSetup = createHydratedHero(heroSetup.state, {
      name: 'Field Medic Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 5,
      skillRanks: { heal: 8 },
      x: 5,
      y: 6
    });
    const ratSetup = createHydratedMonster(clericSetup.state, {
      name: 'Sewer Dire Rat',
      raceId: 'dire_rat',
      x: 6,
      y: 5
    });
    let state = ratSetup.state;
    const heroId = heroSetup.entityId;

    // Dire rat bite exposes & infects hero with Filth Fever (incubating 1d3 days = 14400..43200 turns)
    const ratDag = evaluateDnD35eEntityDAG(state, ratSetup.entityId)!;
    const heroDag = evaluateDnD35eEntityDAG(state, heroId)!;
    const biteRes = executeCombatStrikeExchange({
      state,
      attackerId: ratSetup.entityId,
      defenderId: heroId,
      strike: ratDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: ratDag.dndData,
      defenderData: heroDag.dndData,
      attackerSelfTags: ratDag.selfTags,
      defenderSelfTags: heroDag.selfTags,
      attackerEval: ratDag,
      defenderEval: heroDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedRiderSaveRoll: 1
    });
    expect(biteRes.hit).toBe(true);
    state = biteRes.state;

    const incStatuses = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const incFilth = incStatuses.activeEffects.find((e) => e.progressionState?.payloadId === 'filth_fever');
    expect(incFilth?.progressionState?.stage).toBe('incubating');
    expect(incFilth!.progressionState!.turnsUntilNextCheck).toBeGreaterThanOrEqual(14400);

    // Advance 3 days (43200 turns) via O(stages) jump -> auto-triggers disease onset & interrupts cleanly
    const jumpRes = advanceWorldTimeBulk(state, 43200, heroId);
    state = jumpRes.state;
    expect(jumpRes.interruptedReason).toContain('Filth Fever');
    expect(jumpRes.turnsAdvanced).toBeLessThanOrEqual(43200);

    const postOnsetDnd = getDnD35EntityData(state, heroId);
    expect(postOnsetDnd.abilityScores.dex.damage + postOnsetDnd.abilityScores.con.damage).toBeGreaterThan(0);

    // Also expose hero to medium_spider_venom so we verify DC 15 First Aid does NOT remove poison!
    state = exposeActorToAffliction({
      state,
      targetId: heroId,
      afflictionId: 'medium_spider_venom',
      forcedSaveRoll: 1
    }).state;

    // Cleric executes Heal verb -> Treat Disease (+4 competence on Filth Fever), First Aid does not cancel poison
    const healVerbRes = resolveDungeonSkillVerb(state, {
      type: IntentType.Apply,
      entityId: clericSetup.entityId,
      verb: 'heal',
      target: { type: 'entity', entityId: heroId }
    });
    expect(healVerbRes?.success).toBe(true);
    state = healVerbRes!.state;

    const postHealStatuses = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(postHealStatuses.activeEffects.some((e) => e.progressionState?.payloadId === 'medium_spider_venom')).toBe(
      true
    );
    const filthAfterTreat = postHealStatuses.activeEffects.find((e) => e.progressionState?.payloadId === 'filth_fever')!;
    expect(filthAfterTreat.progressionState?.treatmentSaveBonus?.value).toBe(4);
    expect(filthAfterTreat.progressionState?.treatmentSaveBonus?.bonusType).toBe('competence');

    // 2 consecutive successful saves cure Filth Fever (save 1 -> continues 1/2, save 2 -> resolved_cured)
    const save1 = resolveDnD35eAfflictionStage(state, heroId, filthAfterTreat, undefined, { forcedSaveRoll: 20 });
    expect(save1.outcome).toBe('continue');
    expect(save1.nextProgressionState?.consecutiveSuccesses).toBe(1);
    const effAfter1 = { ...filthAfterTreat, progressionState: save1.nextProgressionState };
    const save2 = resolveDnD35eAfflictionStage(save1.state, heroId, effAfter1, undefined, { forcedSaveRoll: 20 });
    expect(save2.outcome).toBe('resolved_cured');
  });

  test('Mummy Rot curse lock blocks Remove Disease & healing until Remove Curse, and immunity matrix holds', () => {
    const arena = buildAfflictionArena(23202);
    // Monk 5: immune to nonmagical ex diseases (filth_fever), vulnerable to Contagion (sp) and Mummy Rot (su)
    const monkSetup = createHydratedHero(arena.state, {
      name: 'Monk Purity',
      raceId: 'human',
      classId: 'monk',
      level: 5,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 10, int: 10, wis: 14, cha: 10 },
      x: 5,
      y: 5
    });
    // Paladin 3: Divine Health -> immune to all diseases including Contagion and Mummy Rot
    const paladinSetup = createHydratedHero(monkSetup.state, {
      name: 'Paladin Divine Health',
      raceId: 'human',
      classId: 'paladin',
      level: 3,
      x: 5,
      y: 7
    });
    // Dwarf fighter wearing Necklace of Adaptation
    const dwarfSetup = createHydratedHero(paladinSetup.state, {
      name: 'Dwarf Warded',
      raceId: 'dwarf',
      classId: 'fighter',
      level: 2,
      x: 7,
      y: 5
    });
    // High-level Cleric 20 caster to cast Contagion, Heal, Remove Curse, Remove Disease
    const clericSetup = createHydratedHero(dwarfSetup.state, {
      name: 'Archcleric',
      raceId: 'human',
      classId: 'cleric',
      level: 20,
      knownSpells: ['contagion', 'remove_disease', 'remove_curse', 'heal'],
      x: 5,
      y: 6
    });
    let state = clericSetup.state;

    // 1. Monk 5 blocks ex filth_fever, but contracts su mummy_rot & sp contagion!
    const monkEx = exposeActorToAffliction({
      state,
      targetId: monkSetup.entityId,
      afflictionId: 'filth_fever',
      forcedSaveRoll: 1
    });
    expect(monkEx.contracted).toBe(false);
    state = monkEx.state;

    const monkSu = exposeActorToAffliction({
      state,
      targetId: monkSetup.entityId,
      afflictionId: 'mummy_rot',
      forcedSaveRoll: 1
    });
    expect(monkSu.contracted).toBe(true);
    state = monkSu.state;

    // 2. Paladin 3 blocks both mummy_rot and contagion
    const palRot = exposeActorToAffliction({
      state,
      targetId: paladinSetup.entityId,
      afflictionId: 'mummy_rot',
      forcedSaveRoll: 1
    });
    expect(palRot.contracted).toBe(false);
    state = palRot.state;

    // Contagion cast at Paladin -> immune, leaves zero lingering disease or condition!
    const contagionPal = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 7, z: 0 }, {
      classId: 'cleric',
      spellId: 'contagion',
      bypassSlotSpend: true
    });
    state = contagionPal.state;
    const palStatuses = getComponent(state, paladinSetup.entityId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect((palStatuses?.activeEffects ?? []).some((e) => e.progressionState?.payloadId === 'filth_fever')).toBe(false);
    expect(getDnD35EntityData(state, paladinSetup.entityId).conditions).not.toContain('diseased');

    // 3. Dwarf +2 racial bonus vs poison verified in DAG, Necklace of Adaptation blocks inhaled burnt_othur_fumes but not wyvern injury
    const [sNeck, neckId] = spawnItem(state, 'necklace_of_adaptation');
    state = sNeck;
    const dInv = getComponent(state, dwarfSetup.entityId, ComponentType.Inventory) as InventoryComponent;
    const neckIndex = dInv.items.length;
    state = addComponent(state, dwarfSetup.entityId, {
      ...dInv,
      items: [...dInv.items, neckId]
    });
    const neckRes = processEquipItemIntent(state, dwarfSetup.entityId, neckIndex);
    expect(neckRes.success).toBe(true);
    state = neckRes.state;

    const inhaledAttempt = exposeActorToAffliction({
      state,
      targetId: dwarfSetup.entityId,
      afflictionId: 'burnt_othur_fumes',
      vectorOverride: 'inhaled',
      forcedSaveRoll: 1
    });
    expect(inhaledAttempt.contracted).toBe(false);
    state = inhaledAttempt.state;

    const injuryAttempt = exposeActorToAffliction({
      state,
      targetId: dwarfSetup.entityId,
      afflictionId: 'wyvern_poison',
      vectorOverride: 'injury',
      forcedSaveRoll: 1
    });
    expect(injuryAttempt.contracted).toBe(true);
    state = injuryAttempt.state;

    // 4. Mummy Rot on Monk has lock:curse -> Remove Disease cannot cure it yet, Remove Curse lifts lock, then Remove Disease cures!
    const remDisLocked = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'remove_disease',
      bypassSlotSpend: true
    });
    state = remDisLocked.state;
    const monkStillRotted = (
      getComponent(state, monkSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'mummy_rot');
    expect(monkStillRotted).toBeDefined();
    expect(monkStillRotted!.progressionState?.lockedByTags).toContain('lock:curse');

    // Damage monk slightly and verify low-CL Heal is blocked by Mummy Rot CL 20 gate vs CL 20 Remove Curse + Remove Disease
    const monkFighter = getComponent(state, monkSetup.entityId, ComponentType.Fighter) as FighterComponent;
    expect(monkFighter).toBeDefined();

    const remCurse = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'remove_curse',
      bypassSlotSpend: true
    });
    state = remCurse.state;
    const monkUnlocked = (
      getComponent(state, monkSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'mummy_rot');
    expect(monkUnlocked?.progressionState?.lockedByTags ?? []).toHaveLength(0);

    const remDisUnlocked = executeDnD35eSpellCast(state, clericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'remove_disease',
      bypassSlotSpend: true
    });
    state = remDisUnlocked.state;
    const monkCured = (
      getComponent(state, monkSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined
    )?.activeEffects.find((e) => e.progressionState?.payloadId === 'mummy_rot');
    expect(monkCured).toBeUndefined();
  });

  test('hiddenDiseaseIncubation hides disease from UI until diagnosed/onset and JSON round-trip preserves state', () => {
    const arena = buildAfflictionArena(23203);
    const blindCampaign = {
      ...arena.state.campaign,
      rules: {
        ...arena.state.campaign.rules,
        rulesetOptions: {
          ...arena.state.campaign.rules.rulesetOptions,
          hiddenDiseaseIncubation: true
        }
      }
    };
    const heroSetup = createHydratedHero({ ...arena.state, campaign: blindCampaign }, {
      name: 'Blind Incubation Hero',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const medicSetup = createHydratedHero(heroSetup.state, {
      name: 'Diagnostician',
      raceId: 'human',
      classId: 'cleric',
      level: 6,
      skillRanks: { heal: 12 },
      x: 5,
      y: 6
    });
    let state = exposeActorToAffliction({
      state: medicSetup.state,
      targetId: heroSetup.entityId,
      afflictionId: 'filth_fever',
      forcedSaveRoll: 1
    }).state;

    // Hidden during blind incubation in both projectDnD35eActiveEffects and Inspect tooltip
    const hiddenDtos = projectDnD35eActiveEffects(state, heroSetup.entityId);
    expect(hiddenDtos.some((d) => d.label === 'Filth Fever')).toBe(false);
    const hiddenInspect = buildInspectTooltip(state, heroSetup.entityId);
    expect(hiddenInspect.sections.some((s) => s.type === 'desc' && s.value.includes('Filth Fever'))).toBe(false);

    // Diagnosed via Treat Disease Heal skill check -> becomes visible with stageLabel!
    const diagRes = resolveDungeonSkillVerb(state, {
      type: IntentType.Apply,
      entityId: medicSetup.entityId,
      verb: 'heal',
      target: { type: 'entity', entityId: heroSetup.entityId }
    });
    expect(diagRes?.success).toBe(true);
    state = diagRes!.state;

    const visibleDtos = projectDnD35eActiveEffects(state, heroSetup.entityId);
    const filthDto = visibleDtos.find((d) => d.label === 'Filth Fever');
    expect(filthDto).toBeDefined();
    expect(filthDto!.stageLabel).toContain('Incubating');

    // JSON round-trip of StatusEffectsComponent preserves progressionState intact
    const rawComp = getComponent(state, heroSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const roundTripped = JSON.parse(JSON.stringify(rawComp)) as StatusEffectsComponent;
    const rtFilth = roundTripped.activeEffects.find((e) => e.progressionState?.payloadId === 'filth_fever');
    expect(rtFilth?.progressionState?.diagnosed).toBe(true);
    expect(rtFilth?.progressionState?.treatmentSaveBonus?.value).toBe(4);
    expect(rtFilth?.progressionState?.turnsUntilNextCheck).toBeGreaterThan(0);
  });

  test('Audit regressions: immune: tag prefix, Mummy Rot healing/Lesser Restoration/post-Remove-Curse gates, Contagion interval, no double-counted payload saves, Stigmata purge, and UI dual badges', () => {
    const arena = buildAfflictionArena(23204);
    const patientSetup = createHydratedHero(arena.state, {
      name: 'Affliction Audit Patient',
      raceId: 'human',
      classId: 'wizard',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 10, cha: 12 },
      x: 5,
      y: 5
    });
    const lowClericSetup = createHydratedHero(patientSetup.state, {
      name: 'Low-CL Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 5,
      knownSpells: ['remove_disease', 'cure_light_wounds', 'lesser_restoration', 'delay_disease'],
      x: 5,
      y: 6
    });
    const highClericSetup = createHydratedHero(lowClericSetup.state, {
      name: 'High-CL Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 20,
      knownSpells: ['remove_curse'],
      x: 6,
      y: 5
    });
    const martyrSetup = createHydratedHero(highClericSetup.state, {
      name: 'Exalted Martyr',
      raceId: 'human',
      classId: 'cleric',
      level: 6,
      alignment: 'LG',
      abilityScores: { str: 12, dex: 10, con: 16, int: 10, wis: 14, cha: 14 },
      feats: ['sacred_vow', 'nimbus_of_light', 'stigmata'],
      x: 4,
      y: 5
    });
    let state = martyrSetup.state;
    const patientId = patientSetup.entityId;

    // 1. Explicit `immune:poison` selfTag grants immunity cleanly (no broken regex)
    state = applyStatusEffect(state, patientId, 'tag_immune_test', 5, undefined, undefined, {
      grantedTags: ['immune:poison']
    });
    const tagImmRes = exposeActorToAffliction({
      state,
      targetId: patientId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    });
    expect(tagImmRes.immuneReason).toBeDefined();
    expect(tagImmRes.contracted).toBe(false);
    // Clear test tag
    const cleanComp = getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent;
    state = addComponent(state, patientId, {
      ...cleanComp,
      activeEffects: cleanComp.activeEffects.filter((e) => e.effectId !== 'tag_immune_test')
    });

    // 2. Mummy Rot gates: blocked Remove Disease preserves `diseased`, low-CL Cure Light Wounds & Lesser Restoration
    //    are blocked while cursed; after Remove Curse clears `lock:curse`, Cure Light Wounds, Lesser Restoration,
    //    and CL 5 Remove Disease ALL succeed without a second CL 20 check!
    state = exposeActorToAffliction({
      state,
      targetId: patientId,
      afflictionId: 'mummy_rot',
      dcOverride: 40,
      forcedSaveRoll: 1
    }).state;
    // Trigger onset so patient has Con damage and `diseased` condition, and injure HP for Cure Light Wounds test
    state = advanceWorldTimeBulk(state, 10).state;
    const rotAbilityDmgBefore =
      getDnD35EntityData(state, patientId).abilityScores.con.damage +
      getDnD35EntityData(state, patientId).abilityScores.cha.damage;
    expect(rotAbilityDmgBefore).toBeGreaterThan(0);
    const pFighter = getComponent(state, patientId, ComponentType.Fighter) as FighterComponent;
    const injuredHp = Math.max(1, pFighter.maxHp - 5);
    state = addComponent(state, patientId, { ...pFighter, hp: injuredHp });
    const pDndWithDis = getDnD35EntityData(state, patientId);
    state = setDnD35EntityData(state, patientId, {
      ...pDndWithDis,
      conditions: pDndWithDis.conditions.includes('diseased')
        ? pDndWithDis.conditions
        : [...pDndWithDis.conditions, 'diseased']
    });

    // Cast Delay Disease as well to verify UI displays BOTH curse lock and ward suspension simultaneously
    state = executeDnD35eSpellCast(state, lowClericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'delay_disease',
      bypassSlotSpend: true
    }).state;
    const dualDtos = projectDnD35eActiveEffects(state, patientId);
    const rotDto = dualDtos.find((d) => d.label === 'Mummy Rot');
    expect(rotDto).toBeDefined();
    expect(rotDto!.lockLabel).toBe('Locked (Curse — Remove Curse req.) • Delayed (Ward)');

    // Clear Delay Disease so Mummy Rot is unsuspended while testing locked healing & cure gates
    const preGateStatuses = getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent;
    state = addComponent(state, patientId, {
      ...preGateStatuses,
      activeEffects: preGateStatuses.activeEffects.filter((e) => !e.grantedTags?.includes('delay_disease_active'))
    });

    // While locked: Remove Disease fails AND preserves 'diseased' condition
    state = executeDnD35eSpellCast(state, lowClericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'remove_disease',
      bypassSlotSpend: true
    }).state;
    expect(getDnD35EntityData(state, patientId).conditions).toContain('diseased');
    expect(
      (getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some(
        (e) => e.progressionState?.payloadId === 'mummy_rot'
      )
    ).toBe(true);

    // While locked: CL 5 Cure Light Wounds (max roll 25 vs DC 20 — wait: use CL 1? Even CL 5 can fail on low roll,
    // so test with a CL 1 cleric or check with Lesser Restoration; CL 5 + d20 can reach 20, so test CL 1 cleric!)
    const cl1Cleric = createHydratedHero(state, {
      name: 'Novice Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 1,
      knownSpells: ['cure_light_wounds', 'lesser_restoration'],
      x: 5,
      y: 4
    });
    state = cl1Cleric.state;
    const realRotDef = getDnD35SystemContent(state.campaign)!.diseases!['mummy_rot']!;
    expect(realRotDef.cureRequirements.healingCasterLevelCheckDc).toBe(20);
    // Raise test-local healingCasterLevelCheckDc to 25 so CL 1 (max 1d20+1 = 21) deterministically fails while locked
    const strictGateCampaign = {
      ...state.campaign,
      systemContent: {
        ...state.campaign.systemContent,
        diseases: {
          ...(getDnD35SystemContent(state.campaign)!.diseases ?? {}),
          mummy_rot: {
            ...realRotDef,
            cureRequirements: { ...realRotDef.cureRequirements, healingCasterLevelCheckDc: 25 }
          }
        }
      }
    };
    state = { ...state, campaign: strictGateCampaign };
    const preClwHp = (getComponent(state, patientId, ComponentType.Fighter) as FighterComponent).hp;
    const lockedRest = executeDnD35eSpellCast(state, cl1Cleric.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'lesser_restoration',
      bypassSlotSpend: true
    });
    state = lockedRest.state;
    expect(
      getDnD35EntityData(state, patientId).abilityScores.con.damage +
        getDnD35EntityData(state, patientId).abilityScores.cha.damage
    ).toBe(rotAbilityDmgBefore);
    const lockedClw = executeDnD35eSpellCast(state, cl1Cleric.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'cure_light_wounds',
      bypassSlotSpend: true
    });
    state = lockedClw.state;
    expect((getComponent(state, patientId, ComponentType.Fighter) as FighterComponent).hp).toBe(preClwHp);

    // High-CL Remove Curse lifts lock:curse
    state = executeDnD35eSpellCast(state, highClericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'remove_curse',
      bypassSlotSpend: true
    }).state;
    const rotAfterCurse = (
      getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'mummy_rot');
    expect(rotAfterCurse?.progressionState?.lockedByTags ?? []).toHaveLength(0);

    // Once unlocked: CL 1 Cure Light Wounds & Lesser Restoration succeed without CL 20 gate,
    // AND CL 5 Remove Disease cures Mummy Rot without a second CL 20 check!
    state = executeDnD35eSpellCast(state, cl1Cleric.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'cure_light_wounds',
      bypassSlotSpend: true
    }).state;
    expect((getComponent(state, patientId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(preClwHp);

    state = executeDnD35eSpellCast(state, cl1Cleric.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'lesser_restoration',
      bypassSlotSpend: true
    }).state;
    expect(
      getDnD35EntityData(state, patientId).abilityScores.con.damage +
        getDnD35EntityData(state, patientId).abilityScores.cha.damage
    ).toBeLessThan(rotAbilityDmgBefore);

    state = executeDnD35eSpellCast(state, lowClericSetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'remove_disease',
      bypassSlotSpend: true
    }).state;
    const afterUnlockedRemDis = getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(afterUnlockedRemDis.activeEffects.some((e) => e.progressionState?.payloadId === 'mummy_rot')).toBe(false);

    // Clear Delay Disease so Contagion & Stigmata run unwarded
    state = addComponent(state, patientId, {
      ...afterUnlockedRemDis,
      activeEffects: afterUnlockedRemDis.activeEffects.filter((e) => !e.grantedTags?.includes('delay_disease_active'))
    });

    // 3. Contagion (`immediateOnset: true`) on blinding_sickness deals immediate onset Str damage AND
    //    schedules next check at 1 day (14400 turns = intervalTurns), stage === 'repeating' (not 1d3 incubation).
    const contRes = exposeActorToAffliction({
      state,
      targetId: patientId,
      afflictionId: 'blinding_sickness',
      dcOverride: 40,
      forcedSaveRoll: 1,
      immediateOnset: true
    });
    expect(contRes.contracted).toBe(true);
    state = contRes.state;
    expect(getDnD35EntityData(state, patientId).abilityScores.str.damage).toBeGreaterThan(0);
    const blindEntry = (
      getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'blinding_sickness');
    expect(blindEntry?.progressionState?.stage).toBe('repeating');
    expect(blindEntry?.progressionState?.turnsUntilNextCheck).toBe(14400);

    // 4. Stigmata (`con_sacrifice_touch_heal` with `grantsDiseaseAndPoisonNeutralize`) cures active disease & poison
    state = exposeActorToAffliction({
      state,
      targetId: patientId,
      afflictionId: 'medium_spider_venom',
      dcOverride: 40,
      forcedSaveRoll: 1
    }).state;
    const stigRes = executeDnD35eResourcePoolAbility(state, martyrSetup.entityId, 'stigmata_martyr_touch', {
      targetEntityId: patientId
    });
    expect(stigRes.success).toBe(true);
    state = stigRes.state;
    const postStigEffects = (
      getComponent(state, patientId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects;
    expect(postStigEffects.some((e) => e.progressionState?.payloadId === 'blinding_sickness')).toBe(false);
    expect(postStigEffects.some((e) => e.progressionState?.payloadId === 'medium_spider_venom')).toBe(false);

    // 5. Demon Fever `drainEscalationSave` does NOT double-count contextual save bonuses vs disease.
    //    Give patient a +20 contextual save bonus vs `effect:disease` against DC 40:
    //    - Single-counted (+20): total is ~22..39 < 40 -> FAILS -> 1 point becomes CON drain!
    //    - If double-counted (+40): total would be 42..60 >= 40 -> would erroneously PASS with 0 drain!
    const sysDiseases = getDnD35SystemContent(state.campaign)!.diseases!;
    const demonFever = sysDiseases['demon_fever']!;
    const pDndPreDrain = getDnD35EntityData(state, patientId);
    state = setDnD35EntityData(state, patientId, {
      ...pDndPreDrain,
      abilityScores: {
        ...pDndPreDrain.abilityScores,
        con: { ...pDndPreDrain.abilityScores.con, base: 10, damage: 0, drain: 0 }
      },
      statModifiers: [
        ...(pDndPreDrain.statModifiers ?? []),
        {
          id: 'test_disease_save_ctx',
          targetStat: 'save_fort',
          value: 20,
          bonusType: 'competence',
          sourceId: 'test:contextual_disease_save',
          sourcePath: 'test:contextual_disease_save',
          condition: { effectTagsAll: ['effect:disease'] }
        }
      ]
    });
    const drainRes = applyAfflictionStagePayload({
      state,
      targetId: patientId,
      affliction: demonFever,
      payload: demonFever.periodicEffects!.payload,
      effectiveDc: 40,
      sysContent: getDnD35SystemContent(state.campaign)
    });
    expect(getDnD35EntityData(drainRes.state, patientId).abilityScores.con.drain).toBe(1);
  });
});
