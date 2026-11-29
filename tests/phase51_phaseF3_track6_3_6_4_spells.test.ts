import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeEntity, spawnItem } from '../src/core/ecs.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../src/rulesets/dnd35e/builder/builder_validation.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { evaluateDnD35eEntityDAG } from '../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { executeDragonBreathWeaponMode } from '../src/rulesets/dnd35e/combat/breath_weapon_resolver.ts';
import { resolveSlipperyFloorStepHazard } from '../src/rulesets/dnd35e/combat/floor_hazard_resolver.ts';
import { dnd35eRulesetContract } from '../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { executeDnD35eSpellCast } from '../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluatePrerequisiteAST } from '../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../src/rulesets/dnd35e/progression.ts';
import { resolveActorSkillCheckWithReactions } from '../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import { resolveDnD35eMovementModes } from '../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildDnD35eQuickcastModel } from '../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { buildActorHotbarSlots } from '../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../src/systems/lifecycle.system.ts';
import { updateActorTacticalDoctrine } from '../src/systems/stance.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FactionComponent,
  type FieldComponent,
  type FighterComponent,
  type InventoryComponent,
  type StatusEffectsComponent
} from '../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../src/types/game-state.types.ts';
import { IntentType } from '../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function createActor(
  stateIn: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x?: number;
    readonly y?: number;
    readonly hp?: number;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: EngineMode.TurnBased };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) state = addComponent(state, entityId, { type: ComponentType.Player });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: draft.characterName, mannerisms: [] });
  state = addComponent(state, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: 'Phase F3 test actor'
  });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: opts.x ?? 5, y: opts.y ?? 5, z: 0 });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId ?? 'player' });
  if (opts.factionId === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  const maxHp = opts.hp ?? 120;
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: maxHp,
    maxHp,
    attack: 4,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = applyCharacterCreationToPlayer(state, entityId, draft);
  return { state, entityId };
}

function levelUpActorTo(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetHd: number,
  skillId = 'concentration'
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  const initDnd = getDnD35EntityData(state, entityId);
  const startHd = aggregateProgressionChassis(initDnd.tracks, 0, initDnd.levelAdjustment ?? 0).totalHD;
  for (let hd = startHd + 1; hd <= targetHd; hd++) {
    const dnd = getDnD35EntityData(state, entityId);
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextHd = prevHd + 1;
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
      addedSkillRanks: { [skillId]: 1 },
      ...(nextHd % 4 === 0 ? { abilityScoreIncrease: classId === 'cleric' ? 'wis' : 'str' } : {})
    });
    if (!res.success) throw new Error(`Level-up failed at HD ${nextHd}: ${res.errorReason ?? 'unknown'}`);
    state = res.state;
  }
  return state;
}

function setPreparedSpellOnActor(
  state: GameState,
  actorId: EntityId,
  classId: string,
  spellId: string,
  spellLevel: number,
  domainSlot = false
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  const book = dnd.spellbooksByClass?.[classId];
  if (!book) throw new Error(`Missing spellbook ${classId}`);
  const slot = {
    slotId: `slot_${spellId}_${spellLevel}_${(book.preparedSlots ?? []).length}`,
    slotIndex: (book.preparedSlots ?? []).length,
    spellLevel,
    preparedSpellId: spellId,
    expended: false,
    ...(domainSlot ? { slotKind: 'domain' as const } : {})
  };
  return setDnD35EntityData(state, actorId, {
    ...dnd,
    spellbooksByClass: {
      ...(dnd.spellbooksByClass ?? {}),
      [classId]: {
        ...book,
        preparedSlots: [...(book.preparedSlots ?? []), slot],
        preparedSpellIds: Array.from(new Set([...book.preparedSpellIds, spellId]))
      }
    }
  });
}

function buildClericDraft(name: string, deityId = 'pelor', alignment: CharacterCreationDraft['alignment'] = 'LG'): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'cleric',
    alignment,
    deityId,
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 18, cha: 14 },
    selectedAcfs: [],
    domains: ['sun', 'good'],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, spellcraft: 4, search: 4 },
    selectedFeats: ['toughness', 'combat_casting'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

function buildFighterDraft(name: string, deityId = 'pelor'): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LG',
    deityId,
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 16, dex: 14, con: 14, int: 10, wis: 10, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 4 },
    selectedFeats: ['power_attack', 'cleave', 'weapon_focus:longsword'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

function giveAndEquipItem(stateIn: GameState, actorId: EntityId, itemId: string): GameState {
  const [s1, itemEid] = spawnItem(stateIn, itemId);
  if (itemEid === null) throw new Error(`Failed to spawn "${itemId}"`);
  const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent;
  const idx = inv.items.length;
  const s2 = addComponent(s1, actorId, { ...inv, items: [...inv.items, itemEid] });
  const eq = processEquipItemIntent(s2, actorId, idx);
  if (!eq.success) throw new Error(`Failed to equip "${itemId}"`);
  return eq.state;
}

describe('Phase F.3 (Milestone 198.3) — Track 6.3 & 6.4 Spells, Mounts, Legacy Fixes & Live DAG Projections', () => {
  const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('Track 6.3 Group Buffs: Elation, Recitation (Deity Tags), Lesser Holy Transformation, Righteous Wrath, Snowshoes, Superior Resistance', () => {
    let state = buildGameState(baseCampaign);

    const casterCreated = createActor(state, buildClericDraft('Triel', 'lliira'), { isPlayer: true, x: 11, y: 5 });
    state = levelUpActorTo(casterCreated.state, casterCreated.entityId, 'cleric', 12);
    const casterId = casterCreated.entityId;

    const sameDeityAlly = createActor(state, buildFighterDraft('SameDeityAlly', 'lliira'), { x: 12, y: 5 });
    state = levelUpActorTo(sameDeityAlly.state, sameDeityAlly.entityId, 'fighter', 8);
    const sameAllyId = sameDeityAlly.entityId;

    const diffDeityAlly = createActor(state, buildFighterDraft('DiffDeityAlly', 'pelor'), { x: 11, y: 6 });
    state = levelUpActorTo(diffDeityAlly.state, diffDeityAlly.entityId, 'fighter', 8);
    const diffAllyId = diffDeityAlly.entityId;

    const undeadAlly = createActor(state, buildFighterDraft('BoneAlly', 'pelor'), { x: 14, y: 5 });
    const boneDnd = getDnD35EntityData(undeadAlly.state, undeadAlly.entityId);
    state = setDnD35EntityData(undeadAlly.state, undeadAlly.entityId, { ...boneDnd, creatureType: 'undead' });
    const undeadAllyId = undeadAlly.entityId;

    const foeCreated = createActor(state, buildFighterDraft('Cultist', 'bane'), { factionId: 'monsters', x: 11, y: 4 });
    state = levelUpActorTo(foeCreated.state, foeCreated.entityId, 'fighter', 8);
    const foeId = foeCreated.entityId;
    state = addComponent(state, foeId, {
      ...(getComponent(state, foeId, ComponentType.Fighter) as FighterComponent),
      hp: 200,
      maxHp: 200
    });

    // Equip weapon on caster so Righteous Wrath attack bonuses apply on strikes
    state = giveAndEquipItem(state, casterId, 'longsword');

    const preFoeDag = evaluateDnD35eEntityDAG(state, foeId)!;
    const preSameAllyDag = evaluateDnD35eEntityDAG(state, sameAllyId)!;
    const preDiffAllyDag = evaluateDnD35eEntityDAG(state, diffAllyId)!;

    // 1. Elation (Clr 2): +2 morale STR/DEX, +5 ft speed for living allies only
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'elation', 2);
    const elationRes = executeDnD35eSpellCast(state, casterId, { x: 11, y: 5 }, { classId: 'cleric', spellId: 'elation' });
    expect(elationRes.success).toBe(true);
    state = elationRes.state;
    const postElationSame = evaluateDnD35eEntityDAG(state, sameAllyId)!;
    expect(postElationSame.dagResult.effectiveAbilities.str.base).toBe((preSameAllyDag.dagResult.effectiveAbilities.str.base ?? 10) + 2);
    expect(postElationSame.dagResult.effectiveAbilities.dex.base).toBe((preSameAllyDag.dagResult.effectiveAbilities.dex.base ?? 10) + 2);
    expect(postElationSame.dagResult.speed).toBe(preSameAllyDag.dagResult.speed + 5);
    expect(evaluateDnD35eEntityDAG(state, undeadAllyId)!.selfTags).not.toContain('elation_active');

    // 2. Recitation (Clr 4): same deity -> +3 luck, diff deity -> +2 luck, enemy -> -2 luck
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'recitation', 4);
    const recRes = executeDnD35eSpellCast(state, casterId, { x: 11, y: 5 }, { classId: 'cleric', spellId: 'recitation' });
    expect(recRes.success).toBe(true);
    state = recRes.state;
    const postRecSame = evaluateDnD35eEntityDAG(state, sameAllyId)!;
    const postRecDiff = evaluateDnD35eEntityDAG(state, diffAllyId)!;
    const postRecFoe = evaluateDnD35eEntityDAG(state, foeId)!;
    expect(postRecSame.dagResult.saves.fort).toBe(preSameAllyDag.dagResult.saves.fort + 3);
    expect(postRecDiff.dagResult.saves.fort).toBe(preDiffAllyDag.dagResult.saves.fort + 2);
    expect(postRecFoe.dagResult.acBreakdown.fullAC).toBe(preFoeDag.dagResult.acBreakdown.fullAC - 2);

    // 3. Lesser Holy Transformation (Clr 4): +2 sacred STR/CON/saves + fly 60 ft
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'lesser_holy_transformation', 4);
    const preCasterDag = evaluateDnD35eEntityDAG(state, casterId)!;
    const lhtRes = executeDnD35eSpellCast(state, casterId, { x: 11, y: 5 }, {
      classId: 'cleric',
      spellId: 'lesser_holy_transformation'
    });
    expect(lhtRes.success).toBe(true);
    state = lhtRes.state;
    const postLht = evaluateDnD35eEntityDAG(state, casterId)!;
    expect(postLht.dagResult.effectiveAbilities.str.base).toBe((preCasterDag.dagResult.effectiveAbilities.str.base ?? 10) + 2);
    expect(postLht.dagResult.effectiveAbilities.con.base).toBe((preCasterDag.dagResult.effectiveAbilities.con.base ?? 10) + 2);
    expect(postLht.dagResult.saves.will).toBe(preCasterDag.dagResult.saves.will + 2);
    expect(resolveDnD35eMovementModes(state, casterId)?.fly).toBe(60);

    // 4. Righteous Wrath of the Faithful (Clr 5) + Haste non-stacking extra full BAB attack
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'righteous_wrath_of_the_faithful', 5);
    const rwRes = executeDnD35eSpellCast(state, casterId, { x: 11, y: 5 }, {
      classId: 'cleric',
      spellId: 'righteous_wrath_of_the_faithful'
    });
    expect(rwRes.success).toBe(true);
    state = rwRes.state;
    const rwDag = evaluateDnD35eEntityDAG(state, sameAllyId)!;
    expect(rwDag.statModifiers.some((m) => m.targetStat === 'extra_full_bab_attacks' && m.bonusType === 'haste')).toBe(true);
    // Casting Haste on sameAlly should not grant TWO extra full-BAB attacks (shared bonusType: 'haste')
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'haste', 3);
    const hasteRes = executeDnD35eSpellCast(state, casterId, { x: 12, y: 5 }, { classId: 'cleric', spellId: 'haste' });
    state = hasteRes.state;
    const afterHasteDag = evaluateDnD35eEntityDAG(state, sameAllyId)!;
    // Fighter 8 (+8/+3) + 1 shared Haste/Righteous Wrath attack = 3 strikes total (never 4 from stacking both)
    expect(afterHasteDag.attackRoutine.strikes.length).toBe(3);
    const preFoeRwHp = (getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    const rwAtkEx = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: casterId, defenderId: foeId },
      { skipActionBudgetCheck: true, forcedAttackRoll: 18 }
    );
    expect(rwAtkEx.success).toBe(true);
    state = processDnD35eDamage(rwAtkEx.state);
    expect((getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(preFoeRwHp);
    expect(afterHasteDag.statModifiers?.filter((m) => m.targetStat === 'extra_full_bab_attacks').length).toBeGreaterThanOrEqual(
      1
    );

    // 5. Snowshoes (+10 enhancement speed + ignore_difficult_terrain:snow_ice) & Superior Resistance (+6 resistance saves)
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'snowshoes', 1);
    const preSnowSpeed = evaluateDnD35eEntityDAG(state, diffAllyId)!.dagResult.speed;
    const snowRes = executeDnD35eSpellCast(state, casterId, { x: 11, y: 6 }, { classId: 'cleric', spellId: 'snowshoes' });
    expect(snowRes.success).toBe(true);
    state = snowRes.state;
    const postSnowDag = evaluateDnD35eEntityDAG(state, diffAllyId)!;
    expect(postSnowDag.dagResult.speed).toBe(preSnowSpeed + 10);
    expect(postSnowDag.ruleOverrides?.some((r) => r.ruleKey === 'ignore_difficult_terrain:snow_ice' && r.value === true)).toBe(
      true
    );

    const preSupSave = evaluateDnD35eEntityDAG(state, sameAllyId)!.dagResult.saves.ref;
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'superior_resistance', 6);
    state = executeDnD35eSpellCast(state, casterId, { x: 12, y: 5 }, { classId: 'cleric', spellId: 'superior_resistance' }).state;
    const postSupSave = evaluateDnD35eEntityDAG(state, sameAllyId)!.dagResult.saves.ref;
    // Prior save had Recitation (+3 luck), adding Superior Resistance (+6 resistance) adds +6 cleanly
    expect(postSupSave).toBe(preSupSave + 6);
  });

  test('Track 6.3 Fast Healing, Weapon Damage Halving, Immunity Projection & Chosen Energy Resistances', () => {
    let state = buildGameState(baseCampaign);
    const clericCreated = createActor(state, buildClericDraft('Healer', 'pelor'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericCreated.state, clericCreated.entityId, 'cleric', 14);
    const clericId = clericCreated.entityId;

    const allyCreated = createActor(state, buildFighterDraft('Vanguard', 'pelor'), { x: 6, y: 5, hp: 100 });
    state = allyCreated.state;
    const allyId = allyCreated.entityId;
    const foeCreated = createActor(state, buildFighterDraft('Executioner', 'bane'), { factionId: 'monsters', x: 7, y: 5 });
    state = levelUpActorTo(foeCreated.state, foeCreated.entityId, 'fighter', 10);
    state = giveAndEquipItem(state, foeCreated.entityId, 'longsword');
    const foeId = foeCreated.entityId;

    // 1. Mass Lesser Vigor: duration capped at 25 rounds (10 + CL = 24 -> extended = 25? At CL 14 = min(25, 24) = 24; let's level to 16 -> min(25, 26) = 25), heals on turn start, stabilizes dying
    state = levelUpActorTo(state, clericId, 'cleric', 16);
    const allyFighter = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, allyId, { ...allyFighter, hp: -3, maxHp: 100 });
    const allyDndPre = getDnD35EntityData(state, allyId);
    state = setDnD35EntityData(state, allyId, { ...allyDndPre, isStable: false });

    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'mass_lesser_vigor', 3);
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, { classId: 'cleric', spellId: 'mass_lesser_vigor' }).state;
    const vigorStatus = (getComponent(state, allyId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
      (e) => e.effectId === 'spell:mass_lesser_vigor'
    );
    expect(vigorStatus?.duration).toBe(25);

    state = runActorTurnStart(state, allyId);
    expect((getComponent(state, allyId, ComponentType.Fighter) as FighterComponent).hp).toBe(-2);
    expect(getDnD35EntityData(state, allyId).isStable).toBe(true);

    // 2. Sublime Revelry: cures nauseated/sickened, grants mind_affecting immunity, halves incoming melee weapon damage
    const preSrFighter = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, allyId, { ...preSrFighter, hp: 100, maxHp: 100 });
    state = setDnD35EntityData(state, allyId, {
      ...getDnD35EntityData(state, allyId),
      conditions: ['nauseated', 'sickened']
    });
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'sublime_revelry', 9);
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, { classId: 'cleric', spellId: 'sublime_revelry' }).state;
    const postSrDnd = getDnD35EntityData(state, allyId);
    expect(postSrDnd.conditions).not.toContain('nauseated');
    expect(postSrDnd.conditions).not.toContain('sickened');
    const postSrDag = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(postSrDag.dndData.immunities).toContain('mind_affecting');
    expect(postSrDag.ruleOverrides?.some((r) => r.ruleKey === 'halves_weapon_damage' && r.value === true)).toBe(true);

    const strikeOut = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: foeId, defenderId: allyId },
      { skipActionBudgetCheck: true, forcedAttackRoll: 18, forceSingleStrike: true }
    );
    expect(strikeOut.success).toBe(true);
    state = processDnD35eDamage(strikeOut.state);
    const dmgTaken = 100 - (getComponent(state, allyId, ComponentType.Fighter) as FighterComponent).hp;
    // Halved melee damage from non-buffed Fighter 10 (1d8 + 4 Str = 5..12 -> halved = 2..6)
    expect(dmgTaken).toBeGreaterThan(0);
    expect(dmgTaken).toBeLessThanOrEqual(8);

    // 3. Delay Disease, Delay Poison, Mass Death Ward + Death/Energy Drain blocking
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'delay_disease', 1);
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'delay_poison', 2);
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'mass_death_ward', 8);
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, { classId: 'cleric', spellId: 'delay_disease' }).state;
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, { classId: 'cleric', spellId: 'delay_poison' }).state;
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, { classId: 'cleric', spellId: 'mass_death_ward' }).state;
    const immDag = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(immDag.dndData.immunities).toContain('disease');
    expect(immDag.dndData.immunities).toContain('poison');
    expect(immDag.dndData.immunities).toContain('death_effects');
    expect(immDag.dndData.immunities).toContain('energy_drain');

    // Hostile Slay Living vs Mass Death Ward must be blocked cleanly!
    const darkCaster = createActor(state, buildClericDraft('Necro', 'bane', 'LE'), { factionId: 'monsters', x: 7, y: 6 });
    state = levelUpActorTo(darkCaster.state, darkCaster.entityId, 'cleric', 14);
    state = setPreparedSpellOnActor(state, darkCaster.entityId, 'cleric', 'slay_living', 5);
    const slayAttempt = executeDnD35eSpellCast(state, darkCaster.entityId, { x: 6, y: 5 }, {
      classId: 'cleric',
      spellId: 'slay_living'
    });
    state = slayAttempt.state;
    expect(getComponent(state, allyId, ComponentType.Death)).toBeUndefined();

    // 4. Resist Energy & Mass Resist Energy (CL 16 -> 30 resistance to chosen Cold element, live mitigation)
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'mass_resist_energy', 3);
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, {
      classId: 'cleric',
      spellId: 'mass_resist_energy',
      subTarget: { kind: 'energy_type', energyType: 'cold' }
    }).state;
    const coldResDag = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(coldResDag.dndData.energyResistance?.['cold']).toBe(30);

    // 5. Legacy Fixes: Heroes' Feast & Holy Word Good Domain 7
    const allyPreFeast = getComponent(state, allyId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, allyId, { ...allyPreFeast, hp: 50, maxHp: 100 });
    state = setDnD35EntityData(state, allyId, {
      ...getDnD35EntityData(state, allyId),
      conditions: ['diseased', 'nauseated']
    });
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'heroes_feast', 6);
    state = executeDnD35eSpellCast(state, clericId, { x: 6, y: 5 }, { classId: 'cleric', spellId: 'heroes_feast' }).state;
    expect(getDnD35EntityData(state, allyId).tempHp).toBeGreaterThan(0);
    expect(getDnD35EntityData(state, allyId).conditions).not.toContain('diseased');
    expect(getDnD35EntityData(state, allyId).conditions).not.toContain('nauseated');
    expect(evaluateDnD35eEntityDAG(state, allyId)!.dndData.immunities).toContain('fear');

    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.spells['holy_word']?.levelByDomain['good']).toBe(7);
  });

  test('Dragon Breath spell projects breath weapon onto Hotbar/Quickcast and executes Damage & Condition cones', () => {
    let state = buildGameState(baseCampaign);
    const clCreated = createActor(state, buildClericDraft('Breather', 'pelor'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clCreated.state, clCreated.entityId, 'cleric', 12);
    const casterId = clCreated.entityId;

    const foeCreated = createActor(state, buildFighterDraft('Target Dummy', 'bane'), { factionId: 'monsters', x: 7, y: 5, hp: 150 });
    const foeId = foeCreated.entityId;
    state = foeCreated.state;

    // 1. Cast Dragon Breath (Red Dragon Fire Cone, CL 12 -> 6d8 fire)
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'dragon_breath', 5);
    const castRes = executeDnD35eSpellCast(state, casterId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'dragon_breath',
      subTarget: { kind: 'breath_mode', modeId: 'dragon_breath_red' }
    });
    expect(castRes.success).toBe(true);
    state = castRes.state;

    const hotbarSlots = buildActorHotbarSlots(getDnD35EntityData(state, casterId), state, casterId);
    expect(
      hotbarSlots.some((s) => s.actionPayload?.kind === 'ability' && s.actionPayload.id === 'breath_weapon:dragon_breath_red')
    ).toBe(true);
    const quickcastModel = buildDnD35eQuickcastModel(state, casterId, {
      activeModifierIds: [],
      collapsedClassIds: []
    });
    expect(quickcastModel.breath?.modes.some((m) => m.modeId === 'dragon_breath_red')).toBe(true);

    const preFoeHp = (getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    state = executeDragonBreathWeaponMode(state, casterId, 'dragon_breath_red', {
      targetEntityId: foeId,
      forcedSaveD20: 1,
      forcedRechargeRoll: 3
    });
    const postFoeHp = (getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    expect(postFoeHp).toBeLessThan(preFoeHp);
    expect(getDnD35EntityData(state, casterId).breathCooldownRemainingRounds).toBe(3);

    // 2. Copper Dragon Slow Cone clears after cooldown passes -> applies slowed
    let resetDnd = getDnD35EntityData(state, casterId);
    state = setDnD35EntityData(state, casterId, { ...resetDnd, breathCooldownRemainingRounds: 0 });
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'dragon_breath', 5);
    state = executeDnD35eSpellCast(state, casterId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'dragon_breath',
      subTarget: { kind: 'breath_mode', modeId: 'dragon_breath_copper' }
    }).state;
    state = executeDragonBreathWeaponMode(state, casterId, 'dragon_breath_copper', {
      targetEntityId: foeId,
      forcedSaveD20: 1
    });
    expect(getDnD35EntityData(state, foeId).conditions).toContain('slowed');
  });

  test('Track 6.4 Offensive, Utility & Sanctified Spells: Ice Slick + Grease, Lava Missile, Shivering Touch, Irians Light, Divine Insight, Valiant Steed', () => {
    let state = buildGameState(baseCampaign);
    const sys = getDnD35SystemContent(state.campaign)!;
    const clCreated = createActor(state, buildClericDraft('Triel64', 'lliira'), { isPlayer: true, x: 11, y: 5 });
    state = levelUpActorTo(clCreated.state, clCreated.entityId, 'cleric', 12);
    const casterId = clCreated.entityId;

    const foeCreated = createActor(state, buildFighterDraft('PyroVictim', 'bane'), { factionId: 'monsters', x: 12, y: 5, hp: 140 });
    const foeId = foeCreated.entityId;
    state = foeCreated.state;
    state = addComponent(state, foeId, {
      ...(getComponent(state, foeId, ComponentType.Fighter) as FighterComponent),
      hp: 140,
      maxHp: 140
    });

    // 1. Ice Slick (frozen_surface, slipperyBalanceDc 10) & Grease (field_grease, slipperyBalanceDc 15)
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'ice_slick', 1);
    const iceRes = executeDnD35eSpellCast(state, casterId, { x: 12, y: 5 }, { classId: 'cleric', spellId: 'ice_slick' });
    expect(iceRes.success).toBe(true);
    state = iceRes.state;
    const iceField = state.entities
      .map((e) => getComponent(state, e, ComponentType.Field) as FieldComponent | undefined)
      .find((f) => f?.spellId === 'ice_slick');
    expect(iceField?.slipperyBalanceDc).toBe(10);
    expect(sys.spells['grease']?.effectUnits.some((u) => u.type === 'spatial_field' && u.slipperyBalanceDc === 15)).toBe(true);

    // Clear prone if foe failed initial save, then test resolveSlipperyFloorStepHazard directly with forced low roll
    state = setDnD35EntityData(state, foeId, { ...getDnD35EntityData(state, foeId), conditions: [] });
    const slipRes = resolveSlipperyFloorStepHazard(state, foeId, 12, 5, 1, 0);
    expect(slipRes.triggered).toBe(true);
    expect(slipRes.fellProne).toBe(true);
    state = slipRes.state;

    // 2. Lava Missile: CL 12 -> 5 bolts + catching on fire (1d6 fire burn on turn start)
    const preLavaHp = (getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    state = setDnD35EntityData(state, foeId, {
      ...getDnD35EntityData(state, foeId),
      statModifiers: [{ targetStat: 'ref', value: -30, bonusType: 'untyped', sourceId: 'force_fail', origin: 'effect' }]
    });
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'lava_missile', 2);
    state = executeDnD35eSpellCast(state, casterId, { x: 12, y: 5 }, { classId: 'cleric', spellId: 'lava_missile' }).state;
    const postLavaHp = (getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp;
    expect(preLavaHp - postLavaHp).toBeGreaterThanOrEqual(5);
    const burnStatus = (getComponent(state, foeId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.find(
      (e) => e.ongoingBurn !== undefined
    );
    expect(burnStatus?.ongoingBurn?.damageDice).toBe('1d6');
    state = runActorTurnStart(state, foeId);
    expect((getComponent(state, foeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(postLavaHp);

    // 3. Shivering Touch: 3d6 DEX ability damage + cold-subtype immunity (adjacent 5 ft touch)
    const preDex = evaluateDnD35eEntityDAG(state, foeId)!.dagResult.effectiveAbilities.dex.base!;
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'shivering_touch', 3);
    state = executeDnD35eSpellCast(state, casterId, { x: 12, y: 5 }, { classId: 'cleric', spellId: 'shivering_touch' }).state;
    const postDexDnd = getDnD35EntityData(state, foeId);
    expect(postDexDnd.abilityScores.dex.damage).toBeGreaterThanOrEqual(3);
    const postDex = evaluateDnD35eEntityDAG(state, foeId)!.dagResult.effectiveAbilities.dex.base!;
    expect(postDex).toBeLessThanOrEqual(Math.max(0, preDex - 3));

    const frostCreated = createActor(state, buildFighterDraft('FrostElemental', 'bane'), { factionId: 'monsters', x: 11, y: 4 });
    const frostId = frostCreated.entityId;
    state = addComponent(frostCreated.state, frostId, {
      type: ComponentType.Tags,
      tags: ['subtype:cold']
    });
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'shivering_touch', 3);
    state = executeDnD35eSpellCast(state, casterId, { x: 11, y: 4 }, { classId: 'cleric', spellId: 'shivering_touch' }).state;
    expect(getDnD35EntityData(state, frostId).abilityScores.dex.damage).toBe(0);

    // 4. Irian's Light: CL 12 -> 3 rays healing living ally 6d8 OR damaging hostile undead
    const allyLiving = createActor(state, buildFighterDraft('LivingAlly', 'lliira'), { x: 12, y: 6, hp: 100 });
    state = addComponent(allyLiving.state, allyLiving.entityId, {
      ...(getComponent(allyLiving.state, allyLiving.entityId, ComponentType.Fighter) as FighterComponent),
      hp: 20,
      maxHp: 100
    });
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'irians_light', 3);
    state = executeDnD35eSpellCast(state, casterId, { x: 12, y: 6 }, { classId: 'cleric', spellId: 'irians_light' }).state;
    expect((getComponent(state, allyLiving.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThanOrEqual(26);

    const lichDummy = createActor(state, buildFighterDraft('UndeadHulk', 'bane'), { factionId: 'monsters', x: 13, y: 6, hp: 100 });
    state = addComponent(lichDummy.state, lichDummy.entityId, {
      ...(getComponent(lichDummy.state, lichDummy.entityId, ComponentType.Fighter) as FighterComponent),
      hp: 100,
      maxHp: 100
    });
    const lichDnd = getDnD35EntityData(state, lichDummy.entityId);
    // Low Touch AC (-10 dex mod) ensures ranged touch rays connect cleanly
    state = setDnD35EntityData(state, lichDummy.entityId, {
      ...lichDnd,
      creatureType: 'undead',
      abilityScores: { ...lichDnd.abilityScores, dex: { ...lichDnd.abilityScores.dex, base: 1 } }
    });
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'irians_light', 3);
    state = executeDnD35eSpellCast(state, casterId, { x: 13, y: 6 }, { classId: 'cleric', spellId: 'irians_light' }).state;
    expect((getComponent(state, lichDummy.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);

    // 5. Divine Insight: immediate discharge on resolveActorSkillCheckWithReactions -> min(15, 5 + 12) = +15 insight
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'divine_insight', 2);
    state = executeDnD35eSpellCast(state, casterId, { x: 11, y: 5 }, { classId: 'cleric', spellId: 'divine_insight' }).state;
    state = updateActorTacticalDoctrine(state, casterId, {
      reactionPolicies: {
        'status:spell:divine_insight': { trigger: 'on_skill_check', mode: 'auto_trigger', enabled: true }
      }
    });
    const skillRes = resolveActorSkillCheckWithReactions(state, casterId, 'search', 20, 'roll', undefined, 10);
    expect(skillRes.dischargedEffectIds).toEqual(['spell:divine_insight']);
    expect(skillRes.check.totalRoll).toBeGreaterThanOrEqual(25);
    state = skillRes.state;
    const postInsights = (getComponent(state, casterId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined)?.activeEffects ?? [];
    expect(postInsights.some((e) => e.effectId === 'spell:divine_insight')).toBe(false);

    // 6. Valiant Steed: Sanctified 6 spell deducts 1d3 Str drain on cast and calls allied Pegasus or Unicorn
    const preStrDrain = getDnD35EntityData(state, casterId).abilityScores.str.drain;
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'valiant_steed', 6);
    state = executeDnD35eSpellCast(state, casterId, { x: 10, y: 5 }, {
      classId: 'cleric',
      spellId: 'valiant_steed',
      subTarget: { kind: 'spell_choice', spellId: 'unicorn', classId: 'cleric', spellLevel: 6 }
    }).state;
    expect(getDnD35EntityData(state, casterId).abilityScores.str.drain).toBeGreaterThanOrEqual(preStrDrain + 1);
    const summonedMount = state.entities.find((eid) => {
      const link = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      return link?.controllerEntityId === casterId && getDnD35EntityData(state, eid).raceId === 'unicorn';
    });
    expect(summonedMount).toBeDefined();
    expect((getComponent(state, summonedMount!, ComponentType.Faction) as FactionComponent).factionId).toBe('player');
    expect(getDnD35EntityData(state, summonedMount!).immunities).toContain('poison');

    // Advance turn to refresh caster actionBudget before calling a second mount (Pegasus)
    state = runActorTurnStart(state, casterId);
    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'valiant_steed', 6);
    const pegRes = executeDnD35eSpellCast(state, casterId, { x: 10, y: 6 }, {
      classId: 'cleric',
      spellId: 'valiant_steed',
      subTarget: { kind: 'spell_choice', spellId: 'pegasus', classId: 'cleric', spellLevel: 6 }
    });
    expect(pegRes.success).toBe(true);
    state = pegRes.state;
    const pegasusMount = state.entities.find((eid) => {
      const link = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      return link?.controllerEntityId === casterId && getDnD35EntityData(state, eid).raceId === 'pegasus';
    });
    expect(pegasusMount).toBeDefined();
    expect(getDnD35EntityData(state, pegasusMount!).movementModes?.fly).toBe(120);
    expect(
      (dnd35eRulesetContract.validateCampaignRuleset?.(state.campaign) ?? []).filter((e) => e.severity === 'error')
    ).toEqual([]);
  });
});
