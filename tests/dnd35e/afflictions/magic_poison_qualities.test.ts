import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../../src/core/save.ts';
import { DND35E_POISON_QUALITY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import {
  executeDnD35eBrewMagicPoison,
  resolveActorMaxSpellcastingCasterLevel
} from '../../../src/rulesets/dnd35e/afflictions/affliction_crafting.ts';
import { exposeActorToAffliction } from '../../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { resolveDnD35eAfflictionStage } from '../../../src/rulesets/dnd35e/afflictions/affliction_progression.ts';
import { evaluateAfflictionValueWithQualities } from '../../../src/rulesets/dnd35e/afflictions/affliction_qualities.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { executeCombatStrikeExchange } from '../../../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { executeDnD35eGrappleAction } from '../../../src/rulesets/dnd35e/combat/grapple_resolver.ts';
import { resolveDipWeaponCoating } from '../../../src/rulesets/dnd35e/combat/weapon_coating_resolver.ts';
import { DND35E_CP_PER_GP } from '../../../src/rulesets/dnd35e/currency.ts';
import { executeEightHourRest } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { processApplyIntent } from '../../../src/systems/apply.system.ts';
import { addEntityCurrency, getEntityCurrencyBalance } from '../../../src/systems/currency.system.ts';
import { purgeStatusEffectsMatchingTag } from '../../../src/systems/status/status_mutation_helpers.ts';
import { advanceWorldTimeBulk } from '../../../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { buildAfflictionArena, createHydratedHero } from './_affliction_test_helpers.ts';

function spawnDrowPoisonVial(
  stateIn: ReturnType<typeof buildAfflictionArena>['state'],
  ownerId: number
): { readonly state: typeof stateIn; readonly vialId: number } {
  const baseAntitoxin = stateIn.campaign.items['antitoxin']!;
  let state: typeof stateIn = stateIn.campaign.items['drow_poison_vial']
    ? stateIn
    : {
        ...stateIn,
        campaign: {
          ...stateIn.campaign,
          items: {
            ...stateIn.campaign.items,
            drow_poison_vial: {
              ...baseAntitoxin,
              id: 'drow_poison_vial',
              name: 'Drow Sleep Poison',
              category: 'tool',
              baseValue: 75,
              tags: ['poison', 'coating'],
              coating: {
                statusId: 'poison',
                charges: 1,
                duration: 10,
                isPoison: true,
                poisonId: 'drow_poison'
              }
            }
          }
        }
      };
  const [s1, vialId] = spawnItem(state, 'drow_poison_vial', 5, 5, 0);
  state = s1;
  const inv = getComponent(state, ownerId, ComponentType.Inventory) as InventoryComponent;
  state = addComponent(state, ownerId, { ...inv, items: [...inv.items, vialId!] });
  return { state, vialId: vialId! };
}

describe('Milestone 233.2 — Dragon #322 Composable Magic Poison Qualities & Brew Potion Infusion', () => {
  test('Brew Potion validates real spellcasting CL, avoids double-compounding on re-infusion, and propagates via coating', () => {
    const arena = buildAfflictionArena(23310);
    const brewerSetup = createHydratedHero(arena.state, {
      name: 'Venom Brewer',
      raceId: 'human',
      classId: 'wizard',
      level: 7,
      isPlayer: true,
      feats: ['brew_potion'],
      x: 5,
      y: 5
    });
    // Non-caster Fighter 7 with Brew Potion feat still has Caster Level 0 and must be rejected!
    const nonCasterSetup = createHydratedHero(brewerSetup.state, {
      name: 'Fighter Imposter',
      raceId: 'human',
      classId: 'fighter',
      level: 7,
      factionId: 'player',
      feats: ['brew_potion'],
      x: 6,
      y: 5
    });

    let state = nonCasterSetup.state;
    const brewerId = brewerSetup.entityId;
    const fighterId = nonCasterSetup.entityId;
    expect(resolveActorMaxSpellcastingCasterLevel(state, brewerId)).toBe(7);
    expect(resolveActorMaxSpellcastingCasterLevel(state, fighterId)).toBe(0);

    const fighterVial = spawnDrowPoisonVial(state, fighterId);
    state = addEntityCurrency(fighterVial.state, fighterId, 5000 * DND35E_CP_PER_GP).state;
    const rejectedFighterBrew = executeDnD35eBrewMagicPoison(
      state,
      fighterId,
      fighterVial.vialId,
      [DND35E_POISON_QUALITY.Concentrated],
      { advanceTime: false }
    );
    expect(rejectedFighterBrew.success).toBe(false);

    const f = getComponent(state, brewerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, brewerId, { ...f, xp: 50000 });
    state = addEntityCurrency(state, brewerId, 20000 * DND35E_CP_PER_GP).state;

    const vialSpawn = spawnDrowPoisonVial(state, brewerId);
    state = vialSpawn.state;
    const vialId = vialSpawn.vialId;
    const goldBefore = getEntityCurrencyBalance(state, brewerId);
    const xpBefore = (getComponent(state, brewerId, ComponentType.Fighter) as FighterComponent).xp;

    // 1. First infusion: Concentrated (SL 1) + Gripping 3 (SL 3) = SL 4, CL 7 -> 75 * 4 * 7 = 2100 gp
    const brewRes = executeDnD35eBrewMagicPoison(
      state,
      brewerId,
      vialId,
      [DND35E_POISON_QUALITY.Concentrated, DND35E_POISON_QUALITY.Gripping3],
      { casterLevel: 7, advanceTime: false }
    );
    expect(brewRes.success).toBe(true);
    expect(brewRes.pricing?.spellLevel).toBe(4);
    expect(brewRes.pricing?.casterLevel).toBe(7);
    expect(brewRes.pricing?.marketPriceGp).toBe(2100);
    state = brewRes.state;

    const goldAfterFirst = getEntityCurrencyBalance(state, brewerId);
    const xpAfterFirst = (getComponent(state, brewerId, ComponentType.Fighter) as FighterComponent).xp;
    expect(goldBefore - goldAfterFirst).toBe(brewRes.pricing!.craftGoldCostGp * DND35E_CP_PER_GP);
    expect(xpBefore - xpAfterFirst).toBe(brewRes.pricing!.xpCost);

    // 2. Re-infusion adds Mounting (SL +2 => total SL 6) at CL 7:
    // MUST compute from base 75 gp => 75 * 6 * 7 = 3150 gp (NOT 2100 * 6 * 7 = 88200 gp!),
    // charging incremental delta (3150 - 2100 = 1050 gp => 525 gp craft gold, 42 XP)!
    const reBrewRes = executeDnD35eBrewMagicPoison(
      state,
      brewerId,
      vialId,
      [DND35E_POISON_QUALITY.Mounting],
      { casterLevel: 7, advanceTime: false }
    );
    expect(reBrewRes.success).toBe(true);
    expect(reBrewRes.pricing?.basePoisonCostGp).toBe(75);
    expect(reBrewRes.pricing?.spellLevel).toBe(6);
    expect(reBrewRes.pricing?.marketPriceGp).toBe(3150);
    expect(reBrewRes.pricing?.enhancementDeltaGp).toBe(1050);
    expect(reBrewRes.pricing?.craftGoldCostGp).toBe(525);
    expect(reBrewRes.pricing?.xpCost).toBe(42);
    state = reBrewRes.state;

    expect(goldAfterFirst - getEntityCurrencyBalance(state, brewerId)).toBe(525 * DND35E_CP_PER_GP);
    expect(xpAfterFirst - (getComponent(state, brewerId, ComponentType.Fighter) as FighterComponent).xp).toBe(42);

    const infusedItem = getComponent(state, vialId, ComponentType.Item) as ItemComponent;
    expect(infusedItem.customBaseValue).toBe(3150);
    expect(infusedItem.coatingOverride?.qualities).toEqual([
      DND35E_POISON_QUALITY.Concentrated,
      DND35E_POISON_QUALITY.Mounting,
      DND35E_POISON_QUALITY.Gripping3
    ]);

    // 3. Dip a weapon in the infused vial and confirm coating retains all qualities
    const [withWeapon, weaponId] = spawnItem(state, 'short_sword', 5, 5, 0);
    state = withWeapon;
    const inv = getComponent(state, brewerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, brewerId, { ...inv, items: [...inv.items, weaponId!] });
    const dipRes = resolveDipWeaponCoating({
      state,
      actorId: brewerId,
      targetItemEntityId: weaponId!,
      coatingSourceEntityId: vialId,
      forcedMishapD20: 20
    });
    expect(dipRes.success).toBe(true);
    const coating = getComponent(dipRes.state, weaponId!, ComponentType.Coating);
    expect(coating?.qualities).toEqual([
      DND35E_POISON_QUALITY.Concentrated,
      DND35E_POISON_QUALITY.Mounting,
      DND35E_POISON_QUALITY.Gripping3
    ]);
  });

  test('Concentrated, Potent, and Concentrated+Potent follow D&D 3.5e Maximize/Empower math', () => {
    initRNG(23311);
    expect(evaluateAfflictionValueWithQualities('2d6', [DND35E_POISON_QUALITY.Concentrated])).toBe(12);

    initRNG(23311);
    const baseline = evaluateAfflictionValueWithQualities('2d6', []);
    initRNG(23311);
    const potent = evaluateAfflictionValueWithQualities('2d6', [DND35E_POISON_QUALITY.Potent]);
    expect(potent).toBe(Math.max(1, Math.floor(baseline * 1.5)));

    initRNG(23311);
    const stacked = evaluateAfflictionValueWithQualities('2d6', [
      DND35E_POISON_QUALITY.Concentrated,
      DND35E_POISON_QUALITY.Potent
    ]);
    expect(stacked).toBe(12 + Math.floor(baseline * 0.5));
  });

  test('Gripping:3 blocks natural ability healing during rest and Neutralize Poison credits 1 save per cast', () => {
    const arena = buildAfflictionArena(23312);
    const victimSetup = createHydratedHero(arena.state, {
      name: 'Gripped Victim',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });
    let state = victimSetup.state;
    const victimId = victimSetup.entityId;

    const expRes = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'wyvern_poison',
      dcOverride: 40,
      qualitiesOverride: [DND35E_POISON_QUALITY.Gripping3]
    });
    expect(expRes.exposed).toBe(true);
    state = expRes.state;

    // Advance past wyvern poison's 10-round secondary stage into daily gripping loop
    state = advanceWorldTimeBulk(state, 15, victimId).state;

    const preDnd = getDnD35EntityData(state, victimId);
    const preDmg = preDnd.abilityScores.con.damage;
    expect(preDmg).toBeGreaterThan(0);

    // Structured progression state & save/load round-trip check (zero string matching)
    const serialized = JSON.parse(JSON.stringify(serializeGameState(state)));
    const restored = deserializeGameState(serialized, state.campaign);
    const restoredStatuses = getComponent(restored, victimId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const restoredPoison = restoredStatuses.activeEffects.find((e) => e.progressionState?.payloadId === 'wyvern_poison');
    expect(restoredPoison?.progressionState?.grippingDegree).toBe(3);
    expect(restoredPoison?.progressionState?.recoverySavesRequired).toBe(3);
    expect(restoredPoison?.progressionState?.suppressPeriodicDamage).toBe(true);
    expect(restoredPoison?.grantedTags).toContain('prevent_natural_ability_healing');

    // 8-hour rest must NOT heal natural ability damage while gripping is active
    const postRestState = executeEightHourRest(restored, victimId);
    const postRestDmg = getDnD35EntityData(postRestState, victimId).abilityScores.con.damage;
    expect(postRestDmg).toBe(preDmg);

    // Neutralize Poison credits 1 save toward gripping:3 (not instant wipe)
    const purge1 = purgeStatusEffectsMatchingTag(postRestState, victimId, 'effect:poison', {
      casterLevel: 9,
      purgeKind: 'neutralize'
    });
    expect(purge1.curedCount).toBe(0);
    const statuses1 = getComponent(purge1.state, victimId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const active1 = statuses1.activeEffects.find((e) => e.progressionState?.payloadId === 'wyvern_poison');
    expect(active1?.progressionState?.consecutiveSuccesses).toBe(1);

    // Two more credits clear gripping:3 completely
    const purge2 = purgeStatusEffectsMatchingTag(purge1.state, victimId, 'effect:poison', {
      casterLevel: 9,
      purgeKind: 'neutralize'
    });
    const purge3 = purgeStatusEffectsMatchingTag(purge2.state, victimId, 'effect:poison', {
      casterLevel: 9,
      purgeKind: 'neutralize'
    });
    expect(purge3.curedCount).toBe(1);
  });

  test('Mounting escalates +2 on initial save and caps at 2× baseDc; Repeating deals daily damage and requires 2 consecutive saves', () => {
    const arena = buildAfflictionArena(23313);
    const victimSetup = createHydratedHero(arena.state, {
      name: 'Mounting Test Hero',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 10, dex: 10, con: 20, int: 12, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });
    let state = victimSetup.state;
    const victimId = victimSetup.entityId;

    // Expose to Mounting + Repeating Wyvern Poison (baseDc = 10 -> cap offset = 10, total max DC = 20)
    const expRes = exposeActorToAffliction({
      state,
      targetId: victimId,
      afflictionId: 'wyvern_poison',
      dcOverride: 10,
      forcedSaveRoll: 1,
      qualitiesOverride: [DND35E_POISON_QUALITY.Mounting, DND35E_POISON_QUALITY.Repeating]
    });
    expect(expRes.exposed).toBe(true);
    state = expRes.state;

    // Initial save failure MUST immediately escalate DC by +2 (for the 1-minute secondary save)
    const getActivePoison = (s: typeof state) =>
      (getComponent(s, victimId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
        (e) => e.progressionState?.payloadId === 'wyvern_poison'
      );
    let active = getActivePoison(state)!;
    expect(active.progressionState?.dcEscalationOffset).toBe(2);
    expect(active.progressionState?.recoverySavesRequired).toBe(2);

    // Step through 6 forced failed stages -> escalates 2 -> 4 -> 6 -> 8 -> 10 -> 10 (strictly capped at baseDc = 10)
    // and deals periodic Con damage during daily repeating saves
    const conDmgBeforeDaily = getDnD35EntityData(state, victimId).abilityScores.con.damage;
    const expectedOffsets = [4, 6, 8, 10, 10];
    for (const expectedOffset of expectedOffsets) {
      const tickRes = resolveDnD35eAfflictionStage(state, victimId, active, undefined, { forcedSaveRoll: 1 });
      expect(tickRes.outcome).toBe('continue');
      expect(tickRes.nextProgressionState?.dcEscalationOffset).toBe(expectedOffset);
      state = tickRes.state;
      active = { ...active, progressionState: tickRes.nextProgressionState };
    }
    const conDmgAfterDaily = getDnD35EntityData(state, victimId).abilityScores.con.damage;
    expect(conDmgAfterDaily).toBeGreaterThan(conDmgBeforeDaily);

    // Repeating requires 2 CONSECUTIVE daily saves: 1st save continues (1/2), 2nd save cures cleanly!
    const save1 = resolveDnD35eAfflictionStage(state, victimId, active, undefined, { forcedSaveRoll: 20 });
    expect(save1.outcome).toBe('continue');
    expect(save1.nextProgressionState?.consecutiveSuccesses).toBe(1);
    const activeAfterSave1 = { ...active, progressionState: save1.nextProgressionState };

    const save2 = resolveDnD35eAfflictionStage(save1.state, victimId, activeAfterSave1, undefined, {
      forcedSaveRoll: 20
    });
    expect(save2.outcome).toBe('resolved_cured');
  });

  test('Repeating without gripping does NOT cure on secondary save and requires 2 consecutive daily saves', () => {
    const arena = buildAfflictionArena(23318);
    const victimSetup = createHydratedHero(arena.state, {
      name: 'Repeating Victim',
      raceId: 'human',
      classId: 'fighter',
      level: 5,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const expRes = exposeActorToAffliction({
      state: victimSetup.state,
      targetId: victimSetup.entityId,
      afflictionId: 'drow_poison',
      dcOverride: 13,
      forcedSaveRoll: 1,
      qualitiesOverride: [DND35E_POISON_QUALITY.Repeating]
    });
    const active = (
      getComponent(expRes.state, victimSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison')!;

    // Succeeding on 1-minute secondary_pending save transitions into daily repeating loop (0/2)
    const secSave = resolveDnD35eAfflictionStage(expRes.state, victimSetup.entityId, active, undefined, {
      forcedSaveRoll: 20
    });
    expect(secSave.outcome).toBe('continue');
    expect(secSave.nextProgressionState?.stage).toBe('repeating');
    expect(secSave.nextProgressionState?.recoverySavesRequired).toBe(2);
    expect(secSave.nextProgressionState?.consecutiveSuccesses).toBe(0);

    // 1st daily save -> 1/2 (still active)
    const day1 = resolveDnD35eAfflictionStage(
      secSave.state,
      victimSetup.entityId,
      { ...active, progressionState: secSave.nextProgressionState },
      undefined,
      { forcedSaveRoll: 20 }
    );
    expect(day1.outcome).toBe('continue');
    expect(day1.nextProgressionState?.consecutiveSuccesses).toBe(1);

    // 2nd consecutive daily save -> cured
    const day2 = resolveDnD35eAfflictionStage(
      day1.state,
      victimSetup.entityId,
      { ...active, progressionState: day1.nextProgressionState },
      undefined,
      { forcedSaveRoll: 20 }
    );
    expect(day2.outcome).toBe('resolved_cured');
  });

  test('Destructive converts ability damage to permanent drain at 0, while keeping normal damage above 0', () => {
    const arena = buildAfflictionArena(23314);
    const fragileSetup = createHydratedHero(arena.state, {
      name: 'Fragile Victim',
      raceId: 'human',
      classId: 'wizard',
      level: 1,
      isPlayer: true,
      abilityScores: { str: 10, dex: 10, con: 6, int: 12, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });
    const hardySetup = createHydratedHero(fragileSetup.state, {
      name: 'Hardy Victim',
      raceId: 'human',
      classId: 'barbarian',
      level: 5,
      factionId: 'player',
      abilityScores: { str: 16, dex: 12, con: 20, int: 10, wis: 10, cha: 10 },
      x: 6,
      y: 5
    });

    // Positive case: Concentrated 2d6 = 12 >= CON 6 -> effective score hits 0 -> permanent drain
    const lethalExp = exposeActorToAffliction({
      state: hardySetup.state,
      targetId: fragileSetup.entityId,
      afflictionId: 'wyvern_poison',
      dcOverride: 50,
      qualitiesOverride: [DND35E_POISON_QUALITY.Concentrated, DND35E_POISON_QUALITY.Destructive]
    });
    expect(lethalExp.exposed).toBe(true);
    const fragileCon = getDnD35EntityData(lethalExp.state, fragileSetup.entityId).abilityScores.con;
    expect(fragileCon.drain).toBe(12);
    expect(fragileCon.damage).toBe(0);

    // Negative case: Concentrated 2d6 = 12 < CON 20 -> effective score stays 8 (> 0) -> normal damage, zero drain
    const nonLethalExp = exposeActorToAffliction({
      state: lethalExp.state,
      targetId: hardySetup.entityId,
      afflictionId: 'wyvern_poison',
      dcOverride: 50,
      qualitiesOverride: [DND35E_POISON_QUALITY.Concentrated, DND35E_POISON_QUALITY.Destructive]
    });
    expect(nonLethalExp.exposed).toBe(true);
    const hardyCon = getDnD35EntityData(nonLethalExp.state, hardySetup.entityId).abilityScores.con;
    expect(hardyCon.damage).toBe(12);
    expect(hardyCon.drain).toBe(0);
  });

  test('Spell-Resistant blocks low-CL Neutralize Poison and yields to high-CL caster', () => {
    const arena = buildAfflictionArena(23315);
    const victimSetup = createHydratedHero(arena.state, {
      name: 'SR Poison Victim',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const expRes = exposeActorToAffliction({
      state: victimSetup.state,
      targetId: victimSetup.entityId,
      afflictionId: 'drow_poison',
      dcOverride: 25,
      forcedSaveRoll: 1,
      qualitiesOverride: [DND35E_POISON_QUALITY.SpellResistant]
    });
    expect(expRes.exposed).toBe(true);

    // CL 1 (max roll 21 < SR 25) must fail
    const failedPurge = purgeStatusEffectsMatchingTag(expRes.state, victimSetup.entityId, 'effect:poison', {
      casterLevel: 1,
      purgeKind: 'neutralize'
    });
    expect(failedPurge.curedCount).toBe(0);
    expect(
      (
        getComponent(failedPurge.state, victimSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
      ).activeEffects.some((e) => e.progressionState?.payloadId === 'drow_poison')
    ).toBe(true);

    // CL 25 (min roll 26 >= SR 25) must overcome SR and cure cleanly
    const succeededPurge = purgeStatusEffectsMatchingTag(failedPurge.state, victimSetup.entityId, 'effect:poison', {
      casterLevel: 25,
      purgeKind: 'neutralize'
    });
    expect(succeededPurge.curedCount).toBe(1);
    expect(
      (
        getComponent(succeededPurge.state, victimSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
      ).activeEffects.some((e) => e.progressionState?.payloadId === 'drow_poison')
    ).toBe(false);
  });

  test('Contagious 1-touch triggers on unarmed hits, live ECS grapples, touch spells, and bidirectional Heal (not self)', () => {
    const arena = buildAfflictionArena(23316);
    const carrierSetup = createHydratedHero(arena.state, {
      name: 'Carrier Monk',
      raceId: 'human',
      classId: 'monk',
      level: 5,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const allySetup = createHydratedHero(carrierSetup.state, {
      name: 'Healer Ally',
      raceId: 'human',
      classId: 'cleric',
      level: 5,
      factionId: 'player',
      skillRanks: { heal: 8 },
      knownSpells: ['cure_light_wounds'],
      x: 6,
      y: 5
    });
    const foeSetup = createHydratedHero(allySetup.state, {
      name: 'Test Foe',
      raceId: 'human',
      classId: 'fighter',
      level: 1,
      factionId: 'monster',
      x: 5,
      y: 6
    });

    const infectCarrier = (s: typeof foeSetup.state, targetId: number): typeof s => {
      const exp = exposeActorToAffliction({
        state: s,
        targetId,
        afflictionId: 'drow_poison',
        dcOverride: 40,
        qualitiesOverride: [DND35E_POISON_QUALITY.Contagious]
      });
      return exp.state;
    };

    // (a) Unarmed strike transfer + strips contagious from transferred dose
    let stateA = infectCarrier(foeSetup.state, carrierSetup.entityId);
    const carrierDag = evaluateDnD35eEntityDAG(stateA, carrierSetup.entityId)!;
    const foeDag = evaluateDnD35eEntityDAG(stateA, foeSetup.entityId)!;
    const foeFighter = getComponent(stateA, foeSetup.entityId, ComponentType.Fighter) as FighterComponent;
    const strikeRes = executeCombatStrikeExchange({
      state: stateA,
      attackerId: carrierSetup.entityId,
      defenderId: foeSetup.entityId,
      strike: carrierDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: carrierDag.dndData,
      defenderData: foeDag.dndData,
      attackerSelfTags: carrierDag.selfTags,
      defenderSelfTags: foeDag.selfTags,
      attackerEval: carrierDag,
      defenderEval: foeDag,
      defenderHpRemaining: foeFighter.hp,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20
    });
    stateA = strikeRes.state;
    const carrierAfterA = (
      getComponent(stateA, carrierSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(carrierAfterA?.progressionState?.contagiousChargesRemaining).toBe(0);
    const foeAfterA = (
      getComponent(stateA, foeSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(foeAfterA).toBeDefined();
    expect(foeAfterA?.progressionState?.qualities ?? []).not.toContain(DND35E_POISON_QUALITY.Contagious);

    // (b) Live ECS grapple action applies grappled condition AND transfers contagious poison
    const stateB = infectCarrier(foeSetup.state, carrierSetup.entityId);
    const grappleRes = executeDnD35eGrappleAction({
      state: stateB,
      attackerId: carrierSetup.entityId,
      defenderId: foeSetup.entityId,
      forcedTouchRoll: 20,
      forcedOpposedRolls: { rollA: 20, rollB: 1 }
    });
    expect(grappleRes.success).toBe(true);
    expect(grappleRes.contagiousTransferredCount).toBe(1);
    expect(getDnD35EntityData(grappleRes.state, foeSetup.entityId).conditions).toContain('grappled');
    const foeAfterB = (
      getComponent(grappleRes.state, foeSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(foeAfterB).toBeDefined();

    // (c) Touch spell contact transfer (caster touches infected carrier)
    const stateC = infectCarrier(foeSetup.state, carrierSetup.entityId);
    const castRes = executeDnD35eSpellCast(stateC, allySetup.entityId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'cure_light_wounds',
      bypassSlotSpend: true
    });
    expect(castRes.success).toBe(true);
    const allyAfterC = (
      getComponent(castRes.state, allySetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(allyAfterC).toBeDefined();

    // (d) Heal skill on SELF does NOT expend contagious charge
    const stateD = infectCarrier(foeSetup.state, carrierSetup.entityId);
    const selfHeal = processApplyIntent(stateD, {
      type: 'apply',
      entityId: carrierSetup.entityId,
      verb: 'heal',
      target: { type: 'entity', entityId: carrierSetup.entityId }
    });
    const carrierAfterSelfHeal = (
      getComponent(selfHeal.state, carrierSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(carrierAfterSelfHeal?.progressionState?.contagiousChargesRemaining).toBe(1);

    // (e) Heal skill on ANOTHER actor transfers contagious poison (patient -> healer)
    const otherHeal = processApplyIntent(selfHeal.state, {
      type: 'apply',
      entityId: allySetup.entityId,
      verb: 'heal',
      target: { type: 'entity', entityId: carrierSetup.entityId }
    });
    const allyAfterHeal = (
      getComponent(otherHeal.state, allySetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(allyAfterHeal).toBeDefined();

    // (f) Heal skill from an infected healer to a healthy patient also transfers (healer -> patient)
    const stateF = infectCarrier(foeSetup.state, allySetup.entityId);
    const healerToPatient = processApplyIntent(stateF, {
      type: 'apply',
      entityId: allySetup.entityId,
      verb: 'heal',
      target: { type: 'entity', entityId: carrierSetup.entityId }
    });
    const patientAfterHeal = (
      getComponent(healerToPatient.state, carrierSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.progressionState?.payloadId === 'drow_poison');
    expect(patientAfterHeal).toBeDefined();
  });
});
