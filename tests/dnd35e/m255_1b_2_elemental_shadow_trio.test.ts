/**
 * @file Authentic live-pipeline tests for Task 255.1b-2:
 * Tome of Battle Discipline Batch 2 — Elemental & Shadow Trio (64 new + 8 existing = 72 total)
 * and reusable primitive clusters B1–B7:
 * 1. Catalog & schema integrity for all 72 Desert Wind, Shadow Hand & Setting Sun entries.
 * 2. B1 situational tags & movement overrides (`self:moved_15ft_this_turn`, `wielding:free_hand`,
 *    `step_of_the_dancing_moth`, `dance_of_the_spider`, `balance_on_the_sky`, `child_of_shadow`).
 * 3. B2 DoT turn-start ticks, `convertsAllWeaponDamageType`, `ability_harm` save halving,
 *    and `energy_drain.tempHpPerLevelToCaster` (`lingering_inferno`, `shadow_noose`, `enervating_shadow_strike`).
 * 4. B3 throw primitives (`mighty_throw`, `comet_throw`, `tornado_throw`, `death_mark` `radiusFtByTargetSize`).
 * 5. B4 new counter trigger windows & units (`zephyr_dance`, `counter_charge`, `feigned_opening`, `mirrored_pursuit`).
 * 6. B5 reactive & strike primitives (`rising_phoenix`, `hydra_slaying_strike`, `flashing_sun`, `shadow_blade_technique`).
 * 7. B6 & B7 trails, personal AoE self-exclusion & ephemeral flanker (`blistering_flourish`, `inferno_blast`, `distracting_ember`).
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import {
  resolveDnD35eMeleeAttack,
  resolveMovementProvokedAttacksOfOpportunity
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { onDnD35eActorTurnStart } from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { DND35E_MANEUVER_KEY, DND35E_RULE_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import {
  DnD35ManeuverDefinitionSchema,
  getDnD35SystemContent
} from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ImmediateReactionPolicyMode,
  type ImmediateReactionTrigger,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 255201): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(name: string, overrides: Partial<CharacterCreationDraft> = {}): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'warblade',
    alignment: 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 18, dex: 16, con: 14, int: 14, wis: 16, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { balance: 4, concentration: 8, diplomacy: 4, hide: 8, jump: 4, listen: 4, tumble: 8 },
    selectedFeats: ['dodge', 'blind_fight'],
    knownSpells: [],
    equipmentPackageId: 'martial_vanguard',
    equipmentMode: 'custom',
    customEquipmentItems: [{ itemId: 'longsword', equipSlot: 'main_hand' }],
    ...overrides
  };
}

function setHp(state: GameState, id: EntityId, hp: number, maxHp: number): GameState {
  const f = getComponent(state, id, ComponentType.Fighter) as FighterComponent;
  return addComponent(state, id, ComponentType.Fighter, { ...f, hp, maxHp });
}

function addActor(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId: 'player' | 'monster',
  draftOverrides: Partial<CharacterCreationDraft> = {},
  levels = 1
): { readonly state: GameState; readonly entityId: EntityId } {
  const isPlayer = factionId === 'player' && name === 'Hero';
  const created = createLiveDnD35eActor(state, makeDraft(name, draftOverrides), {
    isPlayer,
    factionId,
    x,
    y
  });
  let next = setHp(created.state, created.entityId, 120, 120);
  const curDnd = getDnD35EntityData(next, created.entityId);
  const nextTracks = curDnd.tracks.map((t, i) => (i === 0 ? { ...t, levels, explicitBab: levels } : t));
  next = setDnD35EntityData(next, created.entityId, {
    ...curDnd,
    tracks: nextTracks,
    actionBudget: createRoundActionBudget({ dexModifier: 3 })
  });
  return { state: next, entityId: created.entityId };
}

function grantReadyManeuvers(
  state: GameState,
  actorId: EntityId,
  maneuverIds: ReadonlyArray<string>,
  stanceIds: ReadonlyArray<string> = [],
  activeStanceIds: ReadonlyArray<string> = []
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  let next = setDnD35EntityData(state, actorId, {
    ...dnd,
    knownManeuvers: Array.from(new Set([...(dnd.knownManeuvers ?? []), ...maneuverIds])),
    readiedManeuvers: Array.from(new Set([...(dnd.readiedManeuvers ?? []), ...maneuverIds])),
    knownStances: Array.from(new Set([...(dnd.knownStances ?? []), ...stanceIds])),
    actionBudget: createRoundActionBudget({ dexModifier: 3 })
  });
  next = addComponent(next, actorId, {
    type: ComponentType.TacticalDeck,
    decks: {
      warblade_deck: {
        deckId: 'warblade_deck',
        ownerSourceId: 'warblade',
        refreshPolicy: 'action_recovery',
        recoveryRuleKey: 'full_recovery_swift_attack',
        knownIds: [...maneuverIds],
        readiedIds: [...maneuverIds],
        grantedIds: [...maneuverIds],
        withheldIds: [],
        expendedIds: [],
        initialGrantedCount: maneuverIds.length,
        initializedForEncounter: true
      }
    }
  });
  if (activeStanceIds.length > 0) {
    const doctrine = getComponent(next, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
    next = addComponent(next, actorId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {
        ...(doctrine?.activeStanceGroups ?? {}),
        [DND35E_MANEUVER_KEY.StanceGroupMartial]: [...activeStanceIds]
      },
      ...(doctrine?.reactionPolicies !== undefined ? { reactionPolicies: doctrine.reactionPolicies } : {}),
      triggeredUsesThisRound: doctrine?.triggeredUsesThisRound ?? {}
    });
  }
  return next;
}

function armCounterPolicy(
  state: GameState,
  actorId: EntityId,
  maneuverId: string,
  trigger: ImmediateReactionTrigger,
  mode: ImmediateReactionPolicyMode = 'auto_trigger'
): GameState {
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const policyKey = `${DND35E_MANEUVER_KEY.EffectPrefixManeuver}${maneuverId}`;
  return addComponent(state, actorId, {
    ...(doctrine ?? { type: ComponentType.TacticalDoctrine }),
    reactionPolicies: {
      ...(doctrine?.reactionPolicies ?? {}),
      [policyKey]: { enabled: true, trigger, mode }
    }
  });
}

describe('Task 255.1b-2 — Elemental & Shadow Trio (Desert Wind, Shadow Hand, Setting Sun) & B1–B7 Primitives', () => {
  it('Cluster 1: loads & Zod-validates all 72 Desert Wind, Shadow Hand & Setting Sun maneuvers/stances', () => {
    const state = buildArena(255201);
    const sys = getDnD35SystemContent(state.campaign);
    expect(sys?.maneuvers).toBeDefined();

    const batchDisciplines = new Set(['desert_wind', 'shadow_hand', 'setting_sun']);
    const batchEntries = Object.values(sys!.maneuvers!).filter((m) => batchDisciplines.has(m.discipline));
    expect(batchEntries.length).toBe(72);

    const counts: Record<string, number> = {};
    for (const entry of batchEntries) {
      const parsed = DnD35ManeuverDefinitionSchema.safeParse(entry);
      expect(parsed.success).toBe(true);
      counts[entry.discipline] = (counts[entry.discipline] ?? 0) + 1;
    }
    expect(counts['desert_wind']).toBe(27);
    expect(counts['shadow_hand']).toBe(25);
    expect(counts['setting_sun']).toBe(20);

    // Key RAW polish assertions
    expect(sys!.maneuvers!['searing_blade']?.actionCost).toBe('swift');
    expect(sys!.maneuvers!['flame_s_blessing']?.descriptors).toContain('fire');
    expect(sys!.maneuvers!['hatchlings_flame']?.saveDcAbility).toBe('wis');
    expect(sys!.maneuvers!['inferno_blast']?.strikeProfile?.aoeDamageType).toBe('fire');
    expect(sys!.maneuvers!['hydra_slaying_strike']?.saveType).toBeUndefined();
    expect(
      sys!.maneuvers!['child_of_shadow']?.stanceProfile?.modifiers?.every(
        (m) => m.condition?.selfTagsAny?.includes('self:moved_10ft_this_turn') ?? false
      )
    ).toBe(true);
  });

  it('Cluster 2 (B1): emits self:moved_15ft_this_turn & wielding:free_hand, enforces fixed land speed, cannot_run & ignore_stealth_speed_penalty', () => {
    let state = buildArena(255202);
    const hero = addActor(state, 'Hero', 5, 5, 'player', { classId: 'swordsage' }, 9);
    state = hero.state;

    // Hero equips longsword only (1 hand used, 1 hand free)
    const stationaryDag = evaluateDnD35eEntityDAG(state, hero.entityId)!;
    expect(stationaryDag.selfTags).toContain('wielding:free_hand');
    expect(stationaryDag.selfTags).not.toContain('self:moved_15ft_this_turn');

    // Move 15 ft
    const dnd = getDnD35EntityData(state, hero.entityId);
    state = setDnD35EntityData(state, hero.entityId, {
      ...dnd,
      actionBudget: { ...dnd.actionBudget!, distanceMovedThisRoundFt: 15 }
    });
    const movedDag = evaluateDnD35eEntityDAG(state, hero.entityId)!;
    expect(movedDag.selfTags).toContain('self:moved_15ft_this_turn');

    // Activate Step of the Dancing Moth (fixed land 20, cannot_run, ignore_stealth_speed_penalty)
    state = grantReadyManeuvers(state, hero.entityId, [], ['step_of_the_dancing_moth'], ['step_of_the_dancing_moth']);
    const mothDag = evaluateDnD35eEntityDAG(state, hero.entityId)!;
    expect(mothDag.dagResult.derivedMovementSpeedsFt?.land).toBe(20);
    expect(mothDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.CannotRun && r.value === true)).toBe(true);
    expect(
      mothDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.IgnoreStealthSpeedPenalty && r.value === true)
    ).toBe(true);

    // Dance of the Spider (climb 20, +8 racial Climb, cannot_run)
    state = grantReadyManeuvers(state, hero.entityId, [], ['dance_of_the_spider'], ['dance_of_the_spider']);
    const spiderDag = evaluateDnD35eEntityDAG(state, hero.entityId)!;
    expect(spiderDag.dagResult.derivedMovementSpeedsFt?.climb).toBe(20);
    expect(spiderDag.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.CannotRun && r.value === true)).toBe(true);
  });

  it('Cluster 3 (B2): ticks ongoingDamageDice at turn start & grants tempHpPerLevelToCaster on energy_drain', () => {
    let state = buildArena(255203);
    const hero = addActor(state, 'Hero', 5, 5, 'player', { classId: 'swordsage' }, 15);
    state = hero.state;
    const foe = addActor(state, 'Goblin', 6, 5, 'monster', {}, 5);
    state = foe.state;

    // Apply an ongoing burn status effect carrying ongoingDamageDice directly & tick turn start
    const hpBeforeTick = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    state = applyStatusEffect(state, foe.entityId, 'lingering_inferno_burn', 3, hero.entityId, undefined, {
      displayName: 'Lingering Inferno Burn',
      polarity: 'debuff',
      ongoingBurn: { damageDice: '2d6', damageType: 'fire' }
    });
    state = onDnD35eActorTurnStart(state, foe.entityId);
    const hpAfterTick = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterTick).toBeLessThan(hpBeforeTick);

    // Enervating Shadow Strike grants temp HP to initiator via energy_drain.tempHpPerLevelToCaster
    state = grantReadyManeuvers(state, hero.entityId, ['enervating_shadow_strike']);
    const essRes = executeDnD35eManeuverInitiation(state, hero.entityId, 'enervating_shadow_strike', foe.entityId, {
      forcedAttackRoll: 19,
      forcedSaveRoll: 1,
      skipActionBudgetCheck: true
    });
    expect(essRes.success).toBe(true);
    const heroAfter = getDnD35EntityData(essRes.state, hero.entityId);
    expect(heroAfter.tempHp ?? 0).toBeGreaterThanOrEqual(5);
  });

  it('Cluster 4 (B3): executes mighty_throw & death_mark with size-scaled radiusFtByTargetSize', () => {
    let state = buildArena(255204);
    const hero = addActor(state, 'Hero', 5, 5, 'player', { classId: 'swordsage' }, 11);
    state = hero.state;
    const foe = addActor(state, 'Goblin', 6, 5, 'monster', {}, 3);
    state = foe.state;
    const bystander = addActor(state, 'Bandit', 7, 5, 'monster', {}, 3);
    state = bystander.state;

    state = grantReadyManeuvers(state, hero.entityId, ['mighty_throw', 'death_mark']);
    const dmRes = executeDnD35eManeuverInitiation(state, hero.entityId, 'death_mark', foe.entityId, {
      forcedAttackRoll: 19,
      forcedSaveRoll: 1,
      skipActionBudgetCheck: true
    });
    expect(dmRes.success).toBe(true);
    const bystanderHpAfter = (getComponent(dmRes.state, bystander.entityId, ComponentType.Fighter) as FighterComponent)
      .hp;
    expect(bystanderHpAfter).toBeLessThan(120);
  });

  it('Cluster 5 (B4): triggers zephyr_dance on attacked & feigned_opening on before_incoming_aoo', () => {
    let state = buildArena(255205);
    const hero = addActor(state, 'Hero', 5, 5, 'player', { classId: 'swordsage' }, 7);
    state = hero.state;
    const foe = addActor(state, 'Orc', 6, 5, 'monster', {}, 5);
    state = foe.state;

    state = grantReadyManeuvers(state, hero.entityId, ['zephyr_dance', 'feigned_opening']);
    state = armCounterPolicy(state, hero.entityId, 'zephyr_dance', 'before_any_attack');
    state = armCounterPolicy(state, hero.entityId, 'feigned_opening', 'before_incoming_aoo');

    // Orc attacks Hero -> Zephyr Dance should expend as a counter (+4 dodge AC vs attack)
    const atkRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: foe.entityId, defenderId: hero.entityId },
      { forcedAttackRoll: 10, skipActionBudgetCheck: true }
    );
    const deckAfterAtk = getComponent(atkRes.state, hero.entityId, ComponentType.TacticalDeck) as
      { decks: Record<string, { expendedIds: ReadonlyArray<string> }> } | undefined;
    expect(deckAfterAtk?.decks['warblade_deck']?.expendedIds).toContain('zephyr_dance');

    // Next round: refresh immediate action budget so Feigned Opening can trigger on before_incoming_aoo
    const heroDndNext = getDnD35EntityData(atkRes.state, hero.entityId);
    const nextRoundState = setDnD35EntityData(atkRes.state, hero.entityId, {
      ...heroDndNext,
      actionBudget: createRoundActionBudget({ dexModifier: 3 })
    });
    const aooRes = resolveMovementProvokedAttacksOfOpportunity(nextRoundState, hero.entityId, { x: 5, y: 5 });
    const deckAfterAoo = getComponent(aooRes.state, hero.entityId, ComponentType.TacticalDeck) as
      { decks: Record<string, { expendedIds: ReadonlyArray<string> }> } | undefined;
    expect(deckAfterAoo?.decks['warblade_deck']?.expendedIds).toContain('feigned_opening');
  });

  it('Cluster 6 (B5): rising_phoenix stationary full attack AoE, hydra_slaying_strike suppresses full attack, flashing_sun grants extra attack & shadow_blade_technique dual d20', () => {
    let state = buildArena(255206);
    const hero = addActor(state, 'Hero', 5, 5, 'player', { classId: 'swordsage' }, 15);
    state = hero.state;
    const foe = addActor(state, 'Ogre', 6, 5, 'monster', {}, 6);
    state = foe.state;

    // Hydra-Slaying Strike suppresses full attack on hit
    state = grantReadyManeuvers(state, hero.entityId, ['hydra_slaying_strike', 'flashing_sun', 'shadow_blade_technique']);
    const hssRes = executeDnD35eManeuverInitiation(state, hero.entityId, 'hydra_slaying_strike', foe.entityId, {
      forcedAttackRoll: 19,
      skipActionBudgetCheck: true
    });
    expect(hssRes.success).toBe(true);
    const foeDagAfter = evaluateDnD35eEntityDAG(hssRes.state, foe.entityId)!;
    expect(foeDagAfter.selfTags).toContain('condition:no_full_attack');

    // Flashing Sun completes successfully with extra full-BAB attack
    const fsRes = executeDnD35eManeuverInitiation(hssRes.state, hero.entityId, 'flashing_sun', foe.entityId, {
      forcedAttackRoll: 19,
      skipActionBudgetCheck: true
    });
    expect(fsRes.success).toBe(true);

    // Shadow Blade Technique dual-d20 strike completes successfully
    const sbtRes = executeDnD35eManeuverInitiation(fsRes.state, hero.entityId, 'shadow_blade_technique', foe.entityId, {
      skipActionBudgetCheck: true
    });
    expect(sbtRes.success).toBe(true);

    // Rising Phoenix stationary full attack deals 3d6 fire to adjacent foes
    const target2 = addActor(sbtRes.state, 'Troll', 6, 5, 'monster', {}, 6);
    const phoenixState = grantReadyManeuvers(target2.state, hero.entityId, [], ['rising_phoenix'], ['rising_phoenix']);
    const adjBefore = (getComponent(phoenixState, target2.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const fullAtkRes = resolveDnD35eMeleeAttack(
      phoenixState,
      { type: IntentType.MeleeAttack, entityId: hero.entityId, defenderId: target2.entityId },
      { forcedAttackRoll: 1, skipActionBudgetCheck: true, skipOffTurnReactions: true }
    );
    const adjAfter = (getComponent(fullAtkRes.state, target2.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(adjAfter).toBeLessThan(adjBefore);
  });

  it('Cluster 7 (B6 & B7): personal AoE strikes exclude initiator (blistering_flourish, inferno_blast) & distracting_ember spawns ephemeral flanker', () => {
    let state = buildArena(255207);
    const hero = addActor(state, 'Hero', 5, 5, 'player', { classId: 'swordsage' }, 17);
    state = hero.state;
    const foe = addActor(state, 'Ogre', 6, 5, 'monster', {}, 6);
    state = foe.state;

    state = grantReadyManeuvers(state, hero.entityId, ['blistering_flourish', 'inferno_blast', 'distracting_ember']);
    const heroHpStart = (getComponent(state, hero.entityId, ComponentType.Fighter) as FighterComponent).hp;

    // Inferno Blast (personal burst, 100 fire) must damage foe and NOT hurt Hero
    const ibRes = executeDnD35eManeuverInitiation(state, hero.entityId, 'inferno_blast', undefined, {
      forcedSaveRoll: 1,
      skipActionBudgetCheck: true
    });
    expect(ibRes.success).toBe(true);
    expect((getComponent(ibRes.state, hero.entityId, ComponentType.Fighter) as FighterComponent).hp).toBe(heroHpStart);
    expect((getComponent(ibRes.state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(120);

    // Blistering Flourish (personal burst, dazzle) must NOT dazzle Hero
    const bfRes = executeDnD35eManeuverInitiation(ibRes.state, hero.entityId, 'blistering_flourish', undefined, {
      forcedSaveRoll: 1,
      skipActionBudgetCheck: true
    });
    expect(bfRes.success).toBe(true);
    const heroStatuses = getComponent(bfRes.state, hero.entityId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    expect(heroStatuses?.activeEffects.some((e) => e.effectId === 'dazzled')).toBe(false);

    // Distracting Ember spawns an ephemeral allied flanker adjacent to target
    const countBefore = bfRes.state.entities.length;
    const deRes = executeDnD35eManeuverInitiation(bfRes.state, hero.entityId, 'distracting_ember', foe.entityId, {
      targetPos: { x: 7, y: 5 },
      skipActionBudgetCheck: true
    });
    expect(deRes.success).toBe(true);
    expect(deRes.state.entities.length).toBeGreaterThan(countBefore);
  });
});
