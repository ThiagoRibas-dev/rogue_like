/**
 * @file Authentic live-pipeline integration tests for Milestone 243 — Feats Parity (Part 1: A–L).
 * Covers conditional save projection, natural armor stacking, class skill grants, Blade Meditation
 * & conditional Ironheart Aura, unlimited AoOs, maneuver overrides, Awesome Blow,
 * Shield Bash AC suppression, PHB unarmed nonlethal default, SLAs, Bonus Essentia,
 * Good Karma 3-mode ally attack intercept, Devastating Critical instant death,
 * Dire Charge, Hover, Flyby Attack, and all 6 PHB item creation feat profiles.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { getEffectiveClassSkillIds } from '../../src/rulesets/dnd35e/builder/builder_core.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/builder/builder_types.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import {
  canMakeAttackOfOpportunity,
  consumeAttackOfOpportunity,
  createRoundActionBudget
} from '../../src/rulesets/dnd35e/action_economy.ts';
import {
  collectActorChargeProfiles,
  resolveActorChargeBonusProfile
} from '../../src/rulesets/dnd35e/combat/charge_resolver.ts';
import { evaluateDeclarativeWeaponStrikeRiders } from '../../src/rulesets/dnd35e/combat/declarative_strike_riders.ts';
import { evaluateAllyAttackInterceptReactions } from '../../src/rulesets/dnd35e/combat/immediate_reactions.ts';
import {
  resolveAwesomeBlowManeuver,
  resolveCombatManeuver,
  resolveManeuverRuleOverrides
} from '../../src/rulesets/dnd35e/combat/maneuvers_conditions.ts';
import { resolveActorSavingThrow } from '../../src/rulesets/dnd35e/combat/saving_throw_resolver.ts';
import {
  DND35E_COMBAT_EFFECT_TAG,
  DND35E_MANEUVER_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { computeActorMeldshapingSummary } from '../../src/rulesets/dnd35e/magic/incarnum.ts';
import { resolveDnD35ePendingReactionPrompt } from '../../src/rulesets/dnd35e/magic/pending_reaction_resolver.ts';
import { collectActorSpellLikeAbilities } from '../../src/rulesets/dnd35e/magic/sla_scaling.ts';
import {
  canDnD35eActorHoverInPlace,
  executeDnD35eFlybyAttackFlow
} from '../../src/rulesets/dnd35e/spatial/dnd35e_spatial_3d.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type ResourcePoolComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildM243Arena(): GameState {
  initRNG(243001);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 30, height: 30, playerX: 5, playerY: 5 }).state;
}

function makeDraft(overrides: Partial<CharacterCreationDraft> & { readonly classId: string }): CharacterCreationDraft {
  return {
    characterName: 'M243 Actor',
    raceId: 'human',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 40,
    baseAbilityScores: { str: 12, dex: 12, con: 12, int: 12, wis: 10, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: [],
    knownSpells: [],
    equipmentPackageId: 'minimal',
    ...overrides
  };
}

function spawnActor(
  state: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean | undefined;
    readonly factionId?: string | undefined;
    readonly x: number;
    readonly y: number;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  return createLiveDnD35eActor(state, draft, opts);
}

describe('Milestone 243 — Feats Parity (Part 1: A–L)', () => {
  it('projects conditional saves (arcane_defense, blood_calls_to_blood, favored_magic_foe, lliiras_blessing) and infernal_sorcerer PHB2 RAW', () => {
    let state = buildM243Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const spawned = spawnActor(
      state,
      makeDraft({
        characterName: 'Infernal Test',
        classId: 'sorcerer',
        alignment: 'NG',
        baseAbilityScores: { str: 10, dex: 12, con: 12, int: 10, wis: 10, cha: 14 },
        selectedFeats: [
          'arcane_defense:evocation',
          'blood_calls_to_blood',
          'favored_magic_foe',
          'infernal_sorcerer_heritage',
          'infernal_sorcerer_resistance',
          'lliiras_blessing'
        ]
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = spawned.state;
    const pc = spawned.entityId;

    // PHB2 p. 80 RAW: 1x per heritage:infernal_sorcerer feat (2 feats -> Acid 2, Cold 2)
    const dag = evaluateDnD35eEntityDAG(state, pc)!;
    expect(dag.dagResult.energyResistances?.['acid']).toBe(2);
    expect(dag.dagResult.energyResistances?.['cold']).toBe(2);

    // Lliira's Blessing tight tags: triggers on paralysis, NOT on generic mind_affecting
    const baseSave = resolveActorSavingThrow({
      state,
      entityId: pc,
      saveType: 'will',
      dc: 25,
      saveModifier: dag.dagResult.saves.will,
      forcedNaturalRoll: 10,
      skipReactionPrompts: true
    });
    const paraSave = resolveActorSavingThrow({
      state,
      entityId: pc,
      saveType: 'will',
      dc: 25,
      saveModifier: dag.dagResult.saves.will,
      effectTags: ['effect:paralysis'],
      forcedNaturalRoll: 10,
      skipReactionPrompts: true
    });
    const mindSave = resolveActorSavingThrow({
      state,
      entityId: pc,
      saveType: 'will',
      dc: 25,
      saveModifier: dag.dagResult.saves.will,
      effectTags: ['descriptor:mind_affecting'],
      forcedNaturalRoll: 10,
      skipReactionPrompts: true
    });
    expect(paraSave.total - baseSave.total).toBe(2);
    expect(mindSave.total).toBe(baseSave.total);

    // Arcane Defense (evocation) + Favored Magic Foe on spell: +3 + +2 = +5
    const evoSpellSave = resolveActorSavingThrow({
      state,
      entityId: pc,
      saveType: 'ref',
      dc: 30,
      saveModifier: dag.dagResult.saves.ref,
      effectTags: ['classification:spell', 'school:evocation'],
      forcedNaturalRoll: 10,
      skipReactionPrompts: true
    });
    const baseRef = resolveActorSavingThrow({
      state,
      entityId: pc,
      saveType: 'ref',
      dc: 30,
      saveModifier: dag.dagResult.saves.ref,
      forcedNaturalRoll: 10,
      skipReactionPrompts: true
    });
    expect(evoSpellSave.total - baseRef.total).toBe(5);

    // Blood Calls to Blood requires BOTH type:outsider AND subtype:evil
    expect(sys.feats['blood_calls_to_blood']?.modifiers?.[0]?.condition?.targetTagsAll).toEqual([
      'type:outsider',
      'subtype:evil'
    ]);
    // 6 PHB item creation feats all have canonical itemCreationProfile
    for (const [featId, expectedKind] of [
      ['craft_magic_arms_and_armor', 'magic_arms_and_armor'],
      ['craft_rod', 'rod'],
      ['craft_staff', 'staff'],
      ['craft_wand', 'wand'],
      ['craft_wondrous_item', 'wondrous_item'],
      ['forge_ring', 'ring']
    ] as const) {
      expect(sys.feats[featId]?.itemCreationProfile?.kind).toBe(expectedKind);
    }
  });

  it('stacks natural armor feats (armor_skin, draconic_skin, deformity_skin) with Amulet of Natural Armor and wires guerrilla_scout class skills', () => {
    let state = buildM243Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const spawned = spawnActor(
      state,
      makeDraft({
        characterName: 'Scaled Fighter',
        classId: 'fighter',
        alignment: 'CE',
        baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
        equipmentMode: 'custom',
        customEquipmentItems: [],
        selectedFeats: [
          'armor_skin',
          'armor_skin',
          'draconic_skin',
          'deformity_skin',
          'deformity_skin',
          'guerrilla_scout'
        ]
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = spawned.state;
    const pc = spawned.entityId;
    const preAmuletAc = evaluateDnD35eEntityDAG(state, pc)!.dagResult.acBreakdown.fullAC;
    expect(preAmuletAc).toBe(15); // 10 base + 5 untyped natural armor feats

    const equipped = grantAndEquipItemToActor(state, pc, 'amulet_of_natural_armor_plus1');
    expect(equipped.equipped).toBe(true);
    state = equipped.state;
    const postAmuletAc = evaluateDnD35eEntityDAG(state, pc)!.dagResult.acBreakdown.fullAC;
    expect(postAmuletAc).toBe(16);

    const fighterSkills = getEffectiveClassSkillIds(sys.classes['fighter']!, [], sys, [
      'guerrilla_scout',
      'guerrilla_warrior'
    ]);
    expect(fighterSkills.includes('listen')).toBe(true);
    expect(fighterSkills.includes('spot')).toBe(true);
    expect(fighterSkills.includes('hide')).toBe(true);
    expect(fighterSkills.includes('move_silently')).toBe(true);
  });

  it('gates Ironheart Aura strictly on an active Iron Heart stance and resolves Blade Meditation bonuses', () => {
    let state = buildM243Arena();
    const sLeader = spawnActor(
      state,
      makeDraft({
        characterName: 'Warblade',
        classId: 'warblade',
        alignment: 'LG',
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 10, cha: 10 },
        selectedFeats: ['ironheart_aura']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = sLeader.state;
    const leader = sLeader.entityId;
    const leaderBaseBalance = evaluateDnD35eEntityDAG(state, leader)!.resolvedSkills['balance']?.totalModifier ?? 0;

    // Add Blade Meditation (Iron Heart) and verify +2 Balance delta
    const leaderData = getDnD35EntityData(state, leader);
    state = setDnD35EntityData(state, leader, {
      ...leaderData,
      feats: [...leaderData.feats, 'blade_meditation:iron_heart']
    });
    const leaderMedBalance = evaluateDnD35eEntityDAG(state, leader)!.resolvedSkills['balance']?.totalModifier ?? 0;
    expect(leaderMedBalance - leaderBaseBalance).toBe(2);

    const sAlly = spawnActor(
      state,
      makeDraft({
        characterName: 'Ally',
        classId: 'fighter',
        alignment: 'LG',
        baseAbilityScores: { str: 12, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
        selectedFeats: []
      }),
      { factionId: 'player', x: 6, y: 5 }
    );
    state = sAlly.state;
    const ally = sAlly.entityId;

    const allySaveNoStance = evaluateDnD35eEntityDAG(state, ally)!.dagResult.saves.fort;
    state = addComponent(state, leader, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: { [DND35E_MANEUVER_KEY.StanceGroupMartial]: ['punishing_stance'] },
      reactionPolicies: {}
    } as TacticalDoctrineComponent);
    const allySaveWithStance = evaluateDnD35eEntityDAG(state, ally)!.dagResult.saves.fort;
    expect(allySaveWithStance - allySaveNoStance).toBe(2);
  });

  it('supports unlimited AoO, maneuver rule overrides, Awesome Blow, Shield Bash suppression, and PHB unarmed nonlethal default', () => {
    const budget = createRoundActionBudget({ dexModifier: 0, unlimitedAoO: true });
    let running = budget;
    for (let i = 0; i < 6; i++) {
      expect(canMakeAttackOfOpportunity(running)).toBe(true);
      running = consumeAttackOfOpportunity(running);
    }
    expect(canMakeAttackOfOpportunity(running)).toBe(true);

    const disarm = resolveManeuverRuleOverrides('disarm', [
      { id: 'd1', ruleKey: 'disarm_no_aoo', value: true, priority: 10 },
      { id: 'd2', ruleKey: 'disarm_no_counter', value: true, priority: 10 }
    ]);
    expect(disarm.provokesAoO).toBe(false);
    expect(disarm.canBeCountered).toBe(false);

    const blow = resolveAwesomeBlowManeuver({
      attackerSize: 'large',
      defenderSize: 'medium',
      attackHits: true,
      damageDealt: 20,
      forcedReflexRoll: 5,
      defenderReflexBonus: 2,
      ruleOverrides: [{ id: 'ab', ruleKey: 'awesome_blow_maneuver', value: true, priority: 10 }]
    });
    expect(blow.allowed).toBe(true);
    expect(blow.knockedBackFt).toBe(10);
    expect(blow.knockedProne).toBe(true);

    // Shield Bash AC suppression status suppresses shield AC unless RetainShieldAcOnBash is active
    let state = buildM243Arena();
    const sBasher = spawnActor(
      state,
      makeDraft({
        characterName: 'Basher',
        classId: 'fighter',
        alignment: 'LN',
        baseAbilityScores: { str: 14, dex: 10, con: 14, int: 10, wis: 10, cha: 10 },
        selectedFeats: []
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = sBasher.state;
    const basher = sBasher.entityId;
    const equippedShield = grantAndEquipItemToActor(state, basher, 'heavy_steel_shield');
    expect(equippedShield.equipped).toBe(true);
    state = equippedShield.state;
    const acNormal = evaluateDnD35eEntityDAG(state, basher)!.dagResult.acBreakdown.fullAC;
    state = applyStatusEffect(state, basher, DND35E_COMBAT_EFFECT_TAG.ShieldBashAcSuppressed, 1, basher);
    const acSuppressed = evaluateDnD35eEntityDAG(state, basher)!.dagResult.acBreakdown.fullAC;
    expect(acNormal - acSuppressed).toBe(2);

    // PHB p. 139 nonlethal routing in processDnD35eDamage
    const hpBefore = (getComponent(state, basher, ComponentType.Fighter) as FighterComponent).hp;
    state = addComponent(state, basher, {
      type: ComponentType.Damage,
      instances: [{ amount: 4, tags: ['melee', 'bludgeoning', 'damage_mode:nonlethal'] }]
    });
    const postDmg = processDnD35eDamage(state);
    const fAfter = getComponent(postDmg, basher, ComponentType.Fighter) as FighterComponent;
    const dAfter = getDnD35EntityData(postDmg, basher);
    expect(dAfter.nonlethalDamage).toBe(4);
    expect(fAfter.hp).toBe(hpBefore);
  });

  it('collects communicator SLAs, Bonus Essentia meldshaper bonus, Devastating Critical, Dire Charge, Hover, and Flyby Attack', () => {
    let state = buildM243Arena();
    const sys = getDnD35SystemContent(state.campaign)!;
    const sHero = spawnActor(
      state,
      makeDraft({
        characterName: 'Hero',
        classId: 'fighter',
        alignment: 'LG',
        baseAbilityScores: { str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 12 },
        selectedFeats: ['communicator', 'bonus_essentia', 'dire_charge', 'hover', 'flyby_attack']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = sHero.state;
    const hero = sHero.entityId;
    state = levelUpActorTo(state, hero, 'fighter', 6);

    const heroData = getDnD35EntityData(state, hero);
    const slas = collectActorSpellLikeAbilities(heroData, sys);
    expect(slas.some((e) => e.spellId === 'arcane_mark')).toBe(true);
    expect(slas.some((e) => e.spellId === 'comprehend_languages')).toBe(true);

    const fighterEss = computeActorMeldshapingSummary(heroData, sys);
    expect(fighterEss.totalEssentia).toBe(1);

    const sIncar = spawnActor(
      state,
      makeDraft({
        characterName: 'Incarnate',
        classId: 'incarnate',
        alignment: 'NG',
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
        selectedFeats: ['bonus_essentia']
      }),
      { x: 7, y: 5 }
    );
    state = sIncar.state;
    const incar = sIncar.entityId;
    state = levelUpActorTo(state, incar, 'incarnate', 6);
    const incarData = getDnD35EntityData(state, incar);
    const incarEss = computeActorMeldshapingSummary(incarData, sys);
    const incarWithout = computeActorMeldshapingSummary({ ...incarData, feats: [] }, sys);
    expect(incarEss.totalEssentia - incarWithout.totalEssentia).toBe(2);

    // Dire Charge grants full attack on round 1
    const profiles = collectActorChargeProfiles(heroData, sys);
    expect(
      resolveActorChargeBonusProfile({ availableProfiles: profiles, isFirstRoundOfCombat: true }).grantsFullAttack
    ).toBe(true);
    expect(
      resolveActorChargeBonusProfile({ availableProfiles: profiles, isFirstRoundOfCombat: false }).grantsFullAttack
    ).toBe(false);

    // Hover & Flyby Attack check active fly speed + rule overrides
    state = setDnD35EntityData(state, hero, {
      ...heroData,
      movementModes: { land: 30, fly: 60 }
    });
    expect(canDnD35eActorHoverInPlace(state, hero)).toBe(true);
    expect(
      executeDnD35eFlybyAttackFlow({ state, entityId: hero, preActionDistanceFt: 20, postActionDistanceFt: 30 }).allowed
    ).toBe(true);
    expect(
      executeDnD35eFlybyAttackFlow({ state, entityId: hero, preActionDistanceFt: 40, postActionDistanceFt: 30 }).allowed
    ).toBe(false);

    // Devastating Critical instant death honors undead immunity
    const devRiders = sys.feats['devastating_critical']!.effectBundle!.weaponStrikeRiders!;
    const hitMortal = evaluateDeclarativeWeaponStrikeRiders({
      riders: devRiders,
      isCriticalConfirmed: true,
      attackerHd: 21,
      attackerAbilityMods: { str: 8, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
      defenderSaveMods: { fort: 0, ref: 0, will: 0 },
      defenderTags: ['type:humanoid'],
      weaponTags: ['weapon:{target}'],
      priorHitsOnTarget: 0,
      currentRound: 1,
      forcedSaveRoll: 2
    });
    const hitUndead = evaluateDeclarativeWeaponStrikeRiders({
      riders: devRiders,
      isCriticalConfirmed: true,
      attackerHd: 21,
      attackerAbilityMods: { str: 8, dex: 0, con: 0, int: 0, wis: 0, cha: 0 },
      defenderSaveMods: { fort: 0, ref: 0, will: 0 },
      defenderTags: ['type:undead'],
      weaponTags: ['weapon:{target}'],
      priorHitsOnTarget: 0,
      currentRound: 1,
      forcedSaveRoll: 2
    });
    expect(hitMortal.instantDeathTriggers.length).toBe(1);
    expect(hitUndead.instantDeathTriggers.length).toBe(0);
  });

  it('triggers Good Karma in default ON auto_trigger, auto_pause_prompt modal, and Off modes', () => {
    let state = buildM243Arena();
    const sAttacker = spawnActor(
      state,
      makeDraft({
        characterName: 'Orc',
        classId: 'fighter',
        alignment: 'CE',
        baseAbilityScores: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 8 },
        selectedFeats: []
      }),
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = sAttacker.state;
    const attacker = sAttacker.entityId;

    const sAlly = spawnActor(
      state,
      makeDraft({
        characterName: 'Target Ally',
        classId: 'fighter',
        alignment: 'LG',
        baseAbilityScores: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
        selectedFeats: []
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = sAlly.state;
    const ally = sAlly.entityId;

    const sSavior = spawnActor(
      state,
      makeDraft({
        characterName: 'Karma Guardian',
        classId: 'fighter',
        alignment: 'LG',
        baseAbilityScores: { str: 12, dex: 10, con: 14, int: 10, wis: 10, cha: 12 },
        selectedFeats: ['good_karma']
      }),
      { factionId: 'player', x: 5, y: 6 }
    );
    state = sSavior.state;
    const savior = sSavior.entityId;
    state = addComponent(state, savior, {
      type: ComponentType.ResourcePool,
      pools: {
        good_karma_reroll: { current: 1, max: 1, refreshCycle: 'rest_8h' }
      }
    } as ResourcePoolComponent);

    // 1. Default ON (auto_trigger): no explicit reactionPolicies needed!
    const autoRes = evaluateAllyAttackInterceptReactions(state, attacker, ally, {
      skipActionBudgetCheck: true
    });
    expect(autoRes.intercepted).toBe(true);
    expect(autoRes.redirectedToId).toBe(savior);
    expect(autoRes.incomingDamageMultiplier).toBe(1.5);

    // 2. Prompt mode: raises pendingReactionPrompt and resolves cleanly (companion controlled by player)
    const promptState = addComponent(
      addComponent(state, savior, {
        type: ComponentType.ControllerLink,
        controllerEntityId: ally
      }),
      savior,
      {
        type: ComponentType.TacticalDoctrine,
        activeStanceGroups: {},
        reactionPolicies: {
          good_karma_reroll: {
            enabled: true,
            trigger: 'before_any_attack',
            mode: 'auto_pause_prompt'
          }
        }
      } as TacticalDoctrineComponent
    );
    const promptRes = evaluateAllyAttackInterceptReactions(promptState, attacker, ally, {
      skipActionBudgetCheck: true
    });
    expect(promptRes.promptedForReaction).toBe(true);
    expect(promptRes.state.pendingReactionPrompt?.options.length).toBe(1);
    const deferred = promptRes.state.pendingReactionPrompt?.deferredContext;
    expect(deferred?.kind === 'incoming_attack' ? deferred.incomingDamageMultiplier : undefined).toBeUndefined();
    const afterDecline = resolveDnD35ePendingReactionPrompt(promptRes.state, 'decline');
    expect(afterDecline.pendingReactionPrompt).toBeUndefined();

    // 3. Out-of-reach attacker cannot be intercepted (savior at (4,5) is 10 ft from attacker at (6,5))
    const outOfReachState = addComponent(state, savior, {
      type: ComponentType.Position,
      x: 4,
      y: 5,
      z: 0
    });
    const outOfReachRes = evaluateAllyAttackInterceptReactions(outOfReachState, attacker, ally, {
      skipActionBudgetCheck: true
    });
    expect(outOfReachRes.intercepted).toBe(false);
    expect(outOfReachRes.promptedForReaction).toBe(false);

    // 4. Disabled (Off) mode: never intercepts
    const offState = addComponent(state, savior, {
      type: ComponentType.TacticalDoctrine,
      activeStanceGroups: {},
      reactionPolicies: {
        good_karma_reroll: {
          enabled: false,
          trigger: 'off',
          mode: 'auto_trigger'
        }
      }
    } as TacticalDoctrineComponent);
    const offRes = evaluateAllyAttackInterceptReactions(offState, attacker, ally, {
      skipActionBudgetCheck: true
    });
    expect(offRes.intercepted).toBe(false);
    expect(offRes.promptedForReaction).toBe(false);
  });

  it('wires Far Shot range multiplier, Deflect Arrows once-per-round, and resolveCombatManeuver declarative overrides', () => {
    let state = buildM243Arena();
    const sArcher = spawnActor(
      state,
      makeDraft({
        characterName: 'Far Archer',
        classId: 'fighter',
        alignment: 'LN',
        baseAbilityScores: { str: 14, dex: 16, con: 12, int: 10, wis: 10, cha: 10 },
        equipmentMode: 'custom',
        customEquipmentItems: [],
        selectedFeats: ['point_blank_shot', 'far_shot']
      }),
      { isPlayer: true, factionId: 'player', x: 5, y: 5 }
    );
    state = sArcher.state;
    const archer = sArcher.entityId;

    const sMonk = spawnActor(
      state,
      makeDraft({
        characterName: 'Deflector',
        classId: 'monk',
        alignment: 'LG',
        baseAbilityScores: { str: 12, dex: 14, con: 12, int: 10, wis: 12, cha: 10 },
        equipmentMode: 'custom',
        customEquipmentItems: [],
        selectedFeats: ['improved_unarmed_strike', 'deflect_arrows']
      }),
      { factionId: 'monsters', x: 15, y: 5 }
    );
    state = sMonk.state;
    const monk = sMonk.entityId;

    // Far Shot extends a 100 ft bow increment to 150 ft -> 120 ft has 0 range penalty
    const shot1 = resolveDnD35eRangedAttack(state, archer, monk, {
      weaponCategory: 'projectile',
      rangeIncrementFt: 100,
      distanceFt: 120,
      weaponDice: '1d8',
      forcedAttackRoll: 18
    });
    expect(shot1.allowed).toBe(true);
    expect(shot1.rangePenalty).toBe(0);
    // 1st hit in the round is deflected by Deflect Arrows
    expect(shot1.deflected).toBe(true);
    expect(shot1.hitsCount).toBe(0);

    // 2nd shot in the same round lands normally (Deflect Arrows already spent)
    const shot2 = resolveDnD35eRangedAttack(shot1.state, archer, monk, {
      weaponCategory: 'projectile',
      rangeIncrementFt: 100,
      distanceFt: 120,
      weaponDice: '1d8',
      forcedAttackRoll: 18
    });
    expect(shot2.deflected).toBeUndefined();
    expect(shot2.hitsCount).toBe(1);

    // resolveCombatManeuver consumes attackerRuleOverrides directly
    const tripRes = resolveCombatManeuver({
      maneuver: 'trip',
      attackerSize: 'medium',
      defenderSize: 'medium',
      attackerBab: 4,
      defenderBab: 1,
      attackerStrMod: 4,
      defenderStrOrDexMod: 0,
      attackerTouchAttackBonus: 8,
      defenderTouchAC: 10,
      forcedTouchRoll: 15,
      forcedOpposedRolls: { rollA: 15, rollB: 5 },
      attackerRuleOverrides: [
        { id: 't1', ruleKey: 'trip_no_aoo', value: true, priority: 10 },
        { id: 't2', ruleKey: 'trip_followup_melee_attack', value: true, priority: 10 }
      ]
    });
    expect(tripRes.provokedAoO).toBe(false);
    expect(tripRes.grantedFreeFollowupAttack).toBe(true);

    const disarmRes = resolveCombatManeuver({
      maneuver: 'disarm',
      attackerSize: 'medium',
      defenderSize: 'medium',
      attackerBab: 1,
      defenderBab: 5,
      attackerStrMod: 0,
      defenderStrOrDexMod: 4,
      attackerTouchAttackBonus: 1,
      defenderTouchAC: 10,
      forcedOpposedRolls: { rollA: 2, rollB: 18 },
      attackerRuleOverrides: [
        { id: 'd1', ruleKey: 'disarm_no_aoo', value: true, priority: 10 },
        { id: 'd2', ruleKey: 'disarm_no_counter', value: true, priority: 10 }
      ]
    });
    expect(disarmRes.provokedAoO).toBe(false);
    expect(disarmRes.counterDisarmAllowed).toBe(false);
  });
});
