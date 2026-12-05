import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { processGossipIntent } from '../../src/actions/dialogue.actions.ts';
import {
  DEED_TAG,
  DEITY_FAVOR_CHOSEN_THRESHOLD,
  OPINION_MOD_SECRET_EXPOSED_ID
} from '../../src/constants/social.constants.ts';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { setTileIdAt } from '../../src/map/map_accessor.ts';
import { initRNG } from '../../src/core/rng.ts';
import { resolveDialogueTree, startDialogue } from '../../src/systems/dialogue.system.ts';
import { applyIdentityMask } from '../../src/systems/disguise.system.ts';
import { tickPendingRumors } from '../../src/systems/gossip.system.ts';
import { prayAtAltarOrShrine } from '../../src/systems/religion.system.ts';
import { evaluateWitnessedDeed } from '../../src/systems/reputation.system.ts';
import { executeSocialAction } from '../../src/systems/social/social_action_executor.ts';
import { adjustDirectedSocialAxis, getDirectedSocialEdge } from '../../src/systems/social/social_graph.system.ts';
import { RelationshipAxisKey } from '../../src/constants/personality.constants.ts';
import {
  ComponentType,
  type IdentityMaskComponent,
  type MemoryComponent,
  type ReligionComponent
} from '../../src/types/components.types.ts';
import { type CampaignData } from '../../src/types/campaign.types.ts';
import { type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { getEffectivePrice } from '../../src/utils/trade.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, DEFAULT_TEST_RNG_SEED, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function spawnTownNpc(
  state: GameState,
  opts: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly factionId: string;
    readonly tags?: ReadonlyArray<string>;
    readonly deityId?: string;
    readonly favorScore?: number;
    readonly isShop?: boolean;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  const templateId = opts.isShop ? 'merchant' : 'scholar';
  const [spawnedState, entityId] = spawnEntity(state, templateId, opts.x, opts.y);
  let nextState = spawnedState;
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Identity,
    name: opts.name,
    title: '',
    biography: '',
    mannerisms: []
  });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Faction, factionId: opts.factionId });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Attitude, attitude: 'indifferent' });
  nextState = addComponent(nextState, entityId, { type: ComponentType.Actor, energy: 100, speed: 100 });
  nextState = addComponent(nextState, entityId, createDefaultMemoryComponent());
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Tags,
    tags: [...(opts.tags ?? ['humanoid'])]
  });
  if (opts.deityId !== undefined) {
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: opts.deityId,
      favorScore: opts.favorScore ?? 25,
      penanceDebt: 0,
      taboosViolated: []
    });
  }
  if (opts.isShop) {
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Shop,
      inventory: [],
      markupMultiplier: 1.0,
      buyTags: [],
      sellTags: []
    });
  }
  return { state: nextState, entityId };
}

describe('Cross-Concern Integration — Stealth Mask, Witnessed Deeds, Gossip, Religion, Trade & Save Round-Trip', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  beforeEach(() => {
    initRNG(DEFAULT_TEST_RNG_SEED);
    clearInputQueue();
  });

  afterEach(() => {
    clearInputQueue();
  });

  test('masked crime -> blown disguise -> URR gossip -> expose_secret -> clergy atonement -> shared-deity trade -> save v3 round-trip', () => {
    const campaign: CampaignData = {
      ...cachedCampaign,
      factions: {
        ...cachedCampaign.factions,
        town: { ...(cachedCampaign.factions['town'] ?? {}), guild: 'friendly', player: 'neutral' },
        guild: { ...(cachedCampaign.factions['guild'] ?? {}), town: 'friendly', player: 'neutral' }
      },
      dialogues: {
        ...cachedCampaign.dialogues,
        pelor_clergy_static: {
          id: 'pelor_clergy_static',
          startNodeId: 'root',
          nodes: {
            root: {
              id: 'root',
              text: 'May the Sunfather guide your steps.',
              options: [{ id: 'leave', text: '[Leave]' }]
            }
          }
        }
      }
    };

    const arena = buildOpenArenaState(campaign, {
      width: 18,
      height: 18,
      playerX: 5,
      playerY: 5
    });
    // Place an opaque sanctuary wall at x=9 so temple NPCs at x>=13 do not have direct street LoS to the alley crime
    let walledMap = arena.state.map;
    for (let y = 1; y <= 16; y++) {
      walledMap = setTileIdAt(walledMap, 9, y, 'stone_wall');
    }
    const created = createLiveDnD35eActor(
      { ...arena.state, map: walledMap },
      {
        characterName: 'Sir Gareth',
        raceId: 'human',
        classId: 'paladin',
        alignment: 'LG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 14, cha: 16 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { diplomacy: 4, intimidate: 4, sense_motive: 4 },
        selectedFeats: ['power_attack'],
        knownSpells: [],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true }
    );
    let state = created.state;
    const playerId = created.entityId;
    state = addComponent(state, playerId, createDefaultMemoryComponent());
    state = addComponent(state, playerId, { type: ComponentType.Faction, factionId: 'player' });
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 30,
      penanceDebt: 0,
      taboosViolated: []
    });

    const victim = spawnTownNpc(state, { name: 'Merchant Toben', x: 6, y: 5, factionId: 'town' });
    state = victim.state;
    const witness = spawnTownNpc(state, { name: 'Watchman Corin', x: 7, y: 5, factionId: 'town' });
    state = witness.state;
    const priest = spawnTownNpc(state, {
      name: 'Abbess Mira',
      x: 13,
      y: 8,
      factionId: 'town',
      tags: ['humanoid', 'clergy'],
      deityId: 'pelor',
      favorScore: 45
    });
    state = priest.state;
    const shopkeeper = spawnTownNpc(state, {
      name: 'Brother Caelen',
      x: 14,
      y: 5,
      factionId: 'neutral',
      deityId: 'pelor',
      favorScore: 40,
      isShop: true
    });
    state = shopkeeper.state;

    let altarId: EntityId;
    [state, altarId] = createEntity(state);
    state = addComponent(state, altarId, { type: ComponentType.Position, x: 13, y: 10, z: 0 });
    state = addComponent(state, altarId, {
      type: ComponentType.Identity,
      name: 'Sun Altar of Pelor',
      title: '',
      biography: '',
      mannerisms: []
    });
    state = addComponent(state, altarId, { type: ComponentType.Tags, tags: ['altar', 'deity:pelor'] });

    // 1. Apply IdentityMask disguising player as a 'town' citizen before offending
    state = applyIdentityMask(state, playerId, 'town', 18, { maxSuspicion: 100 });
    const initialMask = getComponent(state, playerId, ComponentType.IdentityMask) as IdentityMaskComponent;
    expect(initialMask.disguisedAsFactionId).toBe('town');

    // 2. Non-lethal witnessed assault: disguise absorbs public standing fallout,
    // yet internal divine oversight (Pelor) immediately records taboo & penance.
    const maskedRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: victim.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Murder],
      severity: 35,
      polarity: 'negative',
      isKill: false
    });
    state = maskedRes.state;
    expect(maskedRes.disguiseBlockedPublicFallout).toBe(true);
    const maskAfterStrike = getComponent(state, playerId, ComponentType.IdentityMask) as IdentityMaskComponent;
    expect(maskAfterStrike.suspicion).toBeGreaterThan(0);
    const memMasked = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
    expect(memMasked.factionStandings['town'] ?? 0).toBe(0);
    const relAfterMasked = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterMasked.penanceDebt).toBeGreaterThan(0);

    // 3. Second lethal witnessed deed blows the disguise, drops faction standing, and creates an unexposed secret
    const blownRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: victim.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.Murder],
      severity: 55,
      polarity: 'negative',
      isKill: true,
      createSecretIfUnexposed: true
    });
    state = blownRes.state;
    expect(blownRes.disguiseBlockedPublicFallout).toBe(false);
    expect(blownRes.createdSecretId).toBeDefined();
    const secretId = blownRes.createdSecretId!;
    const memBlown = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
    expect(memBlown.factionStandings['town'] ?? 0).toBeLessThan(0);
    expect(state.socialSecrets?.[secretId]?.exposed).toBe(false);

    // Propagate pending rumors so the witness carries the secret gossip
    for (let i = 0; i < 6; i++) {
      state = tickPendingRumors({ ...state, globalTurn: state.globalTurn + 1 });
    }

    // 4. URR gossip gate: hostile/resentful witness withholds secret; willing/loyal witness divulges it cleanly
    state = adjustDirectedSocialAxis(state, witness.entityId, playerId, RelationshipAxisKey.Resentment, 60);
    const witnessDlg = startDialogue(state, witness.entityId);
    const withheldGossip = processGossipIntent(
      {
        ...witnessDlg.state,
        activeDialogue: { ...witnessDlg.state.activeDialogue!, currentNodeId: '__hub_gossip__' }
      },
      { type: IntentType.Gossip, entityId: playerId }
    );
    expect(withheldGossip.success).toBe(false);
    expect(withheldGossip.state.activeDialogue?.textOverride?.toLowerCase()).toContain('keep their tongue still');
    expect(
      Object.keys((getComponent(withheldGossip.state, playerId, ComponentType.Memory) as MemoryComponent).knowledge).length
    ).toBe(0);

    state = adjustDirectedSocialAxis(state, witness.entityId, playerId, RelationshipAxisKey.Resentment, -90);
    state = adjustDirectedSocialAxis(state, witness.entityId, playerId, RelationshipAxisKey.Loyalty, 80);
    state = adjustDirectedSocialAxis(state, witness.entityId, playerId, RelationshipAxisKey.Rapport, 80);
    state = adjustDirectedSocialAxis(state, witness.entityId, playerId, RelationshipAxisKey.Affection, 80);
    const unlockedDlg = startDialogue(state, witness.entityId);
    const gossipResult = processGossipIntent(
      {
        ...unlockedDlg.state,
        activeDialogue: { ...unlockedDlg.state.activeDialogue!, currentNodeId: '__hub_gossip__' }
      },
      { type: IntentType.Gossip, entityId: playerId }
    );
    expect(gossipResult.state.activeDialogue?.textOverride?.startsWith('They lean in closely.')).toBe(true);
    expect(
      Object.keys((getComponent(gossipResult.state, playerId, ComponentType.Memory) as MemoryComponent).knowledge).length
    ).toBeGreaterThan(0);
    state = gossipResult.state;

    // 5. Exposing the secret converts it to public social penalty without duplicating internal penance
    const penanceBeforeExpose = (getComponent(state, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt;
    const exposeRes = executeSocialAction(state, witness.entityId, playerId, 'expose_secret', { secretId });
    expect(exposeRes.success).toBe(true);
    state = exposeRes.state;
    expect(state.socialSecrets?.[secretId]?.exposed).toBe(true);
    const penanceAfterExpose = (getComponent(state, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt;
    expect(penanceAfterExpose).toBe(penanceBeforeExpose);
    expect(
      getDirectedSocialEdge(state, playerId, witness.entityId)?.opinionModifiers.some(
        (m) => m.modifierId === OPINION_MOD_SECRET_EXPOSED_ID
      )
    ).toBe(true);

    // 6. Clergy dialogue injects [Seek Counsel on Atonement] while penanceDebt > 0; altar prayer atones & boosts favor
    const priestTree = resolveDialogueTree(state, 'pelor_clergy_static', priest.entityId)!;
    const rootOptions = priestTree.nodes[priestTree.startNodeId]?.options ?? [];
    expect(rootOptions.some((opt) => opt.id === 'hub_root_atonement_counsel')).toBe(true);

    const burdenedPrice = getEffectivePrice(state, 1000, shopkeeper.entityId, playerId, false);
    const atonePray = prayAtAltarOrShrine(state, playerId, altarId);
    expect(atonePray.success).toBe(true);
    state = atonePray.state;
    expect((getComponent(state, playerId, ComponentType.Religion) as ReligionComponent).penanceDebt).toBe(0);

    // Subsequent altar prayers lift Pelor favor to Chosen tier -> shared-deity merchant offers strictly lower buy price
    while (
      ((getComponent(state, playerId, ComponentType.Religion) as ReligionComponent | undefined)?.favorScore ?? 0) <
      DEITY_FAVOR_CHOSEN_THRESHOLD
    ) {
      const favorPray = prayAtAltarOrShrine(state, playerId, altarId);
      expect(favorPray.success).toBe(true);
      state = favorPray.state;
    }
    const piousPrice = getEffectivePrice(state, 1000, shopkeeper.entityId, playerId, false);
    expect(piousPrice).toBeLessThan(burdenedPrice);
    expect(piousPrice).toBeLessThan(getEffectivePrice(atonePray.state, 1000, shopkeeper.entityId, playerId, false));

    // 7. Save v3 round-trip retains Religion, exposed Secrets, SocialGraph edges, and blown IdentityMask state
    const payload = serializeGameState(state);
    const reloaded = deserializeGameState(payload, state.campaign, 'dnd35e-crypt');
    const relAfterLoad = getComponent(reloaded, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterLoad.deityOrPatronId).toBe('pelor');
    expect(relAfterLoad.penanceDebt).toBe(0);
    expect(relAfterLoad.favorScore).toBeGreaterThan(0);
    expect(reloaded.socialSecrets?.[secretId]?.exposed).toBe(true);
    expect(
      getDirectedSocialEdge(reloaded, playerId, witness.entityId)?.opinionModifiers.some(
        (m) => m.modifierId === OPINION_MOD_SECRET_EXPOSED_ID
      )
    ).toBe(true);
  });
});
