import { beforeEach, describe, expect, test } from 'bun:test';
import { buildSpeakCreatureTypeTag } from '../../src/constants/protocol_keys.constants.ts';
import { RelationshipAxisKey } from '../../src/constants/personality.constants.ts';
import {
  DEFAULT_MAX_SOCIAL_PATIENCE,
  EXCLUSIVITY_BREACH_OPINION_DELTA,
  GIFT_LOVED_AFFECTION_DELTA,
  PROCEDURAL_HUB_DIALOGUE_ID,
  PROCEDURAL_HUB_ROOT_NODE_ID,
  PROCEDURAL_HUB_SOCIAL_NODE_ID
} from '../../src/constants/social.constants.ts';
import { processSelectDialogueOptionIntent } from '../../src/actions/dialogue.actions.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { computeClassicEffectiveStats } from '../../src/rulesets/classic/classic_stats.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { canActorEnterProceduralDialogue, resolveDialogueTree } from '../../src/systems/dialogue.system.ts';
import { processInteractIntent } from '../../src/systems/intent.system.ts';
import { upsertInvariantTrack } from '../../src/systems/invariant_track.system.ts';
import { grantItemToActorInventory } from '../../src/systems/inventory.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import {
  evaluateActorDialogueComprehension,
  obfuscateQuotedSpeechOnly
} from '../../src/systems/language.system.ts';
import { collectActiveBondTacticalSynergies } from '../../src/systems/social/bond_synergies.ts';
import {
  evaluateActorBondExclusivityBreaches,
  evaluateActorInterpersonalEligibility
} from '../../src/systems/social/exclusivity.ts';
import {
  computeDirectedOpinion,
   hasPersonalGrudge
} from '../../src/systems/social/opinion_calculator.ts';
import { evaluateLocationPrivacy, isPrivateLocation } from '../../src/systems/social/privacy.ts';
import {
  buildDialogueContextFactBag,
  composeProceduralDialogueLine,
  resetProceduralDialogueCooldownCache
} from '../../src/systems/social/procedural_dialogue.ts';
import {
  executeSocialAction,
  resolveActorSocialPatience
} from '../../src/systems/social/social_action_executor.ts';
import {
  addOrUpdateSocialBond,
  adjustDirectedSocialAxis,
  getDirectedSocialAxes,
  getSocialBonds
} from '../../src/systems/social/social_graph.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  type ActorComponent,
  type AttitudeComponent,
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type LaborProfileComponent,
  type MemoryComponent,
  type NeedsComponent,
  type NemesisComponent,
  type PositionComponent,
  type PreferencesComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDnD35eSocialTestState(seed = 5405): {
  readonly state: GameState;
  readonly campaign: CampaignData;
  readonly playerId: EntityId;
} {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  let state = buildGameState(campaign, seed);
  const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
  const draft: CharacterCreationDraft = {
    characterName: 'Seraphina',
    raceId: 'human',
    classId: 'bard',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 10, dex: 14, con: 12, int: 14, wis: 12, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {
      diplomacy: 4,
      bluff: 4,
      sense_motive: 4,
      intimidate: 4,
      perform: 4,
      handle_animal: 4
    },
    selectedFeats: ['negotiator', 'persuasive'],
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  return { state, campaign, playerId };
}

function spawnSocialNpc(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId = 'neutral'
): { readonly state: GameState; readonly entityId: EntityId } {
  const templateId = Object.keys(state.campaign.entities).find((id) => id !== 'player')!;
  const [spawned, entityId] = spawnEntity(state, templateId, x, y);
  let next = addComponent(spawned, entityId, {
    type: ComponentType.Identity,
    name,
    title: '',
    biography: '',
    mannerisms: []
  });
  next = addComponent(next, entityId, { type: ComponentType.Faction, factionId });
  next = addComponent(next, entityId, { type: ComponentType.Attitude, attitude: 'indifferent' } as AttitudeComponent);
  next = addComponent(next, entityId, {
    type: ComponentType.Memory,
    factionStandings: {},
    grudges: [],
    facts: [],
    knowledge: {},
    values: {},
    facets: {}
  } as MemoryComponent);

  const dnd = getDnD35EntityData(next, entityId);
  next = setDnD35EntityData(next, entityId, {
    ...dnd,
    creatureType: 'humanoid',
    abilityScores: {
      str: { base: 10, tempModifier: 0 },
      dex: { base: 10, tempModifier: 0 },
      con: { base: 10, tempModifier: 0 },
      int: { base: 12, tempModifier: 0 },
      wis: { base: 10, tempModifier: 0 },
      cha: { base: 12, tempModifier: 0 }
    }
  });
  return { state: next, entityId };
}

describe('Phase 54 / Milestone 205: Procedural Dialogue Hub, Ruskin Slot-Grammar, Social Actions, Exclusivity & Bond Synergies', () => {
  beforeEach(() => {
    resetProceduralDialogueCooldownCache();
  });

  test('1. Unified executeSocialAction SPOC: gift tag affinity matching, encounter momentum gating, URR patience depletion & hourly recovery', () => {
    const base = buildDnD35eSocialTestState(5405);
    let state = base.state;
    const playerId = base.playerId;

    const elena = spawnSocialNpc(state, 'Elena the Jeweler', 4, 4, 'town');
    state = elena.state;

    const firstItemId = Object.keys(state.campaign.items)[0]!;
    state = addComponent(state, elena.entityId, {
      type: ComponentType.Preferences,
      tagAffinities: {
        [`item:${firstItemId}`]: 90,
        cursed_relic: -90
      },
      tabooTags: ['cursed_relic'],
      attractionTags: []
    } as PreferencesComponent);

    // Grant gift item to player inventory and offer it
    const grantRes = grantItemToActorInventory(state, playerId, firstItemId, 1);
    state = grantRes.state;
    const invBefore = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent).items.length;
    expect(invBefore).toBeGreaterThan(0);

    const giftRes = executeSocialAction(state, playerId, elena.entityId, 'gift');
    state = giftRes.state;
    expect(giftRes.success).toBe(true);
    expect(giftRes.outcome).toBe('success');
    const invAfter = (getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent).items.length;
    expect(invAfter).toBe(invBefore - 1);
    expect(getDirectedSocialAxes(state, elena.entityId, playerId)[RelationshipAxisKey.Affection]).toBe(
      GIFT_LOVED_AFFECTION_DELTA
    );

    // AwSW Encounter Momentum: 'confess' requires minEncounterMomentum: 2 and minOpinion: 20
    state = adjustDirectedSocialAxis(state, elena.entityId, playerId, RelationshipAxisKey.Affection, 25);
    state = adjustDirectedSocialAxis(state, elena.entityId, playerId, RelationshipAxisKey.Attraction, 25);

    // Only 1 positive action so far (gift -> momentum 1), so confess is blocked by momentum
    const earlyConfess = executeSocialAction(state, playerId, elena.entityId, 'confess');
    expect(earlyConfess.outcome).toBe('blocked');
    expect(earlyConfess.blockedReason).toContain('positive interactions');

    // Execute 'chat' to build momentum to 2
    const chatRes = executeSocialAction(state, playerId, elena.entityId, 'chat');
    state = chatRes.state;
    expect(chatRes.outcome).toBe('success');

    // Now confess succeeds and grants a reciprocal 'courting' bond
    const confessRes = executeSocialAction(state, playerId, elena.entityId, 'confess');
    state = confessRes.state;
    expect(confessRes.success).toBe(true);
    expect(getSocialBonds(state, elena.entityId, playerId).some((b) => b.bondKind === 'courting')).toBe(true);
    expect(getSocialBonds(state, playerId, elena.entityId).some((b) => b.bondKind === 'courting')).toBe(true);

    // Deplete remaining URR social patience via repeated chats
    for (let i = 0; i < 6; i++) {
      const r = executeSocialAction(state, playerId, elena.entityId, 'chat');
      state = r.state;
    }
    const patienceDepleted = resolveActorSocialPatience(state, elena.entityId, playerId);
    expect(patienceDepleted.currentPatience).toBe(0);
    expect(patienceDepleted.isExhaustedLockout).toBe(true);

    const blockedByPatience = executeSocialAction(state, playerId, elena.entityId, 'chat');
    expect(blockedByPatience.outcome).toBe('blocked');
    expect(blockedByPatience.blockedReason).toContain('patience');

    // Advance world clock by 1 full day so lockout expires and patience recovers to 100
    const turnsPerDay = getTurnsPerDay(state);
    state = { ...state, globalTurn: (state.globalTurn ?? 0) + turnsPerDay };
    const patienceRecovered = resolveActorSocialPatience(state, elena.entityId, playerId);
    expect(patienceRecovered.isExhaustedLockout).toBe(false);
    expect(patienceRecovered.currentPatience).toBe(DEFAULT_MAX_SOCIAL_PATIENCE);
  });

  test('2. Stage 1 Universal Dynamic Dialogue Hub, static tree injection, and Non-Verbal Beast interaction -> Speak with Animals transition', () => {
    const base = buildDnD35eSocialTestState(5406);
    let state = base.state;
    const playerId = base.playerId;

    // 2a. Living non-hostile NPC with NO DialogueComponent opens __procedural_hub__
    const villager = spawnSocialNpc(state, 'Marcus the Miller', 5, 4, 'town');
    state = villager.state;
    expect(getComponent(state, villager.entityId, ComponentType.Dialogue)).toBeUndefined();

    const interactRes = processInteractIntent(state, {
      type: IntentType.Interact,
      entityId: playerId,
      targetId: villager.entityId
    });
    state = interactRes.state;
    expect(state.uiMode).toBe(UIMode.Dialogue);
    expect(state.activeDialogue?.treeId).toBe(PROCEDURAL_HUB_DIALOGUE_ID);

    const hubTree = resolveDialogueTree(state, PROCEDURAL_HUB_DIALOGUE_ID, villager.entityId)!;
    expect(hubTree).toBeDefined();
    const rootNode = hubTree.nodes[hubTree.startNodeId]!;
    expect(rootNode.options.some((o) => o.id === 'hub_root_chat')).toBe(true);
    expect(rootNode.options.some((o) => o.nextNodeId === PROCEDURAL_HUB_SOCIAL_NODE_ID)).toBe(true);

    // Select [Make Small Talk] option through live processSelectDialogueOptionIntent
    const selectChat = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hub_root_chat'
    });
    state = selectChat.state;
    expect(getDirectedSocialAxes(state, villager.entityId, playerId)[RelationshipAxisKey.Affection]).toBeGreaterThan(0);
    expect(state.activeDialogue?.textOverride).toBeDefined();

    // 2b. Static quest dialogue tree receives injected [Social & Personal...] branch unless suppressProceduralHub: true
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        dialogues: {
          ...state.campaign.dialogues,
          authored_quest_tree: {
            id: 'authored_quest_tree',
            startNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Have you found the lost amulet?',
                options: [{ id: 'leave', text: 'Not yet.' }]
              }
            }
          },
          suppressed_quest_tree: {
            id: 'suppressed_quest_tree',
            startNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Speak quickly, the ritual has begun!',
                suppressProceduralHub: true,
                options: [{ id: 'leave', text: 'I will hold them off!' }]
              }
            }
          }
        }
      }
    };

    const injectedTree = resolveDialogueTree(state, 'authored_quest_tree', villager.entityId)!;
    expect(
      injectedTree.nodes['root']!.options.some((o) => o.nextNodeId === PROCEDURAL_HUB_SOCIAL_NODE_ID)
    ).toBe(true);

    const suppressedTree = resolveDialogueTree(state, 'suppressed_quest_tree', villager.entityId)!;
    expect(
      suppressedTree.nodes['root']!.options.some((o) => o.nextNodeId === PROCEDURAL_HUB_SOCIAL_NODE_ID)
    ).toBe(false);

    // 2c. Non-Verbal Beast interaction without and with Speak with Animals
    const wolf = spawnSocialNpc(state, 'Timber Wolf', 6, 4, 'neutral');
    state = wolf.state;
    const wolfActor = getComponent(state, wolf.entityId, ComponentType.Actor) as ActorComponent | undefined;
    state = addComponent(state, wolf.entityId, {
      type: ComponentType.Actor,
      speed: wolfActor?.speed ?? 100,
      primaryLanguage: 'animal_speech',
      languages: ['animal_speech']
    });
    const wolfDnd = getDnD35EntityData(state, wolf.entityId);
    state = setDnD35EntityData(state, wolf.entityId, {
      ...wolfDnd,
      creatureType: 'animal',
      abilityScores: {
        ...wolfDnd.abilityScores,
        int: { base: 2, tempModifier: 0 }
      }
    });

    // Without Speak with Animals: comprehension is false, hub exposes nonVerbal beast options
    const compBefore = evaluateActorDialogueComprehension(state, playerId, wolf.entityId);
    expect(compBefore.understood).toBe(false);

    const beastTreeBefore = resolveDialogueTree(state, PROCEDURAL_HUB_DIALOGUE_ID, wolf.entityId)!;
    const beastRootOptions = beastTreeBefore.nodes[beastTreeBefore.startNodeId]!.options;
    expect(beastRootOptions.some((o) => o.socialActionId === 'soothe_beast' && o.nonVerbal === true)).toBe(true);
    expect(beastRootOptions.every((o) => o.nonVerbal === true)).toBe(true);

    // Execute soothe_beast on the wolf
    const sootheRes = executeSocialAction(state, playerId, wolf.entityId, 'soothe_beast');
    state = sootheRes.state;
    expect(sootheRes.outcome).toBe('success');
    expect(getDirectedSocialAxes(state, wolf.entityId, playerId)[RelationshipAxisKey.Loyalty]).toBeGreaterThan(0);

    // Romantic actions on a beast (INT 2) are strictly rejected by Cartridge eligibility
    const romanceEligibility = evaluateActorInterpersonalEligibility(state, playerId, wolf.entityId, 'romance');
    expect(romanceEligibility.allowed).toBe(false);
    const flirtWolf = executeSocialAction(state, playerId, wolf.entityId, 'flirt');
    expect(flirtWolf.outcome).toBe('blocked');

    // Grant Speak with Animals tag to player: beast speech is now understood and transitions to full dialogue hub!
    const playerTags = (getComponent(state, playerId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    state = addComponent(state, playerId, {
      type: ComponentType.Tags,
      tags: [...playerTags, buildSpeakCreatureTypeTag('animal')]
    });
    const compAfter = evaluateActorDialogueComprehension(state, playerId, wolf.entityId);
    expect(compAfter.understood).toBe(true);
    const beastTreeAfter = resolveDialogueTree(state, PROCEDURAL_HUB_DIALOGUE_ID, wolf.entityId)!;
    const beastRootAfter = beastTreeAfter.nodes[beastTreeAfter.startNodeId]!;
    expect(beastRootAfter.text).toContain('speaks');
    expect(beastRootAfter.options.some((o) => o.id === 'hub_root_chat')).toBe(true);
  });

  test('3. Stage 2 Ruskin Fuzzy Pattern Matching over all 11 building blocks & obfuscateQuotedSpeechOnly', () => {
    const base = buildDnD35eSocialTestState(5407);
    let state = base.state;
    const playerId = base.playerId;

    const npc = spawnSocialNpc(state, 'Garrick the Blacksmith', 4, 5, 'town');
    state = npc.state;
    state = addComponent(state, npc.entityId, {
      type: ComponentType.LaborProfile,
      occupationId: 'blacksmith',
      hobbyId: 'carving',
      shiftHours: { startHour: 8, endHour: 18 },
      workplaceAreaId: state.currentAreaId
    } as unknown as LaborProfileComponent);
    state = addComponent(state, npc.entityId, {
      type: ComponentType.Needs,
      needs: { hunger: 85, sleep: 20, safety: 10, social: 30 }
    } as unknown as NeedsComponent);
    state = addComponent(state, npc.entityId, {
      type: ComponentType.Nemesis,
      rank: 'captain',
      scars: ['slash_burn'],
      encountersSurvived: 2
    } as unknown as NemesisComponent);

    const facts = buildDialogueContextFactBag(state, npc.entityId, playerId);
    expect(facts['speaker.occupationId']).toBe('blacksmith');
    expect(facts['speaker.isHungry']).toBe(true);
    expect(facts['speaker.hasScars']).toBe(true);

    // Greeting selects scarred nemesis rule and expands {slot:greeting_opener} + {slot:mood_clause} (hungry)
    const composedGreeting = composeProceduralDialogueLine(state, npc.entityId, playerId, 'greeting');
    expect(composedGreeting.ruleId).toBe('greeting_nemesis_scarred');
    expect(composedGreeting.text).toContain('Garrick the Blacksmith');
    expect(composedGreeting.text).toContain('scar');
    expect(composedGreeting.text).toContain('hunger');

    // Quoted-speech ciphering preserves third-person English narration outside quotes while ciphering "..."
    const mixedLine = 'Garrick touches his battle scar and glares. "You have some nerve showing your face here."';
    const ciphered = obfuscateQuotedSpeechOnly(mixedLine, 'dwarven');
    expect(ciphered.startsWith('Garrick touches his battle scar and glares. "')).toBe(true);
    expect(ciphered).not.toContain('nerve showing your face');
  });

  test('4. Multi-dimensional Bond Exclusivity (emotional vs physical, 6 scopes, monogamy never assumed by default) & witnessed LoS breach', () => {
    const base = buildDnD35eSocialTestState(5408);
    let state = base.state;
    const playerId = base.playerId;

    // Place player, Partner A, and Partner B near each other in clear 3D LoS
    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const partnerA = spawnSocialNpc(state, 'Lyra', playerPos.x + 1, playerPos.y, 'town');
    state = partnerA.state;
    const partnerB = spawnSocialNpc(state, 'Vane', playerPos.x, playerPos.y + 1, 'town');
    state = partnerB.state;

    // 4a. Default spouse bond (no exclusivityScope override -> allowedScope: 'none'): zero breaches!
    state = addOrUpdateSocialBond(state, playerId, partnerA.entityId, {
      bondKind: 'spouse',
      strength: 90,
      reciprocal: true
    });
    const defaultBreaches = evaluateActorBondExclusivityBreaches(
      state,
      playerId,
      partnerB.entityId,
      'emotional'
    );
    expect(defaultBreaches.length).toBe(0);

    // 4b. Activate within_clan_or_faction scope: Partner B in same faction ('town') is permitted; outsider faction breaches
    state = addOrUpdateSocialBond(state, playerId, partnerA.entityId, {
      bondKind: 'spouse',
      strength: 90,
      reciprocal: true,
      exclusivityScope: 'within_clan_or_faction'
    });
    state = addComponent(state, playerId, { type: ComponentType.Faction, factionId: 'town' });
    const sameFactionBreaches = evaluateActorBondExclusivityBreaches(
      state,
      playerId,
      partnerB.entityId,
      'emotional'
    );
    expect(sameFactionBreaches.length).toBe(0);

    // 4c. Activate strict_dyad scope: courting Partner B while Partner A has 3D LoS triggers witnessed betrayal & grudge!
    state = addOrUpdateSocialBond(state, playerId, partnerA.entityId, {
      bondKind: 'spouse',
      strength: 90,
      reciprocal: true,
      exclusivityScope: 'strict_dyad'
    });
    const dyadBreaches = evaluateActorBondExclusivityBreaches(
      state,
      playerId,
      partnerB.entityId,
      'emotional'
    );
    expect(dyadBreaches.length).toBe(1);
    expect(dyadBreaches[0]!.aggrievedPartnerId).toBe(partnerA.entityId);
    expect(dyadBreaches[0]!.witnessAddsPersonalGrudge).toBe(true);

    // Prepare Partner B so 'confess' succeeds
    state = adjustDirectedSocialAxis(state, partnerB.entityId, playerId, RelationshipAxisKey.Affection, 40);
    state = adjustDirectedSocialAxis(state, partnerB.entityId, playerId, RelationshipAxisKey.Attraction, 40);
    state = executeSocialAction(state, playerId, partnerB.entityId, 'chat').state;
    state = executeSocialAction(state, playerId, partnerB.entityId, 'flirt').state;

    const opinionBefore = computeDirectedOpinion(state, partnerA.entityId, playerId).total;
    const confessWithWitness = executeSocialAction(state, playerId, partnerB.entityId, 'confess');
    state = confessWithWitness.state;
    expect(confessWithWitness.success).toBe(true);
    expect(hasPersonalGrudge(state, partnerA.entityId, playerId)).toBe(true);
    const opinionAfter = computeDirectedOpinion(state, partnerA.entityId, playerId).total;
    expect(opinionAfter).toBeLessThanOrEqual(opinionBefore + EXCLUSIVITY_BREACH_OPINION_DELTA);
  });

  test('5. Spatial Privacy Check (isPrivateLocation) & rules.lifeSim content/tone profile', () => {
    const base = buildDnD35eSocialTestState(5409);
    let state = base.state;
    const playerId = base.playerId;
    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    const partner = spawnSocialNpc(state, 'Caelen', playerPos.x + 1, playerPos.y, 'town');
    state = partner.state;
    state = adjustDirectedSocialAxis(state, partner.entityId, playerId, RelationshipAxisKey.Affection, 50);
    state = adjustDirectedSocialAxis(state, partner.entityId, playerId, RelationshipAxisKey.Attraction, 50);

    // Spawn an unbonded bystander 2 tiles away in clear 3D LoS
    const bystander = spawnSocialNpc(state, 'Nosy Guard', playerPos.x + 2, playerPos.y, 'town');
    state = bystander.state;

    expect(isPrivateLocation(state, state.currentAreaId, playerPos, [playerId, partner.entityId])).toBe(false);
    const privacyEval = evaluateLocationPrivacy(state, state.currentAreaId, playerPos, [
      playerId,
      partner.entityId
    ]);
    expect(privacyEval.witnessIds).toContain(bystander.entityId);

    // 'spend_the_night' requires privacy and is refused while bystander watches
    const refusedIntimacy = executeSocialAction(state, playerId, partner.entityId, 'spend_the_night');
    expect(refusedIntimacy.outcome).toBe('blocked');
    expect(refusedIntimacy.replyText).toContain('private');

    // Move bystander far away outside LoS radius (50 tiles away)
    state = addComponent(state, bystander.entityId, {
      type: ComponentType.Position,
      x: playerPos.x + 50,
      y: playerPos.y + 50,
      z: 0
    });
    expect(isPrivateLocation(state, state.currentAreaId, playerPos, [playerId, partner.entityId])).toBe(true);

    const privateIntimacy = executeSocialAction(state, playerId, partner.entityId, 'spend_the_night');
    state = privateIntimacy.state;
    expect(privateIntimacy.success).toBe(true);
    expect(getSocialBonds(state, partner.entityId, playerId).some((b) => b.bondKind === 'lover')).toBe(true);

    // Setting rules.lifeSim.intimacyMode = 'off' blocks 'spend_the_night'
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          lifeSim: {
            intimacyMode: 'off',
            fertilityMode: 'biological_simulation',
            privacyMode: 'strict_spatial_los',
            autonomyMode: 'background_autonomous'
          }
        }
      }
    };
    const disabledIntimacy = executeSocialAction(state, playerId, partner.entityId, 'spend_the_night');
    expect(disabledIntimacy.outcome).toBe('blocked');
    expect(disabledIntimacy.blockedReason).toContain('disabled');
  });

  test('6. Wildermyth-Style Bond Tactical Synergies with hierarchical sourcePath in D&D 3.5e DAG and Classic stats', () => {
    const base = buildDnD35eSocialTestState(5410);
    let state = base.state;
    const playerId = base.playerId;
    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;

    const spouse = spawnSocialNpc(state, 'Aurelia', playerPos.x + 2, playerPos.y, 'player');
    state = spouse.state;

    const dagBefore = evaluateDnD35eEntityDAG(state, playerId)!;
    const acBefore = dagBefore.dagResult.acBreakdown.fullAC;
    const classicBefore = computeClassicEffectiveStats(state, playerId);

    // Add spouse bond: within 3 tiles grants +1 morale AC & Saves ('protective_devotion')
    state = addOrUpdateSocialBond(state, playerId, spouse.entityId, {
      bondKind: 'spouse',
      strength: 90,
      reciprocal: true
    });

    const synergiesHealthy = collectActiveBondTacticalSynergies(state, playerId);
    expect(
      synergiesHealthy.some(
        (s) =>
          s.sourcePath === `bond:spouse/${spouse.entityId}/protective_devotion` &&
          s.targetStat === 'ac' &&
          s.value === 1
      )
    ).toBe(true);
    expect(synergiesHealthy.some((s) => s.synergyId === 'protective_fury')).toBe(false);

    const dagWithHealthySpouse = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dagWithHealthySpouse.dagResult.acBreakdown.fullAC).toBe(acBefore + 1);
    const classicWithHealthySpouse = computeClassicEffectiveStats(state, playerId);
    expect(classicWithHealthySpouse.defense).toBe(classicBefore.defense + 1);

    // Injure spouse (hp < maxHp): unlocks 'protective_fury' (+2 morale attack & damage)
    const spouseFighter = getComponent(state, spouse.entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, spouse.entityId, {
      ...spouseFighter,
      hp: Math.max(1, spouseFighter.maxHp - 5)
    });

    const synergiesInjured = collectActiveBondTacticalSynergies(state, playerId);
    expect(
      synergiesInjured.some(
        (s) =>
          s.sourcePath === `bond:spouse/${spouse.entityId}/protective_fury` &&
          s.targetStat === 'attack' &&
          s.value === 2
      )
    ).toBe(true);

    const dagWithInjuredSpouse = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(
      (dagWithInjuredSpouse.statModifiers ?? []).some(
        (m) => m.sourcePath === `bond:spouse/${spouse.entityId}/protective_fury` && m.value === 2
      )
    ).toBe(true);
    const classicWithInjuredSpouse = computeClassicEffectiveStats(state, playerId);
    expect(classicWithInjuredSpouse.attack).toBe(classicBefore.attack + 2);

    // Move spouse 20 tiles away (outside maxRangeTiles: 6): synergy bonuses deactivate
    state = addComponent(state, spouse.entityId, {
      type: ComponentType.Position,
      x: playerPos.x + 20,
      y: playerPos.y + 20,
      z: 0
    });
    expect(collectActiveBondTacticalSynergies(state, playerId).length).toBe(0);
    const dagOutOfRange = evaluateDnD35eEntityDAG(state, playerId)!;
    expect(dagOutOfRange.dagResult.acBreakdown.fullAC).toBe(acBefore);
  });

  test('7. Audit Regression Suite: Back navigation after textOverride, NeedMeterState direction & extended facts, Hub Intrigue/Companion/SkipTurn, strict_dyad maxPartners>1, requiredAxesMax, and quoted-speech ciphering', () => {
    const base = buildDnD35eSocialTestState(5411);
    let state = base.state;
    const playerId = base.playerId;

    // 7a. Navigation Back clears prior textOverride instead of trapping the player on PROCEDURAL_HUB_SOCIAL_NODE_ID
    const npc = spawnSocialNpc(state, 'Iria the Cleric', 4, 4, 'town');
    state = npc.state;
    state = processInteractIntent(state, {
      type: IntentType.Interact,
      entityId: playerId,
      targetId: npc.entityId
    }).state;
    expect(state.activeDialogue?.currentNodeId).toBe(PROCEDURAL_HUB_ROOT_NODE_ID);

    state = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hub_root_social_branch'
    }).state;
    expect(state.activeDialogue?.currentNodeId).toBe(PROCEDURAL_HUB_SOCIAL_NODE_ID);

    state = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hub_action_compliment'
    }).state;
    expect(state.activeDialogue?.currentNodeId).toBe(PROCEDURAL_HUB_SOCIAL_NODE_ID);
    expect(state.activeDialogue?.textOverride).toBeDefined();

    state = processSelectDialogueOptionIntent(state, {
      type: IntentType.SelectDialogueOption,
      entityId: playerId,
      optionId: 'hub_social_back'
    }).state;
    expect(state.activeDialogue?.currentNodeId).toBe(PROCEDURAL_HUB_ROOT_NODE_ID);
    expect(state.activeDialogue?.textOverride).toBeUndefined();

    // 7b. Live NeedMeterState satisfaction direction (<= NEED_LOW_THRESHOLD means urgent) + extended fact bag keys
    state = addComponent(state, npc.entityId, {
      type: ComponentType.Needs,
      needs: {
        nourishment: { current: 20, max: 100 },
        rest: { current: 85, max: 100 },
        safety: { current: 90, max: 100 }
      }
    } as unknown as NeedsComponent);
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      piety: 50
    });
    state = addComponent(state, npc.entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      piety: 65
    });
    state = upsertInvariantTrack(state, npc.entityId, {
      trackId: 'paladin_code',
      label: 'Code of Honor',
      sourceType: 'class',
      sourceId: 'paladin'
    });
    const npcDnd = getDnD35EntityData(state, npc.entityId);
    state = setDnD35EntityData(state, npc.entityId, {
      ...npcDnd,
      raceId: 'elf',
      subtypes: ['aquatic'],
      abilityScores: {
        ...npcDnd.abilityScores,
        int: { base: 16, tempModifier: 0 }
      }
    });

    const facts = buildDialogueContextFactBag(state, npc.entityId, playerId);
    expect(facts['speaker.isHungry']).toBe(true);
    expect(facts['speaker.isExhausted']).toBe(false);
    expect(facts['speaker.highestUrgencyNeed']).toBe('nourishment');
    expect(facts['speaker.raceId']).toBe('elf');
    expect(facts['speaker.subtypes']).toEqual(['aquatic']);
    expect(facts['speaker.vows']).toEqual(['paladin_code']);
    expect(facts['rel.sameDeity']).toBe(true);
    expect(facts['speaker.register']).toBe('scholarly');
    expect(facts['speaker.moodScore']).toBe(50);
    expect(facts['speaker.moodTier']).toBe('content');

    // 7c. Procedural Hub includes [Ask About...], [Ask for Rumors], and [Companion Orders...], and excludes sleeping actors
    const playerMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, playerId, {
      ...playerMem,
      knowledge: {
        ...playerMem.knowledge,
        crypt_seal: { id: 'crypt_seal', type: 'location', description: 'Seal of the Crypt', tags: [] }
      }
    });
    const npcMem = getComponent(state, npc.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, npc.entityId, {
      ...npcMem,
      rumorPool: [{ id: 'rumor_1', text: 'Shadows gather near the old mill.', turnCreated: 1 }]
    });
    state = addComponent(state, npc.entityId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: playerId,
      tags: ['companion'],
      stance: 'defensive'
    });
    const richHub = resolveDialogueTree(state, PROCEDURAL_HUB_DIALOGUE_ID, npc.entityId)!;
    const richRootOpts = richHub.nodes[richHub.startNodeId]!.options;
    expect(richRootOpts.some((o) => o.id === 'hub_root_ask_about')).toBe(true);
    expect(richRootOpts.some((o) => o.id === 'hub_root_gossip')).toBe(true);
    expect(richRootOpts.some((o) => o.id === 'hub_root_companion_orders')).toBe(true);

    expect(canActorEnterProceduralDialogue(state, playerId, npc.entityId)).toBe(true);
    const stateWithSleepDef: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        status: {
          ...state.campaign.status,
          asleep_test: {
            id: 'asleep_test',
            name: 'Asleep',
            description: 'Fast asleep.',
            icon: 'z',
            color: '#8888ff',
            flags: { skipTurn: true },
            modifiers: {}
          }
        }
      }
    };
    const asleepState = applyStatusEffect(stateWithSleepDef, npc.entityId, 'asleep_test', 5);
    expect(canActorEnterProceduralDialogue(asleepState, playerId, npc.entityId)).toBe(false);

    // 7d. strict_dyad maxPartners: 2 allows interacting with Partner A without falsely breaching Partner B,
    // taming enforces liveness, and requiredAxesMax enforces upper axis limits
    const partnerA = spawnSocialNpc(state, 'Partner A', 6, 4, 'town');
    state = partnerA.state;
    const partnerB = spawnSocialNpc(state, 'Partner B', 7, 4, 'town');
    state = partnerB.state;
    const partnerC = spawnSocialNpc(state, 'Partner C', 8, 4, 'town');
    state = partnerC.state;

    state = {
      ...state,
      campaign: {
        ...state.campaign,
        bondTypes: {
          ...state.campaign.bondTypes,
          triad_lover: {
            id: 'triad_lover',
            name: 'Triad Lover',
            category: 'romantic',
            polarity: 'positive',
            reciprocalByDefault: true,
            defaultStrength: 75,
            roleTags: [],
            tacticalSynergies: [],
            exclusivityClauses: [
              {
                dimension: 'emotional',
                allowedScope: 'strict_dyad',
                maxPartners: 2,
                breachModifierId: 'triad_breach',
                breachModifierLabel: 'Exceeded closed triad',
                breachOpinionValue: -40,
                breachAxisDeltas: { resentment: 30 },
                witnessAddsPersonalGrudge: true
              }
            ]
          }
        },
        socialActions: {
          ...state.campaign.socialActions,
          spiteful_banter: {
            id: 'spiteful_banter',
            name: 'Spiteful Banter',
            category: 'coercive',
            eligibilityCategory: 'general',
            patienceCost: 10,
            cooldownHours: 0,
            requiresPrivacy: false,
            requiredAxesMax: { affection: -10 },
            consumesItemFromInventory: false,
            nonVerbal: false
          }
        }
      }
    };
    state = addOrUpdateSocialBond(state, playerId, partnerA.entityId, { bondKind: 'triad_lover', strength: 80 });
    state = addOrUpdateSocialBond(state, playerId, partnerB.entityId, { bondKind: 'triad_lover', strength: 80 });

    expect(evaluateActorBondExclusivityBreaches(state, playerId, partnerA.entityId, 'emotional').length).toBe(0);
    expect(evaluateActorBondExclusivityBreaches(state, playerId, partnerC.entityId, 'emotional').length).toBe(2);

    const selfTame = evaluateActorInterpersonalEligibility(state, playerId, playerId, 'taming');
    expect(selfTame.allowed).toBe(false);

    const blockedSpite = executeSocialAction(state, playerId, partnerA.entityId, 'spiteful_banter');
    expect(blockedSpite.outcome).toBe('blocked');
    state = adjustDirectedSocialAxis(state, partnerA.entityId, playerId, RelationshipAxisKey.Affection, -20);
    const allowedSpite = executeSocialAction(state, playerId, partnerA.entityId, 'spiteful_banter');
    expect(allowedSpite.outcome).toBe('success');

    // 7e. World-level composeProceduralDialogueLine ciphers spoken quotes while keeping narration in English
    const dwarf = spawnSocialNpc(state, 'Thorin Stonebeard', 9, 4, 'town');
    state = dwarf.state;
    const dwarfActor = getComponent(state, dwarf.entityId, ComponentType.Actor) as ActorComponent;
    state = addComponent(state, dwarf.entityId, {
      ...dwarfActor,
      primaryLanguage: 'dwarven',
      languages: ['dwarven']
    });
    const composedForeign = composeProceduralDialogueLine(state, dwarf.entityId, playerId, 'greeting');
    expect(composedForeign.text).toContain('"');
    expect(composedForeign.text).not.toContain('Greetings, traveler');
    expect(composedForeign.text).not.toContain('Can I help you');
  });
});
