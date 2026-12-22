import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { renderToString } from 'preact-render-to-string';
import { RelationshipAxisKey } from '../../src/constants/personality.constants.ts';
import { CURRENT_SAVE_SCHEMA_VERSION } from '../../src/constants/save.constants.ts';
import {
  BOND_ROLE_TAG_KIN,
  BOND_ROLE_TAG_SECRET,
  GRUDGE_OPINION_PENALTY,
  InterpersonalQuadrant,
  STAT_TARGET_GRUDGE_FORGIVENESS_THRESHOLD,
  STAT_TARGET_GRUDGE_OPINION_PENALTY,
  TAG_DEATH_SOUL_DESTROYED
} from '../../src/constants/social.constants.ts';
import { ResponseCurveKind, UtilityConsiderationKind } from '../../src/constants/schedule.constants.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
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
import {
  evaluateDnD35eTradePriceModifier,
  resolveDnD35eTradeSocialSkill
} from '../../src/rulesets/dnd35e/skills/trade_social_checks.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import {
  getDeceasedActorRecord,
  restoreDeceasedActorToWorld
} from '../../src/systems/deceased_archive.system.ts';
import { getVisibleHostileEntityIds, updateExploredTiles } from '../../src/systems/map.system.ts';
import { getWillingnessToShare } from '../../src/systems/social.system.ts';
import {
  computeDirectedOpinion,
  reconcileGrudgeIfForgiven,
  resolveEffectiveActorAttitude,
  resolveEffectiveGrudgePolicy,
  resolveInterpersonalQuadrant
} from '../../src/systems/social/opinion_calculator.ts';
import {
  addOpinionModifier,
  addOrUpdateSocialBond,
  adjustDirectedSocialAxis,
  evaluateOpinionModifierValue,
  getDirectedSocialAxes,
  getDirectedSocialEdge,
  getDiscoveredSocialInsight,
  hasAnySocialGraphReferenceTo,
  recordDiscoveredSocialInsight
} from '../../src/systems/social/social_graph.system.ts';
import { applyConsequence, evaluateCondition } from '../../src/systems/trigger.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  type AIComponent,
  type AttitudeComponent,
  ComponentType,
  type CorpseComponent,
  type FighterComponent,
  type MemoryComponent,
  type PositionComponent,
  type PreferencesComponent,
  type ReligionComponent,
  type SocialGraphComponent,
  type StatusEffectsComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import { GameEventType } from '../../src/types/events.types.ts';
import { type EntityId, type GameState, UIMode } from '../../src/types/game-state.types.ts';
import type { ChunkedWorldGrid } from '../../src/types/world-chunk.types.ts';
import { isHostile } from '../../src/utils/faction.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDnD35eCryptTestState(seed: number = 5401): {
  readonly state: GameState;
  readonly campaign: CampaignData;
  readonly playerId: EntityId;
} {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  let state = buildGameState(campaign, seed);
  const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
  const draft: CharacterCreationDraft = {
    characterName: 'Alden',
    raceId: 'human',
    classId: 'fighter',
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 12, wis: 10, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: ['power_attack', 'cleave'],
    knownSpells: [],
    equipmentPackageId: 'custom',
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  return { state, campaign, playerId };
}

function spawnNamedDnD35eActor(
  state: GameState,
  name: string,
  x: number,
  y: number,
  factionId: string = 'neutral'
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
  return { state: next, entityId };
}

describe('Phase 54 / Milestone 204: Sparse Pairwise SocialGraph, Opinion Ledger, Grudge Interop, Deceased Archive & Insight Gating', () => {
  beforeEach(() => {
    clearInputQueue();
    uiStore.reset();
  });

  afterEach(() => {
    clearInputQueue();
    uiStore.reset();
  });

  test('1. Sparse pairwise asymmetry, NPC-to-NPC edges, linear daily decay, stacking, and willingness-to-share', () => {
    const base = buildDnD35eCryptTestState(5401);
    let state = base.state;
    const alice = spawnNamedDnD35eActor(state, 'Alice the Guard', 4, 4, 'town');
    state = alice.state;
    const bob = spawnNamedDnD35eActor(state, 'Bob the Blacksmith', 5, 4, 'town');
    state = bob.state;

    // Sparse invariant: untouched pairs allocate zero edges.
    expect(getDirectedSocialEdge(state, alice.entityId, bob.entityId)).toBeUndefined();
    expect(getDirectedSocialAxes(state, alice.entityId, bob.entityId)).toEqual({});

    // Directed asymmetry: Alice admires Bob; Bob resents Alice.
    state = adjustDirectedSocialAxis(state, alice.entityId, bob.entityId, RelationshipAxisKey.Loyalty, 60);
    state = adjustDirectedSocialAxis(state, alice.entityId, bob.entityId, RelationshipAxisKey.Affection, 45);
    state = adjustDirectedSocialAxis(state, bob.entityId, alice.entityId, RelationshipAxisKey.Resentment, 70);

    expect(getDirectedSocialAxes(state, alice.entityId, bob.entityId)[RelationshipAxisKey.Loyalty]).toBe(60);
    expect(getDirectedSocialAxes(state, bob.entityId, alice.entityId)[RelationshipAxisKey.Loyalty]).toBeUndefined();
    expect(getDirectedSocialAxes(state, bob.entityId, alice.entityId)[RelationshipAxisKey.Resentment]).toBe(70);

    // getWillingnessToShare evaluates directed axes for any actor pair (not player-only).
    expect(getWillingnessToShare(state, alice.entityId, bob.entityId)).toBeGreaterThan(
      getWillingnessToShare(state, bob.entityId, alice.entityId)
    );

    // Opinion modifier stacking up to maxStacks & linear daily decay without sign flip.
    state = addOpinionModifier(state, alice.entityId, bob.entityId, {
      modifierId: 'shared_watch',
      label: 'Stood watch together',
      value: 10,
      maxStacks: 2,
      decayPerDay: 5,
      durationTurns: 200000
    });
    state = addOpinionModifier(state, alice.entityId, bob.entityId, {
      modifierId: 'shared_watch',
      label: 'Stood watch together',
      value: 10,
      maxStacks: 2,
      decayPerDay: 5,
      durationTurns: 200000
    });
    // Third stack caps at maxStacks = 2
    state = addOpinionModifier(state, alice.entityId, bob.entityId, {
      modifierId: 'shared_watch',
      label: 'Stood watch together',
      value: 10,
      maxStacks: 2,
      decayPerDay: 5,
      durationTurns: 200000
    });

    const edge = getDirectedSocialEdge(state, alice.entityId, bob.entityId)!;
    const mod = edge.opinionModifiers.find((m) => m.modifierId === 'shared_watch')!;
    expect(mod.stackCount).toBe(2);

    const turnsPerDay = getTurnsPerDay(state);
    expect(evaluateOpinionModifierValue(mod, state.globalTurn, turnsPerDay)).toBe(20);
    // After 2 days at 5/day decay -> +10
    expect(evaluateOpinionModifierValue(mod, state.globalTurn + turnsPerDay * 2, turnsPerDay)).toBe(10);
    // After 10 days -> decays smoothly to 0 and NEVER flips negative
    expect(evaluateOpinionModifierValue(mod, state.globalTurn + turnsPerDay * 10, turnsPerDay)).toBe(0);
  });

  test('2. 4-Quadrant Interpersonal Matrix, custom campaign axis weights, and itemized opinion breakdown', () => {
    expect(
      resolveInterpersonalQuadrant({
        [RelationshipAxisKey.Affection]: 75,
        [RelationshipAxisKey.Attraction]: 65,
        [RelationshipAxisKey.Resentment]: 5
      })
    ).toBe(InterpersonalQuadrant.RomanticDevotion);

    expect(
      resolveInterpersonalQuadrant({
        [RelationshipAxisKey.Affection]: -50,
        [RelationshipAxisKey.Attraction]: 70,
        [RelationshipAxisKey.Resentment]: 70
      })
    ).toBe(InterpersonalQuadrant.AntagonisticIntimacy);

    expect(
      resolveInterpersonalQuadrant({
        [RelationshipAxisKey.Affection]: 80,
        [RelationshipAxisKey.Attraction]: 5
      })
    ).toBe(InterpersonalQuadrant.PlatonicKinship);

    expect(
      resolveInterpersonalQuadrant({
        [RelationshipAxisKey.Fear]: 75,
        [RelationshipAxisKey.Affection]: 0
      })
    ).toBe(InterpersonalQuadrant.CoerciveDominance);

    expect(resolveInterpersonalQuadrant({ [RelationshipAxisKey.Respect]: 10 })).toBe(InterpersonalQuadrant.Neutral);

    // Custom open campaign axis (`obedience`) weighted via rules.social.axisOpinionWeights + preferences/values/bonds breakdown
    const base = buildDnD35eCryptTestState(5402);
    let state: GameState = {
      ...base.state,
      campaign: {
        ...base.state.campaign,
        rules: {
          ...base.state.campaign.rules,
          social: {
            axisOpinionWeights: { obedience: 0.4 }
          }
        }
      }
    };
    const obs = spawnNamedDnD35eActor(state, 'Inquisitor Vane', 4, 4, 'town');
    state = obs.state;
    const subj = spawnNamedDnD35eActor(state, 'Acolyte Mara', 5, 4, 'town');
    state = subj.state;

    state = addComponent(state, obs.entityId, {
      type: ComponentType.Memory,
      factionStandings: {},
      grudges: [],
      facts: [],
      knowledge: {},
      values: { honor: 40 },
      facets: { bravery: 80 }
    } as MemoryComponent);
    state = addComponent(state, subj.entityId, {
      type: ComponentType.Memory,
      factionStandings: {},
      grudges: [],
      facts: [],
      knowledge: {},
      values: { honor: 40 },
      facets: { bravery: 80 }
    } as MemoryComponent);
    state = addComponent(state, obs.entityId, {
      type: ComponentType.Preferences,
      tagAffinities: { 'trait:devout': 50 },
      tabooTags: [],
      attractionTags: ['trait:devout'],
      excludedAttractionTags: []
    } as PreferencesComponent);
    state = addComponent(state, subj.entityId, {
      type: ComponentType.Tags,
      tags: ['trait:devout']
    } as TagsComponent);

    state = adjustDirectedSocialAxis(state, obs.entityId, subj.entityId, 'obedience', 50);
    state = addOrUpdateSocialBond(state, obs.entityId, subj.entityId, {
      bondKind: 'mentor',
      strength: 60
    });

    const opinion = computeDirectedOpinion(state, obs.entityId, subj.entityId);
    expect(opinion.breakdown.some((b) => b.sourceId === 'axis:obedience' && b.value === 20)).toBe(true);
    expect(opinion.breakdown.some((b) => b.category === 'values' && b.value > 0)).toBe(true);
    expect(opinion.breakdown.some((b) => b.category === 'facets' && b.value > 0)).toBe(true);
    expect(opinion.breakdown.some((b) => b.category === 'preference' && b.value > 0)).toBe(true);
    expect(opinion.breakdown.some((b) => b.category === 'bond' && b.value > 0)).toBe(true);
    expect(opinion.total).toBeGreaterThan(30);
  });

  test('3. Grudge <-> Attitude two-way interoperability, non-destructive Charm magic floor & D&D 3.5e trade price, and permanent forgiveness', () => {
    const base = buildDnD35eCryptTestState(5403);
    let state = base.state;
    const playerId = base.playerId;

    const merchant = spawnNamedDnD35eActor(state, 'Bram the Merchant', 4, 4, 'neutral');
    state = merchant.state;
    const bystander = spawnNamedDnD35eActor(state, 'Bystander Pip', 6, 4, 'neutral');
    state = bystander.state;

    // Baseline indifferent merchant
    const baselineAtt = resolveEffectiveActorAttitude(state, merchant.entityId, playerId);
    expect(baselineAtt.attitude).toBe('indifferent');

    // Give merchant a personal grudge against the player -> -50 penalty + attitude stepped down to hostile
    const mem = getComponent(state, merchant.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, merchant.entityId, {
      ...mem,
      grudges: [...mem.grudges, String(playerId)]
    });
    state = addComponent(state, merchant.entityId, {
      type: ComponentType.Attitude,
      attitude: 'hostile'
    } as AttitudeComponent);

    const grudgedAtt = resolveEffectiveActorAttitude(state, merchant.entityId, playerId);
    expect(grudgedAtt.hasGrudge).toBe(true);
    expect(grudgedAtt.opinion.breakdown.some((b) => b.category === 'grudge' && b.value === GRUDGE_OPINION_PENALTY)).toBe(
      true
    );
    expect(grudgedAtt.attitude).toBe('hostile');

    const hostileTrade = evaluateDnD35eTradePriceModifier(state, {
      shopEntityId: merchant.entityId,
      buyerEntityId: playerId,
      isSellingToShop: false
    });
    expect(hostileTrade.markupDelta).toBeGreaterThan(0);

    // Apply temporary D&D 3.5e `charmed` status sourced by the player:
    // Lifts effective attitude to 'friendly' ONLY toward the caster, improves trade price,
    // preserves hostile baseAttitude, and NEVER clears the underlying grudge.
    state = addComponent(state, merchant.entityId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'charmed',
          linkedConditionId: 'charmed',
          displayName: 'Charm Person',
          duration: 100,
          sourceEntityId: playerId
        }
      ]
    } as StatusEffectsComponent);

    const charmedAtt = resolveEffectiveActorAttitude(state, merchant.entityId, playerId);
    expect(charmedAtt.attitude).toBe('friendly');
    expect(charmedAtt.baseAttitude).toBe('hostile');
    expect(charmedAtt.magicFloorApplied).toBe('friendly');
    expect(charmedAtt.hasGrudge).toBe(true);

    const charmedTrade = evaluateDnD35eTradePriceModifier(state, {
      shopEntityId: merchant.entityId,
      buyerEntityId: playerId,
      isSellingToShop: false
    });
    expect(charmedTrade.markupDelta).toBeLessThan(hostileTrade.markupDelta);

    // Source-only protection: Charm cast by player does NOT lift merchant's attitude toward a bystander!
    state = adjustDirectedSocialAxis(state, merchant.entityId, bystander.entityId, RelationshipAxisKey.Resentment, 100);
    const bystanderAtt = resolveEffectiveActorAttitude(state, merchant.entityId, bystander.entityId);
    expect(bystanderAtt.magicFloorApplied).toBeUndefined();
    expect(bystanderAtt.attitude).toBe('hostile');

    // Strip temporary charm and build genuine permanent goodwill -> reconcileGrudgeIfForgiven clears grudge & hostility!
    state = addComponent(state, merchant.entityId, {
      type: ComponentType.StatusEffects,
      activeEffects: []
    } as StatusEffectsComponent);
    state = adjustDirectedSocialAxis(state, merchant.entityId, playerId, RelationshipAxisKey.Affection, 80);
    state = adjustDirectedSocialAxis(state, merchant.entityId, playerId, RelationshipAxisKey.Loyalty, 60);
    state = reconcileGrudgeIfForgiven(state, merchant.entityId, playerId);

    const forgivenMem = getComponent(state, merchant.entityId, ComponentType.Memory) as MemoryComponent;
    expect(forgivenMem.grudges).not.toContain(playerId);
    const forgivenAtt = resolveEffectiveActorAttitude(state, merchant.entityId, playerId);
    expect(forgivenAtt.hasGrudge).toBe(false);
    expect(forgivenAtt.attitude === 'friendly' || forgivenAtt.attitude === 'helpful').toBe(true);
    expect(isHostile(state, merchant.entityId, playerId)).toBe(false);
  });

  test('4. Death Disposition / Afterlife routing, normalized deceasedActors archive, Corpse link, Save Schema v2 & exact-ID Resurrection', () => {
    const base = buildDnD35eCryptTestState(5404);
    let state = base.state;
    const playerId = base.playerId;

    // 4a. Mortal bonded relative with ReligionComponent & D&D 3.5e alignment
    const brother = spawnNamedDnD35eActor(state, 'Garrick the Brother', 4, 4, 'town');
    state = brother.state;
    const sister = spawnNamedDnD35eActor(state, 'Lyra the Sister', 5, 4, 'town');
    state = sister.state;

    state = addComponent(state, brother.entityId, {
      type: ComponentType.Religion,
      deityOrPatronId: 'pelor',
      favorScore: 20,
      penanceDebt: 0,
      taboosViolated: []
    } as ReligionComponent);
    const brotherDnd = getDnD35EntityData(state, brother.entityId);
    state = setDnD35EntityData(state, brother.entityId, {
      ...brotherDnd,
      creatureType: 'humanoid',
      alignment: 'NG'
    });

    state = addOrUpdateSocialBond(state, sister.entityId, brother.entityId, {
      bondKind: 'sibling',
      strength: 90,
      roleTags: [BOND_ROLE_TAG_KIN]
    });

    // 4b. Summoned creature -> banished_native_plane (no corpse, not archived)
    const summon = spawnNamedDnD35eActor(state, 'Celestial Badger', 7, 4, 'player');
    state = summon.state;
    state = addComponent(state, summon.entityId, { type: ComponentType.Tags, tags: ['summoned'] } as TagsComponent);

    // 4c. Soul-destroyed creature -> soul_destroyed (archived, resurrectable: false)
    const doomed = spawnNamedDnD35eActor(state, 'Barghest Victim', 8, 4, 'neutral');
    state = doomed.state;
    state = addComponent(state, doomed.entityId, {
      type: ComponentType.Tags,
      tags: [TAG_DEATH_SOUL_DESTROYED]
    } as TagsComponent);

    // 4d. Unbonded insignificant acquaintance -> pruned on save once dead
    const stranger = spawnNamedDnD35eActor(state, 'Random Bandit', 9, 4, 'monsters');
    state = stranger.state;
    state = adjustDirectedSocialAxis(state, sister.entityId, stranger.entityId, RelationshipAxisKey.Respect, 5);

    // Kill all 4 through live processDeathSystem
    for (const victimId of [brother.entityId, summon.entityId, doomed.entityId, stranger.entityId]) {
      state = addComponent(state, victimId, {
        type: ComponentType.Death,
        cause: 'slain in combat',
        killerId: playerId
      });
    }
    state = processDeathSystem(state);

    // Verify Garrick's corpse carries sourceEntityId, sister's edge carries targetMemorial, and Garrick is archived in afterlife
    const corpses = state.entities
      .map((id) => ({ id, comp: getComponent(state, id, ComponentType.Corpse) as CorpseComponent | undefined }))
      .filter((entry) => entry.comp !== undefined);
    const brotherCorpse = corpses.find((c) => c.comp?.sourceEntityId === brother.entityId);
    expect(brotherCorpse).toBeDefined();
    expect(corpses.some((c) => c.comp?.sourceEntityId === summon.entityId)).toBe(false);

    const sisterEdgeToBrother = getDirectedSocialEdge(state, sister.entityId, brother.entityId);
    expect(sisterEdgeToBrother?.targetMemorial).toBeDefined();
    expect(sisterEdgeToBrother?.targetMemorial?.disposition).toBe('afterlife');
    expect(sisterEdgeToBrother?.targetMemorial?.afterlifeDestinationId).toBe('deity:pelor');
    expect(sisterEdgeToBrother?.targetMemorial?.killerEntityId).toBe(playerId);

    const archivedBrother = getDeceasedActorRecord(state, brother.entityId);
    expect(archivedBrother).toBeDefined();
    expect(archivedBrother?.resurrectable).toBe(true);
    expect(archivedBrother?.disposition).toBe('afterlife');
    expect(archivedBrother?.afterlifeDestinationId).toBe('deity:pelor');

    expect(getDeceasedActorRecord(state, summon.entityId)).toBeUndefined();
    const archivedDoomed = getDeceasedActorRecord(state, doomed.entityId);
    expect(archivedDoomed?.disposition).toBe('soul_destroyed');
    expect(archivedDoomed?.resurrectable).toBe(false);

    // Save Schema v2 round-trip: preserves bonded memorial + deceasedActors, prunes insignificant unbonded dead edge,
    // advances computeSafeNextEntityId strictly past archived IDs, and rejects v1 saves.
    const serialized = serializeGameState(state);
    expect(serialized.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(serialized.deceasedActors?.[String(brother.entityId)]).toBeDefined();

    expect(() =>
      deserializeGameState({ ...serialized, saveSchemaVersion: 1 }, base.campaign, 'dnd35e-crypt')
    ).toThrow(IncompatibleSaveVersionError);
    expect(() =>
      deserializeGameState({ ...serialized, saveSchemaVersion: 2 }, base.campaign, 'dnd35e-crypt')
    ).toThrow(IncompatibleSaveVersionError);

    let loaded = deserializeGameState(serialized, base.campaign, 'dnd35e-crypt');
    expect(getDirectedSocialEdge(loaded, sister.entityId, brother.entityId)?.targetMemorial).toBeDefined();
    expect(getDirectedSocialEdge(loaded, sister.entityId, stranger.entityId)).toBeUndefined();
    expect(getDeceasedActorRecord(loaded, brother.entityId)).toBeDefined();
    expect(loaded.nextEntityId).toBeGreaterThan(Math.max(brother.entityId, doomed.entityId));

    // Standard resurrection rejects soul_destroyed unless Wish/True Resurrection bypass is passed
    const failedRevive = restoreDeceasedActorToWorld(loaded, doomed.entityId, { x: 8, y: 4 });
    expect(failedRevive.restored).toBe(false);
    const wishRevive = restoreDeceasedActorToWorld(loaded, doomed.entityId, { x: 8, y: 4 }, {
      bypassResurrectableCheck: true
    });
    expect(wishRevive.restored).toBe(true);

    // Resurrect Garrick on his EXACT original EntityId -> restores living actor, removes archive & corpse, clears sister's targetMemorial!
    const revived = restoreDeceasedActorToWorld(loaded, brother.entityId, { x: 4, y: 5 }, { removeCorpse: true });
    expect(revived.restored).toBe(true);
    loaded = revived.state;

    expect(loaded.entities).toContain(brother.entityId);
    expect(getDeceasedActorRecord(loaded, brother.entityId)).toBeUndefined();
    expect(getDirectedSocialEdge(loaded, sister.entityId, brother.entityId)?.targetMemorial).toBeUndefined();
    expect(getDirectedSocialEdge(loaded, sister.entityId, brother.entityId)?.bonds[0]?.bondKind).toBe('sibling');
    const restoredPos = getComponent(loaded, brother.entityId, ComponentType.Position) as PositionComponent | undefined;
    expect(restoredPos?.x).toBe(4);
    expect(restoredPos?.y).toBe(5);
    const restoredFighter = getComponent(loaded, brother.entityId, ComponentType.Fighter) as
      | FighterComponent
      | undefined;
    expect((restoredFighter?.hp ?? 0) > 0).toBe(true);
    expect(getDnD35EntityData(loaded, brother.entityId).alignment).toBe('NG');
  });

  test('5. Cartridge-gated diegetic Inspect Tooltip vs Developer DebugOverlay Preact SSR', () => {
    const base = buildDnD35eCryptTestState(5405);
    let state = base.state;
    const playerId = base.playerId;

    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    const npcX = playerPos.x + 1;
    const npcY = playerPos.y;

    const npc = spawnNamedDnD35eActor(state, 'Lady Evelyn', npcX, npcY, 'town');
    state = npc.state;
    const brother = spawnNamedDnD35eActor(state, 'Lord Cedric', npcX + 1, npcY, 'town');
    state = brother.state;
    const secretLover = spawnNamedDnD35eActor(state, 'Captain Thorne', npcX + 2, npcY, 'town');
    state = secretLover.state;

    // Make map explored for inspect tooltip
    state = {
      ...state,
      map: { ...state.map, isFullyExplored: true }
    };

    // Give Lady Evelyn RomanticDevotion toward player, a direct bond, a key motive, a public kin bond (deceased), and a secret bond
    state = adjustDirectedSocialAxis(state, npc.entityId, playerId, RelationshipAxisKey.Affection, 75);
    state = adjustDirectedSocialAxis(state, npc.entityId, playerId, RelationshipAxisKey.Attraction, 70);
    state = addOrUpdateSocialBond(state, npc.entityId, playerId, { bondKind: 'confidant', strength: 60 });
    state = addOpinionModifier(state, npc.entityId, playerId, {
      modifierId: 'saved_estate',
      label: 'Saved her estate',
      value: 25
    });
    state = addOrUpdateSocialBond(state, npc.entityId, brother.entityId, {
      bondKind: 'sibling',
      strength: 85,
      roleTags: [BOND_ROLE_TAG_KIN]
    });
    state = addOrUpdateSocialBond(state, npc.entityId, secretLover.entityId, {
      bondKind: 'secret_lover',
      strength: 80,
      roleTags: [BOND_ROLE_TAG_SECRET]
    });

    // Kill Lord Cedric so he appears as a Deceased memorial tie + in the Deceased Soul Archive
    state = addComponent(state, brother.entityId, {
      type: ComponentType.Death,
      cause: 'duel',
      killerId: playerId
    });
    state = processDeathSystem(state);

    const inspectState = (s: GameState): GameState => ({
      ...s,
      inspectMode: { active: true, x: npcX, y: npcY, z: 0 }
    });

    const formatTooltipLines = (dto: ReturnType<typeof buildInspectTooltip>): string =>
      dto.sections.map((s) => (s.label ? `${s.label}: ${s.value}` : s.value)).join('\n');

    // 5a. Untrained low-WIS observer (Sense Motive Take-10 = 10 < 15, Knowledge Local untrained)
    const dtoLow = buildInspectTooltip(inspectState(state), 0, 0, 80, 40);
    const lowText = formatTooltipLines(dtoLow);
    expect(lowText).toContain('Disposition:');
    expect(lowText).toContain('Bonds:');
    expect(lowText).toContain('Confidant');
    expect(lowText).not.toContain('Impression:');
    expect(lowText).not.toContain('Key Motives:');
    expect(lowText).not.toContain('Kin / Ties:');
    expect(lowText).not.toContain('Captain Thorne');
    // Diegetic invariant: NEVER leak raw numeric scores in player tooltip
    expect(lowText).not.toContain('75');
    expect(lowText).not.toContain('+25');

    // 5b. Sense Motive +6 (Take-10 = 16 >= 15, < 20): unlocks Impression, NOT Key Motives
    const dndPlayer = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...dndPlayer,
      skillRanks: { ...dndPlayer.skillRanks, sense_motive: 6 }
    });
    const dtoMid = buildInspectTooltip(inspectState(state), 0, 0, 80, 40);
    const midText = formatTooltipLines(dtoMid);
    expect(midText).toContain('Impression:');
    expect(midText).not.toContain('Key Motives:');

    // 5c. Sense Motive +11 (Take-10 = 21 >= 20) + Knowledge (Local) +5 (Take-10 = 16 >= 15):
    // Unlocks diegetic Key Motives (labels only, zero numbers) + public Deceased Kin bond, STILL hides 'secret' bond!
    state = setDnD35EntityData(state, playerId, {
      ...getDnD35EntityData(state, playerId),
      skillRanks: { ...dndPlayer.skillRanks, sense_motive: 11, knowledge_local: 5 }
    });
    const dtoHigh = buildInspectTooltip(inspectState(state), 0, 0, 80, 40);
    const highText = formatTooltipLines(dtoHigh);
    expect(highText).toContain('Impression:');
    expect(highText).toContain('Key Motives:');
    expect(highText).toContain('Kin / Ties:');
    expect(highText).toContain('Lord Cedric (Deceased)');
    expect(highText).not.toContain('Captain Thorne');
    expect(highText).not.toContain('+25');

    // 5d. Persisted discovery unlocks the secret bond for normal inspection
    state = recordDiscoveredSocialInsight(state, playerId, npc.entityId, {
      discoveredThirdPartyTargetIds: [secretLover.entityId],
      source: 'investigation'
    });
    const dtoDiscovered = buildInspectTooltip(inspectState(state), 0, 0, 80, 40);
    const discText = formatTooltipLines(dtoDiscovered);
    expect(discText).toContain('Captain Thorne');

    // 5e. Developer DebugOverlay Preact SSR bypasses insight gating & shows raw opinion, [SECRET] bond, memorial & Deceased Soul Archive
    const debugState: GameState = {
      ...inspectState(state),
      uiMode: UIMode.Debug
    };
    uiStore.requestDebugConsoleFocus({ tab: 'inspector' });
    uiStore.syncFromPresenter(debugState, false, new Set([PresentationDomain.Debug]));
    const inspectorHtml = renderToString(<DebugOverlay />);
    expect(inspectorHtml).toContain('Social vs Player:');
    expect(inspectorHtml).toContain('Lady Evelyn');
    expect(inspectorHtml).toContain('Saved her estate');
    expect(inspectorHtml).toContain('[SECRET]');

    uiStore.requestDebugConsoleFocus({ tab: 'social' });
    const socialHtml = renderToString(<DebugOverlay />);
    uiStore.clearDebugConsoleFocus();
    expect(socialHtml).toContain('Deceased / Afterlife Soul Archive');
    expect(socialHtml).toContain('Lord Cedric');
  });

  test('6. Audit hardening: Friendly+Grudge single-step (no double-penalty), Charmed hostility/FOV SPOC, strict sourceOnly, scripted traitor preservation, Diplomacy SocialGraph & Cartridge grudge policy', () => {
    const base = buildDnD35eCryptTestState(5406);
    let state = base.state;
    const playerId = base.playerId;

    // 6a. Friendly actor (+30 ungrudged) with a personal grudge steps down to 'indifferent' (NOT double-slammed to 'hostile')
    const friend = spawnNamedDnD35eActor(state, 'Warm Friend', 4, 4, 'neutral');
    state = friend.state;
    state = adjustDirectedSocialAxis(state, friend.entityId, playerId, RelationshipAxisKey.Affection, 60); // +30 opinion -> friendly
    const friendMem = getComponent(state, friend.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, friend.entityId, {
      ...friendMem,
      grudges: [...friendMem.grudges, String(playerId)]
    });
    const friendGrudgeAtt = resolveEffectiveActorAttitude(state, friend.entityId, playerId);
    expect(friendGrudgeAtt.attitude).toBe('indifferent');
    expect(isHostile(state, friend.entityId, playerId)).toBe(false);

    // 6b. Hostile grudged enemy Charmed by player -> isHostile() === false & excluded from getVisibleHostileEntityIds()
    const raider = spawnNamedDnD35eActor(state, 'Grudged Raider', 5, 4, 'neutral');
    state = raider.state;
    state = addComponent(state, raider.entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
    const raiderMem = getComponent(state, raider.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, raider.entityId, {
      ...raiderMem,
      grudges: [...raiderMem.grudges, String(playerId)]
    });
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 4, y: 5 });
    state = updateExploredTiles({ ...state, fovNeedsUpdate: true });
    expect(isHostile(state, raider.entityId, playerId)).toBe(true);
    expect(getVisibleHostileEntityIds(state)).toContain(raider.entityId);

    // Strict sourceOnly guard: charmed effect missing sourceEntityId must NOT lift hostility!
    state = addComponent(state, raider.entityId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'charmed',
          linkedConditionId: 'charmed',
          displayName: 'Charm Person',
          duration: 50
        }
      ]
    } as StatusEffectsComponent);
    expect(resolveEffectiveActorAttitude(state, raider.entityId, playerId).magicFloorApplied).toBeUndefined();
    expect(isHostile(state, raider.entityId, playerId)).toBe(true);

    // Properly sourced Charm by player lifts hostility everywhere (faction.ts + visible hostiles)
    state = addComponent(state, raider.entityId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        {
          effectId: 'charmed',
          linkedConditionId: 'charmed',
          displayName: 'Charm Person',
          duration: 50,
          sourceEntityId: playerId
        }
      ]
    } as StatusEffectsComponent);
    expect(isHostile(state, raider.entityId, playerId)).toBe(false);
    expect(isHostile(state, playerId, raider.entityId)).toBe(false);
    expect(getVisibleHostileEntityIds(state)).not.toContain(raider.entityId);

    // 6c. Scripted hostile traitor in allied 'town' faction stays 'hostile' (not overwritten by Allied faction +15)
    const traitor = spawnNamedDnD35eActor(state, 'Town Traitor', 6, 4, 'town');
    state = traitor.state;
    state = addComponent(state, traitor.entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
    expect(resolveEffectiveActorAttitude(state, traitor.entityId, playerId).attitude).toBe('hostile');

    // 6d. Declarative campaign rules.social + D&D 3.5e Cartridge StatModifier mold grudge policy
    const vengeful = spawnNamedDnD35eActor(state, 'Vengeful Paladin', 6, 5, 'neutral');
    state = vengeful.state;
    const vengefulDnd = getDnD35EntityData(state, vengeful.entityId);
    state = setDnD35EntityData(state, vengeful.entityId, {
      ...vengefulDnd,
      statModifiers: [
        ...vengefulDnd.statModifiers,
        {
          id: 'oath_grudge_threshold',
          sourceId: 'oath_of_vengeance',
          sourcePath: 'trait:oath_of_vengeance',
          targetStat: STAT_TARGET_GRUDGE_FORGIVENESS_THRESHOLD,
          value: 20,
          type: 'untyped'
        },
        {
          id: 'oath_grudge_penalty',
          sourceId: 'oath_of_vengeance',
          sourcePath: 'trait:oath_of_vengeance',
          targetStat: STAT_TARGET_GRUDGE_OPINION_PENALTY,
          value: -15,
          type: 'untyped'
        }
      ]
    });
    const moldedState: GameState = {
      ...state,
      campaign: {
        ...state.campaign,
        rules: {
          ...state.campaign.rules,
          social: {
            ...state.campaign.rules.social,
            grudgeOpinionPenalty: -30,
            grudgeForgivenessThreshold: 20,
            grudgeAttitudeStepMap: {
              helpful: 'friendly',
              friendly: 'unfriendly'
            }
          }
        }
      }
    };
    const policy = resolveEffectiveGrudgePolicy(moldedState, vengeful.entityId, playerId);
    expect(policy.opinionPenalty).toBe(-45); // -30 campaign base + -15 Cartridge StatModifier
    expect(policy.forgivenessThreshold).toBe(40); // 20 campaign base + 20 Cartridge StatModifier
    expect(policy.attitudeStepMap.helpful).toBe('friendly');
    expect(policy.attitudeStepMap.friendly).toBe('unfriendly');

    // 6e. Trade Diplomacy writes SocialGraph modifier, updates effective attitude without double-counting, and forgives grudge
    const merchant = spawnNamedDnD35eActor(state, 'Diplomatic Merchant', 7, 4, 'neutral');
    state = merchant.state;
    const playerDnd = getDnD35EntityData(state, playerId);
    state = setDnD35EntityData(state, playerId, {
      ...playerDnd,
      skillRanks: { ...playerDnd.skillRanks, diplomacy: 30 }
    });
    const dipRes = resolveDnD35eTradeSocialSkill(state, playerId, merchant.entityId, 'diplomacy');
    expect(dipRes?.success).toBe(true);
    state = dipRes!.state;
    const dipEdge = getDirectedSocialEdge(state, merchant.entityId, playerId);
    expect(dipEdge?.opinionModifiers.some((m) => m.modifierId === 'diplomacy_persuasion')).toBe(true);
    // Diplomacy +30 roll always clears DC 30 (Indifferent -> Helpful)
    expect(resolveEffectiveActorAttitude(state, merchant.entityId, playerId).attitude).toBe('helpful');
  });

  test('7. Streaming evicted-chunk memorial/archive sync, resurrection condition/status/dormant-corpse hygiene & discoveredInsights pruning', () => {
    const base = buildDnD35eCryptTestState(5407);
    let state = base.state;
    const playerId = base.playerId;

    // Spawn sister (active, with lethal conditions & StatusEffects) and brother (placed into evictedChunkEntities)
    const sister = spawnNamedDnD35eActor(state, 'Elara', 4, 4, 'town');
    state = sister.state;
    const brother = spawnNamedDnD35eActor(state, 'Rowan', 5, 4, 'town');
    state = brother.state;
    state = addOrUpdateSocialBond(state, brother.entityId, sister.entityId, {
      bondKind: 'sibling',
      strength: 90,
      roleTags: [BOND_ROLE_TAG_KIN]
    });

    // Give mortal humanoid sister lethal conditions + nonlethalDamage + StatusEffects before death
    const sisDnd = getDnD35EntityData(state, sister.entityId);
    state = setDnD35EntityData(state, sister.entityId, {
      ...sisDnd,
      creatureType: 'humanoid',
      conditions: ['paralyzed', 'prone', 'unconscious'],
      nonlethalDamage: 18
    });
    state = addComponent(state, sister.entityId, {
      type: ComponentType.StatusEffects,
      activeEffects: [{ effectId: 'poisoned', displayName: 'Poisoned', duration: 10 }]
    } as StatusEffectsComponent);

    // Move brother into an evicted streaming chunk record (removing him from active state.components)
    const brotherComps = state.components.get(brother.entityId)!;
    const nextActiveComps = new Map(state.components);
    nextActiveComps.delete(brother.entityId);
    const evictedChunkGrid: ChunkedWorldGrid = {
      areaId: state.currentAreaId,
      worldSeed: 5407,
      chunkSize: 16,
      activeRadiusChunks: 2,
      prefetchRadiusChunks: 3,
      evictRadiusChunks: 4,
      originChunkX: 0,
      originChunkY: 0,
      palette: {
        indexToTileId: ['void', 'floor'],
        tileIdToIndex: { void: 0, floor: 1 }
      },
      chunks: new Map(),
      dirtyChunkKeys: new Set(),
      evictedChunkEntities: {
        '2,2': [
          {
            entityId: brother.entityId,
            components: brotherComps,
            ownedEntities: []
          }
        ]
      }
    };
    state = {
      ...state,
      entities: state.entities.filter((id) => id !== brother.entityId),
      components: nextActiveComps,
      map: { ...state.map, chunkGrid: evictedChunkGrid }
    };

    // Even while brother is in an evicted chunk, hasAnySocialGraphReferenceTo detects his bond to sister
    expect(hasAnySocialGraphReferenceTo(state, sister.entityId)).toBe(true);

    // Kill sister -> archived AND evicted-chunk brother receives targetMemorial!
    state = addComponent(state, sister.entityId, {
      type: ComponentType.Death,
      cause: 'ambush',
      killerId: playerId
    });
    state = processDeathSystem(state);

    const archived = getDeceasedActorRecord(state, sister.entityId);
    expect(archived).toBeDefined();
    expect(archived?.archivedComponents[ComponentType.StatusEffects]).toBeUndefined();

    const evictedBrotherAfterDeath = state.map.chunkGrid?.evictedChunkEntities['2,2']?.[0];
    const evictedBrotherGraph = evictedBrotherAfterDeath?.components[ComponentType.SocialGraph] as
      | SocialGraphComponent
      | undefined;
    expect(evictedBrotherGraph?.edges[String(sister.entityId)]?.targetMemorial?.displayName).toBe('Elara');

    // Move sister's corpse into a dormant area to verify cross-area corpse cleanup on resurrection
    const corpseId = archived!.corpseEntityId!;
    const corpseComps = state.components.get(corpseId)!;
    const activeWithoutCorpse = new Map(state.components);
    activeWithoutCorpse.delete(corpseId);
    const dormantAreaId = archived!.deathAreaId;
    const dormantAreas = new Map(state.areas);
    dormantAreas.set(dormantAreaId, {
      map: state.map,
      entities: [corpseId],
      components: new Map([[corpseId, corpseComps]]),
      spatialIndex: new Map(),
      lastVisitedTurn: 0
    });
    state = {
      ...state,
      entities: state.entities.filter((id) => id !== corpseId),
      components: activeWithoutCorpse,
      areas: dormantAreas
    };

    // Resurrect sister -> lethal conditions & nonlethalDamage cleared, StatusEffects absent, dormant corpse removed, evicted brother's memorial cleared!
    const restored = restoreDeceasedActorToWorld(state, sister.entityId, { x: 4, y: 4, z: 0 }, { removeCorpse: true });
    expect(restored.restored).toBe(true);
    state = restored.state;
    expect(getComponent(state, sister.entityId, ComponentType.StatusEffects)).toBeUndefined();
    const restoredDnd = getDnD35EntityData(state, sister.entityId);
    expect(restoredDnd.conditions).toEqual([]);
    expect(restoredDnd.nonlethalDamage).toBe(0);
    expect(state.areas.get(dormantAreaId)?.entities).not.toContain(corpseId);
    expect(state.deceasedActors).toBeUndefined();

    const evictedBrotherAfterRes = state.map.chunkGrid?.evictedChunkEntities['2,2']?.[0];
    const evictedGraphAfterRes = evictedBrotherAfterRes?.components[ComponentType.SocialGraph] as
      | SocialGraphComponent
      | undefined;
    expect(evictedGraphAfterRes?.edges[String(sister.entityId)]?.targetMemorial).toBeUndefined();

    // Save pruning cleans stale discoveredInsights pointing at non-existent/unarchived dead IDs
    const deadPhantomId = 99991 as EntityId;
    state = recordDiscoveredSocialInsight(state, playerId, deadPhantomId, {
      knownImpression: true,
      discoveredThirdPartyTargetIds: [deadPhantomId],
      source: 'rumor'
    });
    state = recordDiscoveredSocialInsight(state, playerId, sister.entityId, {
      knownImpression: true,
      discoveredThirdPartyTargetIds: [deadPhantomId, sister.entityId],
      source: 'dialogue'
    });
    const roundTrip = deserializeGameState(serializeGameState(state), state.campaign, 'dnd35e-crypt');
    expect(getDiscoveredSocialInsight(roundTrip, playerId, deadPhantomId)).toBeUndefined();
    const keptInsight = getDiscoveredSocialInsight(roundTrip, playerId, sister.entityId);
    expect(keptInsight?.knownImpression).toBe(true);
    expect(keptInsight?.discoveredThirdPartyTargetIds).toEqual([sister.entityId]);
  });

  test('8. Live AI BondPresent consideration and trigger relationship_axis / attitude_tier / modify_relationship_axis forgiveness', () => {
    const base = buildDnD35eCryptTestState(5408);
    let state = base.state;
    const playerId = base.playerId;

    const companion = spawnNamedDnD35eActor(state, 'Sworn Companion', 4, 4, 'town');
    state = companion.state;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 5, y: 4 });
    state = addOrUpdateSocialBond(state, companion.entityId, playerId, {
      bondKind: 'sworn_friend',
      strength: 80
    });
    state = {
      ...state,
      campaign: {
        ...state.campaign,
        ai: {
          ...state.campaign.ai,
          m204_bond_guard: {
            id: 'm204_bond_guard',
            behaviors: [
              {
                behaviorId: 'wander',
                utilityWeight: 50,
                considerations: [
                  {
                    kind: UtilityConsiderationKind.BondPresent,
                    radius: 4,
                    curve: ResponseCurveKind.Linear,
                    weight: 1.0
                  }
                ]
              },
              {
                behaviorId: 'idle',
                utilityWeight: 50,
                considerations: []
              }
            ]
          }
        }
      }
    };
    state = addComponent(state, companion.entityId, {
      type: ComponentType.AI,
      profileId: 'm204_bond_guard',
      aggroRadius: 6,
      wanders: true
    });

    const aiRes = processAITurn(state, companion.entityId);
    const aiComp = getComponent(aiRes.state, companion.entityId, ComponentType.AI) as AIComponent;
    expect(aiComp.lastUtilitySnapshot?.chosenBehaviorId).toBe('wander');
    const wanderCandidate = aiComp.lastUtilitySnapshot?.candidates.find((c) => c.behaviorId === 'wander');
    expect(wanderCandidate?.finalScore ?? 0).toBeGreaterThan(120);
    expect(wanderCandidate?.considerations[0]?.rawInput).toBeCloseTo(0.8, 5);

    // Trigger system: modify_relationship_axis builds goodwill -> clears grudge -> satisfies relationship_axis & attitude_tier predicates
    const npc = spawnNamedDnD35eActor(state, 'Rival Sage', 6, 4, 'neutral');
    state = npc.state;
    const npcMem = getComponent(state, npc.entityId, ComponentType.Memory) as MemoryComponent;
    state = addComponent(state, npc.entityId, {
      ...npcMem,
      grudges: [...npcMem.grudges, String(playerId)]
    });
    state = addComponent(state, npc.entityId, { type: ComponentType.Attitude, attitude: 'hostile' });

    const dummyEvent = { type: GameEventType.TurnEnded, turn: 1 } as const;
    state = applyConsequence(state, dummyEvent, {
      type: 'modify_relationship_axis',
      axis: RelationshipAxisKey.Affection,
      amount: 70,
      _npcEntityId: npc.entityId,
      _playerEntityId: playerId
    });

    expect(
      evaluateCondition(state, dummyEvent, {
        type: 'relationship_axis',
        axis: RelationshipAxisKey.Affection,
        operator: '>=',
        value: 60,
        _npcEntityId: npc.entityId,
        _playerEntityId: playerId
      })
    ).toBe(true);
    expect(
      evaluateCondition(state, dummyEvent, {
        type: 'attitude_tier',
        attitude: 'friendly',
        operator: '>=',
        _npcEntityId: npc.entityId,
        _playerEntityId: playerId
      })
    ).toBe(true);
    expect((getComponent(state, npc.entityId, ComponentType.Memory) as MemoryComponent).grudges).not.toContain(
      String(playerId)
    );
  });
});
