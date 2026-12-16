import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { collectEquippedItemDAGContributions } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_equipped_item_dag.ts';
import { resolveAttackRoll } from '../../../src/rulesets/dnd35e/combat/attack_resolver.ts';
import { applyConditionWithEscalation } from '../../../src/rulesets/dnd35e/combat/condition_registry.ts';
import { applyDnD35eHealingToActor } from '../../../src/rulesets/dnd35e/combat/maneuver_healing.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveActorSavingThrow } from '../../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { applyEightHourRestToActor } from '../../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { hydratePreparedSpellSlot } from '../../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { syncActorResourcePoolsComponent } from '../../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { resolveSkillCheck } from '../../../src/rulesets/dnd35e/skills.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processEquipItemIntent } from '../../../src/systems/inventory/equipment_slots.ts';
import { getTurnsPerDay } from '../../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221B — Batch 5A (Gaps 20–23): Unified Healing SPOC, Zero Double-Counting Condition DAG & Equipped Item DAG', () => {
  test('Gap 20: applyDnD35eHealingToActor blocks healing on dead actors & Improved Fortification blocks Conjuration [Healing] while allowing Rest', () => {
    initRNG(22151);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    // 1. Create a Cleric with Improved Fortification (deny_healing_subschool: 'healing') + Psionic Body + Second Wind
    const created = createLiveDnD35eActor(baseState, buildClericDraft('Ironclad', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 6, {
      featOverridesByHd: {
        3: 'psionic_body',
        6: 'second_wind'
      }
    });
    const actorId = created.entityId;

    // Verify Psionic Body grants +2 max HP for having 1 [Psionic] feat
    const dagWithPsionicBody = evaluateDnD35eEntityDAG(state, actorId)!;
    const pbMod = dagWithPsionicBody.statModifiers?.find((m) => m.sourceId.includes('psionic_body'));
    expect(pbMod?.value).toBe(2);

    // Add improved_fortification feat (construct/living construct fortification)
    const dndBefore = getDnD35EntityData(state, actorId);
    state = setDnD35EntityData(state, actorId, {
      ...dndBefore,
      feats: [...dndBefore.feats, 'improved_fortification']
    });
    state = syncActorResourcePoolsComponent(state, actorId, getDnD35EntityData(state, actorId), sys);

    // Wound actor to 15 / 50 HP
    const f = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, actorId, { ...f, hp: 15, maxHp: 50 });

    // Conjuration [Healing] spell (Cure Light Wounds) is DENIED by Improved Fortification's deny_healing_subschool
    state = hydratePreparedSpellSlot(state, actorId, 'cleric', 'cure_light_wounds', 1);
    const clwRes = executeDnD35eSpellCast(state, actorId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'cure_light_wounds'
    });
    expect(clwRes.success).toBe(true);
    const afterClwFighter = getComponent(clwRes.state, actorId, ComponentType.Fighter) as FighterComponent;
    expect(afterClwFighter.hp).toBe(15);
    expect(clwRes.state.messages.some((m) => m.text.includes('cannot be healed'))).toBe(true);

    // Direct call with spellSubschool: 'healing' returns deniedByRule
    const deniedDirect = applyDnD35eHealingToActor(state, actorId, 10, {
      sourceKind: 'spell',
      spellSubschool: 'healing'
    });
    expect(deniedDirect.hpRestored).toBe(0);
    expect(deniedDirect.deniedByRule).toBe('deny_healing_subschool');

    // Second Wind pool action heals CON modifier (min 1)
    const swRes = executeDnD35eResourcePoolAbility(state, actorId, 'second_wind');
    expect(swRes.success).toBe(true);
    expect((getComponent(swRes.state, actorId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(15);
    expect(
      (getComponent(swRes.state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['second_wind']
        ?.current
    ).toBe(0);

    // Same-day 8-hour rest heals HP naturally, but does NOT refresh calendar_day Second Wind
    const sameDayRest = applyEightHourRestToActor(swRes.state, actorId);
    expect((getComponent(sameDayRest.state, actorId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(
      15
    );
    expect(
      (getComponent(sameDayRest.state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'second_wind'
      ]?.current
    ).toBe(0);

    // Next-day rollover + 8-hour rest refreshes calendar_day Second Wind back to 1
    const nextDayState = {
      ...sameDayRest.state,
      globalTurn: sameDayRest.state.globalTurn + getTurnsPerDay(sameDayRest.state.campaign)
    };
    const nextDayRest = applyEightHourRestToActor(nextDayState, actorId);
    expect(
      (getComponent(nextDayRest.state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'second_wind'
      ]?.current
    ).toBe(1);

    // Dead actor (hp = -12) refuses non-resurrection healing
    const deadState = addComponent(state, actorId, { ...f, hp: -12, maxHp: 50 });
    const healDead = applyDnD35eHealingToActor(deadState, actorId, 20, { sourceKind: 'pool' });
    expect(healDead.hpRestored).toBe(0);
  });

  test('Gap 21: single-pass condition DAG applies Shaken exactly once (-2) on Attack, Saves, and Skills (zero double-counting)', () => {
    initRNG(22152);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Baseline', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    const baseActorState = created.state;
    const actorId = created.entityId;

    // Measure clean baseline Attack, Fort Save, and Skill Check with deterministic roll 10
    const cleanDag = evaluateDnD35eEntityDAG(baseActorState, actorId)!;
    const cleanAttack = resolveAttackRoll({
      attackBonus: cleanDag.dagResult.attackBonus,
      targetAC: 15,
      weaponDice: '1d8',
      strModifier: cleanDag.dagResult.effectiveAbilityModifiers.str,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      forcedAttackRoll: 10
    });
    const cleanSave = resolveActorSavingThrow({
      state: baseActorState,
      entityId: actorId,
      saveType: 'fort',
      saveModifier: cleanDag.dagResult.saves.fort,
      dc: 15,
      forcedNaturalRoll: 10
    });
    const cleanSkill = resolveSkillCheck({
      definition: sys.skills['concentration']!,
      rawRanks: 4,
      keyAbilityModifier: cleanDag.dagResult.effectiveAbilityModifiers.con,
      armorCheckPenalty: 0,
      modifiers: cleanDag.resolvedSkills['concentration']?.modifierBreakdown.activeModifiers ?? [],
      dc: 15,
      forcedNaturalRoll: 10
    });

    // Apply 'shaken' condition declaratively
    const shakenConditions = applyConditionWithEscalation([], 'shaken', sys.conditionEffects);
    expect(shakenConditions).toEqual(['shaken']);

    // Escalation check: second 'shaken' escalates cleanly to 'frightened', third to 'panicked'
    expect(applyConditionWithEscalation(shakenConditions, 'shaken', sys.conditionEffects)).toEqual(['frightened']);
    expect(applyConditionWithEscalation(['frightened'], 'shaken', sys.conditionEffects)).toEqual(['panicked']);

    const shakenState = setDnD35EntityData(baseActorState, actorId, {
      ...getDnD35EntityData(baseActorState, actorId),
      conditions: shakenConditions
    });
    const shakenDag = evaluateDnD35eEntityDAG(shakenState, actorId)!;

    const shakenAttack = resolveAttackRoll({
      attackBonus: shakenDag.dagResult.attackBonus,
      targetAC: 15,
      weaponDice: '1d8',
      strModifier: shakenDag.dagResult.effectiveAbilityModifiers.str,
      handedness: 'one_handed',
      flatDamageBonus: 0,
      critThreatMin: 20,
      critMultiplier: 2,
      forcedAttackRoll: 10
    });
    const shakenSave = resolveActorSavingThrow({
      state: shakenState,
      entityId: actorId,
      saveType: 'fort',
      saveModifier: shakenDag.dagResult.saves.fort,
      dc: 15,
      forcedNaturalRoll: 10
    });
    const shakenSkill = resolveSkillCheck({
      definition: sys.skills['concentration']!,
      rawRanks: 4,
      keyAbilityModifier: shakenDag.dagResult.effectiveAbilityModifiers.con,
      armorCheckPenalty: 0,
      modifiers: shakenDag.resolvedSkills['concentration']?.modifierBreakdown.activeModifiers ?? [],
      dc: 15,
      forcedNaturalRoll: 10
    });

    // EXACTLY -2 on every channel (zero double-counting!)
    expect(cleanAttack.totalAttackRoll - shakenAttack.totalAttackRoll).toBe(2);
    expect(cleanSave.total - shakenSave.total).toBe(2);
    expect(cleanSkill.totalRoll - shakenSkill.totalRoll).toBe(2);
    expect(
      (cleanDag.resolvedSkills['concentration']?.totalBonus ?? 0) -
        (shakenDag.resolvedSkills['concentration']?.totalBonus ?? 0)
    ).toBe(2);
  });

  test('Gaps 22 & 23: dual-wield weapon-specific modifier isolation, item ruleOverrides/energyResistanceCap/energyAbsorption & live Protection from Energy', () => {
    initRNG(22153);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseSys = getDnD35SystemContent(campaign)!;
    const customCampaign = {
      ...campaign,
      items: {
        ...campaign.items,
        test_main_blade: {
          ...campaign.items['longsword']!,
          id: 'test_main_blade',
          name: 'Sunblade Test'
        },
        test_offhand_dagger: {
          ...campaign.items['dagger']!,
          id: 'test_offhand_dagger',
          name: 'Shadow Dagger Test'
        },
        test_ring_ward: {
          id: 'test_ring_ward',
          name: 'Amulet of Fire Absorption Test',
          glyph: '"',
          fg: '#ff9900',
          bg: 'transparent',
          category: 'armor' as const,
          weight: 1,
          baseValue: 4000,
          equippable: {
            slot: 'neck' as const,
            attackBonus: 0,
            defenseBonus: 0,
            maxHpBonus: 0,
            carryBonus: 0
          }
        }
      },
      systemContent: {
        ...(campaign.systemContent ?? {}),
        items: {
          ...baseSys.items,
          test_main_blade: {
            ...baseSys.items['longsword']!,
            id: 'test_main_blade',
            name: 'Sunblade Test',
            effectBundle: {
              bundleId: 'item_test_main_blade',
              name: 'Sunblade Test',
              category: 'item' as const,
              usageMode: 'passive' as const,
              modifiers: [{ id: 'main_blade_atk', target: 'strike_attack', value: 2, type: 'enhancement' }],
              ruleOverrides: [],
              grantedTags: [],
              grantedFeats: [],
              virtualFeatGrants: [],
              classSkillsAdded: [],
              immunities: [],
              vulnerabilities: [],
              energyResistances: {},
              energyAbsorption: {},
              activatedAbilities: []
            }
          },
          test_offhand_dagger: {
            ...baseSys.items['dagger']!,
            id: 'test_offhand_dagger',
            name: 'Shadow Dagger Test',
            effectBundle: {
              bundleId: 'item_test_offhand_dagger',
              name: 'Shadow Dagger Test',
              category: 'item' as const,
              usageMode: 'passive' as const,
              modifiers: [{ id: 'off_dagger_atk', target: 'strike_attack', value: 1, type: 'insight' }],
              ruleOverrides: [],
              grantedTags: [],
              grantedFeats: [],
              virtualFeatGrants: [],
              classSkillsAdded: [],
              immunities: [],
              vulnerabilities: [],
              energyResistances: {},
              energyAbsorption: {},
              activatedAbilities: []
            }
          },
          test_ring_ward: {
            ...baseSys.items['amulet_of_health_plus2']!,
            id: 'test_ring_ward',
            name: 'Amulet of Fire Absorption Test',
            effectBundle: {
              bundleId: 'item_test_ring_ward',
              name: 'Amulet of Fire Absorption Test',
              category: 'item' as const,
              usageMode: 'passive' as const,
              modifiers: [],
              ruleOverrides: [{ id: 'ring_ward_evasion', ruleKey: 'evasion', value: true }],
              grantedTags: [],
              grantedFeats: [],
              virtualFeatGrants: [],
              classSkillsAdded: [],
              immunities: [],
              vulnerabilities: [],
              energyResistances: { cold: 10 },
              energyAbsorption: { fire: 15 },
              activatedAbilities: []
            }
          }
        }
      }
    };
    const baseState = buildGameState(customCampaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Armory', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 5);
    const actorId = created.entityId;

    // 1. Dual-wield weapon-specific modifier isolation (main-hand sword vs off-hand dagger)
    const [s1, swordId] = spawnItem(state, 'test_main_blade');
    const [s2, daggerId] = spawnItem(s1, 'test_offhand_dagger');
    const [s3, ringId] = spawnItem(s2, 'test_ring_ward');
    const inv = getComponent(s3, actorId, ComponentType.Inventory) as InventoryComponent;
    const baseIdx = inv.items.length;
    state = addComponent(s3, actorId, { ...inv, items: [...inv.items, swordId, daggerId, ringId] });
    state = processEquipItemIntent(state, actorId, baseIdx).state;
    state = processEquipItemIntent(state, actorId, baseIdx + 1).state;
    state = processEquipItemIntent(state, actorId, baseIdx + 2).state;

    const contrib = collectEquippedItemDAGContributions(state, actorId, [], ['type:humanoid'], 5);
    const mainStrikeMod = contrib.modifiers.find((m) => m.targetStat === 'strike_attack' && m.value === 2);
    const offStrikeMod = contrib.modifiers.find((m) => m.targetStat === 'strike_attack' && m.value === 1);
    expect(mainStrikeMod?.condition?.effectTagsAny).toContain('weapon:test_main_blade');
    expect(mainStrikeMod?.condition?.effectTagsAny).not.toContain('weapon:test_offhand_dagger');
    expect(offStrikeMod?.condition?.effectTagsAny).toContain('weapon:test_offhand_dagger');
    expect(offStrikeMod?.condition?.effectTagsAny).not.toContain('weapon:test_main_blade');

    // 2. Item ruleOverrides, energyResistances & equippedItemEnergyAbsorption surface into live DAG
    const dag = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dag.ruleOverrides.some((ro) => ro.ruleKey === 'evasion' && ro.value === true)).toBe(true);
    expect(dag.dndData.energyResistance['cold']).toBeGreaterThanOrEqual(10);
    expect(dag.equippedItemEnergyAbsorption?.['fire']).toBe(15);

    // 3. Equipped item fire absorption (15) depletes across live hits and refreshes after 8h rest
    const applyLiveElementalDamage = (
      curState: typeof state,
      amount: number,
      element: string
    ): { readonly state: typeof state; readonly hpLost: number } => {
      const hpBefore = (getComponent(curState, actorId, ComponentType.Fighter) as FighterComponent).hp;
      const queued = addComponent(curState, actorId, {
        type: ComponentType.Damage,
        instances: [{ amount, sourceEntityId: actorId, tags: [element] }]
      });
      const processed = processDnD35eDamage(queued);
      const hpAfter = (getComponent(processed, actorId, ComponentType.Fighter) as FighterComponent).hp;
      return { state: processed, hpLost: hpBefore - hpAfter };
    };

    const fStart = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, actorId, { ...fStart, hp: 40, maxHp: 40 });
    const hit1 = applyLiveElementalDamage(state, 10, 'fire');
    expect(hit1.hpLost).toBe(0);
    state = hit1.state;
    const hit2 = applyLiveElementalDamage(state, 10, 'fire');
    expect(hit2.hpLost).toBe(5);
    state = hit2.state;

    // 8-hour rest refreshes the item's daily energy absorption pool
    const rested = applyEightHourRestToActor(state, actorId).state;
    const fAfterRest = getComponent(rested, actorId, ComponentType.Fighter) as FighterComponent;
    const restedReady = addComponent(rested, actorId, { ...fAfterRest, hp: 40, maxHp: 40 });
    const hit3 = applyLiveElementalDamage(restedReady, 12, 'fire');
    expect(hit3.hpLost).toBe(0);

    // 4. Live Protection from Energy (CL 5 -> 60 acid absorption) seeds status & depletes across hits
    const spellState = hydratePreparedSpellSlot(restedReady, actorId, 'cleric', 'protection_from_energy', 3);
    const castPfe = executeDnD35eSpellCast(spellState, actorId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'protection_from_energy',
      subTarget: { kind: 'energy_type', energyType: 'acid' }
    });
    expect(castPfe.success).toBe(true);
    const pfeStatus = (
      getComponent(castPfe.state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined
    )?.activeEffects.find((e) => e.effectId === 'spell:protection_from_energy');
    expect(pfeStatus?.energyAbsorptionRemaining?.['acid']).toBe(60);

    const acidHit1 = applyLiveElementalDamage(castPfe.state, 40, 'acid');
    expect(acidHit1.hpLost).toBe(0);
    const acidHit2 = applyLiveElementalDamage(acidHit1.state, 30, 'acid');
    expect(acidHit2.hpLost).toBe(10);
  });
});
