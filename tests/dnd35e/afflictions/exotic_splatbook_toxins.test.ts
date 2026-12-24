import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import {
  checkMagicalAbilityHealingAllowed,
  cureOrTreatDnD35eAfflictions
} from '../../../src/rulesets/dnd35e/afflictions/affliction_cure.ts';
import { exposeActorToAffliction } from '../../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { resolveAfflictionBehaviorProfile } from '../../../src/rulesets/dnd35e/afflictions/affliction_profile.ts';
import { dispelMagicAfflictionsOnTarget } from '../../../src/rulesets/dnd35e/afflictions/affliction_reactive_magic.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { DND35E_PSIONICS_KEY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/level_ledger.ts';
import { executePsionicPower } from '../../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { finalizeEightHourRestRecovery } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FighterComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import type { GameState } from '../../../src/types/game-state.types.ts';
import { buildAfflictionArena, createHydratedHero, createHydratedMonster } from './_affliction_test_helpers.ts';

function getAfflictionEffect(state: GameState, actorId: number, payloadId: string) {
  const sc = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  return sc?.activeEffects.find((e) => e.progressionState?.payloadId === payloadId);
}

describe('Milestone 234 — Exotic Splatbook Toxins (BoED, Libris Mortis, Drow Antimagic, BoVD Psychic Poisons)', () => {
  test('all splatbook diseases, poisons, ravages, afflictions, positoxins, and spells load with proper behavioral profiles', () => {
    const arena = buildAfflictionArena(23410);
    const sys = getDnD35SystemContent(arena.state.campaign)!;
    for (const id of [
      'jade_water_ravage',
      'purified_couatl_venom_ravage',
      'unicorn_blood_ravage',
      'gravedust_positoxin',
      'bloodwine_positoxin',
      'boneshard_paste_positoxin',
      'celestial_essence_positoxin',
      'sunlight_oil_positoxin',
      'lichbane_positoxin',
      'liquid_mortality_positoxin',
      'creeping_nullscourge',
      'the_calling_poison',
      'slowswarming_poison',
      'swarming_spiderbite_poison',
      'psychic_poison_darin_tasith',
      'psychic_poison_karadrach',
      'psychic_poison_estadrach',
      'psychic_poison_stradda'
    ]) {
      expect(sys.poisons[id]).toBeDefined();
    }
    for (const id of [
      'eternal_torpor_affliction',
      'raging_desire_affliction',
      'haunting_conscience_affliction',
      'consuming_passion_affliction',
      'depraved_decadence_affliction',
      'pride_in_vain_affliction',
      'darkrot',
      'dancing_death'
    ]) {
      expect(sys.diseases[id]).toBeDefined();
    }
    expect(sys.spells['detect_disease']).toBeDefined();
    expect(sys.spells['purify_food_and_drink']).toBeDefined();
    expect(sys.spells['psychic_poison']).toBeDefined();
    expect(sys.spells['psychic_poison']?.levelByClass['cleric']).toBe(4);

    // Behavioral profile presets align BoED Afflictions with disease cures and Ravages/Positoxins with poison cures.
    expect(resolveAfflictionBehaviorProfile(sys.diseases['eternal_torpor_affliction']!).primaryCureTag).toBe(
      'effect:disease'
    );
    expect(resolveAfflictionBehaviorProfile(sys.poisons['jade_water_ravage']!).primaryCureTag).toBe('effect:poison');
    expect(resolveAfflictionBehaviorProfile(sys.poisons['gravedust_positoxin']!).primaryCureTag).toBe('effect:poison');
  });

  test('BoED Ravages and Afflictions only affect evil creatures, scale with victim Cha + evil-tier bonus, and obey distinct cure tags', () => {
    const arena = buildAfflictionArena(23411);
    const paladin = createHydratedHero(arena.state, {
      name: 'Paladin',
      raceId: 'human',
      classId: 'paladin',
      level: 5,
      alignment: 'LG',
      abilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 12, cha: 18 },
      isPlayer: true,
      x: 5,
      y: 5
    });
    const neutral = createHydratedHero(paladin.state, {
      name: 'Neutral Bystander',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      alignment: 'N',
      factionId: 'monster',
      x: 6,
      y: 5
    });
    const evilCleric = createHydratedHero(neutral.state, {
      name: 'Evil Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 3,
      alignment: 'CE',
      factionId: 'monster',
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 14, cha: 14 },
      x: 7,
      y: 5
    });

    // Good/Neutral is unaffected by Jade Water Ravage.
    const neutRes = exposeActorToAffliction({
      state: evilCleric.state,
      targetId: neutral.entityId,
      afflictionId: 'jade_water_ravage',
      sourceEntityId: paladin.entityId,
      forcedSaveRoll: 2
    });
    expect(neutRes.exposed).toBe(false);

    // BoED p. 34-35: Jade Water Ravage deals 1d4 Wis + victim Cha mod (+2 for Cha 14) + evil divine priest tier bonus (+2) >= 5 Wis damage!
    const beforeWisDamage = getDnD35EntityData(neutRes.state, evilCleric.entityId).abilityScores?.wis?.damage ?? 0;
    const evilRes = exposeActorToAffliction({
      state: neutRes.state,
      targetId: evilCleric.entityId,
      afflictionId: 'jade_water_ravage',
      sourceEntityId: paladin.entityId,
      forcedSaveRoll: 2
    });
    expect(evilRes.contracted).toBe(true);
    const afterWisDamage = getDnD35EntityData(evilRes.state, evilCleric.entityId).abilityScores?.wis?.damage ?? 0;
    expect(afterWisDamage - beforeWisDamage).toBeGreaterThanOrEqual(5);

    // BoED Table 3-3: Eternal Torpor Affliction deals 1d6 Dex + victim Cha mod (+2) + evil cleric tier (+2) >= 5 Dex damage!
    const beforeDex = getDnD35EntityData(evilRes.state, evilCleric.entityId).abilityScores?.dex?.damage ?? 0;
    const affRes = exposeActorToAffliction({
      state: evilRes.state,
      targetId: evilCleric.entityId,
      afflictionId: 'eternal_torpor_affliction',
      immediateOnset: true,
      forcedSaveRoll: 2
    });
    expect(affRes.contracted).toBe(true);
    const afterDex = getDnD35EntityData(affRes.state, evilCleric.entityId).abilityScores?.dex?.damage ?? 0;
    expect(afterDex - beforeDex).toBeGreaterThanOrEqual(5);

    // Remove Disease (`effect:disease`) cures BoED Affliction (`eternal_torpor_affliction`) but NOT BoED Ravage (`jade_water_ravage`)!
    const diseaseCure = cureOrTreatDnD35eAfflictions({
      state: affRes.state,
      targetId: evilCleric.entityId,
      cureTags: ['effect:disease'],
      casterLevel: 5
    });
    expect(getAfflictionEffect(diseaseCure.state, evilCleric.entityId, 'eternal_torpor_affliction')).toBeUndefined();
    expect(getAfflictionEffect(diseaseCure.state, evilCleric.entityId, 'jade_water_ravage')).toBeDefined();

    // Neutralize Poison (`effect:poison`) cures BoED Ravage (`jade_water_ravage`)!
    const poisonCure = cureOrTreatDnD35eAfflictions({
      state: diseaseCure.state,
      targetId: evilCleric.entityId,
      cureTags: ['effect:poison'],
      casterLevel: 5
    });
    expect(getAfflictionEffect(poisonCure.state, evilCleric.entityId, 'jade_water_ravage')).toBeUndefined();
  });

  test('Libris Mortis positoxins deal ability drain clamped at 1 while Liquid Mortality destroys undead at Str 0', () => {
    const arena = buildAfflictionArena(23412);
    const skeleton = createHydratedMonster(arena.state, {
      name: 'Skeleton',
      raceId: 'human',
      x: 6,
      y: 5
    });
    // Mark as undead with Str 2 so both positoxins hit threshold immediately.
    const skData = getDnD35EntityData(skeleton.state, skeleton.entityId);
    const state = setDnD35EntityData(skeleton.state, skeleton.entityId, {
      ...skData,
      creatureType: 'undead',
      immunities: ['poison', 'undead'],
      abilityScores: {
        ...skData.abilityScores!,
        str: { base: 2, inherentBonus: 0, damage: 0, drain: 0, tempPenalty: 0 }
      }
    });

    // Sunlight Oil deals Str DRAIN with minimumScore: 1 -> clamps effective Str at 1 (alive).
    const sunRes = exposeActorToAffliction({
      state,
      targetId: skeleton.entityId,
      afflictionId: 'sunlight_oil_positoxin',
      forcedSaveRoll: 2
    });
    expect(sunRes.contracted).toBe(true);
    const afterSunData = getDnD35EntityData(sunRes.state, skeleton.entityId);
    expect(afterSunData.abilityScores?.str?.drain).toBe(1);
    expect((afterSunData.abilityScores?.str?.base ?? 0) - (afterSunData.abilityScores?.str?.drain ?? 0)).toBe(1);
    expect(getComponent(sunRes.state, skeleton.entityId, ComponentType.Death)).toBeUndefined();

    // Neutralize Poison (`effect:poison`) cures positoxins cleanly.
    const neutralized = cureOrTreatDnD35eAfflictions({
      state: sunRes.state,
      targetId: skeleton.entityId,
      cureTags: ['effect:poison'],
      casterLevel: 7
    });
    expect(getAfflictionEffect(neutralized.state, skeleton.entityId, 'sunlight_oil_positoxin')).toBeUndefined();

    // Liquid Mortality drains Str without clamp and destroys undead when Str reaches 0!
    const lmRes = exposeActorToAffliction({
      state: neutralized.state,
      targetId: skeleton.entityId,
      afflictionId: 'liquid_mortality_positoxin',
      forcedSaveRoll: 2
    });
    expect(lmRes.contracted).toBe(true);
    expect(getComponent(lmRes.state, skeleton.entityId, ComponentType.Death)).toBeDefined();
    expect((getComponent(lmRes.state, skeleton.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(0);
    expect(getDnD35EntityData(lmRes.state, skeleton.entityId).conditions).toContain('dead');
  });

  test('Creeping Nullscourge suppresses magical immunity/saves/Delay Poison while keeping nonmagical Dwarven +2 and blocking all ability healing', () => {
    const arena = buildAfflictionArena(23413);
    const victim = createHydratedHero(arena.state, {
      name: 'Warded Dwarf',
      raceId: 'dwarf',
      classId: 'cleric',
      level: 7,
      isPlayer: true,
      knownSpells: ['restoration'],
      x: 5,
      y: 5
    });

    let state = victim.state;
    // Equip a magical Periapt of Proof Against Poison (with effectBundle grantedTags + immunities) and Cloak of Resistance +3.
    const sys = getDnD35SystemContent(state.campaign)!;
    const srdPeriapt = sys.items['periapt_of_proof_against_poison']!;
    const srdCloak = sys.items['cloak_of_resistance_plus3']!;
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        items: {
          ...state.campaign.items,
          test_periapt_poison: {
            ...srdPeriapt,
            id: 'test_periapt_poison',
            effectBundle: {
              ...srdPeriapt.effectBundle!,
              grantedTags: ['immunity:poison']
            }
          } as never,
          cloak_of_resistance_plus3: srdCloak as never
        }
      }
    };
    const [s1, pId] = spawnItem(state, 'test_periapt_poison', 5, 5, 0);
    const [s2, cId] = spawnItem(s1, 'cloak_of_resistance_plus3', 5, 5, 0);
    state = s2;
    const equip = getComponent(state, victim.entityId, ComponentType.Equipment) as EquipmentComponent;
    state = addComponent(state, victim.entityId, {
      ...equip,
      slots: equip.slots.map((slot) =>
        slot.slotType === 'neck'
          ? { ...slot, equippedItem: pId! }
          : slot.slotType === 'shoulders'
            ? { ...slot, equippedItem: cId! }
            : slot
      )
    });

    // Confirm magical immunity:poison is present outside antimagic, and suppressed inside antimagic!
    const normalDag = evaluateDnD35eEntityDAG(state, victim.entityId);
    expect(normalDag?.selfTags).toContain('immunity:poison');
    const antimagicDag = evaluateDnD35eEntityDAG(state, victim.entityId, { inAntimagicField: true });
    expect(antimagicDag?.selfTags).not.toContain('immunity:poison');
    // Cloak of Resistance +3 is suppressed under antimagic while base Fort + Dwarven +2 vs poison remains.
    expect((normalDag?.dagResult.saves.fort ?? 0) - (antimagicDag?.dagResult.saves.fort ?? 0)).toBe(3);

    // Normal poison is blocked by Periapt immunity; Creeping Nullscourge bypasses it!
    const normalRes = exposeActorToAffliction({
      state,
      targetId: victim.entityId,
      afflictionId: 'drow_poison',
      forcedSaveRoll: 2
    });
    expect(normalRes.exposed).toBe(false);

    const antimagicRes = exposeActorToAffliction({
      state: normalRes.state,
      targetId: victim.entityId,
      afflictionId: 'creeping_nullscourge',
      forcedSaveRoll: 2
    });
    expect(antimagicRes.contracted).toBe(true);
    const conDmgBefore = getDnD35EntityData(antimagicRes.state, victim.entityId).abilityScores?.con?.damage ?? 0;
    expect(conDmgBefore).toBeGreaterThan(0);

    // 8-hour rest recovery must NOT heal ability damage while Creeping Nullscourge is active.
    const afterRest = finalizeEightHourRestRecovery(
      { state: antimagicRes.state, turnsAdvanced: 4800, summaryEvents: [] },
      victim.entityId
    );
    const conDmgAfterRest = getDnD35EntityData(afterRest, victim.entityId).abilityScores?.con?.damage ?? 0;
    expect(conDmgAfterRest).toBe(conDmgBefore);

    // Restoration spell must NOT heal ability damage while Creeping Nullscourge is active.
    const afterRestore = executeDnD35eSpellCast(
      afterRest,
      victim.entityId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'restoration', slotId: undefined, bypassSlotSpend: true }
    );
    const conDmgAfterRestore = getDnD35EntityData(afterRestore.state, victim.entityId).abilityScores?.con?.damage ?? 0;
    expect(conDmgAfterRestore).toBe(conDmgBefore);

    // Pool-ability magical restoration gate (`checkMagicalAbilityHealingAllowed`) also blocks healing!
    const poolGate = checkMagicalAbilityHealingAllowed({
      state: afterRestore.state,
      targetId: victim.entityId,
      casterLevel: 15
    });
    expect(poolGate.allowed).toBe(false);
  });

  test('The Calling bypasses nonmagical poison immunity and can be dispelled via Dispel Magic spell cast or direct check', () => {
    const arena = buildAfflictionArena(23414);
    const shadowcaster = createHydratedHero(arena.state, {
      name: 'Shadowcaster Target',
      raceId: 'human',
      classId: 'shadowcaster',
      level: 15,
      factionId: 'monster',
      x: 5,
      y: 5
    });
    const dispeller = createHydratedHero(shadowcaster.state, {
      name: 'Abjurer',
      raceId: 'human',
      classId: 'wizard',
      level: 20,
      abilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 12, cha: 10 },
      isPlayer: true,
      knownSpells: ['greater_dispel_magic'],
      x: 8,
      y: 5
    });

    // Ensure shadowcaster has immunity:poison:nonmagical from Sustaining Shadow (level 15).
    const dag = evaluateDnD35eEntityDAG(dispeller.state, shadowcaster.entityId);
    expect(dag?.selfTags).toContain('immunity:poison:nonmagical');

    // Ordinary nonmagical poison is blocked by immunity:poison:nonmagical.
    const nonMagExp = exposeActorToAffliction({
      state: dispeller.state,
      targetId: shadowcaster.entityId,
      afflictionId: 'arsenic',
      forcedSaveRoll: 2
    });
    expect(nonMagExp.exposed).toBe(false);

    // The Calling (supernatural + bypassImmunityTags: poison:nonmagical) bypasses it!
    const exp = exposeActorToAffliction({
      state: nonMagExp.state,
      targetId: shadowcaster.entityId,
      afflictionId: 'the_calling_poison',
      forcedSaveRoll: 2
    });
    expect(exp.contracted).toBe(true);
    expect(getAfflictionEffect(exp.state, shadowcaster.entityId, 'the_calling_poison')).toBeDefined();

    // Direct dispel check (CL 15 + roll 10 = 25 >= 11 + 10 = 21) dispels it cleanly.
    const dispelOk = dispelMagicAfflictionsOnTarget(exp.state, shadowcaster.entityId, 15, true, 10);
    expect(dispelOk.dispelledCount).toBe(1);
    expect(getAfflictionEffect(dispelOk.state, shadowcaster.entityId, 'the_calling_poison')).toBeUndefined();

    // Live `executeDnD35eSpellCast` of `greater_dispel_magic` (+20 cap -> +20 + d20 >= 21 guaranteed vs CL 10) dispels it!
    const castDispel = executeDnD35eSpellCast(
      exp.state,
      dispeller.entityId,
      { x: 5, y: 5 },
      {
        classId: 'wizard',
        spellId: 'greater_dispel_magic',
        slotId: undefined,
        bypassSlotSpend: true,
        casterLevelOverride: 20
      }
    );
    expect(castDispel.success).toBe(true);
    expect(getAfflictionEffect(castDispel.state, shadowcaster.entityId, 'the_calling_poison')).toBeUndefined();
  });

  test('BoVD Psychic Poison ward fires on divination spells and psionic powers while ignoring unrelated evocation', () => {
    const arena = buildAfflictionArena(23415);
    const warder = createHydratedHero(arena.state, {
      name: 'Warder',
      raceId: 'human',
      classId: 'wizard',
      level: 7,
      isPlayer: true,
      abilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 12, cha: 10 },
      knownSpells: ['psychic_poison'],
      x: 5,
      y: 5
    });
    const intruder = createHydratedHero(warder.state, {
      name: 'Intruder',
      raceId: 'human',
      classId: 'wizard',
      level: 5,
      factionId: 'monster',
      abilityScores: { str: 10, dex: 12, con: 14, int: 16, wis: 12, cha: 10 },
      knownSpells: ['detect_magic', 'magic_missile'],
      x: 10,
      y: 5
    });
    const psion = createHydratedHero(intruder.state, {
      name: 'Psionic Intruder',
      raceId: 'human',
      classId: 'wizard',
      level: 5,
      factionId: 'monster',
      abilityScores: { str: 10, dex: 12, con: 14, int: 16, wis: 12, cha: 10 },
      x: 8,
      y: 5
    });

    // Apply Psychic Poison ward onto Warder.
    const wardCast = executeDnD35eSpellCast(
      psion.state,
      warder.entityId,
      { x: 5, y: 5 },
      { classId: 'wizard', spellId: 'psychic_poison', slotId: undefined, bypassSlotSpend: true }
    );
    expect(wardCast.success).toBe(true);

    // Non-matching evocation (magic_missile) does NOT trigger Psychic Poison.
    const missileCast = executeDnD35eSpellCast(
      wardCast.state,
      intruder.entityId,
      { x: 5, y: 5 },
      { classId: 'wizard', spellId: 'magic_missile', slotId: undefined, bypassSlotSpend: true }
    );
    expect(getAfflictionEffect(missileCast.state, intruder.entityId, 'psychic_poison_darin_tasith')).toBeUndefined();

    // Boost ward DC to guarantee save failure on trigger tests.
    const sc = getComponent(missileCast.state, warder.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const boostedState = addComponent(missileCast.state, warder.entityId, {
      ...sc,
      activeEffects: sc.activeEffects.map((e) =>
        e.reactiveAfflictionId ? { ...e, reactiveAfflictionDc: 40 } : e
      )
    });

    // Divination (detect_magic) targeting the warded creature triggers Darin Tasith on Intruder!
    const divCast = executeDnD35eSpellCast(
      boostedState,
      intruder.entityId,
      { x: 5, y: 5 },
      { classId: 'wizard', spellId: 'detect_magic', slotId: undefined, bypassSlotSpend: true }
    );
    expect(getAfflictionEffect(divCast.state, intruder.entityId, 'psychic_poison_darin_tasith')).toBeDefined();

    // Live psionic power manifestation (`mind_thrust` via `executePsionicPower`) also triggers Darin Tasith on Psion!
    const sys = getDnD35SystemContent(divCast.state.campaign)!;
    const psionDnd = getDnD35EntityData(divCast.state, psion.entityId);
    let psionReadyState = setDnD35EntityData(divCast.state, psion.entityId, {
      ...psionDnd,
      knownPsionicPowersByClass: { psion: ['mind_thrust'] },
      scalingPools: {
        ...(psionDnd.scalingPools ?? {}),
        [DND35E_PSIONICS_KEY.PowerPointsPoolId]: 20,
        [DND35E_PSIONICS_KEY.ManifesterLevelPoolId]: 5
      }
    });
    psionReadyState = syncActorResourcePoolsComponent(
      psionReadyState,
      psion.entityId,
      getDnD35EntityData(psionReadyState, psion.entityId),
      sys
    );
    const psionPools = getComponent(psionReadyState, psion.entityId, ComponentType.ResourcePool) as
      ResourcePoolComponent;
    const ppPool = psionPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!;
    psionReadyState = addComponent(psionReadyState, psion.entityId, {
      ...psionPools,
      pools: {
        ...psionPools.pools,
        [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...ppPool, current: 20, max: 20 }
      }
    });
    const psiRes = executePsionicPower(
      psionReadyState,
      psion.entityId,
      { x: 5, y: 5 },
      { powerId: 'mind_thrust', bypassActionCost: true }
    );
    expect(psiRes.success).toBe(true);
    expect(getAfflictionEffect(psiRes.state, psion.entityId, 'psychic_poison_darin_tasith')).toBeDefined();
  });
});
