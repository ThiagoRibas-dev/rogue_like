/**
 * @file Authentic live-pipeline regression suite for Milestone 254b:
 * Polymorphic Pool Action & Capability Units, Rule #22 (`B5`/`B6`), Monk Scaling Pool,
 * Additive Psionics `effectUnits`, Generic Tiered Race Synthesizer & Tier 2 Hygiene.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  DND35E_PSIONICS_KEY,
  DND35E_SCALING_POOL_KEY,
  DND35E_SHADOW_MAGIC_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { classifyDnD35eItemRole } from '../../src/rulesets/dnd35e/equipment/item_role.ts';
import {
  resolveRaceDefaultStageTableId,
  synthesizeRaceFromProgressionTier
} from '../../src/rulesets/dnd35e/families/tiered_race_synthesizer.ts';
import { executeVestigeGrantedAbility } from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { executePsionicPower } from '../../src/rulesets/dnd35e/magic/psionics_resolver.ts';
import { castShadowMystery } from '../../src/rulesets/dnd35e/magic/shadow_magic.ts';
import { resolveClassSpellAcquisitionMode } from '../../src/rulesets/dnd35e/magic/spell_acquisition_mode.ts';
import { reciteTruenameUtterance } from '../../src/rulesets/dnd35e/magic/truename_magic.ts';
import { executeWishLikeEffect } from '../../src/rulesets/dnd35e/magic/wish_effect_resolver.ts';
import { isOriginSuppressedByAntimagic } from '../../src/rulesets/dnd35e/modifiers/capability_units.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import {
  type DnD35RaceDefinition,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FieldComponent,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDnD35eArena(seed = 25420): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & Pick<CharacterCreationDraft, 'characterName' | 'classId'>
): CharacterCreationDraft {
  return {
    raceId: 'human',
    alignment: 'N',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 12, dex: 12, con: 14, int: 12, wis: 12, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: ['dodge', 'toughness'],
    knownSpells: [],
    equipmentPackageId: 'adventurer',
    ...overrides
  };
}

function withUpdatedSysContent(
  state: GameState,
  mutate: (sys: DnD35SystemContent) => DnD35SystemContent
): GameState {
  const sys = getDnD35SystemContent(state.campaign)!;
  const nextSys = mutate(sys);
  return {
    ...state,
    campaign: {
      ...state.campaign,
      systemContent: nextSys as unknown as Record<string, unknown>
    }
  };
}

function placeAntimagicField(state: GameState, x: number, y: number, radiusFt = 10): { state: GameState; id: EntityId } {
  const [s1, fieldId] = createEntity(state);
  let next = addComponent(s1, fieldId, {
    type: ComponentType.Position,
    x,
    y
  } satisfies PositionComponent);
  next = addComponent(next, fieldId, {
    type: ComponentType.Field,
    fieldType: 'antimagic_field',
    intensity: 11,
    duration: 100,
    radiusFt,
    blocksLoS: false,
    blocksLoE: false,
    suppressedTags: ['magic']
  } satisfies FieldComponent);
  return { state: next, id: fieldId };
}

describe('Milestone 254b: Pool Actions, Capability Units, Rule #22 & Tier 2 Hygiene', () => {
  it('Monk populates stunning_fist_full_progression_level via JSON scalingPoolContribution, B5 spends 0 on failure, and passive reactions spend 0 charges', () => {
    let state = buildDnD35eArena(25421);
    const monk = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Brother Lin',
        classId: 'monk',
        alignment: 'LN',
        baseAbilityScores: { str: 14, dex: 14, con: 14, int: 10, wis: 16, cha: 10 },
        skillRanks: { tumble: 4, jump: 4 },
        selectedFeats: ['dodge', 'improved_initiative']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = levelUpActorTo(monk.state, monk.entityId, 'monk', 4, {
      featOverridesByHd: { 2: 'combat_reflexes' },
      skillPointTarget: 'tumble'
    });
    const monkDnd = getDnD35EntityData(state, monk.entityId);
    expect(monkDnd.scalingPools?.[DND35E_SCALING_POOL_KEY.StunningFistFullLevel]).toBe(4);

    // Cleric with Healing + Luck domains tests B5 Zone 1 & passive reaction direct-click safety
    const cleric = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Sister Mara',
        classId: 'cleric',
        alignment: 'LG',
        baseAbilityScores: { str: 12, dex: 10, con: 14, int: 10, wis: 16, cha: 14 },
        domains: ['healing', 'luck'],
        skillRanks: { concentration: 4 },
        selectedFeats: ['toughness', 'dodge']
      }),
      { isPlayer: false, x: 6, y: 6 }
    );
    state = updateSpatialIndex(cleric.state);
    const clericDnd = getDnD35EntityData(state, cleric.entityId);
    const noActionBudget = { ...createRoundActionBudget(30), standardRemaining: 0 };
    const noActionState = setDnD35EntityData(state, cleric.entityId, {
      ...clericDnd,
      actionBudget: noActionBudget
    });
    const beforePools = getComponent(noActionState, cleric.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const beforeTurnUses = beforePools.pools['turn_undead']?.current ?? 0;
    expect(beforeTurnUses).toBeGreaterThan(0);

    const noActionRes = executeDnD35eResourcePoolAbility(noActionState, cleric.entityId, 'turn_undead');
    expect(noActionRes.success).toBe(false);
    const afterNoActionPools = getComponent(noActionRes.state, cleric.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(afterNoActionPools.pools['turn_undead']?.current).toBe(beforeTurnUses);
    expect(getDnD35EntityData(noActionRes.state, cleric.entityId).actionBudget).toEqual(noActionBudget);

    const suppressedState = setDnD35EntityData(state, cleric.entityId, {
      ...clericDnd,
      actionBudget: createRoundActionBudget(30),
      suppressedBundleIds: ['turn_undead']
    });
    const suppressedRes = executeDnD35eResourcePoolAbility(suppressedState, cleric.entityId, 'turn_undead');
    expect(suppressedRes.success).toBe(false);
    const afterSuppPools = getComponent(suppressedRes.state, cleric.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(afterSuppPools.pools['turn_undead']?.current).toBe(beforeTurnUses);
    expect(getDnD35EntityData(suppressedRes.state, cleric.entityId).actionBudget?.standardRemaining).toBe(1);

    // Passive reaction (`roll_reroll` via Luck domain `domain_good_fortune`) direct click spends 0 charges & 0 actions
    const freshClericState = setDnD35EntityData(state, cleric.entityId, {
      ...clericDnd,
      actionBudget: createRoundActionBudget(30)
    });
    const luckBefore =
      (getComponent(freshClericState, cleric.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'domain_good_fortune'
      ]?.current ?? 0;
    expect(luckBefore).toBe(1);
    const passiveClick = executeDnD35eResourcePoolAbility(freshClericState, cleric.entityId, 'domain_good_fortune');
    expect(passiveClick.success).toBe(false);
    expect(
      (getComponent(passiveClick.state, cleric.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'domain_good_fortune'
      ]?.current
    ).toBe(luckBefore);
    expect(getDnD35EntityData(passiveClick.state, cleric.entityId).actionBudget?.standardRemaining).toBe(1);

    // Also verify save/load round-trip preserves Monk scalingPools
    const roundTripped = deserializeGameState(serializeGameState(state));
    expect(getDnD35EntityData(roundTripped, monk.entityId).scalingPools?.[DND35E_SCALING_POOL_KEY.StunningFistFullLevel]).toBe(
      4
    );
  });

  it('B6: Psionics enforces 0 PP / 0 Focus & Zone 1 No Target with 0 spend, and dispatches both target & summon additive effectUnits', () => {
    let state = buildDnD35eArena(25422);
    const psion = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Kaelen',
        classId: 'wizard',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 18, wis: 12, cha: 10 },
        skillRanks: { concentration: 4 }
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = levelUpActorTo(psion.state, psion.entityId, 'wizard', 7, {
      skillPointTarget: 'concentration'
    });
    const foe = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Target Dummy',
        classId: 'fighter',
        alignment: 'CE',
        baseAbilityScores: { str: 12, dex: 10, con: 12, int: 8, wis: 8, cha: 8 }
      }),
      { isPlayer: false, factionId: 'monsters', x: 7, y: 5 }
    );
    state = updateSpatialIndex(foe.state);

    // Grant psionic Power Points pool + known powers + Twin Power metapsionic feat
    const existingPools = (getComponent(state, psion.entityId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined) ?? {
      type: ComponentType.ResourcePool,
      pools: {}
    };
    state = addComponent(state, psion.entityId, {
      ...existingPools,
      pools: {
        ...existingPools.pools,
        [DND35E_PSIONICS_KEY.PowerPointsPoolId]: {
          poolId: DND35E_PSIONICS_KEY.PowerPointsPoolId,
          label: 'Power Points',
          current: 10,
          max: 10,
          refreshTrigger: 'long_rest',
          sourceId: 'psionics'
        },
        [DND35E_PSIONICS_KEY.PsionicFocusPoolId]: {
          poolId: DND35E_PSIONICS_KEY.PsionicFocusPoolId,
          label: 'Psionic Focus',
          current: 0,
          max: 1,
          refreshTrigger: 'manual',
          sourceId: 'psionics'
        }
      }
    });
    const psionDnd = getDnD35EntityData(state, psion.entityId);
    state = setDnD35EntityData(state, psion.entityId, {
      ...psionDnd,
      feats: Array.from(new Set([...psionDnd.feats, 'twin_power'])),
      knownPsionicPowersByClass: {
        wizard: ['mind_thrust', 'custom_effect_units_blast', 'custom_effect_units_summon']
      },
      actionBudget: createRoundActionBudget(30)
    });
    state = withUpdatedSysContent(state, (sys) => ({
      ...sys,
      psionicPowers: {
        ...sys.psionicPowers,
        custom_effect_units_blast: {
          ...sys.psionicPowers['mind_thrust']!,
          id: 'custom_effect_units_blast',
          name: 'Custom Effect Units Blast',
          baseDamageDiceCount: 0,
          saveType: 'none',
          saveEffect: 'none',
          allowsPowerResistance: false,
          effectUnits: [
            {
              type: 'damage',
              unitId: 'custom_blast_dmg',
              targetRole: 'primary_target',
              dice: '2d4',
              damageType: 'force'
            }
          ]
        },
        custom_effect_units_summon: {
          ...sys.psionicPowers['mind_thrust']!,
          id: 'custom_effect_units_summon',
          name: 'Astral Wolf Construct',
          baseDamageDiceCount: 0,
          saveType: 'none',
          saveEffect: 'none',
          allowsPowerResistance: false,
          effectUnits: [
            {
              type: 'summon',
              unitId: 'astral_wolf_summon',
              summonPool: [{ raceId: 'wolf', countDice: '1', minCasterLevel: 1 }]
            }
          ]
        }
      }
    }));

    // 1. 0 Psionic Focus blocks metapsionic Twin Power (focusCost: 1) before spending PP or action
    const noFocusRes = executePsionicPower(
      state,
      psion.entityId,
      { x: 7, y: 5 },
      { powerId: 'mind_thrust', metapsionicFeatIds: ['twin_power'], manifesterLevelOverride: 7 }
    );
    expect(noFocusRes.success).toBe(false);
    expect(
      (getComponent(noFocusRes.state, psion.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        DND35E_PSIONICS_KEY.PowerPointsPoolId
      ]?.current
    ).toBe(10);
    expect(getDnD35EntityData(noFocusRes.state, psion.entityId).actionBudget?.standardRemaining).toBe(1);

    // 2. 0 Power Points blocks manifestation cleanly before spending action
    const zeroPpPools = getComponent(state, psion.entityId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const zeroPpState = addComponent(state, psion.entityId, {
      ...zeroPpPools,
      pools: {
        ...zeroPpPools.pools,
        [DND35E_PSIONICS_KEY.PowerPointsPoolId]: {
          ...zeroPpPools.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId]!,
          current: 0
        }
      }
    });
    const zeroPpRes = executePsionicPower(zeroPpState, psion.entityId, { x: 7, y: 5 }, { powerId: 'mind_thrust' });
    expect(zeroPpRes.success).toBe(false);
    expect(
      (getComponent(zeroPpRes.state, psion.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        DND35E_PSIONICS_KEY.PowerPointsPoolId
      ]?.current
    ).toBe(0);
    expect(getDnD35EntityData(zeroPpRes.state, psion.entityId).actionBudget?.standardRemaining).toBe(1);

    // 3. Empty tile -> Zone 1 No Target spends 0 PP & preserves standard action
    const missRes = executePsionicPower(state, psion.entityId, { x: 14, y: 14 }, { powerId: 'mind_thrust' });
    expect(missRes.success).toBe(false);
    expect(
      (getComponent(missRes.state, psion.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        DND35E_PSIONICS_KEY.PowerPointsPoolId
      ]?.current
    ).toBe(10);
    expect(getDnD35EntityData(missRes.state, psion.entityId).actionBudget?.standardRemaining).toBe(1);

    // 4. Live target with additive target effectUnits deals force damage and commits PP
    const beforeHp = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const hitRes = executePsionicPower(state, psion.entityId, { x: 7, y: 5 }, { powerId: 'custom_effect_units_blast' });
    expect(hitRes.success).toBe(true);
    expect((getComponent(hitRes.state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(beforeHp);
    expect(
      (getComponent(hitRes.state, psion.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        DND35E_PSIONICS_KEY.PowerPointsPoolId
      ]?.current
    ).toBeLessThan(10);

    // 5. Empty tile with additive placement effectUnits (`summon`) bypasses Zone 1 No Target and spawns creature
    const entitiesBeforeSummon = state.entities.length;
    const summonRes = executePsionicPower(
      state,
      psion.entityId,
      { x: 8, y: 5 },
      { powerId: 'custom_effect_units_summon' }
    );
    expect(summonRes.success).toBe(true);
    expect(summonRes.state.entities.length).toBeGreaterThan(entitiesBeforeSummon);
  });

  it('B6: Antimagic suppresses Su/Sp while Ex bypasses; Pact/Shadow Zone 1 spend 0; Shadow ASF & Truename Zone 2 follow RAW; Wish failure spends 0 XP', () => {
    expect(isOriginSuppressedByAntimagic('ex')).toBe(false);
    expect(isOriginSuppressedByAntimagic('su')).toBe(true);
    expect(isOriginSuppressedByAntimagic('sp')).toBe(true);

    let state = buildDnD35eArena(25423);
    const binder = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Vesper',
        classId: 'binder',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 14, wis: 10, cha: 16 },
        skillRanks: { concentration: 4, truespeak: 1 }
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = binder.state;

    const shadowcaster = createLiveDnD35eActor(
      state,
      makeDraft({
        characterName: 'Nyx',
        classId: 'shadowcaster',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 14, wis: 10, cha: 16 },
        skillRanks: { concentration: 4 }
      }),
      { isPlayer: false, x: 5, y: 6 }
    );
    state = updateSpatialIndex(shadowcaster.state);

    // Add custom EX granted ability onto Amon + custom 100%-ASF test armor for deterministic Shadow Zone 2 ASF test
    state = withUpdatedSysContent(state, (sys) => ({
      ...sys,
      vestiges: {
        ...sys.vestiges,
        amon: {
          ...sys.vestiges['amon']!,
          grantedAbilities: [
            ...sys.vestiges['amon']!.grantedAbilities,
            {
              abilityId: 'ex_ram_focus',
              name: 'Ram Focus (Ex)',
              abilityType: 'ex',
              actionCost: 'standard',
              cooldownRounds: 3,
              rangeFt: 0,
              duration: '1 round',
              targetScope: 'self',
              saveType: 'none',
              saveEffect: 'none',
              allowsSpellResistance: false,
              description: 'Extraordinary ram stance unaffected by Antimagic Field.',
              spellEffectUnits: [],
              effectBundle: {
                bundleId: 'amon_ex_ram_focus',
                name: 'Ram Focus',
                category: 'class_feature',
                usageMode: 'activated',
                modifiers: [],
                ruleOverrides: [],
                grantedTags: ['test:amon_ex_active'],
                grantedFeats: [],
                virtualFeatGrants: [],
                classSkillsAdded: [],
                immunities: [],
                vulnerabilities: [],
                energyResistances: {},
                activatedAbilities: []
              }
            }
          ]
        }
      },
      items: {
        ...sys.items,
        test_100_asf_plate: {
          ...sys.items['full_plate']!,
          id: 'test_100_asf_plate',
          name: 'Lead-Lined Test Plate',
          armorStats: {
            ...sys.items['full_plate']!.armorStats!,
            arcaneSpellFailure: 100
          }
        }
      }
    }));

    const sys = getDnD35SystemContent(state.campaign)!;
    const binderDnd = getDnD35EntityData(state, binder.entityId);
    state = setDnD35EntityData(state, binder.entityId, {
      ...binderDnd,
      boundVestiges: [
        {
          vestigeId: 'amon',
          boundTurn: state.globalTurn,
          expiresAtTurn: state.globalTurn + 500,
          goodPact: true,
          signSuppressed: false,
          disobedienceCount: 0,
          cooldownEndsTurnByAbilityId: {}
        }
      ],
      knownTruenameUtterancesByClass: { truenamer: ['word_of_nurturing_minor'] },
      actionBudget: createRoundActionBudget(30)
    });

    const scDnd = {
      ...getDnD35EntityData(state, shadowcaster.entityId),
      knownShadowMysteriesByClass: { shadowcaster: ['arrow_of_dusk', 'steel_shadows'] },
      actionBudget: createRoundActionBudget(30)
    };
    state = syncActorResourcePoolsComponent(
      setDnD35EntityData(state, shadowcaster.entityId, scDnd),
      shadowcaster.entityId,
      scDnd,
      sys
    );

    const aodPoolId = `${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}arrow_of_dusk`;
    const steelPoolId = `${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}steel_shadows`;
    const aodBefore =
      (getComponent(state, shadowcaster.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[aodPoolId]
        ?.current ?? 0;
    const steelBefore =
      (getComponent(state, shadowcaster.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[steelPoolId]
        ?.current ?? 0;
    expect(aodBefore).toBeGreaterThan(0);
    expect(steelBefore).toBeGreaterThan(0);

    // 1. Pact Magic Zone 1 No Target spends 0 cooldown and preserves standard action
    const pactFail = executeVestigeGrantedAbility(state, binder.entityId, 'amon', 'fire_breath', { x: 15, y: 15 });
    expect(pactFail.success).toBe(false);
    const postPactDnd = getDnD35EntityData(pactFail.state, binder.entityId);
    expect(postPactDnd.boundVestiges?.[0]?.cooldownEndsTurnByAbilityId?.['fire_breath']).toBeUndefined();
    expect(postPactDnd.actionBudget?.standardRemaining).toBe(1);

    // 2. Shadow Magic Zone 1 No Target spends 0 daily uses and 0 action
    const shadowZone1 = castShadowMystery(
      state,
      shadowcaster.entityId,
      { x: 15, y: 15 },
      { mysteryId: 'arrow_of_dusk' }
    );
    expect(shadowZone1.success).toBe(false);
    expect(
      (getComponent(shadowZone1.state, shadowcaster.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        aodPoolId
      ]?.current
    ).toBe(aodBefore);
    expect(getDnD35EntityData(shadowZone1.state, shadowcaster.entityId).actionBudget?.standardRemaining).toBe(1);

    // 3. Shadow Magic Zone 2 ASF fizzle (100% ASF armor on Spell-mode mystery) spends 1 daily use AND standard action
    const [sItem, armorEntityId] = createEntity(state);
    let armoredState = addComponent(sItem, armorEntityId, {
      type: ComponentType.Item,
      itemId: 'test_100_asf_plate',
      quantity: 1
    });
    const scEquip = (getComponent(armoredState, shadowcaster.entityId, ComponentType.Equipment) as EquipmentComponent | undefined) ?? {
      type: ComponentType.Equipment,
      slots: []
    };
    const nextSlots = scEquip.slots.some((sl) => sl.slotId === 'armor' || sl.slotId === 'body')
      ? scEquip.slots.map((sl) =>
          sl.slotId === 'armor' || sl.slotId === 'body' ? { ...sl, equippedItem: armorEntityId } : sl
        )
      : [...scEquip.slots, { slotId: 'armor', label: 'Armor', acceptedTags: ['armor'], equippedItem: armorEntityId }];
    armoredState = addComponent(armoredState, shadowcaster.entityId, { ...scEquip, slots: nextSlots });
    const shadowAsfFizzle = castShadowMystery(armoredState, shadowcaster.entityId, undefined, {
      mysteryId: 'steel_shadows'
    });
    expect(shadowAsfFizzle.success).toBe(false);
    expect(
      (getComponent(shadowAsfFizzle.state, shadowcaster.entityId, ComponentType.ResourcePool) as ResourcePoolComponent)
        .pools[steelPoolId]?.current
    ).toBe(steelBefore - 1);
    expect(getDnD35EntityData(shadowAsfFizzle.state, shadowcaster.entityId).actionBudget?.standardRemaining).toBe(0);

    // 4. Antimagic Field: blocks Su vestige, Shadow mystery, and Sp Truename at Zone 1 (0 spend), while Ex vestige bypasses AMF!
    const amfState = updateSpatialIndex(placeAntimagicField(state, 5, 5, 10).state);
    const pactSuAmf = executeVestigeGrantedAbility(amfState, binder.entityId, 'amon', 'fire_breath', { x: 5, y: 6 });
    expect(pactSuAmf.success).toBe(false);
    expect(getDnD35EntityData(pactSuAmf.state, binder.entityId).boundVestiges?.[0]?.cooldownEndsTurnByAbilityId?.['fire_breath']).toBeUndefined();
    expect(getDnD35EntityData(pactSuAmf.state, binder.entityId).actionBudget?.standardRemaining).toBe(1);

    const pactExAmf = executeVestigeGrantedAbility(amfState, binder.entityId, 'amon', 'ex_ram_focus', { x: 5, y: 5 });
    expect(pactExAmf.success).toBe(true);
    expect(getDnD35EntityData(pactExAmf.state, binder.entityId).actionBudget?.standardRemaining).toBe(0);

    const shadowAmf = castShadowMystery(amfState, shadowcaster.entityId, undefined, { mysteryId: 'steel_shadows' });
    expect(shadowAmf.success).toBe(false);
    expect(
      (getComponent(shadowAmf.state, shadowcaster.entityId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        steelPoolId
      ]?.current
    ).toBe(steelBefore);
    expect(getDnD35EntityData(shadowAmf.state, shadowcaster.entityId).actionBudget?.standardRemaining).toBe(1);

    const truenameAmf = reciteTruenameUtterance(
      amfState,
      binder.entityId,
      { x: 5, y: 5 },
      { utteranceId: 'word_of_nurturing_minor', targetId: binder.entityId, forcedTruespeakRoll: 20 }
    );
    expect(truenameAmf.success).toBe(false);
    expect(getDnD35EntityData(truenameAmf.state, binder.entityId).actionBudget?.standardRemaining).toBe(1);
    expect(getDnD35EntityData(truenameAmf.state, binder.entityId).lawOfResistanceCountByUtteranceId?.['word_of_nurturing_minor'] ?? 0).toBe(0);

    // 5. Truename Zone 2 failed Truespeak (outside AMF, roll 1 vs high DC) spends standard action without incrementing Law of Resistance
    const truenameFail = reciteTruenameUtterance(
      state,
      binder.entityId,
      { x: 5, y: 5 },
      { utteranceId: 'word_of_nurturing_minor', targetId: binder.entityId, forcedTruespeakRoll: 1 }
    );
    expect(truenameFail.success).toBe(false);
    const postTrueDnd = getDnD35EntityData(truenameFail.state, binder.entityId);
    expect(postTrueDnd.actionBudget?.standardRemaining).toBe(0);
    expect(postTrueDnd.lawOfResistanceCountByUtteranceId?.['word_of_nurturing_minor'] ?? 0).toBe(0);

    // 6. Wish duplicate_spell failure (after passing validation & actually calling duplicateSpell) spends 0 XP
    const fighterBefore = getComponent(state, binder.entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, binder.entityId, { ...fighterBefore, xp: 6000 });
    let duplicateCalled = false;
    const wishFail = executeWishLikeEffect({
      state,
      casterId: binder.entityId,
      targetPos: { x: 5, y: 5 },
      effectId: 'test_wish',
      effectName: 'Test Wish',
      descriptor: {
        baseXpCost: 5000,
        maxDuplicatedLevel: 8,
        maxNonListLevel: 6,
        forbidDuplicateWishLike: true,
        partialSuccessPolicy: 'abort_atomic',
        isFreeXpSource: false,
        options: [{ optionId: 'dup', kind: 'duplicate_spell', label: 'Dup', xpCost: 5000 }]
      },
      casterOrManifesterLevel: 17,
      sourcePath: 'test:wish',
      request: { optionId: 'dup', duplicatedId: 'fireball', duplicatedClassId: 'wizard' },
      duplicateSpell: (s) => {
        duplicateCalled = true;
        return { state: s, success: false };
      }
    });
    expect(duplicateCalled).toBe(true);
    expect(wishFail.success).toBe(false);
    expect(wishFail.spentXp).toBe(0);
    expect((getComponent(wishFail.state, binder.entityId, ComponentType.Fighter) as FighterComponent).xp).toBe(6000);
  });

  it('Generic tiered race synthesizer works for any creature type (dragon, elemental, custom aberration), plus FEAT_SLOT_POLICIES & item/spell SPOCs', () => {
    const state = buildDnD35eArena(25424);
    const sys = getDnD35SystemContent(state.campaign)!;

    const redDragon = sys.races['dragon_red']!;
    const airElem = sys.races['elemental_air']!;
    expect(resolveRaceDefaultStageTableId(redDragon, sys)).toBe('dragon_external');
    expect(resolveRaceDefaultStageTableId(airElem, sys)).toBe('ageless');

    const dragonTier = redDragon.rhdProgression!.tiers[0]!.tierId;
    const elemTier = airElem.rhdProgression!.tiers[0]!.tierId;
    const dragonArch = synthesizeRaceFromProgressionTier(redDragon, dragonTier, sys.creatureTypes['dragon']);
    const elemArch = synthesizeRaceFromProgressionTier(airElem, elemTier, sys.creatureTypes['elemental']);
    expect(dragonArch.tracks[0]?.trackId).toBe('racial_dragon');
    expect(dragonArch.tracks[0]?.hitDieSides).toBe(12);
    expect(elemArch.tracks[0]?.trackId).toBe('racial_elemental');
    expect(elemArch.tracks[0]?.refCurve).toBe('good');
    expect(elemArch.tracks[0]?.fortCurve).toBe('poor');

    // Brand-new custom tiered race (aberration) synthesizes cleanly from creatureTypes['aberration'] with zero TS edits
    const customAberration: DnD35RaceDefinition = {
      ...airElem,
      id: 'star_spawn_custom',
      name: 'Star Spawn',
      creatureType: 'aberration',
      subtypes: ['extraplanar'],
      rhdProgression: {
        ...airElem.rhdProgression!,
        saveCurveOverrides: undefined
      }
    };
    const abArch = synthesizeRaceFromProgressionTier(customAberration, elemTier, sys.creatureTypes['aberration']);
    expect(abArch.tracks[0]?.trackId).toBe('racial_aberration');
    expect(abArch.tracks[0]?.willCurve).toBe('good');
    expect(abArch.tracks[0]?.fortCurve).toBe('poor');

    const scribeScroll = sys.feats['scribe_scroll']!;
    const empowerSpell = sys.feats['empower_spell']!;
    const toughness = sys.feats['toughness']!;
    const wizSlot = { slotIndex: 0, poolType: 'wizard_bonus' as const, label: 'Wizard Bonus' };
    expect(isFeatAllowedInSlot(scribeScroll, wizSlot)).toBe(true);
    expect(isFeatAllowedInSlot(empowerSpell, wizSlot)).toBe(true);
    expect(isFeatAllowedInSlot(toughness, wizSlot)).toBe(false);

    expect(classifyDnD35eItemRole({ armorStats: { armorCategory: 'tower_shield' } }).isShield).toBe(true);
    expect(classifyDnD35eItemRole({ category: 'weapon' }).isWeapon).toBe(true);
    expect(resolveClassSpellAcquisitionMode(sys.classes['cleric'])).toBe('prayerbook_full_list');
    expect(resolveClassSpellAcquisitionMode(sys.classes['wizard'])).toBe('spellbook_scribed');
    expect(resolveClassSpellAcquisitionMode(sys.classes['sorcerer'])).toBe('spontaneous_known');
  });
});
