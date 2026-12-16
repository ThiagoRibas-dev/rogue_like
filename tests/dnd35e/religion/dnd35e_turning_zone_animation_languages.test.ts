import { describe, expect, test } from 'bun:test';
import { DEED_TAG } from '../../../src/constants/social.constants.ts';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { createRoundActionBudget } from '../../../src/rulesets/dnd35e/action_economy.ts';
import { evaluateActorGearInvariants } from '../../../src/rulesets/dnd35e/combat/invariant_enforcement.ts';
import { evaluateWitnessedDeed } from '../../../src/systems/reputation.system.ts';
import { collectActorGrantedLanguages } from '../../../src/rulesets/dnd35e/combat/invariant_scaling.ts';
import { executeDnD35eResourcePoolAbility } from '../../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import {
  resolveEffectivePoolActionCost,
  syncActorResourcePoolsComponent
} from '../../../src/rulesets/dnd35e/progression/ledger_resource_pools.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { applyStatusEffect } from '../../../src/systems/status-effect.system.ts';
import { getTurnsPerDay } from '../../../src/systems/world_clock.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221B — Batch 7A (Gaps 7–9, 18–19): Declarative Turning, Zone of Animation, Quicken Turning & Creature-Type Speech', () => {
  test('Gap 7: declarative Turn/Rebuke Undead & Sun Greater Turning destroy/turn undead via poolAction', () => {
    initRNG(22171);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    // Level 6 Good Cleric of Pelor (Sun + Good domains)
    const created = createLiveDnD35eActor(baseState, buildClericDraft('Aurelius', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 6);
    const clericId = created.entityId;

    // Spawn a 2 HD Skeleton enemy adjacent at (6, 5)
    const [s1, skelId] = createEntity(state);
    state = addComponent(s1, skelId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    state = addComponent(state, skelId, { type: ComponentType.Faction, factionId: 'monster' });
    state = addComponent(state, skelId, {
      type: ComponentType.Fighter,
      hp: 15,
      maxHp: 15,
      attack: 1,
      defense: 12,
      level: 2,
      xp: 0,
      xpGiven: 100
    });
    state = addComponent(state, skelId, { type: ComponentType.StatusEffects, activeEffects: [] });
    state = setDnD35EntityData(state, skelId, {
      ...getDnD35EntityData(state, skelId),
      archetypeId: 'skeleton',
      creatureType: 'undead',
      tracks: [
        {
          trackId: 'racial_undead',
          levels: 2,
          hitDieSides: 12,
          babCurve: 'half',
          fortCurve: 'poor',
          refCurve: 'poor',
          willCurve: 'good',
          skillPointsPerLevel: 4
        }
      ]
    });

    // Execute Sun Domain Greater Turning (destroys any undead that would be turned!)
    const sunRes = executeDnD35eResourcePoolAbility(state, clericId, 'domain_greater_turning');
    expect(sunRes.success).toBe(true);
    state = sunRes.state;

    // 2 HD skeleton vs Level 6 Cleric Greater Turning is destroyed immediately
    const skelFighter = getComponent(state, skelId, ComponentType.Fighter) as FighterComponent;
    const skelDeath = getComponent(state, skelId, ComponentType.Death);
    expect(skelFighter.hp <= 0 || skelDeath !== undefined).toBe(true);

    // Verify Elemental Domain Turning pool descriptor exists declaratively on Air/Earth/Fire/Water/Plant
    expect(sys.domains['air']?.resourcePool?.poolAction?.kind).toBe('turn_or_rebuke_undead');
    expect(sys.domains['air']?.resourcePool?.poolAction).toMatchObject({
      kind: 'turn_or_rebuke_undead',
      mode: 'turn',
      targetCondition: { targetTagsAny: ['subtype:earth'] }
    });
    expect(sys.domains['plant']?.resourcePool?.poolAction).toMatchObject({
      kind: 'turn_or_rebuke_undead',
      mode: 'rebuke',
      targetCondition: { targetTagsAny: ['type:plant'] }
    });
  });

  test('Gap 8: Zone of Animation consumes turning charge and animates fresh corpses as zombies and aged corpses as skeletons', () => {
    initRNG(22172);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    // Level 6 Cleric with Zone of Animation feat
    const created = createLiveDnD35eActor(baseState, buildClericDraft('Vesper', 'nerull', 'NE'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 6, {
      featOverridesByHd: { 6: 'zone_of_animation' }
    });
    const clericId = created.entityId;
    state = syncActorResourcePoolsComponent(state, clericId, getDnD35EntityData(state, clericId), sys);

    const turnsPerDay = getTurnsPerDay(state.campaign);
    state = { ...state, globalTurn: turnsPerDay * 3 };

    // Spawn 1 fresh corpse (died 10 turns ago -> <= 1 day -> zombie) and 1 aged corpse (died 2 days ago -> skeleton)
    const [s1, freshCorpseId] = createEntity(state);
    state = addComponent(s1, freshCorpseId, { type: ComponentType.Position, x: 6, y: 5, z: 0 });
    state = addComponent(state, freshCorpseId, {
      type: ComponentType.Corpse,
      sourceName: 'Fallen Guard',
      sourceRaceId: 'human',
      diedAtTurn: state.globalTurn - 10
    });

    const [s2, agedCorpseId] = createEntity(state);
    state = addComponent(s2, agedCorpseId, { type: ComponentType.Position, x: 7, y: 5, z: 0 });
    state = addComponent(state, agedCorpseId, {
      type: ComponentType.Corpse,
      sourceName: 'Ancient Soldier',
      sourceRaceId: 'human',
      diedAtTurn: state.globalTurn - turnsPerDay * 2
    });

    const poolsBefore = getComponent(state, clericId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const turnBefore = poolsBefore.pools['turn_undead']?.current ?? 0;
    expect(turnBefore).toBeGreaterThan(0);

    const animRes = executeDnD35eResourcePoolAbility(state, clericId, 'zone_of_animation');
    expect(animRes.success).toBe(true);
    state = animRes.state;

    // Turning pool charge was spent
    const poolsAfter = getComponent(state, clericId, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(poolsAfter.pools['turn_undead']?.current).toBe(turnBefore - 1);

    // Two controlled undead minions were spawned: one with zombie template, one with skeleton template
    const controlledUndead = state.entities.filter((eid) => {
      const link = getComponent(state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      return link?.controllerEntityId === clericId && link.controlPoolKey === 'commanded_undead';
    });
    expect(controlledUndead.length).toBe(2);
    const appliedTemplates = controlledUndead.flatMap((eid) => getDnD35EntityData(state, eid).appliedTemplateIds ?? []);
    expect(appliedTemplates).toContain('zombie');
    expect(appliedTemplates).toContain('skeleton');
  });

  test('Gap 9: Quicken Turning lowers turn_undead action cost to swift once per round via poolActionCostOverrides', () => {
    initRNG(22173);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Solaire', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 3, {
      featOverridesByHd: { 3: 'quicken_turning' }
    });
    const clericId = created.entityId;
    state = setDnD35EntityData(state, clericId, {
      ...getDnD35EntityData(state, clericId),
      actionBudget: createRoundActionBudget({ dexModifier: 1 })
    });

    const poolComp = getComponent(state, clericId, ComponentType.ResourcePool) as ResourcePoolComponent;
    const firstCost = resolveEffectivePoolActionCost(
      state,
      clericId,
      'turn_undead',
      poolComp.pools['turn_undead'],
      sys
    );
    expect(firstCost.actionCost).toBe('swift');
    expect(firstCost.appliedOverrideMaxUsesPerRound).toBe(1);

    // Executing turn_undead consumes the swift action (preserving standardRemaining === 1) and consumes the 1/round override
    const res1 = executeDnD35eResourcePoolAbility(state, clericId, 'turn_undead');
    expect(res1.success).toBe(true);
    state = res1.state;
    expect(getDnD35EntityData(state, clericId).actionBudget?.standardRemaining).toBe(1);

    // Second turn_undead attempt in the same round reverts to 'standard' action cost
    const secondCost = resolveEffectivePoolActionCost(
      state,
      clericId,
      'turn_undead',
      (getComponent(state, clericId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['turn_undead'],
      sys
    );
    expect(secondCost.actionCost).toBe('standard');
  });

  test('Gaps 18 & 19: Druidic secret language revocation on oath breach & declarative creature_types nonVocalSpeechChannel', () => {
    initRNG(22174);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const sys = getDnD35SystemContent(campaign)!;
    const baseState = buildGameState(campaign);

    // Create a Druid (automatically knows Druidic via druid.json grantedLanguages)
    const created = createLiveDnD35eActor(
      baseState,
      {
        characterName: 'Sylvan',
        raceId: 'human',
        classId: 'druid',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 25,
        baseAbilityScores: { str: 10, dex: 12, con: 14, int: 12, wis: 16, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { handle_animal: 4, survival: 4 },
        selectedFeats: ['spell_focus_conjuration', 'toughness'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: [],
        animalCompanionId: 'wolf'
      },
      { isPlayer: true, x: 5, y: 5 }
    );
    let state = created.state;
    const druidId = created.entityId;

    // Druid knows 'druidic' while oath is intact
    expect(collectActorGrantedLanguages(getDnD35EntityData(state, druidId), sys)).toContain('druidic');

    // Find wolf companion (non-vocal animal creatureType with INT 2)
    const wolfId = state.entities.find(
      (id) => (getComponent(state, id, ComponentType.ControllerLink) as ControllerLinkComponent | undefined)?.controllerEntityId === druidId
    )!;
    expect(wolfId).toBeDefined();
    expect(sys.creatureTypes['animal']?.nonVocalSpeechChannel).toBe('animal_speech');
    expect(sys.creatureTypes['plant']?.nonVocalSpeechChannel).toBe('plant_speech');

    // Without Speak with Animals, Druid cannot hold verbal speech with Wolf (animal_speech channel)
    const blockedSpeech = dnd35eRulesetContract.evaluateLanguageComprehension!(state, druidId, wolfId, []);
    expect(blockedSpeech.understood).toBe(false);
    expect(blockedSpeech.activeLanguageId).toBe('animal_speech');

    // With Speak with Animals tag (`lang:speak_creature_type:animal`), comprehension succeeds
    state = applyStatusEffect(state, druidId, 'speak_with_animals', 10, druidId, undefined, {
      displayName: 'Speak with Animals',
      grantedTags: ['lang:speak_creature_type:animal'],
      polarity: 'buff'
    });
    const allowedSpeech = dnd35eRulesetContract.evaluateLanguageComprehension!(state, druidId, wolfId, []);
    expect(allowedSpeech.understood).toBe(true);
    expect(allowedSpeech.comprehendedViaMagic).toBe(true);

    // Declarative nonVocalEvenWhenIntelligent keeps an INT-4 Animal on its non-vocal speech channel
    expect(sys.creatureTypes['animal']?.nonVocalEvenWhenIntelligent).toBe(true);
    const smartWolfState = setDnD35EntityData(created.state, wolfId, {
      ...getDnD35EntityData(created.state, wolfId),
      abilityScores: {
        ...getDnD35EntityData(created.state, wolfId).abilityScores,
        int: { base: 4, damage: 0, drain: 0, penalty: 0 }
      }
    });
    const smartWolfBlocked = dnd35eRulesetContract.evaluateLanguageComprehension!(smartWolfState, druidId, wolfId, []);
    expect(smartWolfBlocked.understood).toBe(false);
    expect(smartWolfBlocked.activeLanguageId).toBe('animal_speech');

    // Breaking Druid oath via full violation suppresses Druid class features AND revokes Druidic secret language
    const breachedState = evaluateWitnessedDeed(state, {
      actorId: druidId,
      deedTags: [DEED_TAG.DesecrateNature],
      severity: 50,
      polarity: 'negative'
    }).state;
    const postStatuses = getComponent(breachedState, druidId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
    expect(postStatuses).toBeDefined();
    expect(evaluateActorGearInvariants(breachedState, druidId)).toBeDefined();
    expect(getDnD35EntityData(breachedState, druidId).suppressedBundleIds).toContain('block_progression:druid');
    expect(collectActorGrantedLanguages(getDnD35EntityData(breachedState, druidId), sys)).not.toContain('druidic');
  });
});
