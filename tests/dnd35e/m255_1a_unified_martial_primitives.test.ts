/**
 * @file Authentic live-pipeline tests for Milestone 255.1a:
 * Unified Capability Execution, ToB Multiclassing & Master of Nine Proof PrC,
 * Swordsage & Warblade class features, Adaptive Style, and 4 proof maneuvers
 * (`burning_blade`, `moment_of_perfect_mind`, `wall_of_blades`, `hatchlings_flame`).
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { validateCapabilityActionCost } from '../../src/rulesets/dnd35e/capabilities/capability_action_economy.ts';
import { resolveActiveStatusCapabilitySource } from '../../src/rulesets/dnd35e/capabilities/capability_status_source.ts';
import { martialManeuverHandler } from '../../src/rulesets/dnd35e/cartridge/ability_handlers_combat.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { type CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { computeClassInitiatorLevel, syncActorTacticalDecksAndDelayedBuffer } from '../../src/rulesets/dnd35e/combat/initiator.ts';
import {
  executeDeckRecoveryAction,
  executeDnD35eManeuverInitiation
} from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { resolveMartialStanceCapacity, validateMartialStanceDistinctDiscipline } from '../../src/rulesets/dnd35e/combat/maneuver_stance_helpers.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import { DND35E_MANEUVER_KEY } from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { resolveDnD35ePendingReactionPrompt } from '../../src/rulesets/dnd35e/magic/pending_reaction_resolver.ts';
import { resolveTypedModifiers } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import { buildClassAndDomainEffectModifiers } from '../../src/rulesets/dnd35e/progression/ledger_modifiers.ts';
import { computeEffectiveClassCastingLevel } from '../../src/rulesets/dnd35e/progression/prestige_advancement.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { advanceActorStatusEffectsByTurns } from '../../src/systems/status/status_tick.ts';
import {
  ComponentType,
  type FighterComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 2551): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M255 Initiator',
    raceId: 'human',
    alignment: 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 16, dex: 14, con: 14, int: 16, wis: 16, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {
      balance: 4,
      concentration: 4,
      diplomacy: 4,
      jump: 4,
      tumble: 4
    },
    selectedFeats: ['dodge', 'blind_fight'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

function placeInAntimagicField(state: GameState, targetId: EntityId): GameState {
  const pos = getComponent(state, targetId, ComponentType.Position)!;
  const [s1, fieldEntId] = createEntity(state);
  let next = addComponent(s1, fieldEntId, {
    type: ComponentType.Position,
    x: pos.x,
    y: pos.y,
    z: pos.z ?? 0
  });
  next = addComponent(next, fieldEntId, {
    type: ComponentType.Field,
    fieldType: 'antimagic_field',
    fieldId: 'antimagic_field',
    radiusFt: 20,
    duration: 10
  });
  return next;
}

function grantManeuversReady(
  state: GameState,
  actorId: EntityId,
  deckId: string,
  ownerSourceId: string,
  recoveryRuleKey: 'full_recovery_swift_attack' | 'single_recovery_full_round' | 'random_draw_auto_refresh',
  maneuverIds: ReadonlyArray<string>,
  stanceIds: ReadonlyArray<string> = []
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  let next = setDnD35EntityData(state, actorId, {
    ...dnd,
    knownManeuvers: Array.from(new Set([...(dnd.knownManeuvers ?? []), ...maneuverIds])),
    readiedManeuvers: Array.from(new Set([...(dnd.readiedManeuvers ?? []), ...maneuverIds])),
    knownStances: Array.from(new Set([...(dnd.knownStances ?? []), ...stanceIds])),
    actionBudget: createRoundActionBudget({ dexModifier: 2 })
  });
  const refreshPolicy = recoveryRuleKey === 'random_draw_auto_refresh' ? 'random_draw_auto_refresh' : 'action_recovery';
  next = addComponent(next, actorId, {
    type: ComponentType.TacticalDeck,
    decks: {
      [deckId]: {
        deckId,
        ownerSourceId,
        refreshPolicy,
        recoveryRuleKey,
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
  return next;
}

describe('Milestone 255.1a — Unified Martial Primitives, Recovery & Proof Maneuvers', () => {
  it('loads all 4 proof maneuvers, Adaptive Style, and Master of Nine via canonical registries', () => {
    const state = buildArena();
    const sys = getDnD35SystemContent(state.campaign)!;
    expect(sys.maneuvers['burning_blade']?.classification).toBe('su');
    expect(sys.maneuvers['moment_of_perfect_mind']?.counterProfile?.counterKind).toBe('skill_replaces_save');
    expect(sys.maneuvers['wall_of_blades']?.counterProfile?.counterKind).toBe('attack_replaces_ac');
    expect(sys.maneuvers['hatchlings_flame']?.aoeShape).toBe('cone');
    expect(sys.feats['adaptive_style']).toBeDefined();
    expect(sys.classes['master_of_nine']?.initiatorProfile?.initiatorLevelMode).toBe('full_prestige');
    expect(sys.classes['master_of_nine']?.initiatorProfile?.deckMode).toBe('attaches_to_existing');
  });

  it('projects Burning Blade weapon rider via unified capability bridge and suppresses [Su] in Antimagic', () => {
    let state = buildArena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const spawned = createLiveDnD35eActor(
      state,
      makeDraft({
        classId: 'swordsage',
        selectedManeuvers: ['burning_blade'],
        selectedStances: ['step_of_the_wind']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = spawned.state;
    const heroId = spawned.entityId;
    const foe = createLiveDnD35eActor(state, makeDraft({ classId: 'fighter', characterName: 'Target' }), {
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = foe.state;
    state = grantManeuversReady(state, heroId, 'swordsage_deck', 'swordsage', 'single_recovery_full_round', [
      'burning_blade'
    ]);

    const bbSrc = resolveActiveStatusCapabilitySource('maneuver:burning_blade', sys);
    expect(bbSrc?.classification).toBe('su');
    expect(bbSrc?.weaponStrikeRiders.length).toBe(1);

    const initRes = executeDnD35eManeuverInitiation(state, heroId, 'burning_blade');
    expect(initRes.success).toBe(true);
    state = initRes.state;
    const statusComp = getComponent(state, heroId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(statusComp.activeEffects.some((e) => e.effectId === 'maneuver:burning_blade')).toBe(true);

    // Strike foe and verify Burning Blade fire rider inflicts extra damage (lethal fire damage even on unarmed strike!)
    const hpBefore = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const atkRes = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: heroId, defenderId: foe.entityId },
      { forcedAttackRoll: 18, skipActionBudgetCheck: true }
    );
    expect(atkRes.success).toBe(true);
    const dmgState = processDnD35eDamage(atkRes.state);
    const hpAfter = (getComponent(dmgState, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfter).toBeLessThan(hpBefore);

    // Antimagic field blocks [Su] Burning Blade initiation
    const amState = placeInAntimagicField(
      grantManeuversReady(state, heroId, 'swordsage_deck', 'swordsage', 'single_recovery_full_round', ['burning_blade']),
      heroId
    );
    const blocked = executeDnD35eManeuverInitiation(amState, heroId, 'burning_blade');
    expect(blocked.success).toBe(false);
    expect(blocked.reason).toContain('Antimagic');
  });

  it('triggers Moment of Perfect Mind (Concentration replacing Will save, nat 1 does not auto-fail)', () => {
    let state = buildArena();
    const spawned = createLiveDnD35eActor(
      state,
      makeDraft({
        classId: 'swordsage',
        skillRanks: { concentration: 4, balance: 2, jump: 2, tumble: 2 },
        selectedStances: ['step_of_the_wind']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = spawned.state;
    const heroId = spawned.entityId;
    state = grantManeuversReady(state, heroId, 'swordsage_deck', 'swordsage', 'single_recovery_full_round', [
      'moment_of_perfect_mind'
    ]);
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'maneuver:moment_of_perfect_mind': {
          enabled: true,
          trigger: 'on_will_save',
          mode: 'auto_trigger'
        }
      }
    });

    // Natural 1 on Concentration check still succeeds when total (1 + mod) meets DC 6!
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: heroId,
      saveType: 'will',
      saveModifier: 0,
      dc: 6,
      forcedNaturalRoll: 1,
      forcedCounterNaturalRoll: 1
    });
    expect(saveRes.success).toBe(true);
    const deck = (getComponent(saveRes.state, heroId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[
      'swordsage_deck'
    ]!;
    expect(deck.expendedIds).toContain('moment_of_perfect_mind');
  });

  it('triggers Wall of Blades AC floor when not flat-footed and rejects when flat-footed', () => {
    let state = buildArena();
    const hero = createLiveDnD35eActor(
      state,
      makeDraft({ classId: 'warblade', selectedStances: ['punishing_stance'] }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = hero.state;
    const heroId = hero.entityId;
    const foe = createLiveDnD35eActor(state, makeDraft({ classId: 'fighter', characterName: 'Orc' }), {
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = foe.state;
    state = grantManeuversReady(state, heroId, 'warblade_deck', 'warblade', 'full_recovery_swift_attack', [
      'wall_of_blades'
    ]);
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'maneuver:wall_of_blades': {
          enabled: true,
          trigger: 'before_melee_attack',
          mode: 'auto_trigger'
        }
      }
    });

    // High Wall of Blades counter roll (nat 20) raises AC floor and deflects incoming attack (nat 12)
    const atkDeflected = resolveDnD35eMeleeAttack(
      state,
      { type: IntentType.MeleeAttack, entityId: foe.entityId, defenderId: heroId },
      { forcedAttackRoll: 12, forcedCounterNaturalRoll: 20, skipActionBudgetCheck: true }
    );
    const heroHpAfter = (getComponent(atkDeflected.state, heroId, ComponentType.Fighter) as FighterComponent).hp;
    const heroHpBefore = (getComponent(state, heroId, ComponentType.Fighter) as FighterComponent).hp;
    expect(heroHpAfter).toBe(heroHpBefore);
    const wbDeck = (getComponent(atkDeflected.state, heroId, ComponentType.TacticalDeck) as TacticalDeckComponent)
      .decks['warblade_deck']!;
    expect(wbDeck.expendedIds).toContain('wall_of_blades');

    // Flat-footed actor without Uncanny Dodge cannot trigger Wall of Blades
    let ffState = setDnD35EntityData(state, heroId, {
      ...getDnD35EntityData(state, heroId),
      conditions: ['flat_footed']
    });
    const ffRes = resolveDnD35eMeleeAttack(
      ffState,
      { type: IntentType.MeleeAttack, entityId: foe.entityId, defenderId: heroId },
      { forcedAttackRoll: 15, forcedCounterNaturalRoll: 20, skipActionBudgetCheck: true }
    );
    const ffDeck = (getComponent(ffRes.state, heroId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks[
      'warblade_deck'
    ]!;
    expect(ffDeck.expendedIds).not.toContain('wall_of_blades');
  });

  it('executes Hatchling\'s Flame 30-ft cone AoE with Reflex half and Antimagic suppression', () => {
    let state = buildArena();
    const hero = createLiveDnD35eActor(
      state,
      makeDraft({ classId: 'swordsage', selectedStances: ['step_of_the_wind'] }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = hero.state;
    const heroId = hero.entityId;
    const foe = createLiveDnD35eActor(state, makeDraft({ classId: 'fighter', characterName: 'Goblin' }), {
      factionId: 'monsters',
      x: 7,
      y: 5
    });
    state = foe.state;
    state = grantManeuversReady(state, heroId, 'swordsage_deck', 'swordsage', 'single_recovery_full_round', [
      'hatchlings_flame'
    ]);

    const hpBefore = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const coneRes = executeDnD35eManeuverInitiation(state, heroId, 'hatchlings_flame', undefined, {
      targetPos: { x: 8, y: 5 },
      forcedSaveRoll: 1
    });
    expect(coneRes.success).toBe(true);
    const hpAfter = (getComponent(coneRes.state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfter).toBeLessThan(hpBefore);

    // Antimagic field blocks [Su] Hatchling's Flame
    const amState = placeInAntimagicField(
      grantManeuversReady(state, heroId, 'swordsage_deck', 'swordsage', 'single_recovery_full_round', [
        'hatchlings_flame'
      ]),
      heroId
    );
    const blocked = executeDnD35eManeuverInitiation(amState, heroId, 'hatchlings_flame', undefined, {
      targetPos: { x: 8, y: 5 }
    });
    expect(blocked.success).toBe(false);
    expect(blocked.reason).toContain('Antimagic');
  });

  it('supports Swordsage Dual Boost latch, Warblade recovery, Swordsage recovery, and Adaptive Style', () => {
    let state = buildArena();
    const ss = createLiveDnD35eActor(
      state,
      makeDraft({
        classId: 'swordsage',
        selectedFeats: ['adaptive_style', 'dodge'],
        selectedStances: ['step_of_the_wind']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = ss.state;
    const ssId = ss.entityId;
    state = grantManeuversReady(state, ssId, 'swordsage_deck', 'swordsage', 'single_recovery_full_round', [
      'burning_blade',
      'hatchlings_flame'
    ]);

    // Spend swift action and activate Dual Boost status latch -> second swift Boost is allowed
    const ssDnd = getDnD35EntityData(state, ssId);
    state = setDnD35EntityData(state, ssId, {
      ...ssDnd,
      actionBudget: { ...createRoundActionBudget({ dexModifier: 2 }), swiftRemaining: 0 }
    });
    state = applyStatusEffect(state, ssId, DND35E_MANEUVER_KEY.StatusDualBoostActive, 1, ssId, undefined, {
      displayName: 'Dual Boost',
      grantedTags: [DND35E_MANEUVER_KEY.RuleDualBoostExtraSwiftBoost]
    });
    const sys = getDnD35SystemContent(state.campaign)!;
    const dualCheck = validateCapabilityActionCost(state, ssId, 'swift', {
      effectTags: ['maneuver:boost'],
      sysContent: sys
    });
    expect(dualCheck.allowed).toBe(true);
    if (dualCheck.allowed) expect(dualCheck.consumedDualBoostLatch).toBe(true);

    const boostRes = executeDnD35eManeuverInitiation(state, ssId, 'burning_blade');
    expect(boostRes.success).toBe(true);
    state = boostRes.state;
    const postStatuses = getComponent(state, ssId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(postStatuses.activeEffects.some((e) => e.effectId === DND35E_MANEUVER_KEY.StatusDualBoostActive)).toBe(false);

    // Adaptive Style full-round refresh recovers all expended cards
    state = setDnD35EntityData(state, ssId, {
      ...getDnD35EntityData(state, ssId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const adapRes = executeDeckRecoveryAction(state, ssId, 'swordsage_deck', undefined, { useAdaptiveStyle: true });
    expect(adapRes.success).toBe(true);
    expect(adapRes.recoveredCount).toBe(1);

    // Warblade swift + standard flourish recovery
    const wb = createLiveDnD35eActor(
      buildArena(2552),
      makeDraft({ classId: 'warblade', selectedStances: ['punishing_stance'] }),
      { isPlayer: true, x: 5, y: 5 }
    );
    let wbState = grantManeuversReady(wb.state, wb.entityId, 'warblade_deck', 'warblade', 'full_recovery_swift_attack', [
      'burning_blade'
    ]);
    wbState = executeDnD35eManeuverInitiation(wbState, wb.entityId, 'burning_blade').state;
    wbState = setDnD35EntityData(wbState, wb.entityId, {
      ...getDnD35EntityData(wbState, wb.entityId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const wbRec = executeDeckRecoveryAction(wbState, wb.entityId, 'warblade_deck');
    expect(wbRec.success).toBe(true);
    expect(wbRec.recoveredCount).toBe(1);
  });

  it('stacks Master of Nine full_prestige IL, enforces Dual Stance distinct discipline & expiration trim, and applies Mastery of Nine bonuses', () => {
    let state = buildArena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const spawned = createLiveDnD35eActor(
      state,
      makeDraft({
        classId: 'swordsage',
        selectedFeats: ['adaptive_style', 'blind_fight'],
        selectedStances: ['step_of_the_wind']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = spawned.state;
    const heroId = spawned.entityId;
    // Verify Swordsage 1 + Master of Nine 5 IL stacking math & attaching deck
    let dnd = getDnD35EntityData(state, heroId);
    const mo9Tracks = [
      { trackId: 'swordsage', levels: 4, hitDieSides: 8, babProgression: 'medium' as const, saves: { fort: 'poor' as const, ref: 'good' as const, will: 'good' as const } },
      { trackId: 'master_of_nine', levels: 5, hitDieSides: 8, babProgression: 'medium' as const, saves: { fort: 'poor' as const, ref: 'good' as const, will: 'good' as const } }
    ];
    expect(computeClassInitiatorLevel(mo9Tracks, 'swordsage', sys)).toBe(9);
    expect(computeClassInitiatorLevel(mo9Tracks, 'master_of_nine', sys)).toBe(9);

    dnd = {
      ...dnd,
      tracks: mo9Tracks,
      knownStances: ['step_of_the_wind', 'flame_s_blessing', 'punishing_stance'],
      knownManeuvers: ['burning_blade', 'moment_of_perfect_mind', 'wall_of_blades'],
      readiedManeuvers: ['burning_blade', 'moment_of_perfect_mind', 'wall_of_blades'],
      statModifiers: [
        ...(dnd.statModifiers ?? []),
        ...buildClassAndDomainEffectModifiers(
          mo9Tracks,
          dnd.selectedAcfs ?? [],
          dnd.domains ?? [],
          sys.classes,
          sys.domains,
          dnd.suppressedBundleIds ?? [],
          undefined,
          undefined,
          undefined,
          undefined,
          dnd.classFeatureChoiceValues
        )
      ]
    };
    state = setDnD35EntityData(state, heroId, dnd);
    state = syncActorTacticalDecksAndDelayedBuffer(state, heroId, dnd, sys);

    // Confirm Mastery of Nine +2 attack & distinct-discipline damage + Perfect Form +1 DC resolve cleanly
    const mo9Eval = evaluateDnD35eEntityDAG(state, heroId)!;
    const strikeTags = ['maneuver:strike', 'discipline:desert_wind'];
    expect(
      resolveTypedModifiers(
        mo9Eval.statModifiers.filter((m) => m.targetStat === 'maneuver_strike_attack'),
        { selfTags: mo9Eval.selfTags, effectTags: strikeTags }
      )
    ).toBe(2);
    expect(
      resolveTypedModifiers(
        mo9Eval.statModifiers.filter((m) => m.targetStat === 'maneuver_save_dc'),
        { selfTags: mo9Eval.selfTags, effectTags: strikeTags }
      )
    ).toBe(1);

    // Dual Stance distinct discipline guard (child_of_shadow + island_of_blades are both Shadow Hand) & expiration trim back to 1 stance
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: { [DND35E_MANEUVER_KEY.StanceGroupMartial]: ['child_of_shadow'] }
    });
    state = applyStatusEffect(state, heroId, DND35E_MANEUVER_KEY.StatusDualStanceActive, 1, heroId, undefined, {
      displayName: 'Dual Stance',
      sourcePath: `status:${DND35E_MANEUVER_KEY.StatusDualStanceActive}`,
      grantedTags: [DND35E_MANEUVER_KEY.RuleDualStanceRequireDistinctDisciplines],
      grantedModifiers: [
        {
          id: 'dual_stance_extra_slot',
          targetStat: DND35E_MANEUVER_KEY.MaxConcurrentMartialStancesStat,
          value: 1,
          bonusType: 'untyped'
        }
      ]
    });
    const activeEval = evaluateDnD35eEntityDAG(state, heroId)!;
    const cap = resolveMartialStanceCapacity(
      activeEval.statModifiers,
      [
        ...activeEval.ruleOverrides,
        {
          id: 'mo9_dual_stance_distinct',
          ruleKey: DND35E_MANEUVER_KEY.RuleDualStanceRequireDistinctDisciplines,
          value: true,
          priority: 10
        }
      ],
      activeEval.selfTags
    );
    expect(cap.totalMaxStances).toBe(2);
    expect(cap.permanentMaxStances).toBe(1);
    expect(cap.requireDistinctDisciplines).toBe(true);

    const doc = getComponent(state, heroId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(validateMartialStanceDistinctDiscipline(doc, sys.maneuvers['island_of_blades']!, cap, sys).allowed).toBe(false);
    expect(validateMartialStanceDistinctDiscipline(doc, sys.maneuvers['punishing_stance']!, cap, sys).allowed).toBe(true);

    // Assume second stance (Iron Heart) while Dual Stance is active
    state = addComponent(state, heroId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {
        [DND35E_MANEUVER_KEY.StanceGroupMartial]: ['child_of_shadow', 'punishing_stance']
      }
    });
    // Advance 1 turn so dual_stance_active expires -> trims back to 1 stance
    const tickedState = advanceActorStatusEffectsByTurns(state, heroId, 1);
    const trimmedDoc = getComponent(tickedState, heroId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(trimmedDoc.activeStanceGroups?.[DND35E_MANEUVER_KEY.StanceGroupMartial]?.length).toBe(1);
  });

  it('enforces Rule #22 deferred strike & Warblade recovery atomicity, Warblade Swift+Standard cost, hotbar counter arming, save skill hook, and prestige casting guard', () => {
    let state = buildArena(2559);
    const sys = getDnD35SystemContent(state.campaign)!;

    // 1. Hotbar Counter click arms & toggles reactionPolicies['maneuver:<id>'] without entering targeting mode
    const defender = createLiveDnD35eActor(
      state,
      makeDraft({
        classId: 'warblade',
        selectedFeats: ['skill_focus:concentration', 'blind_fight'],
        selectedStances: ['punishing_stance'],
        customEquipmentItems: ['longsword']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = defender.state;
    const defId = defender.entityId;
    state = grantManeuversReady(state, defId, 'warblade_deck', 'warblade', 'full_recovery_swift_attack', [
      'moment_of_perfect_mind',
      'wall_of_blades'
    ]);

    const armRes = martialManeuverHandler.execute(state, defId, 'moment_of_perfect_mind');
    expect(armRes.success).toBe(true);
    expect(armRes.state.targetingMode?.active).not.toBe(true);
    state = armRes.state;
    const armedDoc = getComponent(state, defId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(armedDoc.reactionPolicies?.['maneuver:moment_of_perfect_mind']?.enabled).toBe(true);

    // 2. Live save counter (`moment_of_perfect_mind`) includes feat skill bonus (+3 from Skill Focus: Concentration)
    // Concentration ranks 4 + CON +2 + Skill Focus +3 = +9; forced natural roll 10 => total 19!
    state = setDnD35EntityData(state, defId, {
      ...getDnD35EntityData(state, defId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const saveRes = resolveActorSavingThrow({
      state,
      entityId: defId,
      saveType: 'will',
      saveModifier: 0,
      dc: 18,
      forcedNaturalRoll: 1,
      forcedCounterNaturalRoll: 10
    });
    expect(saveRes.success).toBe(true);
    expect(saveRes.total).toBe(19);
    state = saveRes.state;

    // Toggle off arms cleanly
    const disarmRes = martialManeuverHandler.execute(state, defId, 'moment_of_perfect_mind');
    expect(disarmRes.success).toBe(true);
    const disarmedDoc = getComponent(disarmRes.state, defId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(disarmedDoc.reactionPolicies?.['maneuver:moment_of_perfect_mind']?.enabled).toBe(false);

    // 3. Deferred melee Strike vs defender with auto_pause_prompt `wall_of_blades` MUST NOT expend card/action early
    const attacker = createLiveDnD35eActor(
      state,
      makeDraft({
        classId: 'warblade',
        selectedStances: ['punishing_stance'],
        customEquipmentItems: ['longsword']
      }),
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = attacker.state;
    const atkId = attacker.entityId;
    state = grantManeuversReady(state, atkId, 'warblade_deck', 'warblade', 'full_recovery_swift_attack', [
      'mountain_hammer',
      'burning_blade'
    ]);
    state = addComponent(state, defId, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: { [DND35E_MANEUVER_KEY.StanceGroupMartial]: ['punishing_stance'] },
      reactionPolicies: {
        'maneuver:wall_of_blades': { enabled: true, trigger: 'before_melee_attack', mode: 'auto_pause_prompt' }
      }
    });
    state = setDnD35EntityData(state, defId, {
      ...getDnD35EntityData(state, defId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    state = setDnD35EntityData(state, atkId, {
      ...getDnD35EntityData(state, atkId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });

    const deferredStrike = executeDnD35eManeuverInitiation(state, atkId, 'mountain_hammer', defId, {
      forcedAttackRoll: 15
    });
    expect(deferredStrike.success).toBe(true);
    expect(deferredStrike.deferred).toBe(true);
    expect(deferredStrike.state.pendingReactionPrompt).toBeDefined();
    // Zero early commits! Card still granted, standard action still remaining
    const preDeck = getComponent(deferredStrike.state, atkId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(preDeck.decks['warblade_deck']?.grantedIds).toContain('mountain_hammer');
    expect(getDnD35EntityData(deferredStrike.state, atkId).actionBudget?.standardRemaining).toBe(1);

    // Decline reaction -> replays full strike maneuver, expends card & standard action, damages defender
    const defHpBefore = (getComponent(deferredStrike.state, defId, ComponentType.Fighter) as FighterComponent).hp;
    const declinedState = resolveDnD35ePendingReactionPrompt(deferredStrike.state, 'decline');
    const postDeck = getComponent(declinedState, atkId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(postDeck.decks['warblade_deck']?.expendedIds).toContain('mountain_hammer');
    expect(getDnD35EntityData(declinedState, atkId).actionBudget?.standardRemaining).toBe(0);
    expect((getComponent(declinedState, defId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(defHpBefore);

    // 4. Warblade recovery with target validates BOTH Swift + Standard, and defers WITHOUT committing early
    const blockedNoStd = executeDeckRecoveryAction(declinedState, atkId, 'warblade_deck', undefined, {
      targetEntityId: defId
    });
    expect(blockedNoStd.success).toBe(false);

    // Refresh attacker's round budget & defender's round budget, trigger deferred Warblade recovery attack
    let recState = setDnD35EntityData(declinedState, atkId, {
      ...getDnD35EntityData(declinedState, atkId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    recState = setDnD35EntityData(recState, defId, {
      ...getDnD35EntityData(recState, defId),
      actionBudget: createRoundActionBudget({ dexModifier: 2 })
    });
    const deferredRec = executeDeckRecoveryAction(recState, atkId, 'warblade_deck', undefined, {
      targetEntityId: defId,
      forcedAttackRoll: 15
    });
    expect(deferredRec.success).toBe(true);
    expect(deferredRec.deferred).toBe(true);
    expect(deferredRec.recoveredCount).toBe(0);
    // Zero early commits! mountain_hammer still expended, swift & standard still unspent
    const recPreDeck = getComponent(deferredRec.state, atkId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(recPreDeck.decks['warblade_deck']?.expendedIds).toContain('mountain_hammer');
    expect(getDnD35EntityData(deferredRec.state, atkId).actionBudget?.swiftRemaining).toBe(1);
    expect(getDnD35EntityData(deferredRec.state, atkId).actionBudget?.standardRemaining).toBe(1);

    // Resolving prompt via Wall of Blades counter commits recovery + BOTH swift & standard
    const optId = deferredRec.state.pendingReactionPrompt!.options[0]!.optionId;
    const resolvedRecState = resolveDnD35ePendingReactionPrompt(deferredRec.state, optId);
    const recPostDeck = getComponent(resolvedRecState, atkId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    expect(recPostDeck.decks['warblade_deck']?.expendedIds).toHaveLength(0);
    expect(getDnD35EntityData(resolvedRecState, atkId).actionBudget?.swiftRemaining).toBe(0);
    expect(getDnD35EntityData(resolvedRecState, atkId).actionBudget?.standardRemaining).toBe(0);

    // 5. Hybrid-class casting guard: advancing martial_initiator must NEVER inflate spellcasting caster level
    const clericDef = sys.classes['cleric']!;
    const casterLvl = computeEffectiveClassCastingLevel(
      [
        {
          trackId: 'cleric',
          levels: 5,
          hitDieSides: 8,
          babCurve: 'medium',
          fortCurve: 'good',
          refCurve: 'poor',
          willCurve: 'good'
        },
        {
          trackId: 'master_of_nine',
          levels: 2,
          hitDieSides: 8,
          babCurve: 'medium',
          fortCurve: 'poor',
          refCurve: 'good',
          willCurve: 'good'
        }
      ],
      clericDef,
      sys.classes,
      [
        {
          characterLevel: 6,
          classId: 'master_of_nine',
          classLevel: 1,
          hpRolled: 5,
          addedSkillRanks: {},
          selectedFeats: [],
          selectedAcfs: [],
          learnedSpells: [],
          advancedPrestigeTargets: { martial_initiator: 'cleric' }
        }
      ]
    );
    expect(casterLvl).toBe(5);
  });
});
