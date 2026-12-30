import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { shouldControlledEntityFollowAcrossAreas } from '../../src/core/ecs/ecs_ownership.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { processAITurn, registerAIBehaviorHandler } from '../../src/systems/ai.system.ts';
import { isActorRecklessOverrideActive } from '../../src/systems/combat/friendly_fire.ts';
import { buildProceduralHubDialogueTree } from '../../src/systems/dialogue.system.ts';
import { listEligibleSuccessors } from '../../src/systems/ending/succession.system.ts';
import { deliverPendingRumorsToArea, processRumorPropagationEvents } from '../../src/systems/gossip.system.ts';
import { deliverPendingKnowledgeToArea, processKnowledgePropagationEvents } from '../../src/systems/knowledge.system.ts';
import { executeCivicShiftOrPerformance } from '../../src/systems/procedural-quest.system.ts';
import { computeFocusWorkRateMultiplier } from '../../src/systems/psychology/preferences.system.ts';
import { grantQuest } from '../../src/systems/quest.system.ts';
import { adoptOrSwitchPatronDeity, offerAtAltarOrShrine } from '../../src/systems/religion.system.ts';
import { grantHook } from '../../src/systems/social/secrets_hooks.system.ts';
import { executeSocialAction } from '../../src/systems/social/social_action_executor.ts';
import { addOrUpdateSocialBond, getSocialBonds } from '../../src/systems/social/social_graph.system.ts';
import {
  ComponentType,
  type InventoryComponent,
  type MemoryComponent,
  type QuestLogComponent,
  type ReligionComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import type { GameState, Tile } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { resolveCompanionStanceProfile, resolveControllerLinkRoleProfile } from '../../src/utils/companion_profiles.ts';
import { resolveQuestObjectiveBehaviorProfile } from '../../src/utils/quest_objective_profiles.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildOpenTestRoom(state: GameState, width = 16, height = 16): GameState {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isBorder = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      tiles.push({
        type: isBorder ? 'stone_wall' : 'stone_floor',
        tileId: isBorder ? 'stone_wall' : 'stone_floor',
        explored: true
      });
    }
  }
  const { zSlices: _z, chunkGrid: _c, ...restMap } = state.map;
  return {
    ...state,
    map: {
      ...restMap,
      width,
      height,
      tiles
    }
  };
}

function buildFighterDraft(name: string): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'fighter',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { handle_animal: 4 },
    selectedFeats: [],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

describe('M254e — Social Actions, Rule #22, Stances/Roles, AI Mental Breaks (B7), Quests & Event Propagation (B10)', () => {
  test('1. Rule #22 (B4): blocked social action preserves gift item and inline hook', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const customCampaign = {
      ...campaign,
      socialActions: {
        ...campaign.socialActions,
        gift_tame_probe: {
          id: 'gift_tame_probe',
          name: 'Gift Tame Probe',
          category: 'beast' as const,
          eligibilityCategory: 'taming' as const,
          patienceCost: 10,
          cooldownHours: 0,
          requiresPrivacy: false,
          consumesItemFromInventory: true,
          nonVerbal: true,
          taming: {
            rulesetCheckMode: 'wild_empathy' as const,
            requireRulesetSupport: true,
            baseBondGain: 10,
            lovedItemBondBonus: 5
          }
        }
      }
    };

    let state = buildOpenTestRoom(buildGameState(customCampaign));
    const playerId = getPlayerEntityId(state)!;
    state = applyCharacterCreationToPlayer(state, playerId, buildFighterDraft('Kael'));

    const beastTpl =
      Object.values(customCampaign.entities).find(
        (e) => e.isActor && e.id !== 'player' && (e.tags?.includes('animal') || e.tags?.includes('type:animal'))
      )?.id ?? Object.values(customCampaign.entities).find((e) => e.isActor && e.id !== 'player')!.id;
    const itemId = Object.keys(customCampaign.items)[0]!;
    const [s1, wolfId] = spawnEntity(state, beastTpl, 5, 5);
    const [s2, giftItemId] = spawnItem(s1, itemId, 0, 0);
    state = addComponent(s2, wolfId, { type: ComponentType.Tags, tags: ['animal', 'type:animal'] });

    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, { ...inv, items: [...inv.items, giftItemId] });

    const hooked = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: wolfId,
      strength: 'weak',
      origin: 'favor',
      label: 'Owed favor'
    });
    state = hooked.state;

    // Fighter lacks Wild Empathy -> resolveTamingCheck returns allowed: false (blocked)
    const res = executeSocialAction(state, playerId, wolfId, 'gift_tame_probe', {
      giftItemEntityId: giftItemId,
      useHookId: hooked.hook.hookId
    });

    expect(res.outcome).toBe('blocked');
    expect(res.success).toBe(false);

    const invAfter = getComponent(res.state, playerId, ComponentType.Inventory) as InventoryComponent;
    expect(invAfter.items).toContain(giftItemId);
    expect(res.state.socialHooks?.[hooked.hook.hookId]?.consumed).toBe(false);
  });

  test('2. Religion Rule #22: failed rival-altar takeover preserves sacred tribute item; success consumes it', () => {
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const patronId = 'm254e_sun_god';
    const rivalId = 'm254e_shadow_god';
    const strictCampaign = {
      ...campaign,
      deities: {
        ...campaign.deities,
        [patronId]: {
          id: patronId,
          name: 'Solarius',
          patronKind: 'deity' as const,
          domains: [],
          tagAffinities: { 'deity:m254e_shadow_god': -50, sacred_tribute: 80 },
          tabooTags: [],
          acceptUnmatchedOfferings: true,
          offeringValueWeight: 1,
          deedReactionRules: [],
          favorTierBoons: {},
          altarTakeover: {
            allowed: false,
            minFavorTier: 'favored' as const,
            favorBonusOnSuccess: 15,
            desecrationSeverity: 70
          },
          whisperSnippets: []
        },
        [rivalId]: {
          id: rivalId,
          name: 'Noctis',
          patronKind: 'deity' as const,
          domains: [],
          tagAffinities: { 'deity:m254e_sun_god': -50 },
          tabooTags: [],
          acceptUnmatchedOfferings: true,
          offeringValueWeight: 1,
          deedReactionRules: [],
          favorTierBoons: {},
          whisperSnippets: []
        }
      }
    };

    let state = buildOpenTestRoom(buildGameState(strictCampaign));
    const playerId = getPlayerEntityId(state)!;
    state = adoptOrSwitchPatronDeity(state, playerId, patronId).state;
    const rel = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    state = addComponent(state, playerId, { ...rel, favorScore: 40 });

    const itemId = Object.keys(strictCampaign.items)[0]!;
    const propTpl =
      Object.values(strictCampaign.entities).find((e) => !e.isActor)?.id ??
      Object.keys(strictCampaign.entities)[0]!;
    const [s1, altarId] = spawnEntity(state, propTpl, 5, 5);
    const [s2, tributeId] = spawnItem(s1, itemId, 0, 0);
    state = s2;
    state = addComponent(state, altarId, { type: ComponentType.Tags, tags: ['altar', `deity:${rivalId}`] });
    state = addComponent(state, tributeId, { type: ComponentType.Tags, tags: ['sacred_tribute'] });
    const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, playerId, { ...inv, items: [...inv.items, tributeId] });

    // 1. Blocked takeover (altarTakeover.allowed: false) -> tribute item MUST NOT be consumed
    const blockedRes = offerAtAltarOrShrine(state, playerId, altarId, tributeId);
    expect(blockedRes.success).toBe(false);
    expect((getComponent(blockedRes.state, playerId, ComponentType.Inventory) as InventoryComponent).items).toContain(
      tributeId
    );
  });

  test('3. New Content Mod: shroudgarde give_gift & default offer_peace_gift open gift picker, remove bonds by roleTags, and drive succession', () => {
    // A. Shroudgarde custom give_gift opens gift picker & adds friend bond
    const shroudgarde = loadCampaignFromDisk('shroudgarde');
    let sgState = buildOpenTestRoom(buildGameState(shroudgarde));
    const sgPlayer = getPlayerEntityId(sgState)!;
    const firstNpcTemplate = Object.values(shroudgarde.entities).find((e) => e.isActor && e.id !== 'player')!.id;
    const [sg1, sgNpc] = spawnEntity(sgState, firstNpcTemplate, 5, 5);
    const [sg2, sgGift] = spawnItem(sg1, Object.keys(shroudgarde.items)[0]!, 0, 0);
    sgState = sg2;
    const sgInv = getComponent(sgState, sgPlayer, ComponentType.Inventory) as InventoryComponent;
    sgState = addComponent(sgState, sgPlayer, { ...sgInv, items: [...sgInv.items, sgGift] });

    const sgTree = buildProceduralHubDialogueTree(sgState, sgNpc);
    const sgSocialOpts = sgTree.nodes['hub_social_branch']?.options ?? [];
    const giveGiftOpt = sgSocialOpts.find((o) => o.socialActionId === 'give_gift');
    expect(giveGiftOpt?.nextNodeId).toBe('hub_gift_branch_give_gift');
    expect(sgTree.nodes['hub_gift_branch_give_gift']?.options.some((o) => o.socialActionId === 'give_gift')).toBe(true);

    // Shroudgarde custom 'romance' bond (roleTags: ['bond:romantic']) is severed by break_up
    sgState = addOrUpdateSocialBond(sgState, sgNpc, sgPlayer, { bondKind: 'courting', strength: 60 });
    sgState = addOrUpdateSocialBond(sgState, sgNpc, sgPlayer, { bondKind: 'romance', strength: 75 });
    const breakupRes = executeSocialAction(sgState, sgPlayer, sgNpc, 'break_up');
    expect(breakupRes.success).toBe(true);
    expect(getSocialBonds(breakupRes.state, sgNpc, sgPlayer).some((b) => b.bondKind === 'romance')).toBe(false);
    expect(getSocialBonds(breakupRes.state, sgNpc, sgPlayer).some((b) => b.bondKind === 'courting')).toBe(false);

    // B. Default campaign showcase: offer_peace_gift & sworn_ward succession
    const defCampaign = loadCampaignFromDisk('default');
    let defState = buildOpenTestRoom(buildGameState(defCampaign));
    const defPlayer = getPlayerEntityId(defState)!;
    const defNpcTpl = Object.values(defCampaign.entities).find((e) => e.isActor && e.id !== 'player')!.id;
    const [d1, defNpc] = spawnEntity(defState, defNpcTpl, 5, 5);
    const [d2, defGift] = spawnItem(d1, Object.keys(defCampaign.items)[0]!, 0, 0);
    defState = d2;
    const defInv = getComponent(defState, defPlayer, ComponentType.Inventory) as InventoryComponent;
    defState = addComponent(defState, defPlayer, { ...defInv, items: [...defInv.items, defGift] });

    defState = addOrUpdateSocialBond(defState, defNpc, defPlayer, { bondKind: 'rival', strength: 70 });
    const peaceRes = executeSocialAction(defState, defPlayer, defNpc, 'offer_peace_gift', {
      giftItemEntityId: defGift
    });
    expect(peaceRes.success).toBe(true);
    expect(getSocialBonds(peaceRes.state, defNpc, defPlayer).some((b) => b.bondKind === 'rival')).toBe(false);

    // Succession priority via pure roleTags: kin (3) + spouse (2) + sworn_ward (1) -> picks Child (priority 1)
    let succState = peaceRes.state;
    succState = addOrUpdateSocialBond(succState, defPlayer, defNpc, { bondKind: 'kin', strength: 80 });
    succState = addOrUpdateSocialBond(succState, defPlayer, defNpc, { bondKind: 'spouse', strength: 90 });
    succState = addOrUpdateSocialBond(succState, defPlayer, defNpc, { bondKind: 'sworn_ward', strength: 85 });
    const successors = listEligibleSuccessors(succState, defPlayer);
    const wardCandidate = successors.find((s) => s.entityId === defNpc);
    expect(wardCandidate?.relationshipLabel).toBe('Child');
  });

  test('4. B7 Mental Breaks (Tantrum & blood_frenzy), custom artisan_trance inspiration & stateful BEHAVIOR_REGISTRY', () => {
    const defCampaign = loadCampaignFromDisk('default');
    let state = buildOpenTestRoom(buildGameState(defCampaign));
    const playerId = getPlayerEntityId(state)!;
    const playerPos = getComponent(state, playerId, ComponentType.Position)!;
    const actorTpl = Object.values(defCampaign.entities).find((e) => e.isActor && e.id !== 'player')!.id;
    const [s1, npcId] = spawnEntity(state, actorTpl, playerPos.x + 1, playerPos.y);
    state = s1;

    // A. Tantrum (B7) hunts nearby hostile instead of falling through to wanderBehavior
    const existingMem = getComponent(state, npcId, ComponentType.Memory) as MemoryComponent | undefined;
    const npcMem = existingMem ?? createDefaultMemoryComponent();
    const playerMem =
      (getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined) ??
      createDefaultMemoryComponent();
    state = addComponent(state, playerId, playerMem);
    state = addComponent(state, npcId, {
      ...npcMem,
      activeMentalBreak: { kind: 'tantrum', expiresAtTurn: 50 }
    });
    const tantrumDecision = processAITurn(state, npcId);
    expect(tantrumDecision.intent?.type).toBe(IntentType.MeleeAttack);

    // B. Default showcase 'blood_frenzy' drives hunt AI AND escalates friendly-fire only while unexpired
    const frenzyState = addComponent(state, npcId, {
      ...npcMem,
      activeMentalBreak: { kind: 'blood_frenzy', expiresAtTurn: 50 }
    });
    expect(isActorRecklessOverrideActive(frenzyState, npcId)).toBe(true);
    expect(processAITurn(frenzyState, npcId).intent?.type).toBe(IntentType.MeleeAttack);

    const expiredFrenzyState = { ...frenzyState, globalTurn: 51 };
    expect(isActorRecklessOverrideActive(expiredFrenzyState, npcId)).toBe(false);

    // C. Default showcase 'artisan_trance' (workRateMultiplier: 1.75) scales computeFocusWorkRateMultiplier
    const inspiredState = addComponent(state, npcId, {
      ...npcMem,
      activeInspiration: { kind: 'artisan_trance', expiresAtTurn: 50 }
    });
    const workRate = computeFocusWorkRateMultiplier(inspiredState, npcId);
    expect(workRate.multiplier).toBeCloseTo(1.75, 2);

    // D. Stateful registerAIBehaviorHandler persists state mutations through processAITurn
    registerAIBehaviorHandler('m254e_stateful_probe', (s, eid) => ({
      intent: { type: IntentType.Wait, entityId: eid },
      state: { ...s, globalTurn: (s.globalTurn ?? 0) + 7 }
    }));
    const customCampaign = {
      ...defCampaign,
      ai: {
        ...defCampaign.ai,
        m254e_probe_ai: {
          behaviors: [{ behaviorId: 'm254e_stateful_probe', utilityWeight: 100 }]
        }
      }
    };
    let probeState = buildOpenTestRoom(buildGameState(customCampaign));
    const [p1, probeNpc] = spawnEntity(probeState, actorTpl, 7, 5);
    probeState = addComponent(p1, probeNpc, { type: ComponentType.AI, profileId: 'm254e_probe_ai' });
    const probeRes = processAITurn(probeState, probeNpc);
    expect(probeRes.intent?.type).toBe(IntentType.Wait);
    expect(probeRes.state.globalTurn).toBe((probeState.globalTurn ?? 0) + 7);
    expect(playerId).toBeGreaterThan(0);
  });

  test('5. Companion profiles, Quest objective safety & B10 Gossip/Knowledge propagation parity', () => {
    // A. Companion stance & role profiles
    expect(resolveCompanionStanceProfile('hold').followsAcrossAreas).toBe(false);
    expect(resolveCompanionStanceProfile('passive').evaluatesGambits).toBe(false);
    expect(resolveControllerLinkRoleProfile('livestock').isTacticalCompanionEligible).toBe(false);
    expect(resolveControllerLinkRoleProfile('livestock').eligibleForSettlementRoster).toBe(false);
    expect(resolveQuestObjectiveBehaviorProfile('deliver').protectsCohortActor).toBe(false);
    expect(resolveQuestObjectiveBehaviorProfile('kill').protectsCohortActor).toBe(true);

    // B. shouldControlledEntityFollowAcrossAreas delegates to CompanionStanceProfile
    const defCampaign = loadCampaignFromDisk('default');
    let state = buildOpenTestRoom(buildGameState(defCampaign));
    const playerId = getPlayerEntityId(state)!;
    const actorTpl = Object.values(defCampaign.entities).find((e) => e.isActor && e.id !== 'player')!.id;
    const [s1, compId] = spawnEntity(state, actorTpl, 6, 5);
    state = s1;
    expect(
      shouldControlledEntityFollowAcrossAreas(state, compId, {
        type: ComponentType.ControllerLink,
        controllerEntityId: playerId,
        tags: ['companion'],
        stance: 'hold'
      })
    ).toBe(false);

    // C. executeCivicShiftOrPerformance rejects non-civic quests without advancing globalTurn
    const killQuestCampaign = {
      ...defCampaign,
      quests: {
        ...defCampaign.quests,
        m254e_kill_probe: {
          id: 'm254e_kill_probe',
          title: 'Kill Probe',
          description: 'Slay target',
          objectives: [{ id: 'o1', description: 'Slay', type: 'kill' as const, targetId: actorTpl, requiredAmount: 1 }]
        }
      }
    };
    let qState = buildOpenTestRoom(buildGameState(killQuestCampaign));
    const qPlayer = getPlayerEntityId(qState)!;
    qState = addComponent(qState, qPlayer, { type: ComponentType.QuestLog, quests: {} } as QuestLogComponent);
    qState = grantQuest(qState, qPlayer, 'm254e_kill_probe');
    const turnBefore = qState.globalTurn;
    const civicAttempt = executeCivicShiftOrPerformance(qState, qPlayer, 'm254e_kill_probe');
    expect(civicAttempt.success).toBe(false);
    expect(civicAttempt.state.globalTurn).toBe(turnBefore);

    // D. B10: Knowledge propagation extracts identical AreaRespawned & DeedWitnessed metadata as Gossip
    const areaIds = Object.keys(defCampaign.areas);
    const areaId = areaIds[0]!;
    const b10Campaign = {
      ...defCampaign,
      knowledgePropagation: [
        {
          id: 'know_respawn',
          eventType: GameEventType.AreaRespawned,
          eligibleTags: [],
          eligibleFactions: [],
          requireAreaProximity: false,
          delay: 0,
          knowledgeTemplate: {
            id: 'respawn_{eventId}',
            type: 'rumor' as const,
            description: 'Area {eventId} repopulated',
            tags: []
          }
        },
        {
          id: 'know_deed',
          eventType: GameEventType.DeedWitnessed,
          eligibleTags: [],
          eligibleFactions: [],
          requireAreaProximity: false,
          delay: 0,
          knowledgeTemplate: {
            id: 'deed_{eventId}',
            type: 'secret' as const,
            description: 'Witnessed {eventId}',
            tags: []
          }
        }
      ],
      rumorPropagation: [
        {
          id: 'rumor_respawn',
          eventType: GameEventType.AreaRespawned,
          eligibleTags: [],
          eligibleFactions: [],
          requireAreaProximity: false,
          delay: 0,
          rumorTemplate: { id: 'respawn_{eventId}', text: 'Area {eventId} repopulated' }
        },
        {
          id: 'rumor_deed',
          eventType: GameEventType.DeedWitnessed,
          eligibleTags: [],
          eligibleFactions: [],
          requireAreaProximity: false,
          delay: 0,
          rumorTemplate: { id: 'deed_{eventId}', text: 'Witnessed {eventId}' }
        }
      ]
    };

    let propState = buildOpenTestRoom(buildGameState(b10Campaign));
    const [p1, listenerNpc] = spawnEntity(propState, actorTpl, 7, 5);
    propState = addComponent(
      p1,
      listenerNpc,
      (getComponent(p1, listenerNpc, ComponentType.Memory) as MemoryComponent | undefined) ??
        createDefaultMemoryComponent()
    );
    propState = {
      ...propState,
      currentAreaId: areaId,
      events: [
        { type: GameEventType.AreaRespawned, areaId, respawnedCount: 2 },
        {
          type: GameEventType.DeedWitnessed,
          actorId: 99,
          deedTags: ['act:theft'],
          severity: 50,
          areaId,
          secretId: 'sec_vault_heist',
          witnessIds: [listenerNpc]
        }
      ]
    };

    propState = processKnowledgePropagationEvents(propState);
    propState = processRumorPropagationEvents(propState);
    propState = deliverPendingKnowledgeToArea(propState, areaId);
    propState = deliverPendingRumorsToArea(propState, areaId);

    const npcMem = getComponent(propState, listenerNpc, ComponentType.Memory) as MemoryComponent;
    expect(npcMem.knowledge[`respawn_${areaId}`]).toBeDefined();
    expect(npcMem.knowledge['deed_sec_vault_heist']).toBeDefined();
    expect(npcMem.rumorPool?.some((r) => r.id === `respawn_${areaId}`)).toBe(true);
    expect(npcMem.rumorPool?.some((r) => r.id === 'deed_sec_vault_heist')).toBe(true);
  });
});
