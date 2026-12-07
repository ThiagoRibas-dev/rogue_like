import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import {
  DND35E_RULE_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import { grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import {
  applyBleedWound,
  processNaturalHealingAndBleedTick,
  resolveActorVitalityProfile
} from '../../src/systems/healing.system.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ResourcePoolComponent,
  type WoundComponent
} from '../../src/types/components.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function setupVitalityCampaign() {
  const campaign = loadCampaignFromDisk('dnd35e-crypt', { deepClone: true });
  campaign.manifest = { ...campaign.manifest, id: 'm219-natural-healing-bleed' };
  campaign.rules = {
    ...campaign.rules,
    vitality: {
      naturalHealingPerRound: 2,
      restHealingBonus: 1,
      bleedCheckIntervalTurns: 2
    }
  };
  campaign.items = {
    ...campaign.items,
    periapt_of_wound_closure_test: {
      id: 'periapt_of_wound_closure_test',
      name: 'Periapt of Wound Closure',
      description: 'Doubles the wearer natural healing rate and negates ongoing bleeding wounds.',
      glyph: '"',
      fg: '#ff6677',
      bg: '#000000',
      category: 'tool',
      weight: 0.5,
      baseValue: 15000,
      tags: ['amulet', 'magical'],
      equippable: {
        slot: 'neck',
        attackBonus: 0,
        defenseBonus: 0,
        maxHpBonus: 0,
        carryBonus: 0
      },
      vitalityModifiers: {
        naturalHealingMultiplier: 2,
        negateBleed: true
      }
    }
  };
  return campaign;
}

describe('Milestone 219 Track C3: Natural Healing Rate & Bleed Wounds', () => {
  test('natural healing rate resolves per round, bleed applies at authored interval, and Periapt of Wound Closure doubles healing and negates bleed', () => {
    const campaign = setupVitalityCampaign();
    const arena = buildOpenArenaState(campaign, { playerHp: 40 });
    let state = arena.state;
    const playerId = arena.playerId;

    // Injure player to 20/40 HP
    const pFighter = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, playerId, {
      ...pFighter,
      hp: 20,
      maxHp: 40
    });

    // 1. Baseline natural healing resolves at 2 HP/round (outside rest) via live runActorTurnStart
    state = runActorTurnStart(state, playerId);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(22);

    const poolProj1 = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    expect(poolProj1?.healingRate?.ratePerRound).toBe(2);
    expect(poolProj1?.healingRate?.multiplier).toBe(1);
    expect(poolProj1?.healingRate?.negatesBleed).toBe(false);

    // 2. Attach an ongoing bleed wound (5 bleed damage every 2 turns for 4 rounds)
    state = applyBleedWound(state, playerId, {
      woundId: 'test_arterial_slash',
      bleedSeverity: 5,
      remainingRounds: 4,
      sourcePath: 'trap:scythe_blade'
    });

    // Turn 1 of interval (bleedCheckIntervalTurns = 2): heals +2 (24 HP), accumulator = 1 -> no bleed damage yet
    state = processNaturalHealingAndBleedTick(state, playerId, 1);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(24);
    expect((getComponent(state, playerId, ComponentType.Wound) as WoundComponent).bleedTurnAccumulator).toBe(1);

    // Turn 2 of interval: heals +2 (26 HP), accumulator hits 2 -> triggers 5 bleed damage -> 21 HP
    state = processNaturalHealingAndBleedTick(state, playerId, 1);
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(21);
    expect((getComponent(state, playerId, ComponentType.Wound) as WoundComponent).wounds[0]?.remainingRounds).toBe(2);

    // 3. Grant & equip Periapt of Wound Closure via real inventory + equip pipeline
    const granted = grantItemToActorInventory(state, playerId, 'periapt_of_wound_closure_test');
    state = granted.state;
    const periaptId = granted.grantedItemEntityIds[0]!;
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    const equipRes = processEquipItemIntent(state, playerId, inv.items.indexOf(periaptId));
    expect(equipRes.success).toBe(true);
    state = equipRes.state;

    // Vitality profile & serializable ResourcePool projection reflect 2x healing (4/round) and negateBleed=true
    const profileWithPeriapt = resolveActorVitalityProfile(state, playerId);
    expect(profileWithPeriapt.healingRateMultiplier).toBe(2);
    expect(profileWithPeriapt.effectiveHealingPerRound).toBe(4);
    expect(profileWithPeriapt.negateBleed).toBe(true);

    // Advance 2 turns via live bulk time pipeline -> +8 HP (4 HP/round * 2) and 0 bleed damage!
    const afterBulk = advanceWorldTimeBulk(state, 2, playerId);
    state = afterBulk.state;
    expect((getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp).toBe(29);
    const poolProj2 = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    expect(poolProj2?.healingRate?.ratePerRound).toBe(4);
    expect(poolProj2?.healingRate?.negatesBleed).toBe(true);
    // Remaining 2 bleed rounds closed peacefully with 0 bleed damage
    expect(getComponent(state, playerId, ComponentType.Wound)).toBeUndefined();
  });

  test('supports D&D 3.5e RuleOverride negate_bleed and StatModifier natural_healing_multiplier via DAG', () => {
    const campaign = setupVitalityCampaign();
    campaign.items = {
      ...campaign.items,
      dag_periapt_test: {
        id: 'dag_periapt_test',
        name: 'Amulet of Suture',
        description: 'Grants negate_bleed RuleOverride and 2x natural_healing_multiplier.',
        glyph: '"',
        fg: '#ff99aa',
        bg: '#000000',
        category: 'tool',
        weight: 0.5,
        baseValue: 15000,
        tags: ['amulet'],
        equippable: {
          slot: 'neck',
          attackBonus: 0,
          defenseBonus: 0,
          maxHpBonus: 0,
          carryBonus: 0
        },
        effectBundle: {
          bundleId: 'dag_periapt_test_bundle',
          category: 'su',
          grantedTags: [],
          grantedFeats: [],
          virtualFeatGrants: [],
          classSkillsAdded: [],
          immunities: [],
          vulnerabilities: [],
          activatedAbilities: [],
          modifiers: [
            {
              id: 'periapt_heal_mult',
              target: 'natural_healing_multiplier',
              value: 2,
              type: 'untyped'
            }
          ],
          ruleOverrides: [
            {
              id: 'periapt_negate_bleed',
              ruleKey: DND35E_RULE_KEY.NegateBleed,
              value: true,
              priority: 10
            }
          ]
        }
      }
    };

    const arena = buildOpenArenaState(campaign, { playerHp: 30 });
    let state = arena.state;
    const playerId = arena.playerId;

    const granted = grantItemToActorInventory(state, playerId, 'dag_periapt_test');
    state = granted.state;
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    const equipRes = processEquipItemIntent(state, playerId, inv.items.indexOf(granted.grantedItemEntityIds[0]!));
    expect(equipRes.success).toBe(true);
    state = equipRes.state;

    const profile = resolveActorVitalityProfile(state, playerId);
    expect(profile.healingRateMultiplier).toBe(2);
    expect(profile.effectiveHealingPerRound).toBe(4);
    expect(profile.negateBleed).toBe(true);
  });
});
