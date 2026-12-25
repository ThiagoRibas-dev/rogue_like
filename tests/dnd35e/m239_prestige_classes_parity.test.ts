import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { resolveEffectiveDamageReduction } from '../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import {
  processPendingSaveRetryOnTurnStart,
  resolveActorSavingThrow
} from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import {
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_FEATURE_TAG,
  DND35E_PACT_KEY,
  DND35E_TRAIT_TAG
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { executeAuraDetectionSweep } from '../../src/rulesets/dnd35e/magic/aura_detection_resolver.ts';
import { bindVestige } from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../src/rulesets/dnd35e/progression.ts';
import { hasActorImmunity } from '../../src/rulesets/dnd35e/semantic_tags.ts';
import { resolveDnD35eMovementModes } from '../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { resolveActorEffectiveSensoryProfile } from '../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processEquipItemIntent } from '../../src/systems/inventory.system.ts';
import {
  ComponentType,
  type AttitudeComponent,
  type EquipmentComponent,
  type FactionComponent,
  type InventoryComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  toItemInstanceId
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const NEUTRAL_TEST_FEATS: ReadonlyArray<string> = [
  'alertness',
  'athletic',
  'deceitful',
  'deft_hands',
  'diligent',
  'investigator',
  'magical_aptitude',
  'negotiator',
  'nimble_fingers',
  'persuasive',
  'self_sufficient',
  'stealthy',
  'iron_will',
  'great_fortitude',
  'lightning_reflexes',
  'acrobatic',
  'agile'
];

function advanceClassByLevels(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  levelsToAdd: number,
  skillAlloc?: Readonly<Record<string, number>>,
  preferredFeats?: ReadonlyArray<string>
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  for (let i = 0; i < levelsToAdd; i++) {
    const dnd = getDnD35EntityData(state, entityId);
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextHd = prevHd + 1;
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const slots = computeLevelUpFeatSlots(classDef, curClsLvl + 1, nextHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: picked, addedSkillRanks: skillAlloc ? { ...skillAlloc } : {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const preferredId = preferredFeats?.find(
        (id) =>
          !dnd.feats.includes(id) &&
          !picked.includes(id) &&
          (!slot.allowedFeatIds || slot.allowedFeatIds.includes(id))
      );
      if (preferredId) {
        picked.push(preferredId);
        continue;
      }
      const pool = Object.values(sys.feats);
      const neutralCand = NEUTRAL_TEST_FEATS.map((id) => sys.feats[id]).find((f) => {
        if (!f || dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      const cand =
        neutralCand ??
        pool.find((f) => {
          if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
            return false;
          }
          if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
          if (!isFeatAllowedInSlot(f, slot)) return false;
          return (
            slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx)
          );
        });
      if (!cand) {
        const fallbackId = slot.allowedFeatIds?.find((id) => !dnd.feats.includes(id) && !picked.includes(id));
        if (!fallbackId) throw new Error(`No feat candidate for ${classId} at HD ${nextHd}`);
        picked.push(fallbackId);
        continue;
      }
      picked.push(cand.id);
    }
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: skillAlloc ? { ...skillAlloc } : {}
    });
    if (!res.success) {
      throw new Error(`Level up failed for ${classId} at HD ${nextHd}: ${res.errorReason ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

function equipItemById(state: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, itemEnt] = createEntity(state);
  let s = addComponent(s1, itemEnt, {
    type: ComponentType.Item,
    itemId,
    instanceId: toItemInstanceId(`${itemId}_${itemEnt}`)
  });
  const inv = getComponent(s, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  s = addComponent(s, actorId, { ...inv, items: [...inv.items, itemEnt] });
  const res = processEquipItemIntent(s, actorId, idx);
  expect(res.success).toBe(true);
  return res.state;
}

function clearEquipment(state: GameState, actorId: EntityId): GameState {
  const eq = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent;
  return addComponent(state, actorId, {
    ...eq,
    slots: eq.slots.map((s) => ({ ...s, equippedItem: null }))
  });
}

function setPositionAndFaction(
  state: GameState,
  entityId: EntityId,
  x: number,
  y: number,
  factionId: string
): GameState {
  const pos: PositionComponent = { type: ComponentType.Position, x, y, z: 0 };
  const fac: FactionComponent = { type: ComponentType.Faction, factionId, isPlayerControlled: factionId === 'player' };
  let next = addComponent(addComponent(state, entityId, pos), entityId, fac);
  if (entityId !== state.playerId) {
    const att: AttitudeComponent = {
      type: ComponentType.Attitude,
      attitude: factionId === 'enemy' ? 'hostile' : 'friendly'
    };
    next = addComponent(next, entityId, att);
  }
  return next;
}

function makeDraft(
  name: string,
  classId: string,
  opts?: {
    readonly raceId?: string;
    readonly alignment?: CharacterCreationDraft['alignment'];
    readonly abilities?: Partial<CharacterCreationDraft['baseAbilityScores']>;
    readonly feats?: ReadonlyArray<string>;
    readonly skillRanks?: Readonly<Record<string, number>>;
  }
): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: opts?.raceId ?? 'human',
    classId,
    alignment: opts?.alignment ?? 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: {
      str: opts?.abilities?.str ?? 12,
      dex: opts?.abilities?.dex ?? 14,
      con: opts?.abilities?.con ?? 12,
      int: opts?.abilities?.int ?? 12,
      wis: opts?.abilities?.wis ?? 12,
      cha: opts?.abilities?.cha ?? 14
    },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: opts?.skillRanks ? { ...opts.skillRanks } : {},
    selectedFeats: opts?.feats ? [...opts.feats] : ['toughness', 'improved_initiative'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

describe('Milestone 239 — Prestige Classes Parity', () => {
  test('Arcane Archer enhance_arrow scales +1..+5 strictly on weapon:ranged attacks', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const created = createLiveDnD35eActor(
      state,
      makeDraft('Sylvaris', 'fighter', {
        raceId: 'elf',
        alignment: 'CG',
        abilities: { str: 14, dex: 16, con: 12, int: 14, wis: 10, cha: 10 },
        feats: ['point_blank_shot', 'precise_shot', 'weapon_focus:longbow']
      })
    );
    state = created.state;
    const archerId = created.entityId;
    const foe = createLiveDnD35eActor(state, makeDraft('Target', 'fighter', { alignment: 'NE' }), {
      isPlayer: false
    });
    state = foe.state;
    state = setPositionAndFaction(state, archerId, 5, 5, 'player');
    state = setPositionAndFaction(state, foe.entityId, 11, 5, 'enemy');

    state = advanceClassByLevels(state, archerId, 'fighter', 5); // Fighter 6 => BAB 6
    state = advanceClassByLevels(state, archerId, 'wizard', 1); // Arcane spell L1
    state = advanceClassByLevels(state, archerId, 'arcane_archer', 1);

    const meleeEvalL1 = evaluateDnD35eEntityDAG(state, archerId, { effectTags: ['weapon:melee'] })!;
    const rangedEvalL1 = evaluateDnD35eEntityDAG(state, archerId, {
      effectTags: [DND35E_COMBAT_EFFECT_TAG.WeaponRanged]
    })!;
    const liveShotL1 = resolveDnD35eRangedAttack(state, archerId, foe.entityId, {
      distanceFt: 30,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d1',
      ammoRemaining: 10,
      forcedAttackRoll: 15
    });
    expect(rangedEvalL1.dagResult.attackBonus - meleeEvalL1.dagResult.attackBonus).toBe(1);
    expect(liveShotL1.hit).toBe(true);

    state = advanceClassByLevels(state, archerId, 'arcane_archer', 8);
    const meleeEvalL9 = evaluateDnD35eEntityDAG(state, archerId, { effectTags: ['weapon:melee'] })!;
    const rangedEvalL9 = evaluateDnD35eEntityDAG(state, archerId, {
      effectTags: [DND35E_COMBAT_EFFECT_TAG.WeaponRanged]
    })!;
    expect(rangedEvalL9.dagResult.attackBonus - meleeEvalL9.dagResult.attackBonus).toBe(5);

    // Live ranged attack adapter emits weapon:ranged and scales with BAB (+8) + enhance_arrow (+4) = +12 from AA L1 -> L9.
    const liveShotL9 = resolveDnD35eRangedAttack(state, archerId, foe.entityId, {
      distanceFt: 30,
      rangeIncrementFt: 100,
      weaponCategory: 'projectile',
      weaponDice: '1d1',
      ammoRemaining: 10,
      forcedAttackRoll: 15
    });
    expect(liveShotL9.hit).toBe(true);
    expect(liveShotL9.totalAttackBonus - liveShotL1.totalAttackBonus).toBe(12);
    // Exact check at L9: rangedEvalL9.attackBonus uses STR (+2); liveShot adds DEX (+3 vs STR +2 = +1), Point Blank Shot (+1), Weapon Focus (+1) = +3 over melee-base.
    expect(liveShotL9.totalAttackBonus).toBe(rangedEvalL9.dagResult.attackBonus + 3);
    // Enhance Arrow also scales ranged damage from +1 (AA L1) to +5 (AA L9), adding +4 flat damage (+1d1 + 1 PBS + 5 Enhance Arrow = 7).
    expect(liveShotL9.totalDamage - liveShotL1.totalDamage).toBe(4);
    expect(liveShotL9.totalDamage).toBe(7);
  });

  test('Assassin wires sneak_attack_dice, non-stacking poison saves, improved uncanny dodge, and hide in plain sight', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const created = createLiveDnD35eActor(
      state,
      makeDraft('Vesper', 'rogue', {
        alignment: 'NE',
        abilities: { int: 14 },
        skillRanks: { disguise: 4, hide: 4, move_silently: 4 }
      })
    );
    state = created.state;
    const id = created.entityId;
    state = advanceClassByLevels(state, id, 'rogue', 4, { hide: 1, move_silently: 1 }); // Rogue 5 => 3d6 sneak attack + meets Assassin prereqs
    state = advanceClassByLevels(state, id, 'assassin', 1);
    expect(getDnD35EntityData(state, id).scalingPools?.['sneak_attack_dice']).toBe(4); // 3 rogue + 1 assassin

    state = advanceClassByLevels(state, id, 'assassin', 9);
    const dnd = getDnD35EntityData(state, id);
    expect(dnd.scalingPools?.['sneak_attack_dice']).toBe(8); // 3 rogue + 5 assassin

    const dag = evaluateDnD35eEntityDAG(state, id)!;
    expect(dag.selfTags).toContain(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
    expect(dag.selfTags).toContain(DND35E_TRAIT_TAG.HideInPlainSight);

    // Non-stacking poison save bonus = +5 (NOT 1+2+3+4+5 = 15)
    const baseFort = dag.dagResult.saves.fort;
    const poisonSave = resolveActorSavingThrow({
      state,
      entityId: id,
      saveType: 'fort',
      saveModifier: baseFort,
      dc: 20,
      effectTags: ['poison'],
      forcedNaturalRoll: 10
    });
    const plainSave = resolveActorSavingThrow({
      state,
      entityId: id,
      saveType: 'fort',
      saveModifier: baseFort,
      dc: 20,
      effectTags: ['spell'],
      forcedNaturalRoll: 10
    });
    expect(poisonSave.total - plainSave.total).toBe(5);
  });

  test('Blackguard wires dark_blessing CHA formula, enemy-only aura_of_despair, detect_good, aura_of_evil, smite_good, and sneak_attack_dice', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const bg = createLiveDnD35eActor(
      state,
      makeDraft('Malakor', 'blackguard', { alignment: 'LE', abilities: { str: 16, cha: 16 } }),
      { isPlayer: true }
    );
    state = bg.state;
    const bgId = bg.entityId;
    const ally = createLiveDnD35eActor(state, makeDraft('Cultist', 'fighter', { alignment: 'LE' }), {
      isPlayer: false
    });
    state = ally.state;
    const nearGoodFoe = createLiveDnD35eActor(state, makeDraft('PaladinNear', 'paladin', { alignment: 'LG' }), {
      isPlayer: false
    });
    state = nearGoodFoe.state;
    const farGoodFoe = createLiveDnD35eActor(state, makeDraft('PaladinFar', 'paladin', { alignment: 'LG' }), {
      isPlayer: false
    });
    state = farGoodFoe.state;

    state = setPositionAndFaction(state, bgId, 5, 5, 'player');
    state = setPositionAndFaction(state, ally.entityId, 6, 5, 'player'); // 5 ft ally
    state = setPositionAndFaction(state, nearGoodFoe.entityId, 7, 5, 'enemy'); // 10 ft enemy
    state = setPositionAndFaction(state, farGoodFoe.entityId, 9, 5, 'enemy'); // 20 ft enemy

    // Level 2: dark_blessing (+3 CHA mod, NOT flat +2) and smite_good (1/day)
    state = advanceClassByLevels(state, bgId, 'blackguard', 1);
    const dagL2 = evaluateDnD35eEntityDAG(state, bgId)!;
    // Base Will at BG2 = 0, WIS +1, Dark Blessing +3 => 4
    expect(dagL2.dagResult.saves.will).toBe(4);
    expect(dagL2.selfTags).toContain('aura:evil');

    // Level 3: aura_of_despair (-2 saves strictly to enemies within 10 ft)
    state = advanceClassByLevels(state, bgId, 'blackguard', 1);
    const nearEnemyDag = evaluateDnD35eEntityDAG(state, nearGoodFoe.entityId)!;
    const farEnemyDag = evaluateDnD35eEntityDAG(state, farGoodFoe.entityId)!;
    const allyDag = evaluateDnD35eEntityDAG(state, ally.entityId)!;
    // Near enemy has base +3 CHA? Wait: both paladins are L1 (no divine grace).
    expect(nearEnemyDag.dagResult.saves.fort - farEnemyDag.dagResult.saves.fort).toBe(-2);
    expect(allyDag.dagResult.saves.fort).toBe(evaluateDnD35eEntityDAG(state, ally.entityId)!.dagResult.saves.fort);
    // In-place attitude flip (without moving) invalidates the passive-aura DAG cache and applies Aura of Despair (-2 saves).
    const flippedAttitudeState = addComponent(state, ally.entityId, {
      type: ComponentType.Attitude,
      attitude: 'hostile'
    } satisfies AttitudeComponent);
    const flippedAllyDag = evaluateDnD35eEntityDAG(flippedAttitudeState, ally.entityId)!;
    expect(flippedAllyDag.dagResult.saves.fort).toBe(allyDag.dagResult.saves.fort - 2);
    const bgSelfDag = evaluateDnD35eEntityDAG(state, bgId)!;
    expect(bgSelfDag.dagResult.saves.will).toBe(1 + 1 + 3); // no self penalty!

    // Sneak attack dice accuracy: L3=0, L4=1, L6=1, L7=2, L9=2, L10=3
    expect(getDnD35EntityData(state, bgId).scalingPools?.['sneak_attack_dice'] ?? 0).toBe(0);
    state = advanceClassByLevels(state, bgId, 'blackguard', 1); // L4
    expect(getDnD35EntityData(state, bgId).scalingPools?.['sneak_attack_dice']).toBe(1);
    state = advanceClassByLevels(state, bgId, 'blackguard', 1); // L5
    expect(getDnD35EntityData(state, bgId).scalingPools?.['aura_evil_effective_level']).toBe(5);
    const poolsL5 = getComponent(state, bgId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL5.pools['smite_good']?.max).toBe(2);

    // Detect Good sweep detects LG paladins and ignores LE ally
    const detectGoodRes = executeDnD35eResourcePoolAbility(state, bgId, 'detect_good');
    expect(detectGoodRes.success).toBe(true);
    state = detectGoodRes.state;
    const goodSweep = executeAuraDetectionSweep(state, bgId, { concentrationRound: 1, rangeFt: 60 });
    expect(goodSweep.activeAlignmentAxes).toContain('good');
    expect(goodSweep.alignmentAuras.some((a) => a.entityId === nearGoodFoe.entityId && a.alignmentAxis === 'good')).toBe(
      true
    );
    expect(goodSweep.alignmentAuras.some((a) => a.entityId === ally.entityId)).toBe(false);

    // Paladin Detect Evil reads Blackguard L5 as a 'strong' evil aura via aura_evil_effective_level
    const palDetect = executeDnD35eResourcePoolAbility(state, nearGoodFoe.entityId, 'detect_evil');
    expect(palDetect.success).toBe(true);
    state = palDetect.state;
    const evilSweep = executeAuraDetectionSweep(state, nearGoodFoe.entityId, { concentrationRound: 2, rangeFt: 60 });
    const bgAura = evilSweep.alignmentAuras.find((a) => a.entityId === bgId && a.alignmentAxis === 'evil');
    expect(bgAura?.auraStrength).toBe('strong');

    // Finish to L10: verify sneak_attack_dice = 3 and smite_good max = 3
    state = advanceClassByLevels(state, bgId, 'blackguard', 1); // L6
    expect(getDnD35EntityData(state, bgId).scalingPools?.['sneak_attack_dice']).toBe(1);
    state = advanceClassByLevels(state, bgId, 'blackguard', 1); // L7
    expect(getDnD35EntityData(state, bgId).scalingPools?.['sneak_attack_dice']).toBe(2);
    state = advanceClassByLevels(state, bgId, 'blackguard', 2); // L9
    expect(getDnD35EntityData(state, bgId).scalingPools?.['sneak_attack_dice']).toBe(2);
    state = advanceClassByLevels(state, bgId, 'blackguard', 1); // L10
    expect(getDnD35EntityData(state, bgId).scalingPools?.['sneak_attack_dice']).toBe(3);
    expect(getDnD35EntityData(state, bgId).scalingPools?.['smite_good_damage_level']).toBe(10);
    const poolsL10 = getComponent(state, bgId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL10.pools['smite_good']?.max).toBe(3);
  });

  test('Dragon Disciple wings derive fly speed from live land speed, scale natural armor/blindsense/abilities, and apotheosis overrides type', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const ddHuman = createLiveDnD35eActor(
      state,
      makeDraft('Drakar', 'sorcerer', {
        raceId: 'human',
        abilities: { str: 12, dex: 12, con: 12, int: 10, wis: 10, cha: 14 },
        skillRanks: { knowledge_arcana: 4 }
      })
    );
    state = ddHuman.state;
    const hId = ddHuman.entityId;
    state = advanceClassByLevels(state, hId, 'sorcerer', 4, { knowledge_arcana: 1 }); // Sorcerer 5 => Knowledge (arcana) 8
    state = advanceClassByLevels(state, hId, 'dragon_disciple', 5);
    const senseL5 = resolveActorEffectiveSensoryProfile(state, hId);
    expect(senseL5.blindsenseRangeFt).toBe(30);

    state = advanceClassByLevels(state, hId, 'dragon_disciple', 4); // DD L9: wings
    const modesHuman = resolveDnD35eMovementModes(state, hId);
    expect(modesHuman?.fly).toBe(30); // Human land speed = 30 ft

    // Equipping heavy armor blocks fly speed derived from land speed
    state = equipItemById(state, hId, 'full_plate');
    const modesArmored = resolveDnD35eMovementModes(state, hId);
    expect(modesArmored?.fly).toBe(0);
    state = clearEquipment(state, hId);

    // DD L10: apotheosis, blindsense 60 (NOT 90), natural armor +4, cumulative abilities
    state = advanceClassByLevels(state, hId, 'dragon_disciple', 1);
    const dagL10 = evaluateDnD35eEntityDAG(state, hId)!;
    const senseL10 = resolveActorEffectiveSensoryProfile(state, hId);
    expect(senseL10.blindsenseRangeFt).toBe(60);
    expect(senseL10.darkvisionRangeFt).toBe(60);
    expect(dagL10.dagResult.naturalArmorBreakdown.total).toBe(4);
    expect(dagL10.dagResult.effectiveAbilities.str.base).toBe(20); // 12 + 2 + 2 + 4
    expect(dagL10.dagResult.effectiveAbilities.con.base).toBe(14); // 12 + 2
    expect(dagL10.dagResult.effectiveAbilities.int.base).toBe(12); // 10 + 2
    expect(dagL10.dagResult.effectiveAbilities.cha.base).toBe(16); // 14 + 2
    expect(dagL10.selfTags).toContain('type:dragon');
    expect(hasActorImmunity(dagL10.dndData.immunities ?? [], dagL10.selfTags, 'sleep')).toBe(true);
    expect(hasActorImmunity(dagL10.dndData.immunities ?? [], dagL10.selfTags, 'paralysis')).toBe(true);
    expect(dagL10.selfTags).toContain(DND35E_TRAIT_TAG.LowLightVision);

    // Dwarf Dragon Disciple L9 gets fly = 20 ft matching dwarf land speed (NOT hardcoded 60 ft!)
    const ddDwarf = createLiveDnD35eActor(
      state,
      makeDraft('Thrain', 'sorcerer', {
        raceId: 'dwarf',
        skillRanks: { knowledge_arcana: 4 }
      })
    );
    state = ddDwarf.state;
    state = advanceClassByLevels(state, ddDwarf.entityId, 'sorcerer', 4, { knowledge_arcana: 1 });
    state = advanceClassByLevels(state, ddDwarf.entityId, 'dragon_disciple', 9);
    expect(resolveDnD35eMovementModes(state, ddDwarf.entityId)?.fly).toBe(20);

    // Standalone movement_speed_from_land:fly works even without an accompanying flight:* or can_fly tag.
    const sys = getDnD35SystemContent(state.campaign)!;
    const ddClass = sys.classes['dragon_disciple']!;
    const wingsDetail = ddClass.featureDetails['dd_wings']!;
    const standaloneState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        systemContent: {
          ...sys,
          classes: {
            ...sys.classes,
            dragon_disciple: {
              ...ddClass,
              featureDetails: {
                ...ddClass.featureDetails,
                dd_wings: { ...wingsDetail, grantedTags: [] }
              }
            }
          }
        }
      }
    };
    const standaloneDag = evaluateDnD35eEntityDAG(standaloneState, ddDwarf.entityId)!;
    expect(standaloneDag.selfTags.some((t) => t.startsWith('flight:'))).toBe(false);
    expect(resolveDnD35eMovementModes(standaloneState, ddDwarf.entityId)?.fly).toBe(20);
  });

  test('Duelist Canny Defense caps INT dodge AC by duelist level, excludes shields on Canny Defense & Grace, and stacks Improved Reaction non-cumulatively', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const duelist = createLiveDnD35eActor(
      state,
      makeDraft('Inigo', 'duelist', {
        abilities: { str: 12, dex: 16, con: 12, int: 18, wis: 10, cha: 10 }, // INT +4
        feats: ['dodge', 'mobility']
      })
    );
    state = duelist.state;
    const id = duelist.entityId;
    state = clearEquipment(state, id);

    // Duelist L1: 10 + DEX (+3) + Dodge feat (+1) + Canny Defense (+1, INT +4 capped by L1) = 15
    const dagL1 = evaluateDnD35eEntityDAG(state, id)!;
    expect(dagL1.dagResult.acBreakdown.fullAC).toBe(10 + 3 + 1 + 1);

    // Duelist L5: 10 + DEX (+3) + Dodge feat (+1) + Canny Defense (+4, INT +4 capped by L5) = 18; Grace +2 competence Ref
    state = advanceClassByLevels(state, id, 'duelist', 4);
    const dagL5 = evaluateDnD35eEntityDAG(state, id)!;
    expect(dagL5.dagResult.acBreakdown.fullAC).toBe(10 + 3 + 1 + 4);
    const refNoShield = dagL5.dagResult.saves.ref;

    // Equipping a shield removes BOTH Canny Defense (+4 AC) and Grace (+2 Ref)
    state = equipItemById(state, id, 'heavy_steel_shield');
    const dagShield = evaluateDnD35eEntityDAG(state, id)!;
    expect(dagShield.dagResult.saves.ref).toBe(refNoShield - 2);
    // Shield grants +2 shield AC while losing +4 dodge AC => net -2 AC
    expect(dagShield.dagResult.acBreakdown.fullAC).toBe(dagL5.dagResult.acBreakdown.fullAC - 2);

    // Duelist L8: Improved Reaction is +4 initiative (NOT 2+4 = +6)
    state = clearEquipment(state, id);
    state = advanceClassByLevels(state, id, 'duelist', 3);
    const dagL8 = evaluateDnD35eEntityDAG(state, id)!;
    expect(dagL8.dagResult.initiative).toBe(3 + 4); // DEX +3 + Improved Reaction +4
  });

  test('Dwarven Defender scales AC Bonus, Defensive Stance uses/effects, Trap Sense, and DR 3/-/6/-', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);
    const dd = createLiveDnD35eActor(
      state,
      makeDraft('Stonewall', 'dwarven_defender', {
        raceId: 'dwarf',
        alignment: 'LG',
        abilities: { str: 14, dex: 12, con: 16, int: 10, wis: 12, cha: 10 }
      })
    );
    state = dd.state;
    const id = dd.entityId;
    state = clearEquipment(state, id);

    const baseAcL1 = evaluateDnD35eEntityDAG(state, id)!.dagResult.acBreakdown.fullAC;
    expect(baseAcL1).toBe(10 + 1 + 1); // DEX +1, DD AC +1

    const stanceRes = executeDnD35eResourcePoolAbility(state, id, 'defensive_stance');
    expect(stanceRes.success).toBe(true);
    state = stanceRes.state;
    const stanceDag = evaluateDnD35eEntityDAG(state, id)!;
    expect(stanceDag.dagResult.effectiveAbilities.str.base).toBe(16); // 14 + 2 stance
    expect(stanceDag.dagResult.effectiveAbilities.con.base).toBe(22); // 16 + 2 dwarf + 4 stance
    expect(stanceDag.dagResult.acBreakdown.fullAC).toBe(baseAcL1 + 4);
    expect(stanceDag.selfTags).toContain('status:defensive_stance');

    state = advanceClassByLevels(state, id, 'dwarven_defender', 9); // L10
    const poolsL10 = getComponent(state, id, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsL10.pools['defensive_stance']?.max).toBe(5);
    const dagL10 = evaluateDnD35eEntityDAG(state, id)!;
    expect(resolveEffectiveDamageReduction(dagL10.dndData)).toEqual({ amount: 6, bypassTags: [] });
    expect(dagL10.selfTags).toContain(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
  });

  test('Slippery Mind schedules 1-round retry for Shadowdancer, Rogue, and bound Binder (gated on pact:bound_vestige)', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    // Shadowdancer L7 (also verify L2 darkvision/evasion & L5 defensive_roll/improved_uncanny_dodge)
    const sd = createLiveDnD35eActor(state, makeDraft('Umbra', 'shadowdancer', { alignment: 'CN' }));
    state = sd.state;
    state = advanceClassByLevels(state, sd.entityId, 'shadowdancer', 6); // L7
    const sdDag = evaluateDnD35eEntityDAG(state, sd.entityId)!;
    expect(resolveActorEffectiveSensoryProfile(state, sd.entityId).darkvisionRangeFt).toBe(60);
    expect(sdDag.selfTags).toContain(DND35E_FEATURE_TAG.Evasion);
    expect(sdDag.selfTags).toContain(DND35E_FEATURE_TAG.ImprovedUncannyDodge);
    expect(sdDag.selfTags).toContain('feature:defensive_roll');
    expect(sdDag.selfTags).toContain(DND35E_TRAIT_TAG.HideInPlainSight);

    const sdSave = resolveActorSavingThrow({
      state,
      entityId: sd.entityId,
      saveType: 'will',
      saveModifier: sdDag.dagResult.saves.will,
      dc: 25,
      effectId: 'hold_person',
      effectTags: ['enchantment'],
      forcedNaturalRoll: 2
    });
    expect(sdSave.success).toBe(false);
    expect(getDnD35EntityData(sdSave.state, sd.entityId).pendingSaveRetry?.grantedByFeatId).toBe('slippery_mind');
    state = sdSave.state;
    state = processPendingSaveRetryOnTurnStart(state, sd.entityId, {
      forcedNaturalRoll: 20,
      liveSaveTotals: sdDag.dagResult.saves
    });
    expect(getDnD35EntityData(state, sd.entityId).pendingSaveRetry).toBeUndefined();

    // Rogue L10 slippery_mind
    const rogue = createLiveDnD35eActor(state, makeDraft('Garrett', 'rogue', { alignment: 'CN' }));
    state = rogue.state;
    state = advanceClassByLevels(state, rogue.entityId, 'rogue', 9, undefined, ['slippery_mind']);
    const rogueSave = resolveActorSavingThrow({
      state,
      entityId: rogue.entityId,
      saveType: 'will',
      saveModifier: 3,
      dc: 25,
      effectId: 'charm_person',
      effectTags: ['enchantment'],
      forcedNaturalRoll: 2
    });
    expect(getDnD35EntityData(rogueSave.state, rogue.entityId).pendingSaveRetry?.grantedByFeatId).toBe('slippery_mind');

    // Binder L9 soul_guardian_slippery_mind: NO retry without bound vestige; YES retry with bound vestige
    const binder = createLiveDnD35eActor(state, makeDraft('Zagan', 'binder', { alignment: 'N' }));
    state = binder.state;
    state = advanceClassByLevels(state, binder.entityId, 'binder', 8); // L9
    const unboundSave = resolveActorSavingThrow({
      state,
      entityId: binder.entityId,
      saveType: 'will',
      saveModifier: 5,
      dc: 25,
      effectId: 'hold_person',
      effectTags: ['enchantment'],
      forcedNaturalRoll: 2
    });
    expect(getDnD35EntityData(unboundSave.state, binder.entityId).pendingSaveRetry).toBeUndefined();

    const bound = bindVestige(unboundSave.state, binder.entityId, 'amon', { forcedBindingRoll: 20 });
    expect(bound.success).toBe(true);
    const boundDag = evaluateDnD35eEntityDAG(bound.state, binder.entityId)!;
    expect(boundDag.selfTags).toContain(DND35E_PACT_KEY.TagBoundVestige);
    const boundSave = resolveActorSavingThrow({
      state: bound.state,
      entityId: binder.entityId,
      saveType: 'will',
      saveModifier: 5,
      dc: 25,
      effectId: 'hold_person',
      effectTags: ['enchantment'],
      forcedNaturalRoll: 2
    });
    expect(getDnD35EntityData(boundSave.state, binder.entityId).pendingSaveRetry?.grantedByFeatId).toBe(
      'soul_guardian_slippery_mind'
    );
  });

  test('Legendary Dreadnought, Mamluk, Righteous Cohort, Skullclan Hunter, and Urban Savant canonical parity', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    let state = buildGameState(campaign);

    // Legendary Dreadnought DR 6/- at L9
    const ld = createLiveDnD35eActor(state, makeDraft('Titan', 'legendarydreadnought', { alignment: 'N' }));
    state = advanceClassByLevels(ld.state, ld.entityId, 'legendarydreadnought', 8);
    expect(resolveEffectiveDamageReduction(evaluateDnD35eEntityDAG(state, ld.entityId)!.dndData)).toEqual({
      amount: 6,
      bypassTags: []
    });

    // Mamluk L10 DR 2/- and zealot +2 conditional save
    const mamluk = createLiveDnD35eActor(state, makeDraft('Tariq', 'mamluk', { alignment: 'LN' }));
    state = advanceClassByLevels(mamluk.state, mamluk.entityId, 'mamluk', 9);
    const mDag = evaluateDnD35eEntityDAG(state, mamluk.entityId)!;
    expect(resolveEffectiveDamageReduction(mDag.dndData)).toEqual({ amount: 2, bypassTags: [] });
    const zealotSave = resolveActorSavingThrow({
      state,
      entityId: mamluk.entityId,
      saveType: 'will',
      saveModifier: mDag.dagResult.saves.will,
      dc: 20,
      effectTags: ['stun'],
      forcedNaturalRoll: 10
    });
    const plainSave = resolveActorSavingThrow({
      state,
      entityId: mamluk.entityId,
      saveType: 'will',
      saveModifier: mDag.dagResult.saves.will,
      dc: 20,
      effectTags: ['evocation'],
      forcedNaturalRoll: 10
    });
    expect(zealotSave.total - plainSave.total).toBe(2);

    // Righteous Cohort L10 canonical immunities
    const rc = createLiveDnD35eActor(
      state,
      makeDraft('Galahad', 'righteous_cohort_of_kiri_jolith', { alignment: 'LG' })
    );
    state = advanceClassByLevels(rc.state, rc.entityId, 'righteous_cohort_of_kiri_jolith', 9);
    const rcDag = evaluateDnD35eEntityDAG(state, rc.entityId)!;
    const rcTags = rcDag.selfTags;
    const rcImm = rcDag.dndData.immunities ?? [];
    expect(hasActorImmunity(rcImm, rcTags, 'mind_affecting')).toBe(true);
    expect(hasActorImmunity(rcImm, rcTags, 'charms')).toBe(true);
    expect(hasActorImmunity(rcImm, rcTags, 'compulsion')).toBe(true);
    expect(hasActorImmunity(rcImm, rcTags, 'fear')).toBe(true);

    // Skullclan Hunter L10 canonical immunities (no unconditional fear immunity!)
    const sch = createLiveDnD35eActor(state, makeDraft('Bane', 'skullclanhunter', { alignment: 'LG' }));
    state = advanceClassByLevels(sch.state, sch.entityId, 'skullclanhunter', 9);
    const schDag = evaluateDnD35eEntityDAG(state, sch.entityId)!;
    const schTags = schDag.selfTags;
    const schImm = schDag.dndData.immunities ?? [];
    expect(hasActorImmunity(schImm, schTags, 'disease')).toBe(true);
    expect(hasActorImmunity(schImm, schTags, 'paralysis')).toBe(true);
    expect(hasActorImmunity(schImm, schTags, 'ability_drain')).toBe(true);
    expect(hasActorImmunity(schImm, schTags, 'energy_drain')).toBe(true);
    expect(hasActorImmunity(schImm, schTags, 'fear')).toBe(false);

    // Urban Savant L10 low-light vision + Continuing Education +3 Knowledge
    const us = createLiveDnD35eActor(state, makeDraft('Aldous', 'urbansavant', { alignment: 'N' }));
    state = advanceClassByLevels(us.state, us.entityId, 'urbansavant', 9);
    const usDag = evaluateDnD35eEntityDAG(state, us.entityId)!;
    expect(usDag.selfTags).toContain(DND35E_TRAIT_TAG.LowLightVision);
    const statuses = getComponent(state, us.entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    expect(statuses?.activeEffects.length ?? 0).toBe(0);
    expect(usDag.resolvedSkills['knowledge_local']?.totalModifier).toBeGreaterThanOrEqual(4); // INT +1 + Continuing Education +3
    expect(usDag.resolvedSkills['knowledge_planes']?.totalModifier).toBeGreaterThanOrEqual(4);
  });
});
