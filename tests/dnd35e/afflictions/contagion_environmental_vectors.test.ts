import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { deserializeGameState, serializeGameState } from '../../../src/core/save.ts';
import { triggerContagiousAfflictionContactTransfer } from '../../../src/rulesets/dnd35e/afflictions/affliction_contagion.ts';
import { applyMedicalTreatmentCheckToActor } from '../../../src/rulesets/dnd35e/afflictions/affliction_cure.ts';
import { exposeActorToAffliction } from '../../../src/rulesets/dnd35e/afflictions/affliction_exposure.ts';
import { resolveDnD35eAfflictionStage } from '../../../src/rulesets/dnd35e/afflictions/affliction_progression.ts';
import { executeDetectDiseaseScan } from '../../../src/rulesets/dnd35e/afflictions/affliction_reactive_magic.ts';
import { contaminateConsumableItem } from '../../../src/rulesets/dnd35e/afflictions/affliction_vectors.ts';
import { projectDnD35eActiveEffects } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import { processDnD35eDamage } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { DND35E_TAINT_METADATA_KEY } from '../../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processApplyIntent } from '../../../src/systems/apply.system.ts';
import { processFieldsTick } from '../../../src/systems/field.system.ts';
import {
  ComponentType,
  type InventoryComponent,
  type ItemComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import type { GameState } from '../../../src/types/game-state.types.ts';
import { buildAfflictionArena, createHydratedHero } from './_affliction_test_helpers.ts';

function setRulesetOptions(state: GameState, opts: Record<string, unknown>): GameState {
  const existing = (state.campaign.rules.rulesetOptions ?? {}) as Record<string, unknown>;
  return {
    ...state,
    campaign: {
      ...state.campaign,
      rules: {
        ...state.campaign.rules,
        rulesetOptions: { ...existing, ...opts }
      }
    }
  };
}

function getAfflictionEffect(state: GameState, actorId: number, payloadId: string) {
  const sc = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  return sc?.activeEffects.find((e) => e.progressionState?.payloadId === payloadId);
}

describe('Milestone 234 — Contagion, Asymptomatic Carriers, Tainted Consumables & Environmental Vectors', () => {
  test('enableDiseaseContagion gates opt-in SRD diseases while Dancing Death enforces alwaysActive and stage window 1..2', () => {
    const arena = buildAfflictionArena(23401);
    const aSetup = createHydratedHero(arena.state, {
      name: 'Carrier',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const bSetup = createHydratedHero(aSetup.state, {
      name: 'Target',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      factionId: 'player',
      x: 6,
      y: 5
    });

    // All 7 core SRD diseases expose opt-in contagious metadata (disabled by default).
    const sys = getDnD35SystemContent(bSetup.state.campaign)!;
    for (const srdId of [
      'blinding_sickness',
      'cackle_fever',
      'filth_fever',
      'mindfire',
      'red_ache',
      'shakes',
      'slimy_doom'
    ]) {
      expect(sys.diseases[srdId]?.contagious?.enabled).toBe(true);
      expect(sys.diseases[srdId]?.contagious?.alwaysActive).toBe(false);
    }

    // Filth Fever with default options (enableDiseaseContagion=false) must NOT transfer.
    let s = exposeActorToAffliction({
      state: bSetup.state,
      targetId: aSetup.entityId,
      afflictionId: 'filth_fever',
      vectorOverride: 'contact',
      forcedSaveRoll: 2,
      immediateOnset: true
    }).state;
    const carrierStatuses = getComponent(s, aSetup.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const carrierUpdatedEffects = carrierStatuses.activeEffects.map((e) => {
      if (!e.progressionState) return e;
      const nextProg = { ...e.progressionState, stageIndex: 1, stage: 'active' as const };
      return { ...e, progressionState: nextProg };
    });
    s = addComponent(s, aSetup.entityId, {
      ...carrierStatuses,
      activeEffects: carrierUpdatedEffects
    });

    const offTransfer = triggerContagiousAfflictionContactTransfer({
      state: s,
      carrierId: aSetup.entityId,
      recipientId: bSetup.entityId,
      contactKind: 'touch_spell'
    });
    expect(offTransfer.transferredCount).toBe(0);

    // Flip enableDiseaseContagion = true -> Filth Fever now transfers!
    const onState = setRulesetOptions(s, { enableDiseaseContagion: true });
    const onTransfer = triggerContagiousAfflictionContactTransfer({
      state: onState,
      carrierId: aSetup.entityId,
      recipientId: bSetup.entityId,
      contactKind: 'touch_spell'
    });
    expect(onTransfer.transferredCount).toBe(1);
    expect(getAfflictionEffect(onTransfer.state, bSetup.entityId, 'filth_fever')).toBeDefined();

    // Dancing Death (alwaysActive, minStageIndex: 1, maxStageIndex: 2) with default options!
    const dArena = buildAfflictionArena(23402);
    const d1 = createHydratedHero(dArena.state, {
      name: 'DancerA',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const d2 = createHydratedHero(d1.state, {
      name: 'DancerB',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      factionId: 'player',
      x: 6,
      y: 5
    });
    let ds = exposeActorToAffliction({
      state: d2.state,
      targetId: d1.entityId,
      afflictionId: 'dancing_death',
      vectorOverride: 'contact',
      forcedSaveRoll: 2
    }).state;

    // Stage 0 (incubating) must NOT transfer.
    expect(
      triggerContagiousAfflictionContactTransfer({
        state: ds,
        carrierId: d1.entityId,
        recipientId: d2.entityId,
        contactKind: 'heal_skill'
      }).transferredCount
    ).toBe(0);

    // Stage 1 MUST transfer even with enableDiseaseContagion=false!
    const dsc = getComponent(ds, d1.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    ds = addComponent(ds, d1.entityId, {
      ...dsc,
      activeEffects: dsc.activeEffects.map((e) =>
        e.progressionState
          ? { ...e, progressionState: { ...e.progressionState, stageIndex: 1, stage: 'active' as const } }
          : e
      )
    });
    expect(
      triggerContagiousAfflictionContactTransfer({
        state: ds,
        carrierId: d1.entityId,
        recipientId: d2.entityId,
        contactKind: 'heal_skill'
      }).transferredCount
    ).toBe(1);

    // Stage 3 exceeds maxStageIndex (2) -> stops spreading!
    const ds3 = addComponent(ds, d1.entityId, {
      ...dsc,
      activeEffects: dsc.activeEffects.map((e) =>
        e.progressionState
          ? { ...e, progressionState: { ...e.progressionState, stageIndex: 3, stage: 'active' as const } }
          : e
      )
    });
    expect(
      triggerContagiousAfflictionContactTransfer({
        state: ds3,
        carrierId: d1.entityId,
        recipientId: d2.entityId,
        contactKind: 'heal_skill'
      }).transferredCount
    ).toBe(0);
  });

  test('natural 1 creates asymptomatic carrier diagnosed by Heal DC 20 and Detect Disease spell without symptom damage', () => {
    const arena = buildAfflictionArena(23403);
    const baseState = setRulesetOptions(arena.state, {
      enableAsymptomaticCarrierOnNat1: true,
      enableDiseaseContagion: true
    });
    const carrier = createHydratedHero(baseState, {
      name: 'Typhoid Mary',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      isPlayer: true,
      x: 5,
      y: 5
    });
    const healer = createHydratedHero(carrier.state, {
      name: 'Physician',
      raceId: 'human',
      classId: 'cleric',
      level: 5,
      factionId: 'player',
      knownSpells: ['detect_disease'],
      x: 6,
      y: 5
    });

    const exp = exposeActorToAffliction({
      state: healer.state,
      targetId: carrier.entityId,
      afflictionId: 'darkrot',
      vectorOverride: 'contact',
      forcedSaveRoll: 1
    });
    const eff = getAfflictionEffect(exp.state, carrier.entityId, 'darkrot')!;
    expect(eff.progressionState?.asymptomaticCarrier).toBe(true);
    expect(eff.progressionState?.suppressPeriodicDamage).toBe(true);
    expect(eff.progressionState?.isHiddenUntilOnset).toBe(true);
    expect(eff.progressionState?.diagnosed).toBe(false);

    // Periodic stage tick must NOT deal damage or clear carrier status.
    const affDef = getDnD35SystemContent(exp.state.campaign)!.diseases['darkrot']!;
    const tickRes = resolveDnD35eAfflictionStage(exp.state, carrier.entityId, eff, {
      id: 'darkrot',
      name: affDef.name,
      description: affDef.description,
      tags: ['disease'],
      modifiers: {},
      grantedTags: []
    });
    expect(tickRes.outcome).toBe('continue');
    expect(tickRes.nextProgressionState?.asymptomaticCarrier).toBe(true);

    // Before diagnosis, UI projection hides asymptomatic carrier.
    const beforeProj = projectDnD35eActiveEffects(exp.state, carrier.entityId);
    expect(beforeProj.some((p) => p.stageLabel === 'Asymptomatic Carrier')).toBe(false);

    // Casting Detect Disease spell via live executeDnD35eSpellCast diagnoses the hidden carrier!
    const detectCast = executeDnD35eSpellCast(
      exp.state,
      healer.entityId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'detect_disease', slotId: undefined, bypassSlotSpend: true }
    );
    expect(detectCast.success).toBe(true);
    expect(getAfflictionEffect(detectCast.state, carrier.entityId, 'darkrot')?.progressionState?.diagnosed).toBe(true);

    // Heal DC 20 also diagnoses an undiagnosed carrier and reveals 'Asymptomatic Carrier'.
    const healed = applyMedicalTreatmentCheckToActor({
      state: exp.state,
      healerId: healer.entityId,
      patientId: carrier.entityId,
      healRollTotal: 20
    }).state;
    const afterEff = getAfflictionEffect(healed, carrier.entityId, 'darkrot')!;
    expect(afterEff.progressionState?.diagnosed).toBe(true);
    const afterProj = projectDnD35eActiveEffects(healed, carrier.entityId);
    expect(afterProj.some((p) => p.stageLabel === 'Asymptomatic Carrier')).toBe(true);

    // Save/load round-trip preserves asymptomaticCarrier and diagnosed flags.
    const restored = deserializeGameState(serializeGameState(healed), healed.campaign);
    const restoredEff = getAfflictionEffect(restored, carrier.entityId, 'darkrot')!;
    expect(restoredEff.progressionState?.asymptomaticCarrier).toBe(true);
    expect(restoredEff.progressionState?.diagnosed).toBe(true);

    // Carrier can still pass Darkrot via contact!
    const contactRes = triggerContagiousAfflictionContactTransfer({
      state: restored,
      carrierId: carrier.entityId,
      recipientId: healer.entityId,
      contactKind: 'touch_spell'
    });
    expect(contactRes.transferredCount).toBe(1);
  });

  test('incubating disease save-success transitions out of incubating and reveals diagnosis', () => {
    const arena = buildAfflictionArena(23406);
    const hiddenState = setRulesetOptions(arena.state, { hiddenDiseaseIncubation: true });
    const hero = createHydratedHero(hiddenState, {
      name: 'Patient',
      raceId: 'human',
      classId: 'fighter',
      level: 10,
      abilityScores: { str: 14, dex: 12, con: 20, int: 10, wis: 10, cha: 10 },
      isPlayer: true,
      x: 5,
      y: 5
    });

    // Expose to filth_fever (incubating, hidden until onset, consecutive_saves = 2).
    const exp = exposeActorToAffliction({
      state: hero.state,
      targetId: hero.entityId,
      afflictionId: 'filth_fever',
      vectorOverride: 'injury',
      dcOverride: 30,
      forcedSaveRoll: 2
    });
    const eff = getAfflictionEffect(exp.state, hero.entityId, 'filth_fever')!;
    expect(eff.progressionState?.stage).toBe('incubating');
    expect(eff.progressionState?.isHiddenUntilOnset).toBe(true);

    // Force a very low DC (1) so the first daily Fortitude save succeeds out of incubation.
    const lowDcEff = {
      ...eff,
      progressionState: { ...eff.progressionState!, overrideDc: 1 }
    };
    const affDef = getDnD35SystemContent(exp.state.campaign)!.diseases['filth_fever']!;
    const tickRes = resolveDnD35eAfflictionStage(exp.state, hero.entityId, lowDcEff, {
      id: 'filth_fever',
      name: affDef.name,
      description: affDef.description,
      tags: ['disease'],
      modifiers: {},
      grantedTags: []
    });
    expect(tickRes.outcome).toBe('continue');
    expect(tickRes.nextProgressionState?.stage).toBe('repeating');
    expect(tickRes.nextProgressionState?.isHiddenUntilOnset).toBe(false);
    expect(tickRes.nextProgressionState?.diagnosed).toBe(true);
  });

  test('dip verb laces waterskin, Detect Disease finds it, Purify cleanses ally gear while sparing hostile gear, and drinking exposes', () => {
    const arena = buildAfflictionArena(23404);
    const hero = createHydratedHero(arena.state, {
      name: 'Cleric',
      raceId: 'human',
      classId: 'cleric',
      level: 3,
      isPlayer: true,
      knownSpells: ['detect_disease', 'purify_food_and_drink'],
      x: 5,
      y: 5
    });
    const enemy = createHydratedHero(hero.state, {
      name: 'Hostile Raider',
      raceId: 'human',
      classId: 'fighter',
      level: 3,
      factionId: 'monster',
      x: 7,
      y: 5
    });

    // Ensure waterskin and an ingested arsenic vial exist in campaign items.
    let state: GameState = enemy.state;
    const baseFood = state.campaign.items['food_ration'] ?? Object.values(state.campaign.items)[0]!;
    if (!state.campaign.items['waterskin']?.consumable) {
      state = {
        ...state,
        campaign: {
          ...state.campaign,
          items: {
            ...state.campaign.items,
            waterskin: {
              ...baseFood,
              id: 'waterskin',
              name: 'Waterskin',
              category: 'consumable' as const,
              tags: ['water', 'beverage', 'liquid', 'consumable'],
              consumable: {
                effectId: Object.keys(state.campaign.effects)[0]!,
                charges: 2
              }
            }
          }
        }
      };
    }
    if (!state.campaign.items['arsenic_vial']) {
      state = {
        ...state,
        campaign: {
          ...state.campaign,
          items: {
            ...state.campaign.items,
            arsenic_vial: {
              ...baseFood,
              id: 'arsenic_vial',
              name: 'Vial of Arsenic',
              category: 'consumable' as const,
              tags: ['poison', 'vial'],
              coating: {
                poisonId: 'arsenic',
                dcOverride: 25
              }
            } as never
          }
        }
      };
    }

    const [s1, skinId] = spawnItem(state, 'waterskin', 5, 5, 0);
    const [s2, vialId] = spawnItem(s1, 'arsenic_vial', 5, 5, 0);
    const [s3, enemySkinId] = spawnItem(s2, 'waterskin', 7, 5, 0);
    state = removeComponent(removeComponent(removeComponent(s3, skinId!, ComponentType.Position), vialId!, ComponentType.Position), enemySkinId!, ComponentType.Position);
    const inv = getComponent(state, hero.entityId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, hero.entityId, { ...inv, items: [...inv.items, skinId!, vialId!] });
    const enemyInv = getComponent(state, enemy.entityId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, enemy.entityId, { ...enemyInv, items: [...enemyInv.items, enemySkinId!] });

    // Lace hero's waterskin via live `dip` verb (`processApplyIntent`)!
    const dipRes = processApplyIntent(state, {
      type: 'apply',
      entityId: hero.entityId,
      verb: 'dip',
      toolEntityId: vialId!,
      target: { type: 'item', itemEntityId: skinId! }
    });
    expect(dipRes.success).toBe(true);
    state = dipRes.state;
    const lacedSkin = getComponent(state, skinId!, ComponentType.Item) as ItemComponent;
    expect(lacedSkin.customMetadata?.[DND35E_TAINT_METADATA_KEY.AfflictionId]).toBe('arsenic');

    // Also contaminate hostile raider's carried waterskin.
    state = contaminateConsumableItem({
      state,
      itemEntityId: enemySkinId!,
      afflictionId: 'arsenic',
      vector: 'ingested',
      dcOverride: 25
    }).state;

    // Detect Disease spots the tainted waterskin.
    const scan = executeDetectDiseaseScan(state, hero.entityId, 60, true);
    expect(scan.taintedItems.some((item) => item.itemEntityId === skinId && item.afflictionId === 'arsenic')).toBe(
      true
    );

    // Purify Food and Drink clears hero's waterskin but does NOT purify the hostile raider's attended gear!
    const purified = executeDnD35eSpellCast(
      scan.state,
      hero.entityId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'purify_food_and_drink', slotId: undefined, bypassSlotSpend: true }
    );
    expect(purified.success).toBe(true);
    const cleanedSkin = getComponent(purified.state, skinId!, ComponentType.Item) as ItemComponent;
    expect(cleanedSkin.customMetadata?.[DND35E_TAINT_METADATA_KEY.AfflictionId]).toBeUndefined();
    const enemySkinAfter = getComponent(purified.state, enemySkinId!, ComponentType.Item) as ItemComponent;
    expect(enemySkinAfter.customMetadata?.[DND35E_TAINT_METADATA_KEY.AfflictionId]).toBe('arsenic');

    // Taint a fresh waterskin and drink it via live processApplyIntent -> exposes to arsenic!
    const [s4, skin2Id] = spawnItem(purified.state, 'waterskin', 5, 5, 0);
    const inv2 = getComponent(s4, hero.entityId, ComponentType.Inventory) as InventoryComponent;
    const s5 = addComponent(s4, hero.entityId, { ...inv2, items: [...inv2.items, skin2Id!] });
    const s6 = contaminateConsumableItem({
      state: s5,
      itemEntityId: skin2Id!,
      afflictionId: 'arsenic',
      vector: 'ingested',
      dcOverride: 40
    }).state;
    const drinkRes = processApplyIntent(s6, {
      type: 'apply',
      entityId: hero.entityId,
      verb: 'drink',
      toolEntityId: skin2Id!,
      target: { type: 'entity', entityId: hero.entityId }
    });
    expect(getAfflictionEffect(drinkRes.state, hero.entityId, 'arsenic')).toBeDefined();
  });

  test('sewer_filth exposes on damage > CON, biting_insect_cloud respects intervalTurns, and reactive fields do not fire passively', () => {
    const arena = buildAfflictionArena(23405);
    const hero = createHydratedHero(arena.state, {
      name: 'Explorer',
      raceId: 'human',
      classId: 'fighter',
      level: 5,
      isPlayer: true,
      abilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      x: 5,
      y: 5
    });

    let state: GameState = {
      ...hero.state,
      globalTurn: 10,
      campaign: {
        ...hero.state.campaign,
        fields: {
          ...hero.state.campaign.fields,
          sewer_filth: {
            id: 'sewer_filth',
            name: 'Sewer Filth',
            glyph: '~',
            fg: '#7c6a46',
            bg: 'transparent',
            blocksSight: false,
            hazardPayloadId: 'filth_fever',
            hazardVector: 'environmental',
            hazardDc: 40,
            hazardTrigger: 'damage_exceeds_con',
            tags: ['env:unsanitary']
          },
          biting_insect_cloud: {
            id: 'biting_insect_cloud',
            name: 'Biting Insect Cloud',
            glyph: ':',
            fg: '#b45309',
            bg: 'transparent',
            blocksSight: false,
            hazardPayloadId: 'red_ache',
            hazardVector: 'swarm',
            hazardDc: 40,
            hazardIntervalTurns: 10,
            hazardTrigger: 'periodic_tick',
            tags: ['swarm']
          },
          psychic_ward_field: {
            id: 'psychic_ward_field',
            name: 'Psychic Poison Ward',
            glyph: '*',
            fg: '#a855f7',
            bg: 'transparent',
            blocksSight: false,
            hazardPayloadId: 'psychic_poison_darin_tasith',
            hazardVector: 'spell',
            hazardDc: 40,
            hazardIntervalTurns: 1,
            hazardTrigger: 'periodic_tick',
            tags: ['ward']
          }
        }
      }
    };

    // Place sewer_filth at (5,5)
    const [s1, sewerFieldId] = createEntity(state, 'Sewer Filth');
    state = addComponent(s1, sewerFieldId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    state = addComponent(state, sewerFieldId, {
      type: ComponentType.Field,
      fieldType: 'sewer_filth',
      intensity: 1,
      duration: 50
    });

    // Damage <= CON (14) must NOT trigger exposure.
    state = addComponent(state, hero.entityId, {
      type: ComponentType.Damage,
      instances: [{ amount: 10, tags: ['slashing'] }]
    });
    state = processDnD35eDamage(state);
    expect(getAfflictionEffect(state, hero.entityId, 'filth_fever')).toBeUndefined();

    // Damage > CON (14) MUST trigger exposure.
    state = addComponent(state, hero.entityId, {
      type: ComponentType.Damage,
      instances: [{ amount: 18, tags: ['slashing'] }]
    });
    state = processDnD35eDamage(state);
    expect(getAfflictionEffect(state, hero.entityId, 'filth_fever')).toBeDefined();

    // Biting insect cloud on turn 5 (not divisible by 10) must NOT trigger; turn 10 MUST trigger Red Ache.
    // Reactive Psychic Poison field MUST NOT trigger passively on field tick!
    const hero2 = createHydratedHero(arena.state, {
      name: 'Scout',
      raceId: 'human',
      classId: 'fighter',
      level: 5,
      isPlayer: true,
      x: 5,
      y: 5
    });
    let swState: GameState = {
      ...hero2.state,
      globalTurn: 5,
      campaign: state.campaign
    };
    const [s2, cloudId] = createEntity(swState, 'Biting Insect Cloud');
    swState = addComponent(s2, cloudId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    swState = addComponent(swState, cloudId, {
      type: ComponentType.Field,
      fieldType: 'biting_insect_cloud',
      intensity: 1,
      duration: 50
    });
    const [s3, wardFieldId] = createEntity(swState, 'Psychic Ward Field');
    swState = addComponent(s3, wardFieldId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    swState = addComponent(swState, wardFieldId, {
      type: ComponentType.Field,
      fieldType: 'psychic_ward_field',
      intensity: 1,
      duration: 50
    });

    swState = processFieldsTick(swState);
    expect(getAfflictionEffect(swState, hero2.entityId, 'red_ache')).toBeUndefined();
    expect(getAfflictionEffect(swState, hero2.entityId, 'psychic_poison_darin_tasith')).toBeUndefined();

    swState = { ...swState, globalTurn: 10 };
    swState = processFieldsTick(swState);
    expect(getAfflictionEffect(swState, hero2.entityId, 'red_ache')).toBeDefined();
    expect(getAfflictionEffect(swState, hero2.entityId, 'psychic_poison_darin_tasith')).toBeUndefined();
  });
});
