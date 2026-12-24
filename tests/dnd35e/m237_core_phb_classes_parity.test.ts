import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { refreshResourcePools } from '../../src/core/ecs/ecs_lifecycle.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../src/rulesets/dnd35e/progression.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_FEATURE_TAG, DND35E_TRAIT_TAG } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { executeAuraDetectionSweep } from '../../src/rulesets/dnd35e/magic/aura_detection_resolver.ts';
import { resolveActorSpellAndPowerResistance } from '../../src/rulesets/dnd35e/magic/resistance_resolver.ts';
import { transcribeSpellFromBook } from '../../src/rulesets/dnd35e/magic/spellbook_loot.ts';
import { resolveTypedModifiersWithBreakdown } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { resolveSurvivalForageOrTrack } from '../../src/rulesets/dnd35e/skills/living_world_field_skills.ts';
import { resolveBardicKnowledgeCheck } from '../../src/rulesets/dnd35e/skills/living_world_intel_skills.ts';
import { resolveDnD35eMovementModes } from '../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { canActorEnterStealth } from '../../src/rulesets/dnd35e/spatial/stealth_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import type { StatModifier } from '../../src/rulesets/dnd35e/types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import { evaluateTileTraversal } from '../../src/systems/movement_displacement.ts';
import { advanceActorStatusEffectsByTurns } from '../../src/systems/status/status_tick.ts';
import type { TileDefinition } from '../../src/types/campaign/world.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';
import { scanDnD35eRuleset } from '../../scripts/audit-content-parity/ruleset_checks.ts';
import { buildSrcConsumerIndex } from '../../scripts/audit-content-parity/src_consumer_index.ts';

function advanceClassToLevel(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetTotalHd: number,
  options?: {
    readonly skillPointTarget?: string | undefined;
    readonly abilityIncreaseKey?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' | undefined;
  }
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  while (true) {
    const dnd = getDnD35EntityData(state, entityId);
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    if (prevHd >= targetTotalHd) break;
    const nextHd = prevHd + 1;
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const slots = computeLevelUpFeatSlots(classDef, curClsLvl + 1, nextHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const cand = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!cand) throw new Error(`No feat candidate at HD ${nextHd}`);
      picked.push(cand.id);
    }
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: options?.skillPointTarget ? { [options.skillPointTarget]: 1 } : {},
      ...(nextHd % 4 === 0 ? { abilityScoreIncrease: options?.abilityIncreaseKey ?? 'str' } : {})
    });
    if (!res.success) {
      throw new Error(`Level up failed at HD ${nextHd}: ${res.error ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

function buildHostileWarriorDraft(name: string): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'warrior',
    alignment: 'NE',
    abilityMethod: 'point_buy',
    pointBuyBudget: 25,
    baseAbilityScores: { str: 14, dex: 10, con: 12, int: 8, wis: 10, cha: 8 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: ['power_attack', 'toughness'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

function equipNewItem(stateIn: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, spawnedId] = spawnItem(stateIn, itemId, 0, 0);
  const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  const s2 = addComponent(s1, actorId, { ...inv, items: [...inv.items, spawnedId] });
  const equipRes = processEquipItemIntent(s2, actorId, idx);
  expect(equipRes.success).toBe(true);
  return equipRes.state;
}

function resetTurnBudget(state: GameState, entityId: EntityId): GameState {
  return setDnD35EntityData(state, entityId, {
    ...getDnD35EntityData(state, entityId),
    actionBudget: createRoundActionBudget({ dexModifier: 0 })
  });
}

function resolveStatModTotal(
  mods: ReadonlyArray<StatModifier>,
  targetStat: string,
  selfTags: ReadonlyArray<string>,
  effectTags?: ReadonlyArray<string>
): number {
  return resolveTypedModifiersWithBreakdown(
    mods.filter((m) => m.targetStat === targetStat),
    {
      selfTags,
      ...(effectTags !== undefined ? { effectTags } : {})
    }
  ).total;
}

describe('Milestone 237 — Core 11 PHB Classes Parity (Authentic Live Pipelines)', () => {
  test('Barbarian L1..L20: Rage stacking (+4/+6/+8, Will +2/+3/+4, -2 AC), improved CON duration, post-rage Fatigued vs Tireless Rage, Indomitable Will, DR & Trap Sense', () => {
    initRNG(23701);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Krusk',
        raceId: 'human',
        classId: 'barbarian',
        alignment: 'CG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['power_attack', 'cleave'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const barbId = created.entityId;

    // L1: Rage (+4 STR, +4 CON -> +2 HP/HD = +2 HP, +2 Will morale, -2 AC); duration = 3 + 4 = 7 rounds
    const fighterPreRageL1 = getComponent(state, barbId, ComponentType.Fighter) as FighterComponent;
    const preRageMaxHpL1 = evaluateDnD35eEntityDAG(state, barbId)!.dagResult.maxHp;
    const rageL1 = executeDnD35eResourcePoolAbility(state, barbId, 'rage');
    expect(rageL1.success).toBe(true);
    state = rageL1.state;

    const dagL1 = evaluateDnD35eEntityDAG(state, barbId)!;
    const fighterDuringRageL1 = getComponent(state, barbId, ComponentType.Fighter) as FighterComponent;
    expect(dagL1.selfTags).toContain('status:rage_active');
    expect(dagL1.dagResult.effectiveAbilities.str.base).toBe(20);
    expect(dagL1.dagResult.effectiveAbilities.con.base).toBe(18);
    expect(dagL1.dagResult.maxHp).toBe(preRageMaxHpL1 + 2);
    expect(fighterDuringRageL1.hp).toBe(fighterPreRageL1.hp + 2);
    expect(fighterDuringRageL1.maxHp).toBe(fighterPreRageL1.maxHp);
    expect(dagL1.dagResult.saves.will).toBe(3); // 0 base + 1 Wis + 2 morale
    expect(dagL1.dagResult.acBreakdown.fullAC).toBe(9); // 10 + 1 Dex - 2 Rage

    // Cannot re-activate Rage while already raging (preventReactivateIfActive)
    const doubleRageAttempt = executeDnD35eResourcePoolAbility(state, barbId, 'rage');
    expect(doubleRageAttempt.success).toBe(false);

    const rageStatusL1 = (getComponent(state, barbId, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects.find((e) => e.effectId === 'rage_active');
    expect(rageStatusL1?.duration).toBe(7);

    // Expiring L1 Rage drops temporary CON HP (-2) and inflicts Fatigued for 10 rounds
    state = advanceActorStatusEffectsByTurns(state, barbId, 7);
    expect((getComponent(state, barbId, ComponentType.Fighter) as FighterComponent).hp).toBe(fighterPreRageL1.hp);
    const dndAfterL1Expire = getDnD35EntityData(state, barbId);
    expect(dndAfterL1Expire.conditions).toContain('fatigued');
    const fatiguedStatus = (getComponent(state, barbId, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects.find((e) => e.effectId === 'fatigued');
    expect(fatiguedStatus?.duration).toBe(10);

    // Cannot enter Rage while Fatigued (blockedBySelfTagsAny) even after resting pool charges
    const fatiguedPoolState = refreshResourcePools(state, barbId, 'rest_8h', 2);
    const fatiguedRageAttempt = executeDnD35eResourcePoolAbility(fatiguedPoolState, barbId, 'rage');
    expect(fatiguedRageAttempt.success).toBe(false);
    expect(
      (getComponent(fatiguedRageAttempt.state, barbId, ComponentType.ResourcePool) as ResourcePoolComponent).pools[
        'rage'
      ]?.current
    ).toBe(1);

    // Clear fatigue before continuing progression
    state = advanceActorStatusEffectsByTurns(state, barbId, 10);
    expect(getDnD35EntityData(state, barbId).conditions).not.toContain('fatigued');

    // Level to Barbarian L11 (Greater Rage: +6 STR/+6 CON/+3 Will, DR 2/-, Trap Sense +3)
    state = advanceClassToLevel(state, barbId, 'barbarian', 11, { abilityIncreaseKey: 'con' });
    state = refreshResourcePools(state, barbId, 'rest_8h', 5);
    const fighterPreRageL11 = getComponent(state, barbId, ComponentType.Fighter) as FighterComponent;
    const rageL11 = executeDnD35eResourcePoolAbility(state, barbId, 'rage');
    expect(rageL11.success).toBe(true);
    state = rageL11.state;

    const dagL11 = evaluateDnD35eEntityDAG(state, barbId)!;
    // Base CON 14 + 2 (L4 & L8 increases) = 16 -> +6 Greater Rage (no double stacking with +4 base Rage!) = 22
    expect(dagL11.dagResult.effectiveAbilities.str.base).toBe(22); // 16 + 6
    expect(dagL11.dagResult.effectiveAbilities.con.base).toBe(22); // 16 + 6
    expect((getComponent(state, barbId, ComponentType.Fighter) as FighterComponent).hp).toBe(
      fighterPreRageL11.hp + 33 // +3 CON mod * 11 HD
    );
    expect(dagL11.selfTags).toContain(DND35E_FEATURE_TAG.UncannyDodge);
    expect(dagL11.selfTags).toContain(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
    expect(
      (dagL11.dndData.temporaryDamageReductions ?? []).some((dr) => dr.amount === 2 && dr.bypassTags.length === 0)
    ).toBe(true);

    // Injured Barbarian dropping out of Rage loses +33 CON HP and drops into Dying/Dead state (PHB p. 25)
    const injuredBarbState = addComponent(state, barbId, {
      ...(getComponent(state, barbId, ComponentType.Fighter) as FighterComponent),
      hp: 25
    });
    const postLethalExpire = advanceActorStatusEffectsByTurns(injuredBarbState, barbId, 20);
    const postLethalFighter = getComponent(postLethalExpire, barbId, ComponentType.Fighter) as FighterComponent;
    expect(postLethalFighter.hp).toBe(-8);
    expect(postLethalFighter.vitalityState).toBe('dying');

    // Expire Greater Rage cleanly before leveling further
    state = advanceActorStatusEffectsByTurns(state, barbId, 20);
    state = advanceActorStatusEffectsByTurns(state, barbId, 15);

    // Level to Barbarian L20 (Tireless Rage + Mighty Rage: +8 STR/+8 CON/+4 Will, Indomitable Will, DR 5/-, Trap Sense +6)
    state = advanceClassToLevel(state, barbId, 'barbarian', 20, { abilityIncreaseKey: 'con' });
    state = refreshResourcePools(state, barbId, 'rest_8h', 10);
    const rageL20 = executeDnD35eResourcePoolAbility(state, barbId, 'rage');
    expect(rageL20.success).toBe(true);
    state = rageL20.state;

    const dagL20 = evaluateDnD35eEntityDAG(state, barbId)!;
    // Base STR 16 + 8 = 24; Base CON 14 + 5 (L4,8,12,16,20) = 19 + 8 = 27
    expect(dagL20.dagResult.effectiveAbilities.str.base).toBe(24);
    expect(dagL20.dagResult.effectiveAbilities.con.base).toBe(27);
    expect(dagL20.selfTags).toContain(DND35E_TRAIT_TAG.TirelessRage);
    expect(
      (dagL20.dndData.temporaryDamageReductions ?? []).some((dr) => dr.amount === 5 && dr.bypassTags.length === 0)
    ).toBe(true);

    // Live damage processing subtracts DR 5/- from physical slashing attack
    const barbFighterBefore = getComponent(state, barbId, ComponentType.Fighter) as FighterComponent;
    const dmgState = addComponent(state, barbId, {
      type: ComponentType.Damage,
      instances: [{ amount: 15, tags: ['slashing', 'physical'] }]
    });
    const postDmgState = processDnD35eDamage(dmgState);
    const barbFighterAfter = getComponent(postDmgState, barbId, ComponentType.Fighter) as FighterComponent;
    expect(barbFighterBefore.hp - barbFighterAfter.hp).toBe(10);

    // Indomitable Will: +4 morale Will vs enchantment spells while raging
    const enchSave = resolveActorSavingThrow({
      state,
      entityId: barbId,
      saveType: 'will',
      saveModifier: dagL20.dagResult.saves.will,
      dc: 20,
      effectTags: ['enchantment'],
      forcedNaturalRoll: 10
    });
    const normalSave = resolveActorSavingThrow({
      state: enchSave.state,
      entityId: barbId,
      saveType: 'will',
      saveModifier: dagL20.dagResult.saves.will,
      dc: 20,
      effectTags: ['necromancy'],
      forcedNaturalRoll: 10
    });
    expect(enchSave.total - normalSave.total).toBe(4);

    // Trap Sense +6 (L18) applies vs trap effects without stacking lower tiers (6 - 1 = +5 marginal/stacked max)
    const trapSave = resolveActorSavingThrow({
      state,
      entityId: barbId,
      saveType: 'ref',
      saveModifier: dagL20.dagResult.saves.ref,
      dc: 20,
      effectTags: ['trap'],
      forcedNaturalRoll: 10
    });
    const nonTrapRef = resolveActorSavingThrow({
      state: trapSave.state,
      entityId: barbId,
      saveType: 'ref',
      saveModifier: dagL20.dagResult.saves.ref,
      dc: 20,
      forcedNaturalRoll: 10
    });
    expect(trapSave.total - nonTrapRef.total).toBe(6);

    // Tireless Rage suppresses post-rage Fatigued on expiration!
    state = advanceActorStatusEffectsByTurns(state, barbId, 20);
    expect(getDnD35EntityData(state, barbId).conditions).not.toContain('fatigued');

    // Druidic Avenger ACF shares declarative Rage poolAction & guards (HP sync, preventReactivateIfActive, blockedBySelfTagsAny)
    const avengerRes = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Feralia',
        raceId: 'human',
        classId: 'druid',
        alignment: 'CN',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 14, cha: 10 },
        selectedAcfs: ['druid_druidic_avenger_1'],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['power_attack', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: false, factionId: 'player', x: 7, y: 5 }
    );
    const avengerPreHp = (getComponent(avengerRes.state, avengerRes.entityId, ComponentType.Fighter) as FighterComponent)
      .hp;
    const avengerRage = executeDnD35eResourcePoolAbility(avengerRes.state, avengerRes.entityId, 'rage');
    expect(avengerRage.success).toBe(true);
    expect(
      (getComponent(avengerRage.state, avengerRes.entityId, ComponentType.Fighter) as FighterComponent).hp
    ).toBe(avengerPreHp + 2);
    expect(executeDnD35eResourcePoolAbility(avengerRage.state, avengerRes.entityId, 'rage').success).toBe(false);
    const avengerAfterExpire = advanceActorStatusEffectsByTurns(avengerRage.state, avengerRes.entityId, 10);
    expect(getDnD35EntityData(avengerAfterExpire, avengerRes.entityId).conditions).toContain('fatigued');
    expect(
      executeDnD35eResourcePoolAbility(
        refreshResourcePools(avengerAfterExpire, avengerRes.entityId, 'rest_8h', 2),
        avengerRes.entityId,
        'rage'
      ).success
    ).toBe(false);
  });

  test('Bard L1..L14: No passive Inspire Courage leak when inactive, scaled +1/+2/+3 Bardic Music, Bardic Knowledge, Countersong, Inspire Competence & Inspire Greatness HP sync', () => {
    initRNG(23702);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Gimble',
        raceId: 'human',
        classId: 'bard',
        alignment: 'CG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 10, dex: 14, con: 12, int: 14, wis: 10, cha: 16 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { perform: 4 },
        selectedFeats: ['dodge', 'mobility'],
        knownSpells: ['cure_light_wounds'],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const bardId = created.entityId;

    const allyCreated = createLiveDnD35eActor(
      state,
      {
        characterName: 'Tordek',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { climb: 4 },
        selectedFeats: ['power_attack', 'cleave', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: false, factionId: 'player', x: 6, y: 5 }
    );
    state = allyCreated.state;
    const allyId = allyCreated.entityId;

    // Bard L1 inactive: zero passive Inspire Courage bonus, Bardic Knowledge = 1 (level) + 2 (INT) = +3
    const dagInactiveL1 = evaluateDnD35eEntityDAG(state, bardId)!;
    expect(resolveStatModTotal(dagInactiveL1.statModifiers, 'attack', dagInactiveL1.selfTags)).toBe(0);
    const bkL1 = resolveBardicKnowledgeCheck(state, bardId, { dc: 12, forcedD20: 10 });
    expect(bkL1.eligible).toBe(true);
    expect(bkL1.modifier).toBe(3); // 1 level + 2 INT (no double counting!)
    expect(bkL1.checkTotal).toBe(13);

    // Perform rank gate blocks Bardic Music when Perform ranks < 3 (PHB p. 29)
    const underRankedState = setDnD35EntityData(state, bardId, {
      ...getDnD35EntityData(state, bardId),
      skillRanks: { ...getDnD35EntityData(state, bardId).skillRanks, perform: 2 }
    });
    const blockedBm = executeDnD35eResourcePoolAbility(underRankedState, bardId, 'bardic_music');
    expect(blockedBm.success).toBe(false);
    expect(
      (getComponent(blockedBm.state, bardId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['bardic_music']
        ?.current
    ).toBe(1);

    // Activate Bardic Music at L1 (+1 MORALE attack/damage, +1 morale vs charm/fear)
    const bmL1 = executeDnD35eResourcePoolAbility(state, bardId, 'bardic_music');
    expect(bmL1.success).toBe(true);
    state = bmL1.state;
    const allyDagL1 = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(resolveStatModTotal(allyDagL1.statModifiers, 'attack', allyDagL1.selfTags)).toBe(1);
    expect(resolveStatModTotal(allyDagL1.statModifiers, 'damage', allyDagL1.selfTags)).toBe(1);
    // Verify attack & damage bonuses are typed 'morale' (do NOT stack with another +1 morale buff!)
    const extraMoraleAtk: StatModifier = {
      targetStat: 'attack',
      value: 1,
      bonusType: 'morale',
      sourceId: 'test_bless_morale',
      sourcePath: 'test/bless',
      origin: 'spell'
    };
    expect(resolveStatModTotal([...allyDagL1.statModifiers, extraMoraleAtk], 'attack', allyDagL1.selfTags)).toBe(1);

    // Level Bard to L14 (Inspire Courage +3, Perform 17 ranks, Bardic Knowledge = 14 + INT + History synergy)
    state = advanceActorStatusEffectsByTurns(state, bardId, 20);
    state = advanceActorStatusEffectsByTurns(state, allyId, 20);
    state = advanceClassToLevel(state, bardId, 'bard', 14, { skillPointTarget: 'perform', abilityIncreaseKey: 'int' });
    state = setDnD35EntityData(state, bardId, {
      ...getDnD35EntityData(state, bardId),
      skillRanks: { ...getDnD35EntityData(state, bardId).skillRanks, knowledge_history: 5 }
    });
    state = refreshResourcePools(state, bardId, 'rest_8h', 5);
    state = resetTurnBudget(state, bardId);

    // Bardic Knowledge at L14: 14 level + 3 INT (14 + 3 increases = 17 -> +3) + 2 History synergy = +19
    const bkL14 = resolveBardicKnowledgeCheck(state, bardId, { dc: 25, forcedD20: 10 });
    expect(bkL14.modifier).toBe(19);
    expect(bkL14.checkTotal).toBe(29);

    const bmL14 = executeDnD35eResourcePoolAbility(state, bardId, 'bardic_music');
    expect(bmL14.success).toBe(true);
    state = bmL14.state;
    const allyDagL14 = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(resolveStatModTotal(allyDagL14.statModifiers, 'attack', allyDagL14.selfTags)).toBe(3);
    expect(resolveStatModTotal(allyDagL14.statModifiers, 'saves', allyDagL14.selfTags, ['charm'])).toBe(3);

    // Countersong replaces ally's lower Will save against sonic/language_dependent with Bard's Perform check!
    state = resetTurnBudget(state, bardId);
    const csRes = executeDnD35eResourcePoolAbility(state, bardId, 'bard_countersong');
    expect(csRes.success).toBe(true);
    state = csRes.state;
    const sonicSave = resolveActorSavingThrow({
      state,
      entityId: allyId,
      saveType: 'will',
      saveModifier: 0,
      dc: 20,
      effectTags: ['sonic'],
      forcedNaturalRoll: 2
    });
    // Natural roll 2 + 0 = 2, replaced by Bard Perform roll (17 ranks + 3 CHA + d20 >= 21)!
    expect(sonicSave.total).toBeGreaterThanOrEqual(21);
    expect(sonicSave.success).toBe(true);
    const nonSonicSave = resolveActorSavingThrow({
      state,
      entityId: allyId,
      saveType: 'will',
      saveModifier: 0,
      dc: 20,
      effectTags: ['fire'],
      forcedNaturalRoll: 2
    });
    expect(nonSonicSave.total).toBe(2);

    // Inspire Competence grants +2 competence on any skill (including untrained diplomacy)
    state = resetTurnBudget(state, bardId);
    const compRes = executeDnD35eResourcePoolAbility(state, bardId, 'bard_inspire_competence', {
      targetEntityId: allyId
    });
    expect(compRes.success).toBe(true);
    state = compRes.state;
    const allyDagAfterComp = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(allyDagAfterComp.resolvedSkills['diplomacy']?.totalModifier).toBe(2);

    // Song of Freedom requires chosen_ally within 30 ft (rejects self!) and succeeds on ally (Perform 17 >= 15)
    state = resetTurnBudget(state, bardId);
    expect(
      executeDnD35eResourcePoolAbility(state, bardId, 'bard_song_of_freedom', { targetEntityId: bardId }).success
    ).toBe(false);
    const sofRes = executeDnD35eResourcePoolAbility(state, bardId, 'bard_song_of_freedom', {
      targetEntityId: allyId
    });
    expect(sofRes.success).toBe(true);
    state = sofRes.state;

    // Inspire Greatness @ L14 caps targets at 2 (maxTargetsFormula) and rolls 2d10 + 2*CON bonus HP synced to fighter.hp
    const ally2Created = createLiveDnD35eActor(
      state,
      {
        characterName: 'Regdar',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 15, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['power_attack', 'cleave', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: false, factionId: 'player', x: 7, y: 5 }
    );
    state = ally2Created.state;
    const ally2Id = ally2Created.entityId;

    state = resetTurnBudget(state, bardId);
    const fighterBeforeIG = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    const maxHpBonusBeforeIG = resolveStatModTotal(allyDagAfterComp.statModifiers, 'max_hp', allyDagAfterComp.selfTags);
    const igRes = executeDnD35eResourcePoolAbility(state, bardId, 'bard_inspire_greatness', {
      targetEntityId: allyId
    });
    expect(igRes.success).toBe(true);
    state = igRes.state;
    const allyDagAfterIG = evaluateDnD35eEntityDAG(state, allyId)!;
    const maxHpBonusAfterIG = resolveStatModTotal(allyDagAfterIG.statModifiers, 'max_hp', allyDagAfterIG.selfTags);
    const igDelta = maxHpBonusAfterIG - maxHpBonusBeforeIG;
    // 2d10 + 2*CON (+2 mod = +4) -> range [6, 24]
    expect(igDelta).toBeGreaterThanOrEqual(6);
    expect(igDelta).toBeLessThanOrEqual(24);
    const fighterAfterIG = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    expect(fighterAfterIG.hp).toBe(fighterBeforeIG.hp + igDelta);
    expect(fighterAfterIG.vitalityState).toBe(fighterBeforeIG.vitalityState);
    // Target cap = 2 at L14 -> explicit target (allyId) + self (bardId) affected, 3rd ally (ally2Id) NOT affected!
    const affectedByIG = [bardId, allyId, ally2Id].filter((eid) =>
      (getComponent(state, eid, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)?.activeEffects.some(
        (e) => e.effectId === 'inspire_greatness_active'
      )
    );
    expect(affectedByIG.length).toBe(2);
    expect(affectedByIG).toContain(allyId);
    expect(affectedByIG).not.toContain(ally2Id);
  });

  test('Druid L1..L16: Nature Sense (+2 Knowledge Nature & Survival), Woodland Stride, Resist Nature’s Lure (+4 vs fey), Venom Immunity, A Thousand Faces & Elemental Wild Shape', () => {
    initRNG(23703);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Vadania',
        raceId: 'human',
        classId: 'druid',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { knowledge_nature: 4, survival: 4 },
        selectedFeats: ['spell_focus', 'augment_summoning'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const druidId = created.entityId;

    // L1: Nature Sense adds +2 untyped to Knowledge (nature) & Survival
    const dagL1 = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(dagL1.resolvedSkills['knowledge_nature']?.totalModifier).toBe(6); // 4 ranks + 0 Int + 2 Nature Sense
    expect(dagL1.resolvedSkills['survival']?.totalModifier).toBe(9); // 4 ranks + 3 Wis + 2 Nature Sense

    // Level to Druid L16 (Elemental Wild Shape 1/day + A Thousand Faces + Venom Immunity + Resist Nature's Lure)
    state = advanceClassToLevel(state, druidId, 'druid', 16, { abilityIncreaseKey: 'wis' });
    const dagL16 = evaluateDnD35eEntityDAG(state, druidId)!;
    expect(
      dagL16.ruleOverrides.some((r) => r.ruleKey === 'ignore_difficult_terrain:natural_undergrowth' && r.value === true)
    ).toBe(true);
    expect(dagL16.selfTags).toContain('trait:trackless_step');
    expect(dagL16.selfTags).toContain('immune:poison');

    // Resist Nature's Lure: +4 save vs fey
    const vsFeySave = resolveActorSavingThrow({
      state,
      entityId: druidId,
      saveType: 'will',
      saveModifier: dagL16.dagResult.saves.will,
      dc: 20,
      effectTags: ['fey'],
      forcedNaturalRoll: 10
    });
    const nonFeySave = resolveActorSavingThrow({
      state: vsFeySave.state,
      entityId: druidId,
      saveType: 'will',
      saveModifier: dagL16.dagResult.saves.will,
      dc: 20,
      effectTags: ['undead'],
      forcedNaturalRoll: 10
    });
    expect(vsFeySave.total - nonFeySave.total).toBe(4);

    // Elemental Wild Shape pool available at 1/day @ L16
    const poolsL16 = getComponent(state, druidId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL16.pools['wild_shape_elemental']?.max).toBe(1);

    // Woodland Stride: live movement traversal ignores natural undergrowth but NOT magical undergrowth!
    const druidModes = resolveDnD35eMovementModes(state, druidId);
    expect(druidModes?.ignoreDifficultTerrainTags).toContain('natural_undergrowth');
    const naturalUndergrowthTile: TileDefinition = {
      id: 'natural_briars',
      name: 'Briar Patch',
      glyph: '"',
      fg: '#2e7d32',
      bg: '#101410',
      walkable: true,
      blocksSight: false,
      movementCost: 200,
      tags: ['natural_undergrowth', 'briars']
    };
    const magicalUndergrowthTile: TileDefinition = {
      ...naturalUndergrowthTile,
      id: 'entangle_briars',
      tags: ['natural_undergrowth', 'magical']
    };
    expect(evaluateTileTraversal(naturalUndergrowthTile, druidModes).passability).toBe('unimpeded');
    expect(evaluateTileTraversal(naturalUndergrowthTile, druidModes).moveCostMultiplier).toBe(1);
    expect(evaluateTileTraversal(magicalUndergrowthTile, druidModes).passability).toBe('difficult');
    expect(evaluateTileTraversal(magicalUndergrowthTile, druidModes).moveCostMultiplier).toBe(2);

    // Trackless Step: Survival tracking is blocked in natural surroundings, allowed in artificial surroundings
    const hunterRes = createLiveDnD35eActor(state, buildHostileWarriorDraft('Tracker'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    const blockedTrack = resolveSurvivalForageOrTrack(hunterRes.state, hunterRes.entityId, {
      mode: 'track',
      trackDc: 10,
      targetEntityId: druidId,
      isNaturalSurroundings: true,
      forcedD20: 20
    });
    expect(blockedTrack.success).toBe(false);
    expect(blockedTrack.blockedByTracklessStep).toBe(true);
    const cityTrack = resolveSurvivalForageOrTrack(hunterRes.state, hunterRes.entityId, {
      mode: 'track',
      trackDc: 10,
      targetEntityId: druidId,
      isNaturalSurroundings: false,
      forcedD20: 15
    });
    expect(cityTrack.success).toBe(true);

    // A Thousand Faces SLA executes alter_self
    const thousandFaces = executeDnD35eResourcePoolAbility(state, druidId, 'a_thousand_faces');
    expect(thousandFaces.success).toBe(true);
  });

  test('Monk L1..L20: Unarmed dice 1d6->2d10, Flurry toggle (unarmored vs armored), Slow Fall stacking, Wholeness of Body, Diamond Soul SR, Quivering Palm weekly + Perfect Self DR 10/magic & Outsider', () => {
    initRNG(23704);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Ember',
        raceId: 'human',
        classId: 'monk',
        alignment: 'LN',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 14, dex: 14, con: 14, int: 10, wis: 16, cha: 8 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['dodge', 'mobility'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const monkId = created.entityId;

    // L1 unarmed base medium dice = 1d6; toggle Flurry gives +1 extra full-BAB attack with -2 penalty & isPermanent
    expect(evaluateDnD35eEntityDAG(state, monkId)!.attackRoutine.strikes[0]?.weaponDice).toBe('1d6');
    const flurryOn = executeDnD35eResourcePoolAbility(state, monkId, 'flurry_of_blows');
    expect(flurryOn.success).toBe(true);
    state = flurryOn.state;
    const dagFlurryL1 = evaluateDnD35eEntityDAG(state, monkId)!;
    expect(dagFlurryL1.attackRoutine.strikes.length).toBe(2); // 1 base + 1 flurry extra attack
    expect(resolveStatModTotal(dagFlurryL1.statModifiers, 'attack', dagFlurryL1.selfTags)).toBe(-2);
    // Permanent stance survives 150 rounds without expiring
    state = advanceActorStatusEffectsByTurns(state, monkId, 150);
    expect(evaluateDnD35eEntityDAG(state, monkId)!.attackRoutine.strikes.length).toBe(2);

    // Flurry works with special monk weapons (kama & quarterstaff) and is suppressed with non-monk weapons (longsword)
    const kamaState = equipNewItem(state, monkId, 'kama');
    expect(evaluateDnD35eEntityDAG(kamaState, monkId)!.selfTags).toContain('wielding:monk_weapon');
    expect(evaluateDnD35eEntityDAG(kamaState, monkId)!.attackRoutine.strikes.length).toBe(2);
    const staffState = equipNewItem(state, monkId, 'quarterstaff');
    expect(evaluateDnD35eEntityDAG(staffState, monkId)!.selfTags).toContain('wielding:monk_weapon');
    expect(evaluateDnD35eEntityDAG(staffState, monkId)!.attackRoutine.strikes.length).toBe(2);
    const swordFlurryState = equipNewItem(state, monkId, 'longsword');
    expect(evaluateDnD35eEntityDAG(swordFlurryState, monkId)!.selfTags).not.toContain('wielding:monk_weapon');
    expect(evaluateDnD35eEntityDAG(swordFlurryState, monkId)!.attackRoutine.strikes.length).toBe(1);

    // Toggle Flurry OFF before leveling
    const flurryOff = executeDnD35eResourcePoolAbility(state, monkId, 'flurry_of_blows');
    expect(flurryOff.success).toBe(true);
    state = flurryOff.state;

    // L4 -> 1d8; Still Mind +2 Will vs enchantment; Fast Movement +10 unarmored speed (suppressed when armored)
    const monkBaseSpeedL1 = evaluateDnD35eEntityDAG(state, monkId)!.dagResult.speed;
    state = advanceClassToLevel(state, monkId, 'monk', 4);
    const dagL4 = evaluateDnD35eEntityDAG(state, monkId)!;
    expect(dagL4.attackRoutine.strikes[0]?.weaponDice).toBe('1d8');
    expect(dagL4.dagResult.speed).toBe(monkBaseSpeedL1 + 10);
    expect(evaluateDnD35eEntityDAG(equipNewItem(state, monkId, 'leather_armor'), monkId)!.dagResult.speed).toBe(
      monkBaseSpeedL1
    );
    const stillMindSave = resolveActorSavingThrow({
      state,
      entityId: monkId,
      saveType: 'will',
      saveModifier: dagL4.dagResult.saves.will,
      dc: 20,
      effectTags: ['enchantment'],
      forcedNaturalRoll: 10
    });
    const nonEnchSave = resolveActorSavingThrow({
      state: stillMindSave.state,
      entityId: monkId,
      saveType: 'will',
      saveModifier: dagL4.dagResult.saves.will,
      dc: 20,
      effectTags: ['evocation'],
      forcedNaturalRoll: 10
    });
    expect(stillMindSave.total - nonEnchSave.total).toBe(2);

    // L5 Flurry penalty steps to -1; L9 steps to 0; L11 Greater Flurry grants +2 extra full-BAB attacks
    state = advanceClassToLevel(state, monkId, 'monk', 5);
    const fl5 = executeDnD35eResourcePoolAbility(state, monkId, 'flurry_of_blows');
    expect(resolveStatModTotal(evaluateDnD35eEntityDAG(fl5.state, monkId)!.statModifiers, 'attack', evaluateDnD35eEntityDAG(fl5.state, monkId)!.selfTags)).toBe(-1);

    state = advanceClassToLevel(state, monkId, 'monk', 9);
    const fl9 = executeDnD35eResourcePoolAbility(state, monkId, 'flurry_of_blows');
    expect(resolveStatModTotal(evaluateDnD35eEntityDAG(fl9.state, monkId)!.statModifiers, 'attack', evaluateDnD35eEntityDAG(fl9.state, monkId)!.selfTags)).toBe(0);

    // L12 -> 2d6, Wholeness of Body bank = 2 * 12 = 24 HP; Greater Flurry +2 extra attacks; Abundant Step CL = 6
    state = advanceClassToLevel(state, monkId, 'monk', 12);
    const dagL12 = evaluateDnD35eEntityDAG(state, monkId)!;
    expect(dagL12.attackRoutine.strikes[0]?.weaponDice).toBe('2d6');
    const fl12 = executeDnD35eResourcePoolAbility(state, monkId, 'flurry_of_blows');
    // L12 Monk BAB +9/+4 (2 base strikes) + 2 Greater Flurry strikes = 4 strikes
    expect(evaluateDnD35eEntityDAG(fl12.state, monkId)!.attackRoutine.strikes.length).toBe(4);
    const abundantStepRes = executeDnD35eResourcePoolAbility(resetTurnBudget(state, monkId), monkId, 'abundant_step', {
      targetPos: { x: 8, y: 5 }
    });
    expect(abundantStepRes.success).toBe(true);
    const poolsL12 = getComponent(state, monkId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL12.pools['wholeness_of_body']?.max).toBe(24);
    const fL12 = getComponent(state, monkId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, monkId, { ...fL12, maxHp: 80, hp: 70 }); // missing 10 HP
    const healPartial = executeDnD35eResourcePoolAbility(state, monkId, 'wholeness_of_body');
    expect(healPartial.success).toBe(true);
    state = healPartial.state;
    expect((getComponent(state, monkId, ComponentType.Fighter) as FighterComponent).hp).toBe(80);
    expect(
      (getComponent(state, monkId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['wholeness_of_body']
        ?.current
    ).toBe(14); // 24 - 10

    // L16 -> 2d8, Diamond Soul SR = 10 + 16 = 26, Adamantine unarmed bypass (only when unarmed!), Quivering Palm weekly pool
    state = advanceClassToLevel(state, monkId, 'monk', 16);
    const dagL16 = evaluateDnD35eEntityDAG(state, monkId)!;
    expect(dagL16.attackRoutine.strikes[0]?.weaponDice).toBe('2d8');
    expect(
      resolveActorSpellAndPowerResistance({
        targetDndData: dagL16.dndData,
        targetModifiers: dagL16.statModifiers,
        targetSelfTags: dagL16.selfTags,
        domain: 'magic'
      }).effectiveResistance
    ).toBe(26);
    expect(dagL16.selfTags).toContain('unarmed_bypass:adamantine');
    expect(dagL16.selfTags).toContain('immune:disease:nonmagical');
    expect(dagL16.selfTags).toContain('immune:poison');
    expect(resolveStatModTotal(dagL16.statModifiers, 'slow_fall_ft', dagL16.selfTags)).toBe(80);

    // Quivering Palm requires melee unarmed attack roll + net HP damage before Fort save!
    state = resetTurnBudget(state, monkId);
    const orcRes = createLiveDnD35eActor(
      state,
      buildHostileWarriorDraft('Target Ogre'),
      { isPlayer: false, factionId: 'monsters', x: 6, y: 5 }
    );
    state = orcRes.state;
    const targetId = orcRes.entityId;
    // Give target enough HP to survive the unarmed strike itself so death proves the Fort save fired
    const targetFighterBase = getComponent(state, targetId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, targetId, { ...targetFighterBase, maxHp: 120, hp: 120 });

    // (a) Natural 1 miss deals 0 damage and skips lethal save
    const qpMiss = executeDnD35eResourcePoolAbility(state, monkId, 'quivering_palm', {
      targetEntityId: targetId,
      forcedAttackerRoll: 1,
      forcedSaveRoll: 2
    });
    expect(qpMiss.success).toBe(true);
    expect(getComponent(qpMiss.state, targetId, ComponentType.Death)).toBeUndefined();
    expect((getComponent(qpMiss.state, targetId, ComponentType.Fighter) as FighterComponent).hp).toBe(120);

    // (b) Hit absorbed completely by DR 100/- deals 0 damage and skips lethal save
    const highDrState = setDnD35EntityData(state, targetId, {
      ...getDnD35EntityData(state, targetId),
      temporaryDamageReductions: [{ amount: 100, bypassTags: [], sourceId: 'test_dr' }]
    });
    const qpZeroDmg = executeDnD35eResourcePoolAbility(highDrState, monkId, 'quivering_palm', {
      targetEntityId: targetId,
      forcedAttackerRoll: 19,
      forcedSaveRoll: 2
    });
    expect(qpZeroDmg.success).toBe(true);
    expect(getComponent(qpZeroDmg.state, targetId, ComponentType.Death)).toBeUndefined();

    // (c) Hit + net HP damage + failed Fort save kills target and spends weekly charge
    const qpRes = executeDnD35eResourcePoolAbility(state, monkId, 'quivering_palm', {
      targetEntityId: targetId,
      forcedAttackerRoll: 19,
      forcedSaveRoll: 2
    });
    expect(qpRes.success).toBe(true);
    state = qpRes.state;
    expect(getComponent(state, targetId, ComponentType.Death)).toBeDefined();
    expect(
      (getComponent(state, monkId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['quivering_palm']?.current
    ).toBe(0);

    // 6 days elapsed (Day 1 -> Day 7): still 0; 7 days elapsed (Day 1 -> Day 8): recharged to 1!
    expect(
      (getComponent(state, monkId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['quivering_palm']
        ?.lastRefreshedDay
    ).toBe(1);
    state = refreshResourcePools(state, monkId, 'daily', 7);
    expect(
      (getComponent(state, monkId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['quivering_palm']?.current
    ).toBe(0);
    state = refreshResourcePools(state, monkId, 'daily', 8);
    expect(
      (getComponent(state, monkId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['quivering_palm']?.current
    ).toBe(1);

    // L19 Empty Body: each 1-charge activation casts 1 round of etherealness (fixedCasterLevel: 1)
    state = advanceClassToLevel(state, monkId, 'monk', 19);
    const ebRes = executeDnD35eResourcePoolAbility(resetTurnBudget(state, monkId), monkId, 'empty_body');
    expect(ebRes.success).toBe(true);
    const ebStatus = (getComponent(ebRes.state, monkId, ComponentType.StatusEffects) as StatusEffectsComponent)
      ?.activeEffects.find((e) => e.effectId.includes('ethereal'));
    expect(ebStatus?.duration).toBe(1);

    // L20 -> 2d10, Perfect Self DR 10/magic (suppressed in Antimagic Field!) & Native Outsider type/subtype, Slow Fall any
    state = advanceClassToLevel(state, monkId, 'monk', 20);
    const dagL20 = evaluateDnD35eEntityDAG(state, monkId)!;
    expect(dagL20.attackRoutine.strikes[0]?.weaponDice).toBe('2d10');
    expect(
      resolveActorSpellAndPowerResistance({
        targetDndData: dagL20.dndData,
        targetModifiers: dagL20.statModifiers,
        targetSelfTags: dagL20.selfTags,
        domain: 'magic'
      }).effectiveResistance
    ).toBe(30);
    expect(dagL20.selfTags).toContain('type:outsider');
    expect(dagL20.selfTags).toContain('subtype:native');
    expect(dagL20.ruleOverrides.some((r) => r.ruleKey === 'immune_falling_damage' && r.value === true)).toBe(true);
    expect(
      (dagL20.dndData.temporaryDamageReductions ?? []).some((dr) => dr.amount === 10 && dr.bypassTags.includes('magic'))
    ).toBe(true);
    const dagL20Amf = evaluateDnD35eEntityDAG(state, monkId, { inAntimagicField: true })!;
    expect(
      (dagL20Amf.dndData.temporaryDamageReductions ?? []).some((dr) => dr.amount === 10 && dr.bypassTags.includes('magic'))
    ).toBe(false);

    // Equipping armor suppresses Flurry bonus attacks, and wielding longsword removes unarmed_bypass tags
    let armoredState = equipNewItem(state, monkId, 'leather_armor');
    armoredState = setDnD35EntityData(armoredState, monkId, {
      ...getDnD35EntityData(armoredState, monkId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    armoredState = executeDnD35eResourcePoolAbility(armoredState, monkId, 'flurry_of_blows').state;
    const dagArmored = evaluateDnD35eEntityDAG(armoredState, monkId)!;
    expect(dagArmored.selfTags).not.toContain('armor:none');
    expect(dagArmored.attackRoutine.strikes.length).toBe(3); // 15/10/5 L20 Monk BAB (3 attacks), NO flurry extra attacks

    expect(dagL20.attackRoutine.strikes[0]?.bypassTags).toContain('magic');
    expect(dagL20.attackRoutine.strikes[0]?.bypassTags).toContain('lawful');
    expect(dagL20.attackRoutine.strikes[0]?.bypassTags).toContain('adamantine');

    const armedState = equipNewItem(state, monkId, 'longsword');
    const dagArmed = evaluateDnD35eEntityDAG(armedState, monkId)!;
    expect(dagArmed.attackRoutine.strikes[0]?.bypassTags).not.toContain('adamantine');
    expect(dagArmed.attackRoutine.strikes[0]?.bypassTags).not.toContain('magic');
    expect(dagArmed.attackRoutine.strikes[0]?.bypassTags).not.toContain('lawful');
  });

  test('Paladin L1..L6: Detect Evil toggle, Divine Grace CHA-to-all-saves, Lay on Hands partial bank, Aura of Courage, Divine Health, Smite Evil 2/day & Remove Disease weekly refresh', () => {
    initRNG(23705);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Alhandra',
        raceId: 'human',
        classId: 'paladin',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 36,
        baseAbilityScores: { str: 16, dex: 10, con: 14, int: 10, wis: 12, cha: 16 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['power_attack', 'cleave'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const palId = created.entityId;

    // L1: Detect Evil toggle ON -> senses:detect_evil + executeAuraDetectionSweep detects Evil foes & ignores LG allies!
    const evilFoe = createLiveDnD35eActor(state, buildHostileWarriorDraft('Evil Cultist'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 8,
      y: 5
    });
    state = evilFoe.state;
    const detectOn = executeDnD35eResourcePoolAbility(state, palId, 'detect_evil');
    expect(detectOn.success).toBe(true);
    state = detectOn.state;
    expect(evaluateDnD35eEntityDAG(state, palId)!.selfTags).toContain('senses:detect_evil');
    const sweepEvil = executeAuraDetectionSweep(state, palId, { concentrationRound: 3, rangeFt: 60 });
    expect(sweepEvil.detectEvilActive).toBe(true);
    expect(sweepEvil.alignmentAuras.some((a) => a.entityId === evilFoe.entityId && a.alignmentAxis === 'evil')).toBe(
      true
    );
    expect(sweepEvil.alignmentAuras.some((a) => a.entityId === palId)).toBe(false);
    state = setDnD35EntityData(state, palId, {
      ...getDnD35EntityData(state, palId),
      actionBudget: createRoundActionBudget({ dexModifier: 0 })
    });
    const detectOff = executeDnD35eResourcePoolAbility(state, palId, 'detect_evil');
    expect(detectOff.success).toBe(true);
    state = detectOff.state;
    expect(evaluateDnD35eEntityDAG(state, palId)!.selfTags).not.toContain('senses:detect_evil');

    // Level to Paladin L6 -> CHA 16 (+3), Divine Grace +3 all saves, Lay on Hands bank = 6 * 3 = 18 HP,
    // Aura of Courage (immune:fear + +4 morale ally aura vs fear), Divine Health (immune:disease), Smite Evil 2/day, Remove Disease 1/week
    state = advanceClassToLevel(state, palId, 'paladin', 6, { abilityIncreaseKey: 'str' });
    const dagL6 = evaluateDnD35eEntityDAG(state, palId)!;
    // Paladin L6 base saves: Fort +5, Ref +2, Will +2. Abilities: CON +2, DEX +0, WIS +1. Divine Grace +3 all saves -> Fort 10, Ref 5, Will 6
    expect(dagL6.dagResult.saves.fort).toBe(10);
    expect(dagL6.dagResult.saves.ref).toBe(5);
    expect(dagL6.dagResult.saves.will).toBe(6);
    expect(dagL6.selfTags).toContain('immune:fear');
    expect(dagL6.selfTags).toContain('immune:disease');

    const poolsL6 = getComponent(state, palId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL6.pools['smite_evil']?.max).toBe(2);
    expect(poolsL6.pools['lay_on_hands']?.max).toBe(18);
    expect(poolsL6.pools['remove_disease']?.max).toBe(1);
    expect(poolsL6.pools['remove_disease']?.refreshCycle).toBe('weekly');

    // Lay on Hands heals ally for exact missing HP (7) leaving 11 HP in bank, AND can heal a dying ally (-3 HP -> positive)
    const allyRes = createLiveDnD35eActor(
      state,
      {
        characterName: 'Jozan',
        raceId: 'human',
        classId: 'fighter',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['dodge', 'toughness', 'weapon_focus'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: false, factionId: 'player', x: 6, y: 5 }
    );
    state = allyRes.state;
    const allyId = allyRes.entityId;
    const allyFighter = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    // Jozan has Toughness (+3 max_hp) -> base 50 + 3 = 53 effective maxHp; starting at 46 leaves 7 missing HP
    state = addComponent(state, allyId, { ...allyFighter, maxHp: 50, hp: 46 });

    state = resetTurnBudget(state, palId);
    const lohRes = executeDnD35eResourcePoolAbility(state, palId, 'lay_on_hands', { targetEntityId: allyId });
    expect(lohRes.success).toBe(true);
    state = lohRes.state;
    expect((getComponent(state, allyId, ComponentType.Fighter) as FighterComponent).hp).toBe(53);
    expect(
      (getComponent(state, palId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['lay_on_hands']?.current
    ).toBe(11);

    // Dying ally (-3 HP) can be healed by Lay on Hands and restored to alive!
    const dyingAllyState = addComponent(resetTurnBudget(state, palId), allyId, {
      ...(getComponent(state, allyId, ComponentType.Fighter) as FighterComponent),
      hp: -3,
      vitalityState: 'dying'
    });
    const lohDying = executeDnD35eResourcePoolAbility(dyingAllyState, palId, 'lay_on_hands', {
      targetEntityId: allyId
    });
    expect(lohDying.success).toBe(true);
    const revivedAlly = getComponent(lohDying.state, allyId, ComponentType.Fighter) as FighterComponent;
    expect(revivedAlly.hp).toBe(8); // -3 + 11 remaining bank
    expect(revivedAlly.vitalityState).toBe('alive');

    // Aura of Courage grants adjacent ally +4 morale save vs fear, does NOT double-stack with an existing +2 morale bonus,
    // and is suppressed when the Paladin is unconscious!
    const allyFearSave = resolveActorSavingThrow({
      state,
      entityId: allyId,
      saveType: 'will',
      saveModifier: evaluateDnD35eEntityDAG(state, allyId)!.dagResult.saves.will,
      dc: 20,
      effectTags: ['fear'],
      forcedNaturalRoll: 10
    });
    const allyNormalSave = resolveActorSavingThrow({
      state: allyFearSave.state,
      entityId: allyId,
      saveType: 'will',
      saveModifier: evaluateDnD35eEntityDAG(state, allyId)!.dagResult.saves.will,
      dc: 20,
      forcedNaturalRoll: 10
    });
    expect(allyFearSave.total - allyNormalSave.total).toBe(4);

    // Same-type stacking check: ally already has +2 unconditional morale Will bonus -> fear save adds only +2 marginal (total +4 morale, NOT +6!)
    const allyWithBaseMorale = setDnD35EntityData(state, allyId, {
      ...getDnD35EntityData(state, allyId),
      statModifiers: [
        ...(getDnD35EntityData(state, allyId).statModifiers ?? []),
        {
          targetStat: 'will',
          value: 2,
          bonusType: 'morale',
          sourceId: 'heroism_will',
          sourcePath: 'spell:heroism/will',
          origin: 'spell'
        }
      ]
    });
    const allyMoraleDag = evaluateDnD35eEntityDAG(allyWithBaseMorale, allyId)!;
    const stackedFearSave = resolveActorSavingThrow({
      state: allyWithBaseMorale,
      entityId: allyId,
      saveType: 'will',
      saveModifier: allyMoraleDag.dagResult.saves.will,
      dc: 20,
      effectTags: ['fear'],
      forcedNaturalRoll: 10
    });
    expect(stackedFearSave.total - allyNormalSave.total).toBe(4);

    // Unconscious Paladin suppresses Aura of Courage!
    const unconsciousPalState = setDnD35EntityData(state, palId, {
      ...getDnD35EntityData(state, palId),
      conditions: ['unconscious']
    });
    const fearSaveUnconsciousPal = resolveActorSavingThrow({
      state: unconsciousPalState,
      entityId: allyId,
      saveType: 'will',
      saveModifier: evaluateDnD35eEntityDAG(unconsciousPalState, allyId)!.dagResult.saves.will,
      dc: 20,
      effectTags: ['fear'],
      forcedNaturalRoll: 10
    });
    expect(fearSaveUnconsciousPal.total).toBe(allyNormalSave.total);

    // Remove Disease weekly refresh rollover
    const spentRdPools = getComponent(state, palId, ComponentType.ResourcePool) as ResourcePoolComponent;
    let rdState = addComponent(state, palId, {
      ...spentRdPools,
      pools: {
        ...spentRdPools.pools,
        remove_disease: { ...spentRdPools.pools['remove_disease']!, current: 0, lastRefreshedDay: 1 }
      }
    });
    rdState = refreshResourcePools(rdState, palId, 'daily', 7);
    expect(
      (getComponent(rdState, palId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['remove_disease']?.current
    ).toBe(0);
    rdState = refreshResourcePools(rdState, palId, 'daily', 8);
    expect(
      (getComponent(rdState, palId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['remove_disease']?.current
    ).toBe(1);
  });

  test('Rogue / Ranger / Wizard / Fighter Parity & M237 Zero Scanner Findings', () => {
    initRNG(23706);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    // 1. Rogue L2/L3: Evasion negates Reflex half-damage in light armor, fails in medium armor; Sneak Attack milestone hydration
    const rogueRes = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Lidda',
        raceId: 'human',
        classId: 'rogue',
        alignment: 'CN',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 10, dex: 18, con: 12, int: 14, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: {},
        selectedFeats: ['dodge', 'mobility'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let rState = advanceClassToLevel(rogueRes.state, rogueRes.entityId, 'rogue', 3);
    rState = equipNewItem(rState, rogueRes.entityId, 'leather_armor');
    const evasionSuccess = resolveActorSavingThrow({
      state: rState,
      entityId: rogueRes.entityId,
      saveType: 'ref',
      saveModifier: 5,
      dc: 12,
      saveEffect: 'half',
      forcedNaturalRoll: 15
    });
    expect(evasionSuccess.damageMultiplier).toBe(0);

    const medArmorState = equipNewItem(rState, rogueRes.entityId, 'chainmail');
    const evasionSuppressed = resolveActorSavingThrow({
      state: medArmorState,
      entityId: rogueRes.entityId,
      saveType: 'ref',
      saveModifier: 5,
      dc: 12,
      saveEffect: 'half',
      forcedNaturalRoll: 15
    });
    expect(evasionSuppressed.damageMultiplier).toBe(0.5);

    // 2. Ranger L8 Swift Tracker, L13 Camouflage vs L17 Hide in Plain Sight (natural terrain)
    const rangerRes = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Soveliss',
        raceId: 'human',
        classId: 'ranger',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 14, dex: 16, con: 12, int: 10, wis: 14, cha: 8 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { hide: 4, move_silently: 4, survival: 4 },
        selectedFeats: ['dodge', 'mobility'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let rngState = rangerRes.state;
    for (let hd = 2; hd <= 13; hd++) {
      const up = applyLevelUpToActor(rngState, rangerRes.entityId, {
        classId: 'ranger',
        hpMethod: 'average',
        addedSkillRanks: { survival: 1 },
        selectedFeats: [],
        ...(hd === 2 ? { combatStyle: 'archery' } : {})
      });
      expect(up.success).toBe(true);
      rngState = up.state;
    }

    // Swift Tracker (L8): normal-speed tracking nets 0 penalty; double-speed nets -10 (vs -20 for non-Swift-Tracker)
    const halfPace = resolveSurvivalForageOrTrack(rngState, rangerRes.entityId, {
      mode: 'track',
      trackDc: 20,
      trackingPace: 'half',
      forcedD20: 10
    });
    const normalPace = resolveSurvivalForageOrTrack(rngState, rangerRes.entityId, {
      mode: 'track',
      trackDc: 20,
      trackingPace: 'normal',
      forcedD20: 10
    });
    const doublePace = resolveSurvivalForageOrTrack(rngState, rangerRes.entityId, {
      mode: 'track',
      trackDc: 20,
      trackingPace: 'double',
      forcedD20: 10
    });
    expect(normalPace.checkTotal - normalPace.dc).toBe(halfPace.checkTotal - halfPace.dc);
    expect(doublePace.checkTotal - doublePace.dc).toBe(halfPace.checkTotal - halfPace.dc - 10);

    const ogreObs = createLiveDnD35eActor(
      rngState,
      buildHostileWarriorDraft('Watcher'),
      { isPlayer: false, factionId: 'monsters', x: 7, y: 5 }
    );
    rngState = ogreObs.state;
    const areaId = rngState.currentAreaId;
    const currentArea = rngState.campaign.areas[areaId];
    expect(currentArea).toBeDefined();
    const withAreaEnv = (s: GameState, env: 'outdoors' | 'indoors'): GameState => ({
      ...s,
      campaign: {
        ...s.campaign,
        areas: {
          ...s.campaign.areas,
          [areaId]: { ...currentArea!, environmentType: env }
        }
      }
    });
    // At L13 (Camouflage only): direct hostile observer STILL blocks Hide (PHB p. 48)
    expect(canActorEnterStealth(withAreaEnv(rngState, 'outdoors'), rangerRes.entityId).allowed).toBe(false);
    // At L17 (Hide in Plain Sight - natural terrain): can Hide outdoors while directly observed, still blocked indoors!
    for (let hd = 14; hd <= 17; hd++) {
      const up = applyLevelUpToActor(rngState, rangerRes.entityId, {
        classId: 'ranger',
        hpMethod: 'average',
        addedSkillRanks: { survival: 1 },
        selectedFeats: []
      });
      expect(up.success).toBe(true);
      rngState = up.state;
    }
    expect(evaluateDnD35eEntityDAG(rngState, rangerRes.entityId)!.selfTags).toContain('trait:hide_in_plain_sight_natural');
    expect(canActorEnterStealth(withAreaEnv(rngState, 'outdoors'), rangerRes.entityId).allowed).toBe(true);
    expect(canActorEnterStealth(withAreaEnv(rngState, 'indoors'), rangerRes.entityId).allowed).toBe(false);

    // 3. Wizard Evoker: school:evocation tag projected & live transcribeSpellFromBook grants +2 Spellcraft on specialist school only
    const wizRes = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Mialee',
        raceId: 'human',
        classId: 'wizard',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        arcaneSchool: 'evocation',
        prohibitedSchools: ['illusion', 'necromancy'],
        skillRanks: { spellcraft: 4 },
        selectedFeats: ['spell_focus', 'dodge'],
        knownSpells: ['magic_missile'],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let wizState = wizRes.state;
    const wizId = wizRes.entityId;
    const wizDag = evaluateDnD35eEntityDAG(wizState, wizId)!;
    expect(wizDag.selfTags).toContain('school:evocation');
    expect(
      resolveStatModTotal(wizDag.statModifiers, 'skill:spellcraft', wizDag.selfTags, ['learn_specialist_spell'])
    ).toBe(2);

    // Live transcribeSpellFromBook: Evocation spell ('burning_hands') gets +2 over non-specialist ('mage_armor')
    const [ws1, penId] = spawnItem(wizState, 'inkpen', 5, 5);
    const [ws2, ink1Id] = spawnItem(ws1, 'ink_vial', 5, 5);
    const [ws3, ink2Id] = spawnItem(ws2, 'ink_vial', 5, 5);
    const [ws4, bookId] = spawnItem(ws3, 'wizards_spellbook', 5, 5);
    const wizInv = getComponent(ws4, wizId, ComponentType.Inventory) as InventoryComponent;
    wizState = addComponent(ws4, wizId, { ...wizInv, items: [...wizInv.items, penId, ink1Id, ink2Id, bookId] });
    wizState = addComponent(wizState, bookId, {
      type: ComponentType.Structural,
      materialTag: 'paper',
      hardness: 1,
      hp: 3,
      maxHp: 3,
      breakDc: 12,
      objectSize: 'small',
      storedSpellIds: ['burning_hands', 'mage_armor']
    });
    const evocationTranscribe = transcribeSpellFromBook(wizState, wizId, bookId, {
      spellId: 'burning_hands',
      forcedD20: 10
    });
    const conjurationTranscribe = transcribeSpellFromBook(evocationTranscribe.state, wizId, bookId, {
      spellId: 'mage_armor',
      forcedD20: 10
    });
    expect(evocationTranscribe.success).toBe(true);
    expect(conjurationTranscribe.success).toBe(true);
    expect(evocationTranscribe.totalRoll - conjurationTranscribe.totalRoll).toBe(2);

    // 4. Content Parity Scanner reports 0 M237 findings!
    const scanOut = scanDnD35eRuleset(process.cwd(), buildSrcConsumerIndex(process.cwd()));
    const m237Findings = scanOut.findings.filter((f) => f.milestone === 'M237');
    expect(m237Findings).toEqual([]);
  });
});
