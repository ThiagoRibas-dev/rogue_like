import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { renderToString } from 'preact-render-to-string';
import { processGossipIntent } from '../../src/actions/dialogue.actions.ts';
import { RelationshipAxisKey, ThoughtSlot } from '../../src/constants/personality.constants.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import {
  BOND_ROLE_TAG_KIN,
  DEED_GOSSIP_RUMOR_RULE_ID,
  DEED_TAG,
  HOOK_STRONG_CALL_IN_MARKUP_DELTA,
  OPINION_MOD_KIN_HARMED_ID,
  OPINION_MOD_SECRET_EXPOSED_ID,
  OPINION_MOD_WITNESSED_TABOO_ID,
  OPINION_MOD_WITNESSED_VIRTUE_ID
} from '../../src/constants/social.constants.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { PresentationDomain } from '../../src/core/presentation_queue.ts';
import {
  deserializeGameState,
  IncompatibleSaveVersionError,
  serializeGameState
} from '../../src/core/save.ts';
import { buildInspectTooltip } from '../../src/rendering/inspect_tooltip.ts';
import { uiStore } from '../../src/rendering/ui/core/ui_store.ts';
import { DebugOverlay } from '../../src/rendering/ui/modals/DebugOverlay.tsx';
import {
  applyCharacterCreationToPlayer,
  type CharacterCreationDraft
} from '../../src/rulesets/dnd35e/character_builder.ts';
import { evaluateDnD35eTradePriceModifier } from '../../src/rulesets/dnd35e/skills/trade_social_checks.ts';
import { buildProceduralHubDialogueTree, resolveDialogueTree, startDialogue } from '../../src/systems/dialogue.system.ts';
import { cullStaleAndConfirmedRumors, tickPendingRumors } from '../../src/systems/gossip.system.ts';
import { getActorInvariantTracks, upsertInvariantTrack } from '../../src/systems/invariant_track.system.ts';
import { processInvestigationEvents } from '../../src/systems/investigation.system.ts';
import {
  atonePenanceAtAltar,
  classifyDeityFavorTier,
  prayAtAltarOrShrine,
  recordTabooViolation
} from '../../src/systems/religion.system.ts';
import { applyReputationCrime, evaluateWitnessedDeed } from '../../src/systems/reputation.system.ts';
import { DEFAULT_BOND_TYPES } from '../../src/systems/social/exclusivity.ts';
import { computeDirectedOpinion } from '../../src/systems/social/opinion_calculator.ts';
import {
  composeProceduralDialogueLine,
  resetProceduralDialogueCooldownCache
} from '../../src/systems/social/procedural_dialogue.ts';
import {
  getKnownUnexposedSecretsAbout,
  getStrongestUsableHook,
  getUsableHooksBetween,
  grantHook,
  isHookUsable,
  recordSecret,
  resolveStrongHookCooldownTurns,
  resolveWeakHookDurationTurns
} from '../../src/systems/social/secrets_hooks.system.ts';
import { executeSocialAction } from '../../src/systems/social/social_action_executor.ts';
import {
  addOrUpdateSocialBond,
  adjustDirectedSocialAxis,
  getDirectedSocialAxes,
  getDirectedSocialEdge
} from '../../src/systems/social/social_graph.system.ts';
import { applyConsequence } from '../../src/systems/trigger.system.ts';
import {
  ComponentType,
  type MemoryComponent,
  type ReligionComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import { type EntityId, type GameState, type Tile, UIMode } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { getEffectivePrice } from '../../src/utils/trade.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const CACHED_DND35E_CAMPAIGN = loadCampaignFromDisk('dnd35e-crypt');

function buildOpenTestRoom(state: GameState, width = 16, height = 16, wallAtX?: number): GameState {
  const tiles: Tile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const isBorder = x === 0 || y === 0 || x === width - 1 || y === height - 1;
      const isInteriorWall = wallAtX !== undefined && x === wallAtX && y > 0 && y < height - 1;
      const isWall = isBorder || isInteriorWall;
      tiles.push({
        type: isWall ? 'stone_wall' : 'stone_floor',
        tileId: isWall ? 'stone_wall' : 'stone_floor',
        explored: true
      });
    }
  }
  const { zSlices: _ignoredZ, chunkGrid: _ignoredChunks, ...restMap } = state.map;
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

function buildDnD35eTestWorld(
  seed = 5460,
  alignment: 'LG' | 'NG' | 'CG' | 'LN' | 'N' | 'CN' | 'LE' | 'NE' | 'CE' = 'LG'
): {
  readonly state: GameState;
  readonly campaign: ReturnType<typeof loadCampaignFromDisk>;
  readonly playerId: EntityId;
} {
  const baseCampaign = CACHED_DND35E_CAMPAIGN;
  const campaign = {
    ...baseCampaign,
    factions: {
      ...baseCampaign.factions,
      town: { ...(baseCampaign.factions['town'] ?? {}), guild: 'friendly', player: 'neutral' },
      guild: { ...(baseCampaign.factions['guild'] ?? {}), town: 'friendly', player: 'neutral' },
      nomads: { ...(baseCampaign.factions['nomads'] ?? {}), town: 'neutral', player: 'neutral' }
    },
    rules: {
      ...baseCampaign.rules,
      reputation: {
        ...(baseCampaign.rules.reputation ?? {}),
        alliedFactionRippleRatio: 0.5
      },
      social: {
        ...(baseCampaign.rules.social ?? {}),
        weakHookDurationDays: 3,
        strongHookCooldownDays: 2
      }
    }
  };
  let state = buildOpenTestRoom(buildGameState(campaign, seed));
  const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;

  const draft: CharacterCreationDraft = {
    characterName: 'Aldric',
    raceId: 'human',
    classId: 'paladin',
    alignment,
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 14, cha: 16 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { diplomacy: 4, intimidate: 4, sense_motive: 4 },
    selectedFeats: ['power_attack'],
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  state = addComponent(state, playerId, { type: ComponentType.Position, x: 4, y: 4, z: 0 });
  state = addComponent(state, playerId, { type: ComponentType.Faction, factionId: 'player' });
  state = addComponent(state, playerId, createDefaultMemoryComponent());

  return { state, campaign, playerId };
}

function spawnLivingNpc(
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
  if (opts.deityId) {
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: opts.deityId,
      favorScore: opts.favorScore ?? 20,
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

describe('Phase 54 / Milestone 206: WitnessedDeed SPOC, Diegetic Morality, Secrets & Hooks', () => {
  beforeEach(() => {
    resetProceduralDialogueCooldownCache();
    clearInputQueue();
  });

  afterEach(() => {
    clearInputQueue();
  });

  test('unified evaluateWitnessedDeed handles disguise masking, cross-faction kin vengeance, taboos, LoS wall blocking, virtue, and deed gossip', () => {
    const base = buildDnD35eTestWorld(5461, 'N');
    let state = base.state;
    const playerId = base.playerId;

    // Add a vertical opaque wall at x=8 blocking LoS to x=11
    state = buildOpenTestRoom(state, 16, 16, 8);

    const victim = spawnLivingNpc(state, { name: 'Tomas', x: 5, y: 4, factionId: 'town' });
    state = victim.state;
    const kinWitness = spawnLivingNpc(state, { name: 'Elena', x: 6, y: 5, factionId: 'nomads' });
    state = kinWitness.state;
    const tabooWitness = spawnLivingNpc(state, { name: 'Brother Orin', x: 5, y: 6, factionId: 'town' });
    state = tabooWitness.state;
    const walledWitness = spawnLivingNpc(state, { name: 'Hidden Mira', x: 11, y: 4, factionId: 'town' });
    state = walledWitness.state;

    // Cross-faction sibling bond: Elena ('nomads') is kin of Tomas ('town')
    state = addOrUpdateSocialBond(state, kinWitness.entityId, victim.entityId, {
      bondKind: 'sibling',
      strength: 90,
      roleTags: [BOND_ROLE_TAG_KIN]
    });
    // Personal taboo on Brother Orin
    state = addComponent(state, tabooWitness.entityId, {
      type: ComponentType.Preferences,
      tagAffinities: {},
      tabooTags: [DEED_TAG.Murder],
      attractionTags: [],
      excludedAttractionTags: []
    });

    // Attach an intact IdentityMask disguise first -> suspicion escalates, public fallout blocked
    state = addComponent(state, playerId, {
      type: ComponentType.IdentityMask,
      apparentFactionId: 'town',
      apparentName: 'Masked Stranger',
      suspicion: 0,
      maxSuspicion: 100
    });
    const maskedRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      targetEntityId: victim.entityId,
      targetFactionId: 'town',
      deedTags: [DEED_TAG.AttackNonHostile, DEED_TAG.Assault],
      severity: 40,
      polarity: 'negative'
    });
    expect(maskedRes.disguiseBlockedPublicFallout).toBe(true);
    expect(getDirectedSocialEdge(maskedRes.state, kinWitness.entityId, playerId)).toBeUndefined();
    const playerMemAfterMask = getComponent(maskedRes.state, playerId, ComponentType.Memory) as MemoryComponent;
    expect(playerMemAfterMask.factionStandings['town'] ?? 0).toBe(0);

    // Now blow the disguise by killing Tomas via applyReputationCrime -> delegates through evaluateWitnessedDeed
    state = addComponent(maskedRes.state, playerId, {
      type: ComponentType.IdentityMask,
      apparentFactionId: 'town',
      apparentName: 'Masked Stranger',
      suspicion: 85,
      maxSuspicion: 100
    });
    state = applyReputationCrime(state, playerId, victim.entityId, true);

    // 1. Faction standing dropped + allied 'guild' faction rippled
    const playerMem = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent;
    expect(playerMem.factionStandings['town'] ?? 0).toBeLessThan(0);
    expect(playerMem.factionStandings['guild'] ?? 0).toBeLessThan(0);

    // 2. Cross-faction kin witness Elena received 2x kin-harmed modifier, resentment, grudge, and WitnessedKinHarmed thought
    const elenaEdge = getDirectedSocialEdge(state, kinWitness.entityId, playerId);
    expect(elenaEdge?.opinionModifiers.some((m) => m.modifierId === OPINION_MOD_KIN_HARMED_ID)).toBe(true);
    expect((elenaEdge?.axes[RelationshipAxisKey.Resentment] ?? 0) >= 60).toBe(true);
    const elenaMem = getComponent(state, kinWitness.entityId, ComponentType.Memory) as MemoryComponent;
    expect(elenaMem.grudges).toContain(String(playerId));
    expect(elenaMem.thoughts?.some((t) => t.thoughtId === ThoughtSlot.WitnessedKinHarmed)).toBe(true);

    // 3. Personal taboo witness Orin received witnessed_taboo modifier
    const orinEdge = getDirectedSocialEdge(state, tabooWitness.entityId, playerId);
    expect(orinEdge?.opinionModifiers.some((m) => m.modifierId === OPINION_MOD_WITNESSED_TABOO_ID)).toBe(true);

    // 4. Walled-off witness Mira did NOT see the crime
    expect(getDirectedSocialEdge(state, walledWitness.entityId, playerId)).toBeUndefined();

    // 5. Crime secret recorded & pending deed gossip queued + DeedWitnessed event emitted
    const secrets = Object.values(state.socialSecrets ?? {});
    expect(secrets.length).toBeGreaterThanOrEqual(1);
    expect(secrets[0]?.category).toBe('crime');
    expect(secrets[0]?.knowerEntityIds).toContain(kinWitness.entityId);
    expect(state.pendingRumors.some((p) => p.ruleId === DEED_GOSSIP_RUMOR_RULE_ID)).toBe(true);
    expect(state.events.some((e) => e.type === GameEventType.DeedWitnessed)).toBe(true);

    // 6. Virtuous deed grants respect + witnessed_virtue modifier to witnesses
    const virtueRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      deedTags: [DEED_TAG.Charity, DEED_TAG.ProtectInnocent],
      severity: 50,
      polarity: 'positive'
    });
    const orinAfterVirtue = getDirectedSocialEdge(virtueRes.state, tabooWitness.entityId, playerId);
    expect(orinAfterVirtue?.opinionModifiers.some((m) => m.modifierId === OPINION_MOD_WITNESSED_VIRTUE_ID)).toBe(true);
    expect((orinAfterVirtue?.axes[RelationshipAxisKey.Respect] ?? 0) > 0).toBe(true);
  });

  test('religion taboos, vow invariants, atonement, diegetic clergy greetings, and decoupled shared-deity trade pricing', () => {
    const base = buildDnD35eTestWorld(5462, 'LG');
    let state = base.state;
    const playerId = base.playerId;

    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 10,
      penanceDebt: 0,
      taboosViolated: []
    });
    state = upsertInvariantTrack(state, playerId, {
      trackId: 'paladin_code',
      label: 'Paladin Code of Conduct',
      sourcePathPrefix: 'class:paladin',
      allowedAlignments: ['LG'],
      watchedRules: ['no_lethal_harm_on_living'],
      atoneable: true,
      acquiredAtCharacterLevel: 1
    });

    const priest = spawnLivingNpc(state, {
      name: 'Father Caelum',
      x: 5,
      y: 4,
      factionId: 'town',
      tags: ['humanoid', 'clergy'],
      deityId: 'pelor',
      favorScore: 40
    });
    state = priest.state;

    const templeMerchant = spawnLivingNpc(state, {
      name: 'Sister Vela',
      x: 6,
      y: 4,
      factionId: 'town',
      tags: ['humanoid', 'merchant'],
      deityId: 'pelor',
      favorScore: 30,
      isShop: true
    });
    state = templeMerchant.state;

    const baselinePriceMod = evaluateDnD35eTradePriceModifier(state, {
      shopEntityId: templeMerchant.entityId,
      buyerEntityId: playerId,
      isSellingToShop: false
    });
    const baselineBuyPrice = getEffectivePrice(state, 100, templeMerchant.entityId, playerId, false);

    // Commit unwitnessed desecration + evil murder -> breaks BOTH Religion taboo and Paladin InvariantTrack even with 0 witnesses!
    const sinRes = evaluateWitnessedDeed(state, {
      actorId: playerId,
      deedTags: [DEED_TAG.Desecration, DEED_TAG.Murder],
      severity: 70,
      polarity: 'negative',
      isKill: true,
      requireLoSWitnesses: false,
      createSecretIfUnexposed: false
    });
    state = sinRes.state;

    const relAfterSin = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterSin.penanceDebt).toBeGreaterThan(0);
    expect(relAfterSin.favorScore).toBeLessThan(10);
    expect(classifyDeityFavorTier(relAfterSin)).toBe('disfavored');
    const tracksAfterSin = getActorInvariantTracks(state, playerId);
    expect(tracksAfterSin[0]?.status).toBe('violated');

    // Shared-deity opinion degrades -> Attitude drops -> trade price rises purely through decoupled Attitude channel
    const opinionAfterSin = computeDirectedOpinion(state, templeMerchant.entityId, playerId);
    expect(opinionAfterSin.breakdown.some((b) => b.category === 'religion' && b.value < 0)).toBe(true);
    const sinPriceMod = evaluateDnD35eTradePriceModifier(state, {
      shopEntityId: templeMerchant.entityId,
      buyerEntityId: playerId,
      isSellingToShop: false
    });
    expect(sinPriceMod.markupDelta).toBeGreaterThan(baselinePriceMod.markupDelta);
    expect(getEffectivePrice(state, 100, templeMerchant.entityId, playerId, false)).toBeGreaterThan(baselineBuyPrice);

    // Clergy dialogue reacts diegetically with penance warning + [Seek Counsel on Atonement] and ZERO raw numbers
    const priestGreeting = composeProceduralDialogueLine(state, priest.entityId, playerId, 'greeting');
    expect(priestGreeting.text.toLowerCase()).toContain('penance');
    expect(priestGreeting.text).not.toMatch(/penance\s*=|favor\s*=|\d+/i);

    const priestHub = buildProceduralHubDialogueTree(state, priest.entityId);
    const rootOptions = priestHub.nodes[priestHub.startNodeId]?.options ?? [];
    expect(rootOptions.some((o) => o.id === 'hub_root_atonement_counsel')).toBe(true);

    // Spawn a consecrated altar and pray to atone penance debt, then raise favor to 'chosen'
    const [altarState, altarId] = spawnEntity(state, 'altar', 4, 5);
    state = addComponent(altarState, altarId, {
      type: ComponentType.Tags,
      tags: ['altar', 'deity:pelor']
    });
    const prayRes = prayAtAltarOrShrine(state, playerId, altarId);
    expect(prayRes.success).toBe(true);
    state = prayRes.state;
    const relAfterAtone = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(relAfterAtone.penanceDebt).toBe(0);

    // Raise favor to 'chosen' (>= 60) -> reverent clergy blessing & cheaper temple merchant prices
    state = addComponent(state, playerId, { ...relAfterAtone, favorScore: 70 });
    const blessedGreeting = composeProceduralDialogueLine(state, priest.entityId, playerId, 'greeting');
    expect(blessedGreeting.text.toLowerCase()).toContain('favor');
    const chosenBuyPrice = getEffectivePrice(state, 100, templeMerchant.entityId, playerId, false);
    expect(chosenBuyPrice).toBeLessThan(baselineBuyPrice);
  });

  test('exclusivity breach secrets propagate via gossip with URR willingness gate, yield blackmail hooks, and invalidate hooks on exposure', () => {
    const base = buildDnD35eTestWorld(5463, 'N');
    let state = base.state;
    const playerId = base.playerId;

    const npcA = spawnLivingNpc(state, { name: 'Lord Rowan', x: 5, y: 4, factionId: 'town' });
    state = npcA.state;
    const partnerB = spawnLivingNpc(state, { name: 'Lady Isolde', x: 14, y: 14, factionId: 'town' });
    state = partnerB.state;
    const npcC = spawnLivingNpc(state, { name: 'Lyra', x: 6, y: 4, factionId: 'town' });
    state = npcC.state;
    const witnessW = spawnLivingNpc(state, { name: 'Gossiping Bram', x: 5, y: 5, factionId: 'town' });
    state = witnessW.state;

    // Make Lord Rowan and Lady Isolde exclusive spouses (Lady Isolde is far away out of LoS)
    state = addOrUpdateSocialBond(state, npcA.entityId, partnerB.entityId, { bondKind: 'spouse', strength: 90 });
    state = addOrUpdateSocialBond(state, partnerB.entityId, npcA.entityId, { bondKind: 'spouse', strength: 90 });
    // Give Rowan & Lyra high attraction/opinion so confess succeeds
    state = adjustDirectedSocialAxis(state, npcC.entityId, npcA.entityId, RelationshipAxisKey.Affection, 40);
    state = adjustDirectedSocialAxis(state, npcC.entityId, npcA.entityId, RelationshipAxisKey.Attraction, 40);
    state = addComponent(state, npcC.entityId, {
      ...getComponent(state, npcC.entityId, ComponentType.SocialGraph)!,
      edges: {
        ...((getComponent(state, npcC.entityId, ComponentType.SocialGraph) as { edges: Record<string, never> })
          ?.edges ?? {})
      }
    });

    // Simulate Rowan confessing/breaching exclusivity with Lyra (with high momentum via direct executeSocialAction)
    // Use evaluate_deed trigger consequence as well to test trigger integration
    state = applyConsequence(
      state,
      { type: GameEventType.DialogueSelected, dialogueId: 'test', optionId: 'test' },
      {
        type: 'evaluate_deed',
        entityId: npcA.entityId,
        targetId: String(npcC.entityId),
        deedTags: [DEED_TAG.ExclusivityBreach, DEED_TAG.Infidelity],
        severity: 70,
        polarity: 'negative',
        requireLoSWitnesses: true,
        createSecretIfUnexposed: true,
        summary: 'Lord Rowan broke marriage vows with Lyra.'
      }
    );

    const breachSecrets = Object.values(state.socialSecrets ?? {});
    expect(breachSecrets.length).toBe(1);
    const secret = breachSecrets[0]!;
    expect(secret.knowerEntityIds).toContain(witnessW.entityId);
    expect(secret.knowerEntityIds).not.toContain(playerId);

    // Tick pending rumors so gossip propagates across area NPCs
    for (let i = 0; i < 15; i++) {
      state = tickPendingRumors({ ...state, globalTurn: state.globalTurn + 1 });
    }

    // URR willingness gate: high resentment makes Bram withhold the secret rumor
    state = adjustDirectedSocialAxis(state, witnessW.entityId, playerId, RelationshipAxisKey.Resentment, 60);
    const dlgStart = startDialogue(state, witnessW.entityId);
    state = dlgStart.state;
    const gossipNodeId = '__hub_gossip__';
    state = {
      ...state,
      activeDialogue: { ...state.activeDialogue!, currentNodeId: gossipNodeId }
    };
    const withheldRes = processGossipIntent(state, {
      type: IntentType.Gossip,
      entityId: playerId
    });
    expect(withheldRes.state.activeDialogue?.textOverride?.toLowerCase()).toContain('keep their tongue still');
    expect(getKnownUnexposedSecretsAbout(withheldRes.state, playerId, npcA.entityId).length).toBe(0);

    // Raise loyalty / clear resentment so Bram divulges the secret rumor -> player learns SecretRecord!
    state = adjustDirectedSocialAxis(state, witnessW.entityId, playerId, RelationshipAxisKey.Resentment, -60);
    state = adjustDirectedSocialAxis(state, witnessW.entityId, playerId, RelationshipAxisKey.Loyalty, 40);
    const sharedRes = processGossipIntent(state, {
      type: IntentType.Gossip,
      entityId: playerId
    });
    state = sharedRes.state;
    expect(getKnownUnexposedSecretsAbout(state, playerId, npcA.entityId).length).toBe(1);

    // Dialogue Hub with Lord Rowan now exposes Confront Over Secret & Expose Secret Publicly
    const rowanHub = buildProceduralHubDialogueTree(state, npcA.entityId);
    const socialBranchOptions = rowanHub.nodes['hub_social_branch']?.options ?? [];
    expect(socialBranchOptions.some((o) => o.socialActionId === 'confront_secret')).toBe(true);
    expect(socialBranchOptions.some((o) => o.socialActionId === 'expose_secret')).toBe(true);

    // Confront Lord Rowan -> establish a strong blackmail hook (single Blackmailed thought stack, zero repeat spam)
    const rowanMem = getComponent(state, npcA.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, npcA.entityId, {
      ...rowanMem,
      facets: { ...rowanMem.facets, bravery: 5, courage: 5 }
    });
    const confrontRes = executeSocialAction(state, playerId, npcA.entityId, 'confront_secret', {
      secretId: secret.secretId
    });
    expect(confrontRes.success).toBe(true);
    state = confrontRes.state;

    const blackmailHook = getStrongestUsableHook(state, playerId, npcA.entityId);
    expect(blackmailHook).toBeDefined();
    expect(blackmailHook?.strength).toBe('strong');
    expect(blackmailHook?.origin).toBe('blackmail');
    expect(blackmailHook?.sourceSecretId).toBe(secret.secretId);

    // Exactly 1 Blackmailed thought stack (no double-grant from executor + grantHook)
    const rowanAfterConfrontMem = getComponent(state, npcA.entityId, ComponentType.Memory) as MemoryComponent;
    const blackmailedThoughts = (rowanAfterConfrontMem.thoughts ?? []).filter(
      (t) => t.thoughtId === ThoughtSlot.Blackmailed
    );
    expect(blackmailedThoughts.length).toBe(1);
    expect(blackmailedThoughts[0]?.stackCount ?? 1).toBe(1);

    // Repeating grantHook on an existing unexpired hook does NOT re-stack fear/resentment
    const fearAfterConfront = getDirectedSocialAxes(state, npcA.entityId, playerId)[RelationshipAxisKey.Fear] ?? 0;
    const regrantRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: npcA.entityId,
      strength: 'strong',
      origin: 'blackmail',
      sourceSecretId: secret.secretId,
      label: blackmailHook!.label
    });
    state = regrantRes.state;
    expect(getDirectedSocialAxes(state, npcA.entityId, playerId)[RelationshipAxisKey.Fear]).toBe(fearAfterConfront);

    // Coercive actions never raise romantic encounterPositiveMomentum
    expect(getDirectedSocialEdge(state, npcA.entityId, playerId)?.encounterPositiveMomentum ?? 0).toBe(0);

    // Passive Option 1 relational axes: fear + resentment increased on target
    const rowanAxes = getDirectedSocialAxes(state, npcA.entityId, playerId);
    expect((rowanAxes[RelationshipAxisKey.Fear] ?? 0) >= 35).toBe(true);
    expect((rowanAxes[RelationshipAxisKey.Resentment] ?? 0) >= 30).toBe(true);

    // Blackmailed greeting reflects leverage diegetically
    const blackmailedOpener = composeProceduralDialogueLine(state, npcA.entityId, playerId, 'slot:greeting_opener');
    expect(blackmailedOpener.ruleId).toBe('slot_opener_blackmailed_by_listener');
    const blackmailedGreeting = composeProceduralDialogueLine(state, npcA.entityId, playerId, 'greeting');
    expect(blackmailedGreeting.text.toLowerCase()).toMatch(/keep it quiet|lower your voice/);

    // Diegetic dialogue options show natural leverage phrasing (never mechanical Weak/Strong Hook labels)
    const rowanBlackmailHub = buildProceduralHubDialogueTree(state, npcA.entityId);
    const blackmailSocialOptions = rowanBlackmailHub.nodes['hub_social_branch']?.options ?? [];
    expect(blackmailSocialOptions.some((o) => o.text.includes('Hold Their Secret Over Them'))).toBe(true);
    expect(blackmailSocialOptions.some((o) => o.text.includes('Hint at Their Secret'))).toBe(true);
    for (const opt of blackmailSocialOptions) {
      expect(opt.text).not.toMatch(/Weak Hook|Strong Hook|Press Hook/);
    }

    // Configurable timers match campaign rules.social
    expect(resolveWeakHookDurationTurns(state)).toBeGreaterThan(0);
    expect(resolveStrongHookCooldownTurns(state)).toBeGreaterThan(0);

    // Expose secret publicly -> marks secret exposed, invalidates blackmail hook, hits Rowan with exposed_my_secret,
    // and culls exposed rumors
    const exposeRes = executeSocialAction(state, playerId, npcA.entityId, 'expose_secret', {
      secretId: secret.secretId
    });
    expect(exposeRes.success).toBe(true);
    state = exposeRes.state;
    state = cullStaleAndConfirmedRumors(state);

    expect(state.socialSecrets?.[secret.secretId]?.exposed).toBe(true);
    expect(getStrongestUsableHook(state, playerId, npcA.entityId)).toBeUndefined();
    expect(state.socialHooks?.[blackmailHook!.hookId]?.consumed).toBe(true);
    expect(
      getDirectedSocialEdge(state, npcA.entityId, playerId)?.opinionModifiers.some(
        (m) => m.modifierId === OPINION_MOD_SECRET_EXPOSED_ID
      )
    ).toBe(true);
    expect(state.events.some((e) => e.type === GameEventType.SecretExposed)).toBe(true);
    const bramMemAfterExpose = getComponent(state, witnessW.entityId, ComponentType.Memory) as MemoryComponent;
    expect((bramMemAfterExpose.rumorPool ?? []).some((r) => r.secretId === secret.secretId)).toBe(false);
  });

  test('hook consumers power merchant discounts, scheme minion confession, investigation clues, tooltip privacy, DebugOverlay, and Save v3', () => {
    const base = buildDnD35eTestWorld(5464, 'N');
    let state = base.state;
    const playerId = base.playerId;

    const merchant = spawnLivingNpc(state, {
      name: 'Broker Dain',
      x: 5,
      y: 4,
      factionId: 'town',
      isShop: true
    });
    state = merchant.state;

    const minion = spawnLivingNpc(state, { name: 'Shady Fenn', x: 6, y: 4, factionId: 'town' });
    state = minion.state;
    const mastermind = spawnLivingNpc(state, { name: 'Magister Vex', x: 10, y: 10, factionId: 'town' });
    state = mastermind.state;

    state = addComponent(state, minion.entityId, {
      type: ComponentType.Agreement,
      mastermindId: mastermind.entityId,
      agreementId: 'pact_shadow_01',
      leverageUsed: 'money'
    });

    // Grant a strong favor hook on merchant (passive debt axis) and call it in for decoupled trade discount
    const basePrice = getEffectivePrice(state, 100, merchant.entityId, playerId, false);
    const merchantHookRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: merchant.entityId,
      strength: 'strong',
      origin: 'favor',
      label: 'Saved Broker Dain from bandits',
      applyRelationalAxes: true
    });
    state = merchantHookRes.state;
    const passiveFavorPrice = getEffectivePrice(state, 100, merchant.entityId, playerId, false);
    expect(passiveFavorPrice).toBeLessThanOrEqual(basePrice);

    const callInMerchant = executeSocialAction(state, playerId, merchant.entityId, 'call_in_hook', {
      useHookId: merchantHookRes.hook.hookId
    });
    expect(callInMerchant.success).toBe(true);
    state = callInMerchant.state;
    const merchantMem = getComponent(state, merchant.entityId, ComponentType.Memory) as MemoryComponent;
    expect(merchantMem.sessionMarkupModifier).toBeLessThanOrEqual(HOOK_STRONG_CALL_IN_MARKUP_DELTA);
    expect(getEffectivePrice(state, 100, merchant.entityId, playerId, false)).toBeLessThan(basePrice);

    // Strong hook enters cooldown rather than permanent consumption
    const cooledHook = state.socialHooks?.[merchantHookRes.hook.hookId];
    expect(cooledHook?.consumed).toBe(false);
    expect(cooledHook?.cooldownUntilTurn).toBeGreaterThan(state.globalTurn);
    expect(isHookUsable(cooledHook!, state.globalTurn)).toBe(false);
    expect(isHookUsable(cooledHook!, cooledHook!.cooldownUntilTurn!)).toBe(true);

    // Grant weak hook on minion and call it in -> minion confesses, AgreementComponent removed, ClueDiscovered emitted, scheme secret recorded!
    const minionHookRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: minion.entityId,
      strength: 'weak',
      origin: 'debt',
      label: 'Gambling debt owed to player'
    });
    state = minionHookRes.state;

    const callInMinion = executeSocialAction(state, playerId, minion.entityId, 'call_in_hook', {
      useHookId: minionHookRes.hook.hookId
    });
    expect(callInMinion.success).toBe(true);
    state = callInMinion.state;
    expect(getComponent(state, minion.entityId, ComponentType.Agreement)).toBeUndefined();
    expect(
      state.investigation.exposedAgreements.some(
        (a) => a.minionId === minion.entityId && a.mastermindId === mastermind.entityId
      )
    ).toBe(true);
    expect(getKnownUnexposedSecretsAbout(state, playerId, mastermind.entityId).length).toBeGreaterThanOrEqual(1);
    expect(getUsableHooksBetween(state, playerId, minion.entityId).length).toBe(0);

    // Investigation ClueDiscovered bridge also records a scheme secret automatically
    const clueState = processInvestigationEvents({
      ...state,
      events: [
        ...state.events,
        {
          type: GameEventType.ClueDiscovered,
          clueId: 'coded_ledger_01',
          sourceEntityId: minion.entityId,
          implicatesEntityId: mastermind.entityId
        }
      ]
    });
    state = clueState;
    expect(
      Object.values(state.socialSecrets ?? {}).some(
        (s) => s.subjectEntityId === mastermind.entityId && s.category === 'scheme'
      )
    ).toBe(true);

    // Diegetic tooltip audit: ZERO raw standing, favor, penance, secret, or hook leaks!
    state = addComponent(state, merchant.entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 55,
      penanceDebt: 15,
      taboosViolated: ['act:desecration']
    });
    const inspectState: GameState = {
      ...state,
      inspectMode: { active: true, x: 5, y: 4, z: 0 }
    };
    const tooltip = buildInspectTooltip(inspectState, 0, 0, 80, 40);
    const tooltipBlob = JSON.stringify(tooltip ?? {});
    expect(tooltipBlob).not.toContain('favorScore');
    expect(tooltipBlob).not.toContain('penanceDebt');
    expect(tooltipBlob).not.toContain(merchantHookRes.hook.hookId);
    expect(tooltipBlob).not.toContain('Saved Broker Dain');

    // Developer DebugOverlay renders Secrets Registry, Hooks Registry, and Player Morality/Piety/Vows
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 30,
      penanceDebt: 0,
      taboosViolated: []
    });
    const debugState: GameState = { ...state, inspectMode: inspectState.inspectMode, uiMode: UIMode.Debug };
    uiStore.requestDebugConsoleFocus({ tab: 'inspector' });
    uiStore.syncFromPresenter(debugState, false, new Set([PresentationDomain.Debug]));
    const inspectorHtml = renderToString(<DebugOverlay />);
    uiStore.requestDebugConsoleFocus({ tab: 'social' });
    const html = renderToString(<DebugOverlay />);
    uiStore.clearDebugConsoleFocus();
    expect(html).toContain('Player Morality, Piety, Standing &amp; Vows');
    expect(inspectorHtml).toContain('Religion: pelor | Favor=55 (disfavored) | Penance=15');
    expect(html).toContain('Secrets Registry');
    expect(html).toContain('Hooks Registry');

    // Save Schema v3 round-trip: preserves active secrets & strong hooks, prunes consumed weak hook, rejects v2
    const extraSecret = recordSecret(state, {
      subjectEntityId: merchant.entityId,
      category: 'taboo',
      deedTags: [DEED_TAG.Theft],
      severity: 55,
      summary: 'Broker Dain skims guild tithes.',
      knowerEntityIds: [playerId, merchant.entityId]
    });
    state = extraSecret.state;

    const serialized = serializeGameState(state);
    expect(serialized.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(CURRENT_SAVE_SCHEMA_VERSION).toBe(5);
    expect(() =>
      deserializeGameState({ ...serialized, saveSchemaVersion: 4 }, base.campaign, 'dnd35e-crypt')
    ).toThrow(IncompatibleSaveVersionError);

    const reloaded = deserializeGameState(serialized, base.campaign, 'dnd35e-crypt');
    expect(reloaded.socialSecrets?.[extraSecret.secret.secretId]).toBeDefined();
    expect(reloaded.socialHooks?.[merchantHookRes.hook.hookId]).toBeDefined();
    // Consumed weak hook on minion was pruned on save
    expect(reloaded.socialHooks?.[minionHookRes.hook.hookId]).toBeUndefined();
    expect(reloaded.nextEntityId).toBeGreaterThan(mastermind.entityId);
  });

  test('audit regressions: inline leverage check, weak hook expiry, live spend_the_night secret & no self-gossip, declarative exposure without double sin, Evil charity, static atonement & Classic piety pricing', () => {
    // 1. Live spend_the_night exclusivity breach (strict_dyad), no accomplice witness penalty, no self-gossip,
    //    declarative-only partner fallout on expose_secret, and zero double internal sin penalty.
    const dndBase = buildDnD35eTestWorld(5465, 'LG');
    let state: GameState = {
      ...dndBase.state,
      campaign: {
        ...dndBase.campaign,
        bondTypes: {
          ...DEFAULT_BOND_TYPES,
          spouse: {
            ...DEFAULT_BOND_TYPES['spouse']!,
            exclusivityClauses: DEFAULT_BOND_TYPES['spouse']!.exclusivityClauses.map((c) => ({
              ...c,
              allowedScope: 'strict_dyad' as const
            }))
          }
        },
        dialogues: {
          ...dndBase.campaign.dialogues,
          static_priest_tree: {
            id: 'static_priest_tree',
            startNodeId: 'root',
            nodes: {
              root: {
                id: 'root',
                text: 'Peace be with you.',
                options: [{ id: 'leave', text: '[Leave]' }]
              }
            }
          }
        }
      }
    };
    const playerId = dndBase.playerId;

    // Give player Religion + penanceDebt to test static priest tree atonement injection & expose_secret sin non-duplication
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 20,
      penanceDebt: 0,
      taboosViolated: []
    });

    const spouseB = spawnLivingNpc(state, { name: 'Matron Elara', x: 14, y: 14, factionId: 'town' });
    state = spouseB.state;
    const loverC = spawnLivingNpc(state, { name: 'Soren', x: 5, y: 4, factionId: 'town' });
    state = loverC.state;
    const witnessN = spawnLivingNpc(state, { name: 'Nosy Pip', x: 5, y: 5, factionId: 'town' });
    state = witnessN.state;
    const polyPartnerP = spawnLivingNpc(state, { name: 'Cassian', x: 14, y: 13, factionId: 'town' });
    state = polyPartnerP.state;

    // Player is strictly exclusive spouse to Matron Elara (far away at 14,14) and non-exclusive lover with Cassian
    state = addOrUpdateSocialBond(state, playerId, spouseB.entityId, { bondKind: 'spouse', strength: 90 });
    state = addOrUpdateSocialBond(state, spouseB.entityId, playerId, { bondKind: 'spouse', strength: 90 });
    state = addOrUpdateSocialBond(state, playerId, polyPartnerP.entityId, { bondKind: 'lover', strength: 70 });
    state = addOrUpdateSocialBond(state, polyPartnerP.entityId, playerId, { bondKind: 'lover', strength: 70 });

    // Set Soren favorable so spend_the_night passes opinion/attraction gates cleanly, with Nosy Pip in LoS
    state = adjustDirectedSocialAxis(state, loverC.entityId, playerId, RelationshipAxisKey.Affection, 80);
    state = adjustDirectedSocialAxis(state, loverC.entityId, playerId, RelationshipAxisKey.Attraction, 80);
    state = adjustDirectedSocialAxis(state, loverC.entityId, playerId, RelationshipAxisKey.Loyalty, 40);
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          lifeSim: {
            intimacyMode: 'romantic_fade',
            fertilityMode: 'biological_simulation',
            privacyMode: 'unrestricted',
            autonomyMode: 'background_autonomous'
          }
        }
      }
    };

    const nightRes = executeSocialAction(state, playerId, loverC.entityId, 'spend_the_night');
    expect(nightRes.success).toBe(true);
    state = nightRes.state;

    // Secret recorded, but consensual partner Soren is NOT penalized as scandalized witness or given rumor
    const nightSecrets = Object.values(state.socialSecrets ?? {});
    expect(nightSecrets.length).toBe(1);
    const affairSecret = nightSecrets[0]!;
    expect(affairSecret.category).toBe('exclusivity_breach');
    const sorenMem = getComponent(state, loverC.entityId, ComponentType.Memory) as MemoryComponent;
    expect((sorenMem.rumorPool ?? []).some((r) => r.secretId === affairSecret.secretId)).toBe(false);
    expect(
      getDirectedSocialEdge(state, loverC.entityId, playerId)?.opinionModifiers.some(
        (m) => m.modifierId === 'witnessed_taboo'
      )
    ).toBe(false);

    // Gossip delivery ticks must NEVER seed secret rumor back onto accomplice Soren
    for (let i = 0; i < 15; i++) {
      state = tickPendingRumors({ ...state, globalTurn: state.globalTurn + 1 });
    }
    const sorenMemAfterTicks = getComponent(state, loverC.entityId, ComponentType.Memory) as MemoryComponent;
    expect((sorenMemAfterTicks.rumorPool ?? []).some((r) => r.secretId === affairSecret.secretId)).toBe(false);

    // Even if accomplice has the rumor, processGossipIntent refuses to voluntarily leak own secret
    state = addComponent(state, loverC.entityId, {
      ...sorenMemAfterTicks,
      rumorPool: [
        ...(sorenMemAfterTicks.rumorPool ?? []),
        {
          id: `self_${affairSecret.secretId}`,
          text: affairSecret.summary,
          turnCreated: state.globalTurn,
          persistent: false,
          secretId: affairSecret.secretId,
          deedTags: affairSecret.deedTags
        }
      ]
    });
    const observerNpc = spawnLivingNpc(state, { name: 'Curious Bystander', x: 6, y: 6, factionId: 'town' });
    state = observerNpc.state;
    const sorenDlg = startDialogue(state, loverC.entityId);
    const selfGossipRes = processGossipIntent(
      { ...sorenDlg.state, activeDialogue: { ...sorenDlg.state.activeDialogue!, currentNodeId: '__hub_gossip__' } },
      { type: IntentType.Gossip, entityId: playerId }
    );
    expect(selfGossipRes.state.activeDialogue?.textOverride?.toLowerCase()).toContain('keep their tongue still');

    // Expose secret from third party -> Matron Elara (strict_dyad spouse) reacts, polyPartnerP (lover, allowedScope: 'none') does NOT,
    // and player's Religion penanceDebt is NOT incremented because skipInternalDeedChecks avoids double sin!
    state = addComponent(state, playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 20,
      penanceDebt: 0,
      taboosViolated: []
    });
    const exposeAffairRes = executeSocialAction(state, witnessN.entityId, playerId, 'expose_secret', {
      secretId: affairSecret.secretId
    });
    expect(exposeAffairRes.success).toBe(true);
    state = exposeAffairRes.state;
    const playerRelAfterExpose = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent;
    expect(playerRelAfterExpose.penanceDebt).toBe(0);
    expect(getDirectedSocialAxes(state, spouseB.entityId, playerId)[RelationshipAxisKey.Resentment] ?? 0).toBeGreaterThan(
      0
    );
    expect(getDirectedSocialEdge(state, polyPartnerP.entityId, playerId)?.opinionModifiers.length ?? 0).toBe(0);

    // 2. Weak hook inline useHookId + weak-to-strong upgrade delta + weak hook expiration
    const weakHookRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: witnessN.entityId,
      strength: 'weak',
      origin: 'favor',
      label: 'Helped Nosy Pip find lost satchel'
    });
    state = weakHookRes.state;
    const debtWeak = getDirectedSocialAxes(state, witnessN.entityId, playerId)[RelationshipAxisKey.Debt] ?? 0;

    // Upgrading weak -> strong adds ONLY incremental debt delta (not full +45 on top of +25)
    const upgradedRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: witnessN.entityId,
      strength: 'strong',
      origin: 'favor',
      label: 'Saved Nosy Pip from ambusher'
    });
    state = upgradedRes.state;
    expect(upgradedRes.upgraded).toBe(true);
    const debtUpgraded = getDirectedSocialAxes(state, witnessN.entityId, playerId)[RelationshipAxisKey.Debt] ?? 0;
    expect(debtUpgraded - debtWeak).toBe(20);

    // Inline useHookId consumes a weak hook on persuade
    const freshWeakRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: observerNpc.entityId,
      strength: 'weak',
      origin: 'debt',
      label: 'Paid observer bar tab'
    });
    state = freshWeakRes.state;
    const persuadeLeveraged = executeSocialAction(state, playerId, observerNpc.entityId, 'persuade', {
      useHookId: freshWeakRes.hook.hookId
    });
    expect(persuadeLeveraged.outcome).not.toBe('blocked');
    state = persuadeLeveraged.state;
    expect(state.socialHooks?.[freshWeakRes.hook.hookId]?.consumed).toBe(true);

    // Expiring weak hook becomes unusable once globalTurn >= expiresAtTurn
    const expiringWeakRes = grantHook(state, {
      holderEntityId: playerId,
      targetEntityId: observerNpc.entityId,
      strength: 'weak',
      origin: 'oath',
      label: 'Short-lived witness oath'
    });
    state = expiringWeakRes.state;
    const expTurn = expiringWeakRes.hook.expiresAtTurn!;
    expect(isHookUsable(expiringWeakRes.hook, expTurn - 1)).toBe(true);
    expect(isHookUsable(expiringWeakRes.hook, expTurn)).toBe(false);

    // 3. Static clergy dialogue injects [Seek Counsel on Atonement], diegetic religion logs hide raw numbers
    const priestStatic = spawnLivingNpc(state, {
      name: 'Abbess Mira',
      x: 7,
      y: 4,
      factionId: 'town',
      tags: ['humanoid', 'clergy'],
      deityId: 'pelor',
      favorScore: 40
    });
    state = priestStatic.state;
    const msgCountBeforeRel = state.messages.length;
    state = recordTabooViolation(state, playerId, 'act:oath_breach', 10, 'pelor');
    const staticTree = resolveDialogueTree(state, 'static_priest_tree', priestStatic.entityId)!;
    const staticStartOptions = staticTree.nodes[staticTree.startNodeId]?.options ?? [];
    expect(staticStartOptions.some((o) => o.id === 'hub_root_atonement_counsel')).toBe(true);

    const atoneLogRes = atonePenanceAtAltar(state, playerId, 5, 0);
    state = atoneLogRes.state;
    const fullAtoneRes = atonePenanceAtAltar(state, playerId);
    state = fullAtoneRes.state;
    const relLogs = state.messages.slice(msgCountBeforeRel).map((m) => m.text);
    for (const line of relLogs) {
      expect(line).not.toMatch(/\d+/);
    }

    // 4. Evil D&D 3.5e actor performing DEED_TAG.Charity loses favor (never net +2!)
    const evilWorld = buildDnD35eTestWorld(5466, 'LE');
    let evilState = addComponent(evilWorld.state, evilWorld.playerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'asmodeus',
      favorScore: 20,
      penanceDebt: 0,
      taboosViolated: []
    });
    evilState = evaluateWitnessedDeed(evilState, {
      actorId: evilWorld.playerId,
      deedTags: [DEED_TAG.Charity],
      severity: 30,
      polarity: 'positive',
      requireLoSWitnesses: false,
      createSecretIfUnexposed: false
    }).state;
    const evilRelAfterCharity = getComponent(evilState, evilWorld.playerId, ComponentType.Religion) as ReligionComponent;
    expect(evilRelAfterCharity.favorScore).toBeLessThan(20);

    // 5. Classic ruleset (`default` campaign) shared-deity piety shifts getEffectivePrice cleanly
    const classicCampaign = loadCampaignFromDisk('default');
    let classicState = buildOpenTestRoom(buildGameState(classicCampaign, 5467));
    const classicPlayerId = classicState.entities.find((id) => getComponent(classicState, id, ComponentType.Player) !== undefined)!;
    classicState = addComponent(classicState, classicPlayerId, createDefaultMemoryComponent());
    classicState = addComponent(classicState, classicPlayerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'sun_god',
      favorScore: 0,
      penanceDebt: 0,
      taboosViolated: []
    });
    const classicShop = spawnLivingNpc(classicState, {
      name: 'Classic Priest Merchant',
      x: 5,
      y: 4,
      factionId: 'neutral',
      deityId: 'sun_god',
      favorScore: 30,
      isShop: true
    });
    classicState = classicShop.state;
    const classicNeutralPrice = getEffectivePrice(classicState, 100, classicShop.entityId, classicPlayerId, false);
    classicState = addComponent(classicState, classicPlayerId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'sun_god',
      favorScore: 65,
      penanceDebt: 0,
      taboosViolated: []
    });
    const classicChosenPrice = getEffectivePrice(classicState, 100, classicShop.entityId, classicPlayerId, false);
    expect(classicChosenPrice).toBeLessThan(classicNeutralPrice);
  });
});
