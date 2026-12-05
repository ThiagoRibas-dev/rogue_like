import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeEntity } from '../../../src/core/ecs/ecs_core.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../../../src/rulesets/dnd35e/character_builder.ts';
import { onDnD35eStatusEffectExpired } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import {
  processDnD35eDamage,
  resolveDnD35eMeleeAttack
} from '../../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eActorMovementStep } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import {
  processPendingSaveRetryOnTurnStart,
  resolveActorSavingThrow
} from '../../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveActorSkillCheckWithReactions } from '../../../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { runActorTurnEnd, runActorTurnStart } from '../../../src/systems/lifecycle.system.ts';
import { advanceActorStatusEffectsByTurns, applyStatusEffect } from '../../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { evaluatePrerequisiteAST } from '../../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../../src/rulesets/dnd35e/progression.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../../src/systems/inventory/equipment_slots.ts';

const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

const BASE_CLERIC_DRAFT: CharacterCreationDraft = {
  characterName: 'Audit Cleric',
  raceId: 'human',
  classId: 'cleric',
  alignment: 'LG',
  abilityMethod: 'point_buy',
  pointBuyBudget: 36,
  baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 18, cha: 12 },
  selectedAcfs: [],
  domains: ['healing', 'protection'],
  prohibitedSchools: [],
  skillRanks: { concentration: 4, spellcraft: 4, search: 4 },
  selectedFeats: ['diehard', 'endurance'],
  knownSpells: [],
  equipmentMode: 'custom',
  customEquipmentItems: []
};

function createRealActor(
  stateIn: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x: number;
    readonly y: number;
    readonly mode?: EngineMode;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: opts.mode ?? stateIn.engineMode };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) state = addComponent(state, entityId, { type: ComponentType.Player });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, {
    type: ComponentType.Identity,
    name: draft.characterName,
    mannerisms: []
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: 'Audit remediation test actor'
  });
  state = addComponent(state, entityId, { type: ComponentType.Position, x: opts.x, y: opts.y, z: 0 });
  state = addComponent(state, entityId, {
    type: ComponentType.Faction,
    factionId: opts.factionId ?? 'player'
  });
  if (opts.factionId === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 40,
    maxHp: 40,
    attack: 2,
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
  const budget = hydrateEntityRoundActionBudget(state, entityId);
  const dnd = getDnD35EntityData(state, entityId);
  state = setDnD35EntityData(state, entityId, { ...dnd, actionBudget: budget });
  return { state, entityId };
}

function levelUpActorTo(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetLevel: number,
  abilityKey: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' = 'wis'
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  const startHd = aggregateProgressionChassis(getDnD35EntityData(state, entityId).tracks, 0).totalHD;
  for (let lvl = startHd + 1; lvl <= targetLevel; lvl++) {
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
      if (cand) picked.push(cand.id);
    }
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: { concentration: 1 },
      ...(nextHd % 4 === 0 ? { abilityScoreIncrease: abilityKey } : {})
    });
    if (!res.success) {
      throw new Error(`Level up to ${nextHd} failed: ${res.error ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

function prepareSpellSlot(
  state: GameState,
  entityId: EntityId,
  classId: string,
  spellId: string,
  spellLevel: number
): GameState {
  const dnd = getDnD35EntityData(state, entityId);
  const book = dnd.spellbooksByClass[classId];
  if (!book) throw new Error(`No spellbook for ${classId}`);
  const slotId = `audit_slot_${spellId}_${Math.random().toString(36).slice(2, 8)}`;
  const nextSlots = [
    ...(book.preparedSlots ?? []),
    { slotId, spellLevel, preparedSpellId: spellId, expended: false, isDomainSlot: false }
  ];
  return setDnD35EntityData(state, entityId, {
    ...dnd,
    spellbooksByClass: { ...dnd.spellbooksByClass, [classId]: { ...book, preparedSlots: nextSlots } }
  });
}

function makeOpenArenaState(): GameState {
  let state = buildGameState(baseCampaign);
  for (const id of [...state.entities]) {
    if (getComponent(state, id, ComponentType.Player) === undefined) {
      state = removeEntity(state, id);
    }
  }
  const width = 16;
  const height = 16;
  const tiles = Array.from({ length: width * height }, (_, idx) => {
    const x = idx % width;
    const y = Math.floor(idx / width);
    const isBorder = x === 0 || y === 0 || x === width - 1 || y === height - 1;
    return { tileId: isBorder ? 'stone_wall' : 'stone_floor', x, y, explored: true };
  });
  return {
    ...state,
    map: { ...state.map, width, height, tiles }
  };
}

describe('Milestone 198.5 — Audit Remediation Regression Suite', () => {
  test('1. auto_pause_prompt truly suspends melee attack without HP loss, and replays cleanly on Accept & Decline', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: defenderId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5,
      mode: EngineMode.RTwP
    });
    state = levelUpActorTo(state, defenderId, 'cleric', 12);
    state = prepareSpellSlot(state, defenderId, 'cleric', 'visions_of_the_future', 3);
    const preCastAc = evaluateDnD35eEntityDAG(state, defenderId)!.dagResult.acBreakdown.fullAC;

    const castRes = executeDnD35eSpellCast(
      state,
      defenderId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'visions_of_the_future', spellLevel: 3 }
    );
    expect(castRes.success).toBe(true);
    state = castRes.state;
    // Dormant Visions grants +2 passive insight AC before discharge
    expect(evaluateDnD35eEntityDAG(state, defenderId)!.dagResult.acBreakdown.fullAC).toBe(preCastAc + 2);

    // Arm Visions of the Future in auto_pause_prompt on before_any_attack
    state = addComponent(state, defenderId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:visions_of_the_future': {
          enabled: true,
          trigger: 'before_any_attack',
          mode: 'auto_pause_prompt'
        }
      }
    } as TacticalDoctrineComponent);

    const { state: withFoe, entityId: attackerId } = createRealActor(
      state,
      { ...BASE_CLERIC_DRAFT, characterName: 'Orc Brute' },
      { factionId: 'monsters', x: 6, y: 5, mode: EngineMode.RTwP }
    );
    state = levelUpActorTo(withFoe, attackerId, 'cleric', 12);
    state = runActorTurnEnd(state, defenderId);
    state = runActorTurnStart(state, attackerId);

    const hpBefore = (getComponent(state, defenderId, ComponentType.Fighter) as FighterComponent).hp;

    // Melee strike triggers auto-pause prompt and MUST NOT damage defender while paused
    const pausedRes = resolveDnD35eMeleeAttack(state, {
      type: IntentType.MeleeAttack,
      entityId: attackerId,
      defenderId
    });
    expect(pausedRes.success).toBe(true);
    const pausedState = pausedRes.state;
    expect(pausedState.rtwpState.paused).toBe(true);
    expect(pausedState.pendingReactionPrompt?.deferredContext.kind).toBe('incoming_attack');
    expect((getComponent(pausedState, defenderId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore);

    // Accept discharges Visions of the Future (+6 insight AC replacing dormant +2) and replays the melee attack
    const optId = pausedState.pendingReactionPrompt!.options[0]!.optionId;
    const acceptedState = dnd35eRulesetContract.resolvePendingReactionPrompt!(pausedState, optId);
    expect(acceptedState.pendingReactionPrompt).toBeUndefined();
    expect(evaluateDnD35eEntityDAG(acceptedState, defenderId)!.dagResult.acBreakdown.fullAC).toBe(preCastAc + 6);
    const afterAccStatuses = getComponent(acceptedState, defenderId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(afterAccStatuses?.activeEffects.some((e) => e.effectId === 'spell:visions_of_the_future')).toBe(false);

    // Decline preserves Visions of the Future and replays the melee attack unboosted
    const declinedState = dnd35eRulesetContract.resolvePendingReactionPrompt!(pausedState, 'decline');
    expect(declinedState.pendingReactionPrompt).toBeUndefined();
    const afterDecStatuses = getComponent(declinedState, defenderId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(afterDecStatuses?.activeEffects.some((e) => e.effectId === 'spell:visions_of_the_future')).toBe(true);
  });

  test('2. Abrupt Jaunt auto_pause_prompt suspends melee attack and causes clean blink-away miss on Accept', () => {
    const startState = makeOpenArenaState();
    const conjurerDraft: CharacterCreationDraft = {
      characterName: 'Conjurer Specialist',
      raceId: 'human',
      classId: 'wizard',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 10 },
      selectedAcfs: ['wizard_abrupt_jaunt_1'],
      domains: [],
      specialistSchool: 'conjuration',
      prohibitedSchools: ['enchantment', 'evocation'],
      skillRanks: { concentration: 4, spellcraft: 4 },
      selectedFeats: ['improved_initiative', 'combat_casting'],
      knownSpells: ['grease', 'shield'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    let { state, entityId: conjurerId } = createRealActor(startState, conjurerDraft, {
      isPlayer: true,
      x: 6,
      y: 6,
      mode: EngineMode.RTwP
    });
    state = runActorTurnStart(state, conjurerId);
    const existingPools = (
      getComponent(state, conjurerId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined
    )?.pools;
    const jauntPoolKey = Object.keys(existingPools ?? {}).find((k) => k.includes('abrupt_jaunt')) ?? 'abrupt_jaunt';
    state = addComponent(state, conjurerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        [jauntPoolKey]: {
          enabled: true,
          trigger: 'before_melee_attack',
          mode: 'auto_pause_prompt'
        }
      }
    } as TacticalDoctrineComponent);

    const { state: withFoe, entityId: attackerId } = createRealActor(
      state,
      { ...BASE_CLERIC_DRAFT, characterName: 'Ogre' },
      { factionId: 'monsters', x: 7, y: 6, mode: EngineMode.RTwP }
    );
    state = runActorTurnEnd(withFoe, conjurerId);
    state = runActorTurnStart(state, attackerId);

    const hpBefore = (getComponent(state, conjurerId, ComponentType.Fighter) as FighterComponent).hp;
    const paused = resolveDnD35eMeleeAttack(state, {
      type: IntentType.MeleeAttack,
      entityId: attackerId,
      defenderId: conjurerId
    }).state;
    expect(paused.pendingReactionPrompt?.deferredContext.kind).toBe('incoming_attack');
    expect((getComponent(paused, conjurerId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore);

    const jauntOptId = paused.pendingReactionPrompt!.options[0]!.optionId;
    const afterJaunt = dnd35eRulesetContract.resolvePendingReactionPrompt!(paused, jauntOptId);
    expect(afterJaunt.pendingReactionPrompt).toBeUndefined();
    expect((getComponent(afterJaunt, conjurerId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore);
    expect(afterJaunt.messages.some((m) => m.text.includes('blinks away'))).toBe(true);
    const posAfter = getComponent(afterJaunt, conjurerId, ComponentType.Position) as PositionComponent;
    expect(posAfter.x !== 6 || posAfter.y !== 6).toBe(true);
  });

  test('3. Saving throw & Skill check auto_pause_prompt continuations + Divine Insight on Take 10', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: seerId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5,
      mode: EngineMode.RTwP
    });
    state = levelUpActorTo(state, seerId, 'cleric', 12);
    state = prepareSpellSlot(state, seerId, 'cleric', 'visions_of_the_future', 3);
    state = prepareSpellSlot(state, seerId, 'cleric', 'divine_insight', 2);
    state = prepareSpellSlot(state, seerId, 'cleric', 'divine_insight', 2);

    state = executeDnD35eSpellCast(
      state,
      seerId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'visions_of_the_future', spellLevel: 3 }
    ).state;
    state = runActorTurnStart(state, seerId);
    const diCast = executeDnD35eSpellCast(
      state,
      seerId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'divine_insight', spellLevel: 2 }
    );
    expect(diCast.success).toBe(true);
    state = runActorTurnStart(diCast.state, seerId);

    // 3a. Save auto_pause_prompt suspends and resolves with +6 on Accept
    state = addComponent(state, seerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:visions_of_the_future': {
          enabled: true,
          trigger: 'on_will_save',
          mode: 'auto_pause_prompt'
        },
        'status:divine_insight': {
          enabled: true,
          trigger: 'on_skill_check',
          mode: 'auto_trigger'
        }
      }
    } as TacticalDoctrineComponent);

    const saveRes = resolveActorSavingThrow({
      state,
      entityId: seerId,
      saveType: 'will',
      saveModifier: 10,
      dc: 25,
      forcedNaturalRoll: 10,
      allowAutoPausePrompt: true
    });
    expect(saveRes.deferred).toBe(true);
    expect(saveRes.state.pendingReactionPrompt?.deferredContext.kind).toBe('incoming_save');

    const saveOptId = saveRes.state.pendingReactionPrompt!.options[0]!.optionId;
    const afterSaveAccept = dnd35eRulesetContract.resolvePendingReactionPrompt!(saveRes.state, saveOptId);
    expect(afterSaveAccept.pendingReactionPrompt).toBeUndefined();
    // 10 (roll) + 10 (mod) + 6 (Visions) = 26 vs DC 25 -> succeeds!
    expect(afterSaveAccept.messages.some((m) => m.text.includes('succeeds WILL save (26 vs DC 25)'))).toBe(true);

    // 3b. Next round (refreshes swift/immediate action): Divine Insight discharges cleanly on Take 10 skill check (CL 12 -> +15 insight)
    const nextTurnAfterSave = runActorTurnStart(afterSaveAccept, seerId);
    const take10Res = resolveActorSkillCheckWithReactions(nextTurnAfterSave, seerId, 'search', 30, 'take10');
    expect(take10Res.deferred).toBeUndefined();
    expect(take10Res.dischargedEffectIds).toContain('spell:divine_insight');
    expect(take10Res.check.totalRoll).toBeGreaterThanOrEqual(30);

    // 3c. Re-cast Divine Insight in auto_pause_prompt mode and verify skill check suspension + Accept continuation
    let nextState = runActorTurnStart(take10Res.state, seerId);
    nextState = executeDnD35eSpellCast(
      nextState,
      seerId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'divine_insight', spellLevel: 2 }
    ).state;
    nextState = addComponent(nextState, seerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:divine_insight': {
          enabled: true,
          trigger: 'on_skill_check',
          mode: 'auto_pause_prompt'
        }
      }
    } as TacticalDoctrineComponent);
    const skillPaused = resolveActorSkillCheckWithReactions(nextState, seerId, 'search', 30, 'take10');
    expect(skillPaused.deferred).toBe(true);
    expect(skillPaused.state.pendingReactionPrompt?.deferredContext.kind).toBe('skill_check');
    const skillOptId = skillPaused.state.pendingReactionPrompt!.options[0]!.optionId;
    const afterSkillAccept = dnd35eRulesetContract.resolvePendingReactionPrompt!(skillPaused.state, skillOptId);
    expect(afterSkillAccept.pendingReactionPrompt).toBeUndefined();
    expect(afterSkillAccept.messages.some((m) => m.text.includes('succeeds search check'))).toBe(true);
  });

  test('4. Multi-reactor lethal prompt generates unique optionIds and casts Delay Death from chosen ally reactorId', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: heroId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5,
      mode: EngineMode.RTwP
    });
    const { state: s1, entityId: clericA } = createRealActor(
      state,
      { ...BASE_CLERIC_DRAFT, characterName: 'Cleric Alpha' },
      { factionId: 'player', x: 6, y: 5, mode: EngineMode.RTwP }
    );
    const { state: s2, entityId: clericB } = createRealActor(
      s1,
      { ...BASE_CLERIC_DRAFT, characterName: 'Cleric Beta' },
      { factionId: 'player', x: 4, y: 5, mode: EngineMode.RTwP }
    );
    state = addComponent(s2, clericA, {
      type: ComponentType.ControllerLink,
      controllerEntityId: heroId,
      relationKind: 'cohort'
    });
    state = addComponent(state, clericB, {
      type: ComponentType.ControllerLink,
      controllerEntityId: heroId,
      relationKind: 'cohort'
    });
    state = levelUpActorTo(state, clericA, 'cleric', 9);
    state = levelUpActorTo(state, clericB, 'cleric', 9);
    state = prepareSpellSlot(state, clericA, 'cleric', 'delay_death', 4);
    state = prepareSpellSlot(state, clericB, 'cleric', 'delay_death', 4);

    const policy: TacticalDoctrineComponent = {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'spell:delay_death': { enabled: true, trigger: 'on_lethal_hp_threshold', mode: 'auto_pause_prompt' }
      }
    };
    state = addComponent(state, clericA, policy);
    state = addComponent(state, clericB, policy);

    const heroFighter = getComponent(state, heroId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, heroId, {
      type: ComponentType.Damage,
      instances: [{ amount: heroFighter.hp + 20, tags: ['slashing', 'melee', 'weapon'] }]
    });
    const prompted = processDnD35eDamage(state);
    const options = prompted.pendingReactionPrompt?.options ?? [];
    expect(options.length).toBe(2);
    expect(options[0]!.optionId).not.toBe(options[1]!.optionId);

    const betaOpt = options.find((o) => o.reactorId === clericB)!;
    expect(betaOpt).toBeDefined();
    const resolved = dnd35eRulesetContract.resolvePendingReactionPrompt!(prompted, betaOpt.optionId);
    expect(getComponent(resolved, heroId, ComponentType.Death)).toBeUndefined();

    // Cleric Beta expended its Delay Death slot; Cleric Alpha's slot remains untouched!
    const alphaSlots = getDnD35EntityData(resolved, clericA).spellbooksByClass['cleric']!.preparedSlots!;
    const betaSlots = getDnD35EntityData(resolved, clericB).spellbooksByClass['cleric']!.preparedSlots!;
    expect(alphaSlots.some((s) => s.preparedSpellId === 'delay_death' && !s.expended)).toBe(true);
    expect(betaSlots.some((s) => s.preparedSpellId === 'delay_death' && s.expended)).toBe(true);
  });

  test('5. On-turn immediate action legality rejects lethal Delay Death when swiftRemaining === 0, succeeds off-turn', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: heroId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = levelUpActorTo(state, heroId, 'cleric', 9);
    state = prepareSpellSlot(state, heroId, 'cleric', 'delay_death', 4);
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'spell:delay_death': { enabled: true, trigger: 'on_lethal_hp_threshold', mode: 'auto_trigger' }
      }
    } as TacticalDoctrineComponent);

    // Hero starts turn (activeTurnEntityId === heroId) and already spent its swift action
    state = runActorTurnStart(state, heroId);
    expect(state.activeTurnEntityId).toBe(heroId);
    const dnd = getDnD35EntityData(state, heroId);
    state = setDnD35EntityData(state, heroId, {
      ...dnd,
      actionBudget: { ...dnd.actionBudget!, swiftRemaining: 0 }
    });

    const fighter = getComponent(state, heroId, ComponentType.Fighter) as FighterComponent;
    const onTurnLethal = processDnD35eDamage(
      addComponent(state, heroId, {
        type: ComponentType.Damage,
        instances: [{ amount: fighter.hp + 20, tags: ['fire'] }]
      })
    );
    // Cannot cast immediate action on own turn when swift action is already spent
    expect(getComponent(onTurnLethal, heroId, ComponentType.Death)).toBeDefined();

    // Now end hero's turn (off-turn: activeTurnEntityId cleared) -> off-turn immediate action succeeds!
    const offTurnState = runActorTurnEnd(state, heroId);
    expect(offTurnState.activeTurnEntityId).toBeUndefined();
    const offTurnLethal = processDnD35eDamage(
      addComponent(offTurnState, heroId, {
        type: ComponentType.Damage,
        instances: [{ amount: fighter.hp + 20, tags: ['fire'] }]
      })
    );
    expect(getComponent(offTurnLethal, heroId, ComponentType.Death)).toBeUndefined();
  });

  test("6. Lliira's Blessing retry cleans up linkedConditionId AND sourcePath stat modifiers", () => {
    const startState = makeOpenArenaState();
    let { state, entityId: heroId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = levelUpActorTo(state, heroId, 'cleric', 10);

    // Apply a paralytic spell status with both linkedConditionId and a sourcePath penalty
    const holdPath = 'spell:hold_person:test_cast';
    const baseDnd = getDnD35EntityData(state, heroId);
    state = setDnD35EntityData(state, heroId, {
      ...baseDnd,
      conditions: [...(baseDnd.conditions ?? []), 'paralyzed'],
      statModifiers: [
        ...(baseDnd.statModifiers ?? []),
        {
          targetStat: 'ac',
          value: -4,
          bonusType: 'untyped',
          sourceId: 'hold_person_penalty',
          sourcePath: `${holdPath}/penalty`,
          origin: 'spell'
        }
      ],
      pendingSaveRetry: {
        effectId: 'spell:hold_person',
        saveType: 'will',
        dc: 5, // guaranteed success for L10 Cleric
        grantedByFeatId: 'lliiras_blessing'
      }
    });
    state = applyStatusEffect(state, heroId, 'spell:hold_person', 5, heroId, undefined, {
      displayName: 'Hold Person',
      sourcePath: holdPath,
      linkedConditionId: 'paralyzed',
      polarity: 'debuff'
    });

    // Run turn start retry (forced non-1 roll on DC 5 -> guaranteed success)
    const liveDag = evaluateDnD35eEntityDAG(state, heroId)!;
    state = processPendingSaveRetryOnTurnStart(state, heroId, {
      forcedNaturalRoll: 15,
      liveSaveTotals: liveDag.dagResult.saves
    });
    const afterDnd = getDnD35EntityData(state, heroId);
    expect(afterDnd.conditions ?? []).not.toContain('paralyzed');
    expect((afterDnd.statModifiers ?? []).some((m) => m.sourcePath?.startsWith(holdPath))).toBe(false);
  });

  test('7. Delay Death expiration routes through evaluateLethalDamageInterception so Fortunate Fate rescues actor', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: heroId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = levelUpActorTo(state, heroId, 'cleric', 15);
    state = prepareSpellSlot(state, heroId, 'cleric', 'fortunate_fate', 7);
    state = prepareSpellSlot(state, heroId, 'cleric', 'delay_death', 4);

    // Cast Fortunate Fate first, then Delay Death
    state = executeDnD35eSpellCast(
      state,
      heroId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'fortunate_fate', spellLevel: 7 }
    ).state;
    state = executeDnD35eSpellCast(
      state,
      heroId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'delay_death', spellLevel: 4 }
    ).state;

    // Set hero to -20 HP while Delay Death holds them alive
    const fighter = getComponent(state, heroId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, heroId, { ...fighter, hp: -20 });

    const statuses = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const ddStatus = statuses.activeEffects.find((e) => e.effectId === 'spell:delay_death')!;
    const withoutDd = addComponent(state, heroId, {
      type: ComponentType.StatusEffects,
      activeEffects: statuses.activeEffects.filter((e) => e.effectId !== 'spell:delay_death')
    });

    const afterExpiry = onDnD35eStatusEffectExpired(withoutDd, heroId, ddStatus);
    expect(getComponent(afterExpiry, heroId, ComponentType.Death)).toBeUndefined();
    const healedHp = (getComponent(afterExpiry, heroId, ComponentType.Fighter) as FighterComponent).hp;
    expect(healedHp).toBeGreaterThan(0);
  });

  test("8. Irian's Light undead ranged touch rays route through resolveAttackRoll and never crit undead", () => {
    const startState = makeOpenArenaState();
    let { state, entityId: casterId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = levelUpActorTo(state, casterId, 'cleric', 12);

    const { state: withUndead, entityId: undeadId } = createRealActor(
      state,
      { ...BASE_CLERIC_DRAFT, characterName: 'Lich Lord' },
      { factionId: 'monsters', x: 8, y: 5 }
    );
    const undeadDnd = getDnD35EntityData(withUndead, undeadId);
    state = setDnD35EntityData(withUndead, undeadId, {
      ...undeadDnd,
      creatureType: 'undead',
      abilityScores: { ...undeadDnd.abilityScores, con: { base: null } }
    });
    const undeadFighter = getComponent(state, undeadId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, undeadId, { ...undeadFighter, hp: 500, maxHp: 500 });

    // Cast Irian's Light 10 times; at CL 12 it fires 3 rays of 2d6 -> absolute max non-crit damage is 3 * 12 = 36
    let anyHit = false;
    for (let i = 0; i < 10; i++) {
      let iterState = prepareSpellSlot(state, casterId, 'cleric', 'irians_light', 2);
      iterState = runActorTurnStart(iterState, casterId);
      const hpBefore = (getComponent(iterState, undeadId, ComponentType.Fighter) as FighterComponent).hp;
      const castRes = executeDnD35eSpellCast(
        iterState,
        casterId,
        { x: 8, y: 5 },
        { classId: 'cleric', spellId: 'irians_light', spellLevel: 2 }
      );
      expect(castRes.success).toBe(true);
      const hpAfter = (getComponent(castRes.state, undeadId, ComponentType.Fighter) as FighterComponent).hp;
      const dealt = hpBefore - hpAfter;
      if (dealt > 0) anyHit = true;
      expect(dealt).toBeLessThanOrEqual(36);
    }
    expect(anyHit).toBe(true);
  });

  test('9. Protective Interposition aborts swap when Large footprint cannot fit into Medium ally corridor pocket, and succeeds in open space', () => {
    let state = makeOpenArenaState();
    // Create a 1x1 dead-end pocket at (9, 5) bordered by walls at (10, 5), (9, 6), (10, 6)
    const mutableTiles = [...state.map.tiles];
    for (const [wx, wy] of [
      [10, 5],
      [9, 6],
      [10, 6]
    ] as const) {
      mutableTiles[wy * state.map.width + wx] = { tileId: 'stone_wall', x: wx, y: wy, explored: true };
    }
    state = { ...state, map: { ...state.map, tiles: mutableTiles } };

    let { state: s1, entityId: largeCasterId } = createRealActor(state, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 7,
      y: 5
    });
    const largePos = getComponent(s1, largeCasterId, ComponentType.Position) as PositionComponent;
    s1 = addComponent(s1, largeCasterId, { ...largePos, footprintWidth: 2, footprintHeight: 2 });
    const largeDnd = getDnD35EntityData(s1, largeCasterId);
    s1 = setDnD35EntityData(s1, largeCasterId, { ...largeDnd, sizeCategory: 'large' });
    s1 = prepareSpellSlot(s1, largeCasterId, 'cleric', 'protective_interposition', 1);

    const { state: s2, entityId: allyId } = createRealActor(
      s1,
      { ...BASE_CLERIC_DRAFT, characterName: 'Scout Ally' },
      { factionId: 'player', x: 9, y: 5 }
    );

    const castRes = executeDnD35eSpellCast(
      s2,
      largeCasterId,
      { x: 9, y: 5 },
      { classId: 'cleric', spellId: 'protective_interposition', spellLevel: 1 }
    );
    expect(castRes.success).toBe(true);
    const casterPosAfter = getComponent(castRes.state, largeCasterId, ComponentType.Position) as PositionComponent;
    const allyPosAfter = getComponent(castRes.state, allyId, ComponentType.Position) as PositionComponent;
    // Must abort swap rather than clipping Large actor into wall tiles!
    expect(casterPosAfter.x).toBe(7);
    expect(casterPosAfter.y).toBe(5);
    expect(allyPosAfter.x).toBe(9);
    expect(allyPosAfter.y).toBe(5);
    expect(castRes.state.messages.some((m) => m.text.includes('Insufficient clear space'))).toBe(true);

    // Clear those 3 walls -> open space swap succeeds cleanly!
    const openTiles = [...castRes.state.map.tiles];
    for (const [wx, wy] of [
      [10, 5],
      [9, 6],
      [10, 6]
    ] as const) {
      openTiles[wy * castRes.state.map.width + wx] = { tileId: 'stone_floor', x: wx, y: wy, explored: true };
    }
    let openState: GameState = { ...castRes.state, map: { ...castRes.state.map, tiles: openTiles } };
    openState = runActorTurnStart(openState, largeCasterId);
    openState = prepareSpellSlot(openState, largeCasterId, 'cleric', 'protective_interposition', 1);
    const openRes = executeDnD35eSpellCast(
      openState,
      largeCasterId,
      { x: 9, y: 5 },
      { classId: 'cleric', spellId: 'protective_interposition', spellLevel: 1 }
    );
    expect(openRes.success).toBe(true);
    expect((getComponent(openRes.state, largeCasterId, ComponentType.Position) as PositionComponent).x).toBe(9);
    expect((getComponent(openRes.state, allyId, ComponentType.Position) as PositionComponent).x).toBe(7);
  });

  test('10. Delay Poison suspends active poison DoT, secondary timer, and duration until ward wears off', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: heroId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = levelUpActorTo(state, heroId, 'cleric', 4);
    state = prepareSpellSlot(state, heroId, 'cleric', 'delay_poison', 2);

    // Register a poison status definition with per-turn damage and secondary trigger
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        status: {
          ...state.campaign.status,
          test_venom: {
            id: 'test_venom',
            name: 'Viper Venom',
            perTurnDamage: 4,
            secondaryTriggerAfterTurns: 2,
            secondarySaveDc: 20,
            secondaryDamage: 6,
            tags: ['poison']
          }
        }
      }
    };
    state = applyStatusEffect(state, heroId, 'test_venom', 5);

    // Cast Delay Poison (grants suspend_status_tag:effect:poison), shorten its duration to 2 turns for testing
    state = executeDnD35eSpellCast(
      state,
      heroId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'delay_poison', spellLevel: 2 }
    ).state;
    const stComp = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    state = addComponent(state, heroId, {
      type: ComponentType.StatusEffects,
      activeEffects: stComp.activeEffects.map((e) => (e.effectId === 'spell:delay_poison' ? { ...e, duration: 2 } : e))
    });

    const hpBefore = (getComponent(state, heroId, ComponentType.Fighter) as FighterComponent).hp;

    // Advance 2 turns: Delay Poison wears off, poison took 0 damage and stayed frozen at duration 5, elapsedTurns 0!
    state = advanceActorStatusEffectsByTurns(state, heroId, 2);
    state = processDnD35eDamage(state);
    expect((getComponent(state, heroId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore);
    const afterWard = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(afterWard.activeEffects.some((e) => e.effectId === 'spell:delay_poison')).toBe(false);
    const frozenPoison = afterWard.activeEffects.find((e) => e.effectId === 'test_venom')!;
    expect(frozenPoison.duration).toBe(5);
    expect(frozenPoison.elapsedTurns).toBe(0);

    // Advance 1 more turn: poison immediately resumes dealing 4 damage and decrements duration to 4!
    state = advanceActorStatusEffectsByTurns(state, heroId, 1);
    state = processDnD35eDamage(state);
    expect((getComponent(state, heroId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpBefore - 4);
    const resumedPoison = (
      getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.effectId === 'test_venom')!;
    expect(resumedPoison.duration).toBe(4);
    expect(resumedPoison.elapsedTurns).toBe(1);
  });

  test('11. Hand of the Faithful triggers on neutral non-faithful intruders with live DAG saves & Sublime Revelry ignores non-weapon physical damage', () => {
    const startState = makeOpenArenaState();
    let { state, entityId: clericId } = createRealActor(startState, BASE_CLERIC_DRAFT, {
      isPlayer: true,
      x: 5,
      y: 5
    });
    state = levelUpActorTo(state, clericId, 'cleric', 11);
    const clericDnd = getDnD35EntityData(state, clericId);
    state = setDnD35EntityData(state, clericId, { ...clericDnd, deityId: 'pelor' });
    state = prepareSpellSlot(state, clericId, 'cleric', 'hand_of_the_faithful', 3);

    // Cast Hand of the Faithful at (8, 5)
    state = executeDnD35eSpellCast(
      state,
      clericId,
      { x: 8, y: 5 },
      { classId: 'cleric', spellId: 'hand_of_the_faithful', spellLevel: 3 }
    ).state;

    // Neutral intruder (not hostile, different deity, no holy symbol) steps into (8, 5)
    const { state: withNeutral, entityId: neutralId } = createRealActor(
      state,
      { ...BASE_CLERIC_DRAFT, characterName: 'Neutral Wanderer' },
      { factionId: 'neutral', x: 8, y: 5 }
    );
    const neutralDnd = getDnD35EntityData(withNeutral, neutralId);
    state = setDnD35EntityData(withNeutral, neutralId, { ...neutralDnd, deityId: 'boccob' });

    const beforeMessages = state.messages.length;
    const afterStep = onDnD35eActorMovementStep(state, neutralId, 7, 5, 8, 5);
    // Neutral non-faithful intruder MUST be evaluated by the ward (triggers Will save / aura message)
    expect(afterStep.messages.length).toBeGreaterThan(beforeMessages);

    // Also verify Sublime Revelry (9th-level Cleric spell) halves weapon damage but NOT non-weapon falling physical damage
    let revelryState = levelUpActorTo(afterStep, clericId, 'cleric', 17);
    revelryState = prepareSpellSlot(revelryState, clericId, 'cleric', 'sublime_revelry', 9);
    revelryState = runActorTurnStart(revelryState, clericId);
    const revelryCast = executeDnD35eSpellCast(
      revelryState,
      clericId,
      { x: 5, y: 5 },
      { classId: 'cleric', spellId: 'sublime_revelry', spellLevel: 9 }
    );
    expect(revelryCast.success).toBe(true);
    revelryState = revelryCast.state;

    const hpStart = (getComponent(revelryState, clericId, ComponentType.Fighter) as FighterComponent).hp;
    const afterFall = processDnD35eDamage(
      addComponent(revelryState, clericId, {
        type: ComponentType.Damage,
        instances: [{ amount: 20, tags: ['bludgeoning', 'physical', 'falling'] }]
      })
    );
    expect((getComponent(afterFall, clericId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpStart - 20);

    const afterWeapon = processDnD35eDamage(
      addComponent(revelryState, clericId, {
        type: ComponentType.Damage,
        instances: [{ amount: 20, tags: ['slashing', 'melee', 'weapon'] }]
      })
    );
    expect((getComponent(afterWeapon, clericId, ComponentType.Fighter) as FighterComponent).hp).toBe(hpStart - 10);
  });
});
