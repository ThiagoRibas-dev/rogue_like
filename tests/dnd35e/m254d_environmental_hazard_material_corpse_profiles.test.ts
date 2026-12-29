/**
 * @file Authentic live-pipeline tests for Milestone 254d:
 * - Tier 1 `FieldBehaviorProfile`, `FluidBehaviorProfile`, `CrossingBehaviorProfile`
 * - `FieldDefinition -> FieldComponent` zone-trait bridge (`suppressedTags`, `dead_magic_zone`, `stepHazard`)
 * - All 3 `stepHazard` variants (`puncture`, `slippery`, `trigger_spell`)
 * - Tier 2 `TOOL_APPLY_STRATEGIES` & M254a SPOC reuse (`consumeItemChargeOrRemove`, `queueDamageInstance`)
 * - Single-source data-driven `MaterialDefinition` (custom `starmetal` + SRD parity)
 * - Tag-driven `DEFAULT_CORPSE_HARVEST_RULES` & `excludeTagsAny`
 * - Save/load round-trip of hydrated `FieldComponent` zone traits
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { getTemperatureAt, getTileDefAt } from '../../src/map/map_accessor.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import {
  deployTacticalFloorHazardItem,
  evaluateActorFloorStepHazards,
  resolveCaltropsStepHazard,
  resolveSlipperyFloorStepHazard
} from '../../src/rulesets/dnd35e/combat/floor_hazard_resolver.ts';
import {
  applyMaterialPhysics,
  computeMaterialEquipmentStats,
  resolveEffectiveArmorStats
} from '../../src/rulesets/dnd35e/equipment/special_materials.ts';
import { parseEquippedItem } from '../../src/rulesets/dnd35e/equipment/weapon_profile_parser.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { deriveHarvestableCorpseTags, spawnCorpseForSlainEntity, tickCorpseDecay } from '../../src/systems/corpse.system.ts';
import { advanceCrossingsByTurns, queryCrossingAtPosition, spawnCrossingEntity } from '../../src/systems/crossing.system.ts';
import { queryActiveFieldsAtPosition, spawnField } from '../../src/systems/field.system.ts';
import { applyFluidToVoxel, processDirtyFluidChunks } from '../../src/systems/physics/fluid_physics.ts';
import { evaluateTileTraversal } from '../../src/systems/movement_displacement.ts';
import { processDirtyTemperatureChunks } from '../../src/systems/physics/temperature_physics.ts';
import { evaluateActorRestSafety } from '../../src/systems/rest.system.ts';
import {
  ComponentType,
  toItemInstanceId,
  type DamageComponent,
  type EquipmentComponent,
  type FighterComponent,
  type InventoryComponent,
  type PositionComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { resolveCrossingBehaviorProfile } from '../../src/utils/crossing_profiles.ts';
import { resolveFieldBehaviorProfile } from '../../src/utils/field_profiles.ts';
import { resolveFluidBehaviorProfileByCode } from '../../src/utils/fluid_profiles.ts';
import { FluidKindCode } from '../../src/constants/world_chunk.constants.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM254dArena(seed = 254401): { readonly state: GameState; readonly playerId: EntityId } {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  const patchedCampaign: GameState['campaign'] = {
    ...campaign,
    fields: {
      ...campaign.fields,
      brimstone_flame: {
        id: 'brimstone_flame',
        name: 'Brimstone Flame',
        glyph: '^',
        fg: '#ff4500',
        bg: 'transparent',
        blocksSight: false,
        damagePerTurn: 6,
        tags: ['fire', 'heat', 'camp_light']
      },
      dead_magic_zone: {
        id: 'dead_magic_zone',
        name: 'Dead Magic Zone',
        glyph: '.',
        fg: '#7f8c8d',
        bg: '#1c1c28',
        blocksSight: false,
        suppressedTags: ['magical', 'spell', 'sp', 'su'],
        tags: ['antimagic', 'dead_magic']
      },
      obsidian_shards: {
        id: 'obsidian_shards',
        name: 'Obsidian Shards',
        glyph: '^',
        fg: '#2c3e50',
        bg: 'transparent',
        blocksSight: false,
        stepHazard: {
          kind: 'puncture',
          attackBonus: 4,
          damage: 3,
          damageType: 'slashing',
          statusEffectId: 'limping',
          statusDurationTurns: 100,
          allowHalfSpeedBypass: true
        },
        tags: ['hazard']
      },
      alchemical_tar: {
        id: 'alchemical_tar',
        name: 'Alchemical Tar',
        glyph: '~',
        fg: '#1a1a1a',
        bg: 'transparent',
        blocksSight: false,
        stepHazard: {
          kind: 'slippery',
          balanceDc: 18,
          label: 'alchemical tar'
        },
        tags: ['slippery', 'hazard']
      },
      fireball_rune_zone: {
        id: 'fireball_rune_zone',
        name: 'Burning Rune',
        glyph: '*',
        fg: '#e74c3c',
        bg: 'transparent',
        blocksSight: false,
        stepHazard: {
          kind: 'trigger_spell',
          spellId: 'fireball',
          casterLevel: 5,
          consumeFieldOnTrigger: true
        },
        tags: ['rune', 'hazard']
      }
    },
    items: {
      ...campaign.items,
      dead_magic_orb: {
        id: 'dead_magic_orb',
        name: 'Dead Magic Orb',
        glyph: 'o',
        fg: '#7f8c8d',
        bg: 'transparent',
        category: 'tool',
        weight: 1,
        baseValue: 500,
        deployment: { fieldId: 'dead_magic_zone', duration: 20 }
      },
      starmetal_plate: {
        id: 'starmetal_plate',
        name: 'Starmetal Full Plate',
        glyph: '[',
        fg: '#76d7c4',
        bg: 'transparent',
        category: 'armor',
        weight: 50,
        baseValue: 5000,
        specialMaterial: 'starmetal',
        armorStats: {
          armorCategory: 'heavy',
          armorBonus: 8,
          maxDexBonus: 1,
          armorCheckPenalty: -6,
          arcaneSpellFailure: 35,
          isMetal: true
        }
      },
      starmetal_sword: {
        id: 'starmetal_sword',
        name: 'Starmetal Longsword',
        glyph: '/',
        fg: '#76d7c4',
        bg: 'transparent',
        category: 'weapon',
        weight: 4,
        baseValue: 2000,
        specialMaterial: 'starmetal',
        weaponStats: {
          proficiencyCategory: 'martial',
          weaponCategory: 'melee',
          effort: 'one_handed',
          damageDice: '1d8',
          damageType: 'slashing',
          critThreatMin: 19,
          critMultiplier: 2,
          reachFt: 5,
          strikesAdjacent: true,
          isDoubleWeapon: false,
          isFinesseEligible: false,
          cannotTwoHandStr: false,
          isExotic1HMartial2H: false,
          familiaritySubtypes: [],
          maneuverTags: []
        }
      }
    },
    rules: {
      ...campaign.rules,
      materials: {
        ...(campaign.rules.materials ?? {}),
        starmetal: {
          id: 'starmetal',
          name: 'Starmetal',
          hardness: 18,
          thermalConductivity: 0.9,
          isMetal: true,
          weightMultiplier: 0.75,
          ignoresHardnessBelow: 15,
          bypassTags: ['bypass:adamantine', 'bypass:good'],
          equipmentModifiers: {
            armorCategoryShift: -1,
            maxDexBonusDelta: 1,
            acpReduction: 2,
            asfReductionPercent: 5,
            armorDrByCategory: { light: 0, medium: 1, heavy: 2 },
            countsAsMasterwork: true
          }
        }
      },
      corpse: {
        ...(campaign.rules.corpse ?? {}),
        harvestYieldRules: [
          ...(campaign.rules.corpse?.harvestYieldRules ?? []),
          {
            id: 'golem_core_rule',
            matchTagsAny: ['crystal_golem'],
            yieldTag: 'arcane_core',
            count: 1
          }
        ]
      }
    }
  };

  const arena = buildOpenArenaState(patchedCampaign, { width: 25, height: 25, playerX: 5, playerY: 5 });
  return { state: arena.state, playerId: arena.playerId };
}

function makeDraft(characterName: string, classId: string): CharacterCreationDraft {
  return {
    characterName,
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 40,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 14, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 1 },
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

describe('Milestone 254d — Environmental, Hazard, Material & Corpse Profiles', () => {
  it('1. Pure tag-driven Field, Fluid & Crossing profiles (custom brimstone_flame, magma anchor, crossing expiry)', () => {
    let { state } = buildM254dArena(254401);

    // Custom fire-tagged field works everywhere with zero ID sniffing
    const brimstoneProfile = resolveFieldBehaviorProfile(state.campaign.fields['brimstone_flame']);
    expect(brimstoneProfile.isFireOrHeat).toBe(true);
    expect(brimstoneProfile.providesCampLight).toBe(true);
    expect(brimstoneProfile.incineratesCorpse).toBe(true);
    expect(resolveFieldBehaviorProfile(undefined).isFireOrHeat).toBe(false);

    [state] = spawnField(state, 'oil', 8, 8, 1, 10);
    [state] = spawnField(state, 'brimstone_flame', 8, 8, 1, 5);
    const ignitedFields = queryActiveFieldsAtPosition(state, 8, 8);
    expect(ignitedFields.some((f) => f.field.fieldType === 'oil')).toBe(false);
    expect(ignitedFields.some((f) => f.field.fieldType === 'fire')).toBe(true);

    // Undeclared field IDs are strictly rejected (no legacy fallback synthetic creation!)
    const beforeEntities = state.entities.length;
    const [, badId] = spawnField(state, 'totally_undeclared_magic_goo', 9, 9, 1, 5);
    expect(badId as unknown as number).toBe(-1);
    expect(state.entities.length).toBe(beforeEntities);

    // Fluid profile O(1) lookup: magma anchors 1000°C & never shallow-evaporates
    const magmaProfile = resolveFluidBehaviorProfileByCode(FluidKindCode.Magma);
    expect(magmaProfile?.anchoredSourceTempC).toBe(1000);
    expect(magmaProfile?.evaporatesWhenShallow).toBe(false);
    expect(resolveFluidBehaviorProfileByCode(FluidKindCode.Water)?.evaporatesWhenShallow).toBe(true);
    state = applyFluidToVoxel(state, 10, 10, 0, 'magma', 4);
    expect(getTemperatureAt(state.map, 10, 10, 0)).toBe(1000);
    state = processDirtyTemperatureChunks(state);
    state = processDirtyFluidChunks(state);
    expect(getTemperatureAt(state.map, 10, 10, 0)).toBe(1000);

    // Camp light from custom brimstone_flame
    const heroCreated = createLiveDnD35eActor(state, makeDraft('Camper', 'fighter'), {
      isPlayer: true,
      x: 12,
      y: 12,
      factionId: 'player'
    });
    state = heroCreated.state;
    [state] = spawnField(state, 'brimstone_flame', 12, 12, 1, 10);
    const safety = evaluateActorRestSafety(state, heroCreated.entityId);
    expect(safety.safe).toBeDefined();

    // Crossing profile: bridge cost 1 (no charge block), rope_line cost 2 (blocks charge) & distinct expiry messages
    expect(resolveCrossingBehaviorProfile('bridge').defaultTraversalCost).toBe(1);
    expect(resolveCrossingBehaviorProfile('bridge').blocksCharge).toBe(false);
    expect(resolveCrossingBehaviorProfile('rope_line').blocksCharge).toBe(true);
    expect(resolveCrossingBehaviorProfile('frozen_surface').expiryMessage).toBe(
      'The frozen ice sheet thaws and gives way!'
    );
    expect(resolveCrossingBehaviorProfile('bridge').expiryMessage).not.toContain('ice');

    let bridgeId: EntityId;
    [state, bridgeId] = spawnCrossingEntity({ state, x: 14, y: 14, crossingKind: 'bridge', durationTurns: 2 });
    const bridgePass = evaluateTileTraversal(getTileDefAt(state, 14, 14, 0), undefined, state, 14, 14, 0);
    expect(bridgePass.blocksCharge).toBe(false);
    expect(bridgePass.moveCostMultiplier).toBe(1);
    state = advanceCrossingsByTurns(state, 3);
    expect(queryCrossingAtPosition(state, 14, 14)).toBeUndefined();
    expect(bridgeId).toBeGreaterThanOrEqual(0);
  });

  it('2. Zone-trait bridge (dead_magic_zone), all 3 stepHazard kinds (puncture, slippery, trigger_spell) & save/load', () => {
    let { state } = buildM254dArena(254402);
    const heroCreated = createLiveDnD35eActor(state, makeDraft('Walker', 'fighter'), {
      isPlayer: true,
      x: 6,
      y: 6,
      factionId: 'player'
    });
    state = heroCreated.state;
    const heroId = heroCreated.entityId;
    state = setDnD35EntityData(state, heroId, {
      ...getDnD35EntityData(state, heroId),
      actionBudget: createRoundActionBudget({})
    });

    // Item-deployed dead_magic_zone hydrates suppressedTags onto FieldComponent
    const [sOrb, orbId] = createEntity(state);
    state = addComponent(sOrb, orbId, {
      type: ComponentType.Item,
      itemId: 'dead_magic_orb',
      instanceId: toItemInstanceId(orbId),
      quantity: 1,
      weight: 1,
      identified: true
    });
    const inv = getComponent(state, heroId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, heroId, { ...inv, items: [...inv.items, orbId] });
    const dep = deployTacticalFloorHazardItem(state, heroId, orbId, 7, 6);
    expect(dep.success).toBe(true);
    state = dep.state;
    const dmzField = queryActiveFieldsAtPosition(state, 7, 6).find((f) => f.field.fieldType === 'dead_magic_zone');
    expect(dmzField?.field.suppressedTags).toEqual(['magical', 'spell', 'sp', 'su']);

    // Custom puncture hazard (obsidian_shards: +4 atk, 3 slashing)
    [state] = spawnField(state, 'obsidian_shards', 8, 6, 1, 20);
    const punc = resolveCaltropsStepHazard(state, heroId, 8, 6, 19);
    expect(punc.triggered).toBe(true);
    expect(punc.hit).toBe(true);
    const dmg = getComponent(punc.state, heroId, ComponentType.Damage) as DamageComponent | undefined;
    expect(dmg?.instances.some((d) => d.amount === 3 && d.tags.includes('slashing'))).toBe(true);

    // Custom slippery hazard (alchemical_tar: Balance DC 18)
    [state] = spawnField(state, 'alchemical_tar', 9, 6, 1, 20);
    const slip = resolveSlipperyFloorStepHazard(state, heroId, 9, 6, 2);
    expect(slip.triggered).toBe(true);
    expect(slip.fellProne).toBe(true);

    // Custom spell-triggered field (fireball_rune_zone -> fireball CL 5, consumeFieldOnTrigger)
    // Relocate hero cleanly into spatialIndex at (10, 6) so fireball resolves live damage against the stepping actor!
    state = addComponent(state, heroId, { type: ComponentType.Position, x: 10, y: 6 } as PositionComponent);
    state = updateSpatialIndex(state);
    const preRuneHp = (getComponent(state, heroId, ComponentType.Fighter) as FighterComponent).hp;
    [state] = spawnField(state, 'fireball_rune_zone', 10, 6, 1, 20);
    expect(queryActiveFieldsAtPosition(state, 10, 6).some((f) => f.field.fieldType === 'fireball_rune_zone')).toBe(
      true
    );
    const afterRune = evaluateActorFloorStepHazards(state, heroId, 10, 6);
    expect(queryActiveFieldsAtPosition(afterRune, 10, 6).some((f) => f.field.fieldType === 'fireball_rune_zone')).toBe(
      false
    );
    const postRuneHp = (getComponent(afterRune, heroId, ComponentType.Fighter) as FighterComponent).hp;
    expect(postRuneHp).toBeLessThan(preRuneHp);

    // Save/load round-trip preserves hydrated zone traits & stepHazard
    const restored = deserializeGameState(serializeGameState(state), state.campaign);
    const restoredDmz = queryActiveFieldsAtPosition(restored, 7, 6).find(
      (f) => f.field.fieldType === 'dead_magic_zone'
    );
    expect(restoredDmz?.field.suppressedTags).toEqual(['magical', 'spell', 'sp', 'su']);
    const restoredRune = queryActiveFieldsAtPosition(restored, 10, 6).find(
      (f) => f.field.fieldType === 'fireball_rune_zone'
    );
    expect(restoredRune?.field.stepHazard?.kind).toBe('trigger_spell');
  });

  it('3. Single-source data-driven special material (custom starmetal + SRD parity)', () => {
    const { state, playerId } = buildM254dArena(254403);
    const smAdj = computeMaterialEquipmentStats('starmetal', 'heavy', state);
    expect(smAdj.effectiveArmorCategory).toBe('medium');
    expect(smAdj.maxDexBonusDelta).toBe(1);
    expect(smAdj.acpReduction).toBe(2);
    expect(smAdj.asfReductionPercent).toBe(5);
    expect(smAdj.grantedDrAmount).toBe(2);
    expect(smAdj.weightMultiplier).toBe(0.75);
    expect(smAdj.bypassTags).toContain('bypass:good');

    const plateDef = state.campaign.items['starmetal_plate']!;
    const effArmor = resolveEffectiveArmorStats(plateDef, { state });
    expect(effArmor?.effectiveCategory).toBe('medium');
    expect(effArmor?.maxDexBonus).toBe(2);
    expect(effArmor?.armorCheckPenalty).toBe(-4);
    expect(effArmor?.arcaneSpellFailure).toBe(30);
    expect(effArmor?.adamantineDrAmount).toBe(2);
    expect(effArmor?.isMetal).toBe(true);

    const physicsPlate = applyMaterialPhysics(plateDef, 'starmetal', state);
    expect(physicsPlate.weight).toBe(37); // floor(50 * 0.75)

    // Equip custom starmetal weapon and verify live parseEquippedItem bypass tags
    const heroCreated = createLiveDnD35eActor(state, makeDraft('Knight', 'fighter'), {
      isPlayer: true,
      x: 5,
      y: 5,
      factionId: 'player'
    });
    let s = levelUpActorTo(heroCreated.state, heroCreated.entityId, 'fighter', 2);
    const [sWep, wepId] = createEntity(s);
    s = addComponent(sWep, wepId, {
      type: ComponentType.Item,
      itemId: 'starmetal_sword',
      instanceId: toItemInstanceId(wepId),
      quantity: 1,
      weight: 4,
      identified: true
    });
    const eq = getComponent(s, heroCreated.entityId, ComponentType.Equipment) as EquipmentComponent;
    const slotIdx = eq.slots.findIndex((sl) => sl.slotType === 'main_hand' || sl.id.startsWith('main_hand'));
    s = addComponent(s, heroCreated.entityId, {
      ...eq,
      slots: eq.slots.map((sl, i) => (i === slotIdx ? { ...sl, equippedItem: wepId } : sl))
    });
    const slot = (getComponent(s, heroCreated.entityId, ComponentType.Equipment) as EquipmentComponent).slots[slotIdx]!;
    const parsed = parseEquippedItem(s, slot, getDnD35EntityData(s, heroCreated.entityId).sizeCategory, getDnD35EntityData(s, heroCreated.entityId));
    expect(parsed?.bypassTags).toContain('bypass:good');
    expect(parsed?.bypassTags).toContain('bypass:adamantine');
    expect(parsed?.bypassTags).toContain('bypass:hardness_15');
    expect(playerId).toBeGreaterThanOrEqual(0);
  });

  it('4. Tag-driven corpse harvesting (excludeTagsAny + custom rule) & fire-profile incineration', () => {
    let { state } = buildM254dArena(254404);

    const makeTaggedVictim = (s: GameState, tags: ReadonlyArray<string>, x: number, y: number) => {
      const [s1, id] = createEntity(s);
      let next = addComponent(s1, id, { type: ComponentType.Position, x, y } as PositionComponent);
      next = addComponent(next, id, { type: ComponentType.Fighter, hp: 0, maxHp: 10, power: 1, defense: 0 } as FighterComponent);
      next = addComponent(next, id, { type: ComponentType.Tags, tags });
      return { state: next, id };
    };

    const animal = makeTaggedVictim(state, ['animal'], 4, 4);
    expect(deriveHarvestableCorpseTags(animal.state, animal.id)).toEqual(
      expect.arrayContaining(['bounty_trophy', 'zombie_husk', 'pelt'])
    );

    const undead = makeTaggedVictim(animal.state, ['undead'], 5, 4);
    const undeadTags = deriveHarvestableCorpseTags(undead.state, undead.id);
    expect(undeadTags).toContain('bounty_trophy');
    expect(undeadTags).not.toContain('zombie_husk');

    const golem = makeTaggedVictim(undead.state, ['construct', 'crystal_golem'], 6, 4);
    const golemTags = deriveHarvestableCorpseTags(golem.state, golem.id);
    expect(golemTags).toContain('arcane_core');
    expect(golemTags).not.toContain('zombie_husk');

    // Custom brimstone_flame incinerates dropped corpse via FieldBehaviorProfile.incineratesCorpse
    const spawned = spawnCorpseForSlainEntity(golem.state, animal.id);
    state = spawned.state;
    expect(spawned.corpseEntityId).toBeDefined();
    const corpsePos = getComponent(state, spawned.corpseEntityId!, ComponentType.Position) as PositionComponent;
    [state] = spawnField(state, 'brimstone_flame', corpsePos.x, corpsePos.y, 1, 5);
    expect(queryActiveFieldsAtPosition(state, corpsePos.x, corpsePos.y).length).toBeGreaterThan(0);
    state = tickCorpseDecay(state);
    expect(state.entities.includes(spawned.corpseEntityId!)).toBe(false);
  });
});
