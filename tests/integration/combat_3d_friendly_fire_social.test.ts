import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  DEED_TAG_FRIENDLY_FIRE,
  FF_BARK_BETRAYAL,
  FF_BARK_STRIKE_1,
  FF_BARK_STRIKE_2,
  FF_RELATIONSHIP_AXIS_LOYALTY,
  FF_RELATIONSHIP_AXIS_RESENTMENT
} from '../../src/constants/friendly_fire.constants.ts';
import { ThoughtSlot } from '../../src/constants/personality.constants.ts';
import { OPINION_MOD_FRIENDLY_FIRE_ID } from '../../src/constants/social.constants.ts';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { createDefaultMemoryComponent } from '../../src/core/ecs/ecs_display.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { clearInputQueue } from '../../src/core/input_queue.ts';
import { applyIntentWithCost } from '../../src/core/loop/intent_cost_resolver.ts';
import { has3DLineOfSight } from '../../src/map/fov_3d.ts';
import { setTileIdAt } from '../../src/map/map_accessor.ts';
import { hydratePreparedSpellSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { evaluateTargetingModeFriendlyFire } from '../../src/systems/combat/friendly_fire.ts';
import { buildProceduralHubDialogueTree, startDialogue } from '../../src/systems/dialogue.system.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory.system.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import { resolveEffectiveActorAttitude } from '../../src/systems/social/opinion_calculator.ts';
import {
  composeProceduralDialogueLine,
  resetProceduralDialogueCooldownCache
} from '../../src/systems/social/procedural_dialogue.ts';
import { getDirectedSocialAxes, getDirectedSocialEdge } from '../../src/systems/social/social_graph.system.ts';
import { type CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type MemoryComponent
} from '../../src/types/components.types.ts';
import { type EntityId, type GameState, type Tile } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { isHostile } from '../../src/utils/faction.ts';
import { initRNG } from '../../src/core/rng.ts';
import { createLiveDnD35eActor, levelUpActorTo } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, DEFAULT_TEST_RNG_SEED, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildMultiZArenaState(baseCampaign: CampaignData): { readonly state: GameState; readonly playerId: EntityId } {
  const campaign: CampaignData = {
    ...baseCampaign,
    tiles: {
      ...baseCampaign.tiles,
      open_air_parapet: {
        ...(baseCampaign.tiles['stone_floor'] ?? {
          id: 'open_air_parapet',
          name: 'Open Air',
          glyph: '.',
          fg: '#94a3b8',
          bg: 'transparent',
          walkable: false,
          transparent: true
        }),
        id: 'open_air_parapet',
        name: 'Open Air Overlook',
        walkable: false,
        transparent: true,
        isOpenAir: true,
        blocksVerticalLoS: false
      }
    }
  };

  const width = 18;
  const height = 18;
  const arena = buildOpenArenaState(campaign, {
    width,
    height,
    playerX: 4,
    playerY: 10
  });
  let state = arena.state;

  const groundTiles: Tile[] = state.map.tiles.map((t) => ({ ...t, explored: true }));
  const upperTiles: Tile[] = Array.from({ length: width * height }, (_, idx) => {
    const x = idx % width;
    const isParapetWalkway = x <= 4;
    return {
      type: isParapetWalkway ? 'stone_floor' : 'open_air_parapet',
      tileId: isParapetWalkway ? 'stone_floor' : 'open_air_parapet',
      explored: true
    };
  });

  state = {
    ...state,
    map: {
      ...state.map,
      minZ: 0,
      maxZ: 1,
      tiles: groundTiles,
      zSlices: {
        0: groundTiles,
        1: upperTiles
      },
      isFullyExplored: true
    }
  };

  // Solid ground stone floor between x=10..12 covers z=0; z=1 at x=5..17 is open air looking down onto z=0
  state = {
    ...state,
    map: setTileIdAt(state.map, 4, 10, 'stone_floor', 1)
  };
  return { state, playerId: arena.playerId };
}

function spawnActorInArena(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly z?: number | undefined;
    readonly factionId: string;
    readonly attitude: 'friendly' | 'neutral' | 'hostile';
    readonly hp: number;
    readonly controllerEntityId?: EntityId | undefined;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  const [s1, entityId] = createEntity(stateIn);
  let state = s1;
  state = addComponent(state, entityId, { type: ComponentType.Actor, energy: 100, speed: 100 });
  state = addComponent(state, entityId, { type: ComponentType.Identity, name: opts.name, mannerisms: [] });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x,
    y: opts.y,
    z: opts.z ?? 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Faction, factionId: opts.factionId });
  state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: opts.attitude });
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: opts.hp,
    maxHp: opts.hp,
    attack: 5,
    defense: 0,
    level: 1,
    xp: 0,
    xpGiven: 10
  });
  state = addComponent(state, entityId, createDefaultMemoryComponent());
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  if (opts.controllerEntityId !== undefined) {
    state = addComponent(state, entityId, {
      type: ComponentType.ControllerLink,
      controllerEntityId: opts.controllerEntityId,
      kind: 'companion',
      stance: 'aggressive',
      tags: []
    });
  }
  return { state: updateSpatialIndex(state), entityId };
}

describe('Cross-Concern Integration — Multi-Z 3D LoS, Friendly-Fire Betrayal, Attitude & Procedural Dialogue', () => {
  const cachedCampaign = loadCampaignFromDisk('dnd35e-crypt');

  beforeEach(() => {
    initRNG(DEFAULT_TEST_RNG_SEED);
    resetProceduralDialogueCooldownCache();
    clearInputQueue();
  });

  afterEach(() => {
    clearInputQueue();
  });

  test('3D balcony LoS & targeting warning -> 3-strike friendly-fire betrayal -> SocialGraph grudge -> hostile attitude & procedural dialogue', () => {
    const arena = buildMultiZArenaState(cachedCampaign);
    const created = createLiveDnD35eActor(
      arena.state,
      {
        characterName: 'Kaelen',
        raceId: 'human',
        classId: 'wizard',
        alignment: 'NG',
        abilityMethod: 'point_buy',
        pointBuyBudget: 32,
        baseAbilityScores: { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 10 },
        selectedAcfs: [],
        domains: [],
        prohibitedSchools: [],
        skillRanks: { concentration: 4, spellcraft: 4 },
        selectedFeats: ['spell_focus'],
        knownSpells: ['burning_hands', 'magic_missile'],
        equipmentMode: 'custom',
        customEquipmentItems: []
      },
      { isPlayer: true, x: 4, y: 10, z: 0 }
    );
    let state = levelUpActorTo(created.state, created.entityId, 'wizard', 5, {
      skillPointTarget: 'concentration',
      abilityIncreaseKey: 'int'
    });
    const wizardId = created.entityId;
    state = hydratePreparedSpellSlot(state, wizardId, 'wizard', 'burning_hands', 1);
    state = hydratePreparedSpellSlot(state, wizardId, 'wizard', 'burning_hands', 1);
    state = hydratePreparedSpellSlot(state, wizardId, 'wizard', 'burning_hands', 1);

    // 1. Multi-Z 3D LoS check from balcony parapet (4, 10, 1) directly onto the ground combat tiles vs roofed occlusion
    expect(has3DLineOfSight(state, 4, 10, 1, 5, 10, 0)).toBe(true);
    expect(has3DLineOfSight(state, 4, 10, 1, 6, 10, 0)).toBe(true);
    expect(has3DLineOfSight(state, 2, 10, 1, 1, 10, 0)).toBe(false);

    // 2. Spawn high-HP loyal companion and hostile target dummy in cone line
    const compSpawn = spawnActorInArena(state, {
      name: 'Bram the Shieldbearer',
      x: 5,
      y: 10,
      z: 0,
      factionId: 'player',
      attitude: 'friendly',
      hp: 600,
      controllerEntityId: wizardId
    });
    state = compSpawn.state;
    const compId = compSpawn.entityId;
    const beforeBetrayalOpener = composeProceduralDialogueLine(state, compId, wizardId, 'slot:greeting_opener');
    const beforeBetrayalGreeting = composeProceduralDialogueLine(state, compId, wizardId, 'greeting');

    const foeSpawn = spawnActorInArena(state, {
      name: 'Training Golem',
      x: 6,
      y: 10,
      z: 0,
      factionId: 'monsters',
      attitude: 'hostile',
      hp: 600
    });
    state = foeSpawn.state;

    // 3. Targeting mode cursor inspection flags friendly-fire exposure when aiming Burning Hands over Bram
    const openSlot = getDnD35EntityData(state, wizardId).spellbooksByClass?.wizard?.preparedSlots?.find(
      (s) => s.preparedSpellId === 'burning_hands' && !s.expended
    );
    expect(openSlot).toBeDefined();

    const targetingState: GameState = {
      ...state,
      targetingMode: {
        active: true,
        x: 6,
        y: 10,
        z: 0,
        radius: 3,
        context: {
          verb: 'cast_spell',
          spellId: 'burning_hands',
          classId: 'wizard',
          ...(openSlot !== undefined ? { slotId: openSlot.slotId } : {}),
          spellLevel: 1,
          aoeShape: 'cone',
          isOffensive: true
        }
      }
    };
    const exposure = evaluateTargetingModeFriendlyFire(targetingState);
    expect(exposure).toBeDefined();
    expect(exposure!.allyIds.length).toBeGreaterThanOrEqual(1);
    expect(exposure!.allyIds).toContain(compId);

    const castCone = (s: GameState): GameState => {
      const started = runActorTurnStart(s, wizardId);
      const nextOpenSlot = getDnD35EntityData(started, wizardId).spellbooksByClass?.wizard?.preparedSlots?.find(
        (sl) => sl.preparedSpellId === 'burning_hands' && !sl.expended
      );
      const aimed: GameState = {
        ...started,
        targetingMode: {
          active: true,
          x: 6,
          y: 10,
          z: 0,
          radius: 3,
          context: {
            verb: 'cast_spell',
            spellId: 'burning_hands',
            classId: 'wizard',
            ...(nextOpenSlot !== undefined ? { slotId: nextOpenSlot.slotId } : {}),
            spellLevel: 1,
            aoeShape: 'cone',
            isOffensive: true
          }
        }
      };
      return applyIntentWithCost(aimed, { type: IntentType.FireAimed, entityId: wizardId }).state;
    };

    // 4. Strike 1 -> FF warning bark, ThoughtSlot.HitByFriendlyFire, social axes shift, stays allied
    state = castCone(state);
    const mem1 = getComponent(state, compId, ComponentType.Memory) as MemoryComponent;
    expect(mem1.friendlyFireHitsReceived).toBe(1);
    expect(mem1.facts).toContain(DEED_TAG_FRIENDLY_FIRE);
    expect(mem1.thoughts?.some((t) => t.thoughtId === ThoughtSlot.HitByFriendlyFire)).toBe(true);
    expect(state.visualEffects.some((fx) => fx.content === FF_BARK_STRIKE_1)).toBe(true);
    expect(
      getDirectedSocialEdge(state, compId, wizardId)?.opinionModifiers.some(
        (m) => m.modifierId === OPINION_MOD_FRIENDLY_FIRE_ID
      )
    ).toBe(true);

    // 5. Strike 2 -> drops companion stance to passive
    state = castCone(state);
    expect((getComponent(state, compId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined)?.stance).toBe(
      'passive'
    );
    expect(state.visualEffects.some((fx) => fx.content === FF_BARK_STRIKE_2)).toBe(true);

    // 6. Strike 3 -> companion betrayal: severs ControllerLink, turns hostile, social graph shows severe grudge
    state = castCone(state);
    const mem3 = getComponent(state, compId, ComponentType.Memory) as MemoryComponent;
    expect(mem3.friendlyFireHitsReceived).toBe(3);
    expect(mem3.timesBetrayed).toBeGreaterThanOrEqual(1);
    expect(getComponent(state, compId, ComponentType.ControllerLink)).toBeUndefined();
    expect(state.visualEffects.some((fx) => fx.content === FF_BARK_BETRAYAL)).toBe(true);

    const axesAfter = getDirectedSocialAxes(state, compId, wizardId);
    expect(axesAfter[FF_RELATIONSHIP_AXIS_RESENTMENT]).toBeGreaterThan(0);
    expect(axesAfter[FF_RELATIONSHIP_AXIS_LOYALTY]).toBeLessThan(0);

    // 7. Attitude resolver and Procedural Ruskin Dialogue Hub reflect hostile betrayal
    expect(isHostile(state, compId, wizardId)).toBe(true);
    const attitudeResult = resolveEffectiveActorAttitude(state, compId, wizardId);
    expect(attitudeResult.attitude).toBe('hostile');
    expect(attitudeResult.hasGrudge).toBe(true);

    const dlgHub = buildProceduralHubDialogueTree(state, compId);
    expect(dlgHub.startNodeId).toBeDefined();
    const dlgStart = startDialogue(state, compId);
    expect(dlgStart.state.activeDialogue?.npcEntityId).toBe(compId);
    resetProceduralDialogueCooldownCache();
    const afterBetrayalOpener = composeProceduralDialogueLine(state, compId, wizardId, 'slot:greeting_opener');
    const afterBetrayalGreeting = composeProceduralDialogueLine(state, compId, wizardId, 'greeting');
    expect(afterBetrayalGreeting.text.length).toBeGreaterThan(0);
    expect(afterBetrayalOpener.ruleId).toBe('slot_opener_hostile_grudge');
    expect(afterBetrayalOpener.ruleId).not.toBe(beforeBetrayalOpener.ruleId);
    expect(afterBetrayalGreeting.text).not.toBe(beforeBetrayalGreeting.text);
  });
});
