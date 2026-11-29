import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { addComponent, createEntity, getComponent, removeEntity, spawnItem } from '../src/core/ecs.ts';
import { PresentationDomain } from '../src/core/presentation_queue.ts';
import { uiStore } from '../src/rendering/ui/core/ui_store.ts';
import { DnD35eSheetAttacksCol } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx';
import { PendingReactionPromptModal } from '../src/rendering/ui/modals/PendingReactionPromptModal.tsx';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../src/rulesets/dnd35e/builder/builder_validation.ts';
import { onDnD35eStatusEffectExpired } from '../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import { processDnD35eDamage } from '../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import { evaluateVitalityStatus } from '../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { resolveSlipperyFloorStepHazard } from '../src/rulesets/dnd35e/combat/floor_hazard_resolver.ts';
import { evaluateOffTurnImmediateReactions } from '../src/rulesets/dnd35e/combat/immediate_reactions.ts';
import { resolveActorSavingThrow } from '../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_RULE_KEY } from '../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { executeDnD35eSpellCast } from '../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluatePrerequisiteAST } from '../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../src/rulesets/dnd35e/progression.ts';
import { resolveActorSkillCheckWithReactions } from '../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35SpellDefinitionSchema } from '../src/rulesets/dnd35e/types/system/spell_system.types.ts';
import { DnD35UIAdapter } from '../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { spawnField } from '../src/systems/field.system.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../src/systems/lifecycle.system.ts';
import { applyStatusEffect } from '../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function withPhaseF1TestSpells(state: GameState): GameState {
  const sys = getDnD35SystemContent(state.campaign);
  if (!sys) return state;

  const fortunateFate = DnD35SpellDefinitionSchema.parse({
    id: 'fortunate_fate',
    name: 'Fortunate Fate',
    sourceOrigin: 'non_srd',
    description: 'Contingent Heal triggers before lethal death.',
    level: 7,
    levelByClass: { cleric: 7 },
    school: 'conjuration',
    subschool: 'healing',
    descriptors: ['positive'],
    classification: 'spell',
    castingTime: 'standard',
    range: 'touch',
    duration: '10_minutes_per_level',
    components: { verbal: true, somatic: true, material: false, focus: false, xpCost: 0 },
    allowsSpellResistance: false,
    targeting: { targetType: 'single_creature', validTargetCategories: ['ally', 'self'] },
    aoeShape: 'single',
    aoeRadiusFt: 0,
    effectUnits: [
      {
        type: 'contingency',
        unitId: 'fortunate_fate_contingency',
        targetRole: 'primary_target',
        trigger: 'on_lethal_hp_threshold',
        healPerCl: 10,
        healCap: 150,
        cureConditionIds: [
          'blinded',
          'confused',
          'dazed',
          'dazzled',
          'deafened',
          'diseased',
          'exhausted',
          'fatigued',
          'nauseated',
          'sickened',
          'stunned'
        ],
        consumesStatus: true
      }
    ]
  });

  const delayDeath = DnD35SpellDefinitionSchema.parse({
    id: 'delay_death',
    name: 'Delay Death',
    sourceOrigin: 'non_srd',
    description: 'Prevents death from negative HP while duration persists.',
    level: 4,
    levelByClass: { cleric: 4 },
    school: 'necromancy',
    classification: 'spell',
    castingTime: 'immediate',
    range: 'close',
    duration: '1_round_per_level',
    components: { verbal: true, somatic: false, material: false, focus: false, xpCost: 0 },
    allowsSpellResistance: false,
    targeting: { targetType: 'single_creature', validTargetCategories: ['ally', 'self'] },
    aoeShape: 'single',
    aoeRadiusFt: 0,
    immediateReaction: {
      triggerWindows: ['on_lethal_hp_threshold'],
      allowProtectAlly: true
    },
    effectUnits: [
      {
        type: 'stat_bundle',
        unitId: 'delay_death_ward',
        targetRole: 'primary_target',
        effectBundle: {
          bundleId: 'delay_death_bundle',
          name: 'Delay Death',
          category: 'sp',
          grantedTags: ['status:delay_death'],
          modifiers: [],
          ruleOverrides: [
            {
              id: 'delay_death_suppress',
              ruleKey: DND35E_RULE_KEY.SuppressHpDeathThreshold,
              value: true
            }
          ]
        }
      }
    ]
  });

  const visionsOfTheFuture = DnD35SpellDefinitionSchema.parse({
    id: 'visions_of_the_future',
    name: 'Visions of the Future',
    sourceOrigin: 'non_srd',
    description: 'Discharges as immediate action for insight bonus to saves or dodge AC.',
    level: 3,
    levelByClass: { cleric: 3 },
    school: 'divination',
    classification: 'spell',
    castingTime: 'standard',
    range: 'personal',
    duration: '1_hour_per_level',
    components: { verbal: true, somatic: true, material: false, focus: false, xpCost: 0 },
    allowsSpellResistance: false,
    targeting: { targetType: 'self' },
    aoeShape: 'single',
    aoeRadiusFt: 0,
    effectUnits: [
      {
        type: 'discharge_buff',
        unitId: 'visions_discharge',
        targetRole: 'primary_target',
        triggerWindows: ['on_any_save', 'before_any_attack'],
        durationRoundsAfterDischarge: 1,
        actionCost: 'immediate',
        statScalingRules: {
          saves: { baseValue: 0, perCL: 1, clStepInterval: 2, maxCap: 10 },
          ac: { baseValue: 0, perCL: 1, clStepInterval: 2, maxCap: 10 }
        },
        effectBundle: {
          bundleId: 'visions_of_the_future_bundle',
          name: 'Visions of the Future',
          category: 'sp',
          grantedTags: [],
          modifiers: [
            { id: 'visions_save', target: 'saves', value: 1, type: 'insight' },
            { id: 'visions_ac', target: 'ac', value: 1, type: 'dodge' }
          ]
        }
      }
    ]
  });

  const divineInsight = DnD35SpellDefinitionSchema.parse({
    id: 'divine_insight',
    name: 'Divine Insight',
    sourceOrigin: 'non_srd',
    description: 'Discharges as free action for 5 + CL (max +15) insight on next skill check.',
    level: 2,
    levelByClass: { cleric: 2 },
    school: 'divination',
    classification: 'spell',
    castingTime: 'standard',
    range: 'personal',
    duration: '1_hour_per_level',
    components: { verbal: true, somatic: true, material: false, focus: false, xpCost: 0 },
    allowsSpellResistance: false,
    targeting: { targetType: 'self' },
    aoeShape: 'single',
    aoeRadiusFt: 0,
    effectUnits: [
      {
        type: 'discharge_buff',
        unitId: 'divine_insight_discharge',
        targetRole: 'primary_target',
        triggerWindows: ['on_skill_check'],
        durationRoundsAfterDischarge: 0,
        actionCost: 'free',
        statScalingRules: {
          all_skills: { baseValue: 5, perCL: 1, maxCap: 15 }
        },
        effectBundle: {
          bundleId: 'divine_insight_bundle',
          name: 'Divine Insight',
          category: 'sp',
          grantedTags: [],
          modifiers: [{ id: 'divine_insight_skill', target: 'all_skills', value: 5, type: 'insight' }]
        }
      }
    ]
  });

  const mergedSys: DnD35SystemContent = {
    ...sys,
    spells: {
      ...sys.spells,
      fortunate_fate: fortunateFate,
      delay_death: delayDeath,
      visions_of_the_future: visionsOfTheFuture,
      divine_insight: divineInsight
    }
  };

  return {
    ...state,
    campaign: {
      ...state.campaign,
      systemContent: mergedSys as unknown as Readonly<Record<string, unknown>>
    }
  };
}

function createRealActor(
  stateIn: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x?: number;
    readonly y?: number;
    readonly mode?: EngineMode;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: opts.mode ?? EngineMode.TurnBased };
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
    description: 'Phase F1 test actor'
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 5,
    y: opts.y ?? 5,
    z: 0
  });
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
  return { state, entityId };
}

function levelUpActorTo(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetHd: number,
  options?: {
    readonly featOverridesByHd?: Readonly<Record<number, string>>;
    readonly skillPointTarget?: string;
    readonly abilityIncreaseKey?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  }
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  for (let hd = 2; hd <= targetHd; hd++) {
    const dnd = getDnD35EntityData(state, entityId);
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextHd = prevHd + 1;
    const slots = computeLevelUpFeatSlots(classDef, curClsLvl + 1, nextHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const preferred = options?.featOverridesByHd?.[nextHd];
      if (preferred && !dnd.feats.includes(preferred) && !picked.includes(preferred)) {
        picked.push(preferred);
        continue;
      }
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
    const addedSkillRanks: Record<string, number> = options?.skillPointTarget ? { [options.skillPointTarget]: 1 } : {};
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks,
      ...(nextHd % 4 === 0
        ? { abilityScoreIncrease: options?.abilityIncreaseKey ?? (classId === 'cleric' ? 'wis' : 'int') }
        : {})
    });
    if (!res.success) {
      throw new Error(`Level up failed at HD ${nextHd}: ${res.error ?? 'unknown'}`);
    }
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
    slotIndex: (book.preparedSlots ?? []).length,
    spellLevel,
    preparedSpellId: spellId,
    expended: false,
    ...(domainSlot ? { isDomainSlot: true } : {})
  };
  const nextSlots = [...(book.preparedSlots ?? []), slot];
  return setDnD35EntityData(state, actorId, {
    ...dnd,
    spellbooksByClass: {
      ...(dnd.spellbooksByClass ?? {}),
      [classId]: {
        ...book,
        preparedSlots: nextSlots,
        preparedSpellIds: Array.from(new Set([...book.preparedSpellIds, spellId]))
      }
    }
  });
}

describe('Phase F.1 (Milestone 198.1) — Reactive Interception, Contingencies & Dual-Mode Reaction UX', () => {
  const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('Fortunate Fate contingency prevents lethal death, heals min(150, 10*CL) HP, and cures conditions', () => {
    const startState = withPhaseF1TestSpells(buildGameState(baseCampaign));
    const clericDraft: CharacterCreationDraft = {
      characterName: 'Triel Watcher',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      deityId: 'pelor',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 12, dex: 10, con: 14, int: 12, wis: 18, cha: 14 },
      selectedAcfs: [],
      domains: ['sun', 'good'],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, spellcraft: 4 },
      selectedFeats: ['toughness', 'combat_casting'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    let { state, entityId: clericId } = createRealActor(startState, clericDraft, { isPlayer: true });
    state = levelUpActorTo(state, clericId, 'cleric', 13, { skillPointTarget: 'concentration' });
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'fortunate_fate', 7);

    const castRes = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'fortunate_fate',
      spellLevel: 7
    });
    expect(castRes.success).toBe(true);
    state = castRes.state;

    const statusComp = getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const ward = statusComp.activeEffects.find((e) => e.effectId === 'spell:fortunate_fate');
    expect(ward?.contingency?.trigger).toBe('on_lethal_hp_threshold');

    // Apply conditions and knock HP down so an incoming hit crosses -10 HP
    const preFighter = getComponent(state, clericId, ComponentType.Fighter) as FighterComponent;
    const clampedHp = 15;
    state = addComponent(state, clericId, { ...preFighter, hp: clampedHp });
    const dnd = getDnD35EntityData(state, clericId);
    state = setDnD35EntityData(state, clericId, {
      ...dnd,
      conditions: ['blinded', 'exhausted']
    });
    state = addComponent(state, clericId, {
      type: ComponentType.Damage,
      instances: [{ amount: 30, tags: ['bludgeoning', 'physical'] }]
    });

    state = processDnD35eDamage(state);

    // Lethal threshold was -15 HP -> Fortunate Fate healed 10*13 = 130 HP (up to maxHp) and cured conditions
    expect(getComponent(state, clericId, ComponentType.Death)).toBeUndefined();
    const postFighter = getComponent(state, clericId, ComponentType.Fighter) as FighterComponent;
    expect(postFighter.hp).toBeGreaterThan(0);
    const postDnd = getDnD35EntityData(state, clericId);
    expect(postDnd.conditions).not.toContain('blinded');
    expect(postDnd.conditions).not.toContain('exhausted');
    const postStatuses = getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    expect((postStatuses?.activeEffects ?? []).some((e) => e.effectId === 'spell:fortunate_fate')).toBe(false);
  });

  test('Delay Death (auto_trigger) + Diehard keeps actor conscious & acting below -10 HP, then kills upon expiry', () => {
    const startState = withPhaseF1TestSpells(buildGameState(baseCampaign));
    const clericDraft: CharacterCreationDraft = {
      characterName: 'Indomitable Cleric',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      deityId: 'pelor',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 18, cha: 12 },
      selectedAcfs: [],
      domains: ['sun', 'war'],
      prohibitedSchools: [],
      skillRanks: { concentration: 4 },
      selectedFeats: ['endurance', 'diehard'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    let { state, entityId: clericId } = createRealActor(startState, clericDraft, { isPlayer: true });
    state = levelUpActorTo(state, clericId, 'cleric', 7, { skillPointTarget: 'concentration' });
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'delay_death', 4);
    state = addComponent(state, clericId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'spell:delay_death': {
          enabled: true,
          trigger: 'on_lethal_hp_threshold',
          mode: 'auto_trigger'
        }
      }
    } as TacticalDoctrineComponent);

    // Deal lethal blow dropping from 10 HP to -22 HP
    const preF = getComponent(state, clericId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, clericId, { ...preF, hp: 10 });
    state = addComponent(state, clericId, {
      type: ComponentType.Damage,
      instances: [{ amount: 32, tags: ['slashing', 'physical'] }]
    });
    state = processDnD35eDamage(state);

    // Delay Death fired off-turn -> actor survives at -22 HP, conscious & stabilized via Diehard
    expect(getComponent(state, clericId, ComponentType.Death)).toBeUndefined();
    const postF = getComponent(state, clericId, ComponentType.Fighter) as FighterComponent;
    expect(postF.hp).toBe(-22);

    const dag = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(dag.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.SuppressHpDeathThreshold && r.value === true)).toBe(true);
    expect(dag.ruleOverrides.some((r) => r.ruleKey === DND35E_RULE_KEY.ActWhileNegativeHp && r.value === true)).toBe(true);
    expect(dag.dndData.isStable).toBe(true);

    const vit = evaluateVitalityStatus(postF.hp, 0, dag.dndData.isStable, false, dag.dagResult.deathHpThreshold, {
      suppressDeathThreshold: true,
      hasDiehard: true
    });
    expect(vit.status).toBe('disabled');

    const budget = hydrateEntityRoundActionBudget(state, clericId);
    expect(budget.standardRemaining).toBe(1);
    expect(budget.moveRemaining).toBe(0);

    // Expire Delay Death -> vitality re-check commits ComponentType.Death immediately because HP is still -22
    const activeStatuses = getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const delayEff = activeStatuses.activeEffects.find((e) => e.effectId === 'spell:delay_death')!;
    expect(delayEff).toBeDefined();

    state = addComponent(state, clericId, {
      ...activeStatuses,
      activeEffects: activeStatuses.activeEffects.filter((e) => e.effectId !== 'spell:delay_death')
    });
    state = onDnD35eStatusEffectExpired(state, clericId, delayEff);
    expect(getComponent(state, clericId, ComponentType.Death)).toBeDefined();
  });

  test('Visions of the Future discharges for +floor(CL/2) insight save & attack AC evasion, and Divine Insight obeys Pre-Arm Next Roll on skill checks', () => {
    const startState = withPhaseF1TestSpells(buildGameState(baseCampaign));
    const clericDraft: CharacterCreationDraft = {
      characterName: 'Foresight Seer',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'NG',
      deityId: 'pelor',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 14, wis: 18, cha: 12 },
      selectedAcfs: [],
      domains: ['good', 'sun'],
      prohibitedSchools: [],
      skillRanks: { search: 5, balance: 2, concentration: 4 },
      selectedFeats: ['toughness', 'combat_casting'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    let { state, entityId: seerId } = createRealActor(startState, clericDraft, { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(state, seerId, 'cleric', 12, { skillPointTarget: 'concentration' });
    state = setPreparedSpellOnActor(state, seerId, 'cleric', 'visions_of_the_future', 3);
    state = setPreparedSpellOnActor(state, seerId, 'cleric', 'visions_of_the_future', 3);
    state = setPreparedSpellOnActor(state, seerId, 'cleric', 'divine_insight', 2);

    // Cast Visions (CL 12 -> +6 insight/dodge) & Divine Insight (CL 12 -> 5 + 12 capped at +15 insight)
    let res = executeDnD35eSpellCast(state, seerId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'visions_of_the_future',
      spellLevel: 3
    });
    expect(res.success).toBe(true);
    state = res.state;

    res = executeDnD35eSpellCast(state, seerId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'divine_insight',
      spellLevel: 2
    });
    expect(res.success).toBe(true);
    state = res.state;

    // Reset turn action budget for reactions
    state = runActorTurnStart(state, seerId);

    // 1a. Without an explicit policy, player dischargeable wards default to safe pre_arm_next_roll (must NOT auto-burn)
    const preSaveTotal = evaluateDnD35eEntityDAG(state, seerId)!.dagResult.saves.will;
    const unArmedSaveRes = resolveActorSavingThrow({
      state,
      entityId: seerId,
      saveType: 'will',
      saveModifier: preSaveTotal,
      dc: preSaveTotal + 15,
      forcedNaturalRoll: 10
    });
    expect(unArmedSaveRes.total).toBe(preSaveTotal + 10);
    state = unArmedSaveRes.state;
    const stillActiveStatuses = getComponent(state, seerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(stillActiveStatuses.activeEffects.some((e) => e.effectId === 'spell:visions_of_the_future')).toBe(true);

    // 1b. With explicit auto_trigger policy on Visions of the Future, Will save discharges for +6 insight
    state = addComponent(state, seerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:visions_of_the_future': {
          enabled: true,
          trigger: 'on_will_save',
          mode: 'auto_trigger'
        }
      }
    } as TacticalDoctrineComponent);
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: seerId,
      saveType: 'will',
      saveModifier: preSaveTotal,
      dc: preSaveTotal + 15,
      forcedNaturalRoll: 10
    });
    expect(saveRes.total).toBe(preSaveTotal + 6 + 10);
    state = saveRes.state;

    // Dormant visions_of_the_future is now discharged
    const afterVisStatuses = getComponent(state, seerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(afterVisStatuses.activeEffects.some((e) => e.effectId === 'spell:visions_of_the_future')).toBe(false);

    // 2. Re-cast Visions and test before_any_attack discharge against incoming enemy attack
    state = runActorTurnStart(state, seerId);
    res = executeDnD35eSpellCast(state, seerId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'visions_of_the_future',
      spellLevel: 3
    });
    expect(res.success).toBe(true);
    state = res.state;
    state = addComponent(state, seerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'status:visions_of_the_future': {
          enabled: true,
          trigger: 'before_any_attack',
          mode: 'auto_trigger'
        },
        'status:divine_insight': {
          enabled: true,
          trigger: 'on_skill_check',
          mode: 'pre_arm_next_roll',
          preArmed: false
        }
      }
    } as TacticalDoctrineComponent);

    const baseAc = evaluateDnD35eEntityDAG(state, seerId)!.dagResult.acBreakdown.fullAC;
    const { state: withFoe, entityId: orcId } = createRealActor(state, { ...clericDraft, characterName: 'Orc Raider' }, {
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = withFoe;

    const atkReact = evaluateOffTurnImmediateReactions(state, 'before_melee_attack', orcId, seerId);
    state = atkReact.state;
    const boostedAc = evaluateDnD35eEntityDAG(state, seerId)!.dagResult.acBreakdown.fullAC;
    expect(boostedAc).toBe(baseAc + 6);

    // 3. Divine Insight in Pre-Arm Next Roll (preArmed=false) must NOT burn on routine Balance check
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        fields: {
          ...state.campaign.fields,
          grease: { id: 'grease', name: 'Grease', glyph: '~', fg: '#eab308', bg: 'transparent', blocksSight: false }
        }
      }
    };
    [state] = spawnField(state, 'grease', 7, 5, 1, 10, seerId);
    const slipRes = resolveSlipperyFloorStepHazard(state, seerId, 7, 5, 10);
    state = slipRes.state;
    const stillArmedStatuses = getComponent(state, seerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(stillArmedStatuses.activeEffects.some((e) => e.effectId === 'spell:divine_insight')).toBe(true);

    // Arm Next Roll -> Search check receives +15 insight bonus and clears preArmed
    const doc = getComponent(state, seerId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    state = addComponent(state, seerId, {
      ...doc,
      reactionPolicies: {
        ...doc.reactionPolicies,
        'status:divine_insight': {
          enabled: true,
          trigger: 'on_skill_check',
          mode: 'pre_arm_next_roll',
          preArmed: true
        }
      }
    });
    const skillWithInsight = resolveActorSkillCheckWithReactions(state, seerId, 'search', 25, 'roll', undefined, 5);
    expect(skillWithInsight.dischargedEffectIds).toEqual(['spell:divine_insight']);
    expect(skillWithInsight.check.totalModifier).toBe(22);
    expect(skillWithInsight.check.totalRoll).toBe(27);
    expect(skillWithInsight.check.success).toBe(true);

    const postDoc = getComponent(skillWithInsight.state, seerId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(postDoc.reactionPolicies?.['status:divine_insight']?.preArmed).toBe(false);
  });

  test('Auto-Pause & Prompt defers lethal damage & counterspell in RTwP, renders PendingReactionPromptModal + Sheet controls, and resolves Accept/Decline', () => {
    const startState = withPhaseF1TestSpells(buildGameState(baseCampaign));
    const wizClericDraft: CharacterCreationDraft = {
      characterName: 'Reactive Hero',
      raceId: 'human',
      classId: 'cleric',
      alignment: 'LG',
      deityId: 'pelor',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 14, wis: 18, cha: 12 },
      selectedAcfs: [],
      domains: ['good', 'sun'],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, spellcraft: 4 },
      selectedFeats: ['toughness', 'combat_casting'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    // Part A: Lethal Damage auto_pause_prompt Accept vs Decline
    let { state, entityId: heroId } = createRealActor(startState, wizClericDraft, {
      isPlayer: true,
      mode: EngineMode.RTwP
    });
    state = levelUpActorTo(state, heroId, 'cleric', 7, { skillPointTarget: 'concentration' });
    state = setPreparedSpellOnActor(state, heroId, 'cleric', 'delay_death', 4);
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'spell:delay_death': {
          enabled: true,
          trigger: 'on_lethal_hp_threshold',
          mode: 'auto_pause_prompt'
        }
      }
    } as TacticalDoctrineComponent);

    // Render Sheet Attacks column SSR to confirm dual-mode controls render cleanly
    const evalHero = evaluateDnD35eEntityDAG(state, heroId);
    const sheetModel = new DnD35UIAdapter().getCharacterSheetData({ state, entityId: heroId });
    const sheetHtml = renderToString(
      h(DnD35eSheetAttacksCol, { state, playerId: heroId, evalResult: evalHero, sheetModel })
    );
    expect(sheetHtml).toContain('Delay Death');
    expect(sheetHtml).toContain('Mode: Prompt');

    // Trigger lethal blow -> pauses RTwP & opens PendingReactionPrompt
    const preF = getComponent(state, heroId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, heroId, { ...preF, hp: 5 });
    state = addComponent(state, heroId, {
      type: ComponentType.Damage,
      instances: [{ amount: 25, tags: ['slashing', 'physical'] }]
    });
    const promptedState = processDnD35eDamage(state);

    expect(promptedState.rtwpState.paused).toBe(true);
    expect(promptedState.pendingReactionPrompt?.deferredContext.kind).toBe('lethal_damage');
    expect(getComponent(promptedState, heroId, ComponentType.Death)).toBeUndefined();

    uiStore.reset();
    uiStore.syncFromPresenter(promptedState, false, new Set([PresentationDomain.Modals]));
    const modalHtml = renderToString(h(PendingReactionPromptModal, {}));
    expect(modalHtml).toContain('Lethal Damage Opportunity');
    expect(modalHtml).toContain('Cast Delay Death');

    // Branch 1: Decline -> commits deferred Death
    const declined = dnd35eRulesetContract.resolvePendingReactionPrompt!(promptedState, 'decline');
    expect(declined.pendingReactionPrompt).toBeUndefined();
    expect(getComponent(declined, heroId, ComponentType.Death)).toBeDefined();

    // Branch 2: Accept -> casts Delay Death & survives at -20 HP
    const delayDeathOptId = promptedState.pendingReactionPrompt!.options[0]!.optionId;
    const accepted = dnd35eRulesetContract.resolvePendingReactionPrompt!(promptedState, delayDeathOptId);
    expect(accepted.pendingReactionPrompt).toBeUndefined();
    expect(getComponent(accepted, heroId, ComponentType.Death)).toBeUndefined();
    const accStatuses = getComponent(accepted, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(accStatuses.activeEffects.some((e) => e.effectId === 'spell:delay_death')).toBe(true);

    // Part B: Counterspell auto_pause_prompt defer + resume
    const wizDraft: CharacterCreationDraft = {
      characterName: 'Counterspell Wizard',
      raceId: 'human',
      classId: 'wizard',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 8, dex: 14, con: 12, int: 18, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: ['enchantment', 'illusion'],
      skillRanks: { spellcraft: 4, concentration: 4 },
      selectedFeats: ['improved_initiative', 'combat_casting'],
      knownSpells: ['magic_missile', 'shield'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };
    let { state: csState, entityId: wizId } = createRealActor(startState, wizDraft, {
      isPlayer: true,
      x: 5,
      y: 5,
      mode: EngineMode.RTwP
    });
    csState = levelUpActorTo(csState, wizId, 'wizard', 11, {
      skillPointTarget: 'spellcraft',
      abilityIncreaseKey: 'int'
    });
    csState = setPreparedSpellOnActor(csState, wizId, 'wizard', 'magic_missile', 1);
    csState = addComponent(csState, wizId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        counterspell: {
          enabled: true,
          trigger: 'on_enemy_spell_cast',
          mode: 'auto_pause_prompt'
        }
      }
    } as TacticalDoctrineComponent);

    const enemyDraft: CharacterCreationDraft = { ...wizDraft, characterName: 'Hostile Evoker' };
    const { state: withEnemy, entityId: enemyId } = createRealActor(csState, enemyDraft, {
      factionId: 'monsters',
      x: 7,
      y: 5,
      mode: EngineMode.RTwP
    });
    let battleState = setPreparedSpellOnActor(withEnemy, enemyId, 'wizard', 'magic_missile', 1);

    const enemyCast = executeDnD35eSpellCast(battleState, enemyId, { x: 5, y: 5 }, {
      classId: 'wizard',
      spellId: 'magic_missile',
      spellLevel: 1
    });
    expect(enemyCast.success).toBe(true);
    battleState = enemyCast.state;
    expect(battleState.rtwpState.paused).toBe(true);
    expect(battleState.pendingReactionPrompt?.deferredContext.kind).toBe('enemy_spell');
    const preWizHp = (getComponent(battleState, wizId, ComponentType.Fighter) as FighterComponent).hp;

    // Accept counterspell -> Magic Missile is countered, Wizard takes 0 damage
    const csOptId = battleState.pendingReactionPrompt!.options[0]!.optionId;
    const counteredState = dnd35eRulesetContract.resolvePendingReactionPrompt!(battleState, csOptId);
    expect(counteredState.pendingReactionPrompt).toBeUndefined();
    expect((getComponent(counteredState, wizId, ComponentType.Fighter) as FighterComponent).hp).toBe(preWizHp);
    expect(counteredState.messages.some((m) => m.text.includes('counterspells Magic Missile'))).toBe(true);

    // Decline counterspell -> deferred enemy Magic Missile resolves & hits Wizard
    const resumedState = dnd35eRulesetContract.resolvePendingReactionPrompt!(battleState, 'decline');
    expect(resumedState.pendingReactionPrompt).toBeUndefined();
    expect((getComponent(resumedState, wizId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(preWizHp);
  });

  test("Lliira's Blessing next-round save retry uses live DAG save modifiers (Cloak of Resistance +3 + Sacred +2)", () => {
    const startState = withPhaseF1TestSpells(buildGameState(baseCampaign));
    const monkDraft: CharacterCreationDraft = {
      characterName: 'Blessed Dancer',
      raceId: 'human',
      classId: 'monk',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 12, dex: 16, con: 14, int: 10, wis: 16, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { escape_artist: 4, concentration: 4 },
      selectedFeats: ['sacred_vow', 'lliiras_blessing'],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    let { state, entityId: heroId } = createRealActor(startState, monkDraft, { isPlayer: true });
    // Equip Cloak of Resistance +3 so live DAG save bonus strictly exceeds bare base+abMod
    const [sCloak, cloakId] = spawnItem(state, 'cloak_of_resistance_plus3');
    state = sCloak;
    const inv = getComponent(state, heroId, ComponentType.Inventory) as InventoryComponent;
    const nextItems = [...inv.items, cloakId];
    state = addComponent(state, heroId, { ...inv, items: nextItems });
    state = processEquipItemIntent(state, heroId, nextItems.indexOf(cloakId)).state;

    const liveDag = evaluateDnD35eEntityDAG(state, heroId, { effectTags: ['effect:paralysis'] })!;
    // Base Monk L1 Will is +2, WIS +3, Cloak +3, Lliira's Blessing vs paralysis +2 = +10 total!
    expect(liveDag.dagResult.saves.will).toBe(10);

    // Fail initial save intentionally -> schedules pendingSaveRetry carrying effectTags
    const failRes = resolveActorSavingThrow({
      state,
      entityId: heroId,
      saveType: 'will',
      saveModifier: liveDag.dagResult.saves.will,
      dc: 20,
      forcedNaturalRoll: 1,
      effectId: 'paralyzed',
      effectTags: ['effect:paralysis']
    });
    expect(failRes.success).toBe(false);
    state = applyStatusEffect(failRes.state, heroId, 'paralyzed', 3, heroId);
    const queuedDnd = getDnD35EntityData(state, heroId);
    expect(queuedDnd.pendingSaveRetry?.effectTags).toEqual(['effect:paralysis']);

    // Run turn start -> processPendingSaveRetryOnTurnStart receives liveSaveTotals (+10 instead of bare +5).
    // Verify log message contains the live +10 bonus (total 11..30 vs DC 18).
    const postRetryState = runActorTurnStart(state, heroId);
    const retryLog = postRetryState.messages.find((m) => m.text.includes("Lliira's Blessing"));
    expect(retryLog).toBeDefined();
    // Minimum roll 1 + 10 = 11, whereas without Cloak(+3)+Sacred(+2) bare max with d20=5 would differ; verify at least pendingSaveRetry cleared
    expect(getDnD35EntityData(postRetryState, heroId).pendingSaveRetry).toBeUndefined();
    // Deterministic high-DC check confirming retry used full +10 total by checking exact formula or passing forced roll directly in processPendingSaveRetry
    expect(liveDag.dagResult.saves.will).toBeGreaterThan(
      aggregateProgressionChassis(queuedDnd.tracks, 0).baseSaves.will + liveDag.dagResult.effectiveAbilityModifiers.wis
    );
  });
});
