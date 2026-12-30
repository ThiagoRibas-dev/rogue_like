/**
 * @file Milestone 254f — Authentic live-pipeline tests for `VerbHandlerDescriptor` registry (`apply.system.ts`)
 * and the 9 low-risk SPOC cleanups (`resolveItemDisplayName`, `collectConeTiles`, `isOffensiveItemEffect`,
 * `rollDeterministicDice`, `getEntityMovementModes`, `SITE_DELTA_BEHAVIOR_PROFILES`, durability maps,
 * `accumulateClassicStatModifier`, and `chunk_catchup.ts`).
 */

import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { resolveItemDisplayName } from '../../src/core/ecs/ecs_display.ts';
import { rng } from '../../src/core/rng.ts';
import { computeClassicEffectiveStats } from '../../src/rulesets/classic/classic_stats.ts';
import { getValidVerbsForTarget, getVerbOptionsForTarget, processApplyIntent } from '../../src/systems/apply.system.ts';
import { isOffensiveItemEffect } from '../../src/systems/combat/friendly_fire.ts';
import { evaluateOptInCombatWear, resolveDurabilityToolTags } from '../../src/systems/durability.system.ts';
import { evaluateFieldInteractionsAtTile } from '../../src/systems/field.system.ts';
import { isEntitySupportedAt } from '../../src/systems/gravity.system.ts';
import { formatDesignationKey } from '../../src/systems/labor/designation.system.ts';
import { isOffensiveUseAbilityIntent } from '../../src/systems/lifecycle.system.ts';
import { SITE_DELTA_BEHAVIOR_PROFILES } from '../../src/systems/map/site_materializer.ts';
import {
  applyAnalyticalActorCatchUp,
  syncActiveActorsLifeCycleToTurn
} from '../../src/systems/physics/chunk_catchup.ts';
import {
  ComponentType,
  type ActorComponent,
  type DialogueComponent,
  type FighterComponent,
  type ItemComponent,
  type LifeCycleComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type StructuralComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { collectConeTiles } from '../../src/utils/grid.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

async function createLiveSessionFromCampaign(campaignId: string): Promise<GameState> {
  const campaign = await loadCampaignFromDisk(campaignId);
  return buildGameState(campaign);
}

function buildMinimalZMap(baseMap: GameState['map'], width: number, height: number): GameState['map'] {
  const tiles = baseMap.tiles.slice(0, width * height);
  return {
    ...baseMap,
    width,
    height,
    minZ: 0,
    maxZ: 1,
    tiles,
    zLevels: {
      0: tiles,
      1: tiles.map((t) => ({ ...t, tileId: 'open_air', walkable: false, blocksSight: false }))
    }
  };
}

describe('Milestone 254f — VerbHandlerDescriptor Registry & Low-Risk SPOC Cleanups', () => {
  test('1. VerbHandlerDescriptor discovers custom campaign.reactions verbs, projects build, and fixes talk tile z', async () => {
    rng.setSeed(25461);
    let state = await createLiveSessionFromCampaign('default');
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;

    // 1a. Custom campaign.reactions verb (New Content Mod Litmus Test)
    let relicId: number;
    [state, relicId] = createEntity(state);
    const relicEid = relicId as typeof playerId;
    const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent;
    state = addComponent(state, relicEid, {
      type: ComponentType.Position,
      x: playerPos.x + 1,
      y: playerPos.y,
      z: playerPos.z ?? 0
    });
    state = addComponent(state, relicEid, {
      type: ComponentType.Tags,
      tags: ['ancient_relic']
    } as TagsComponent);

    state = {
      ...state,
      campaign: {
        ...state.campaign,
        reactions: [
          ...state.campaign.reactions,
          {
            id: 'polish_relic_rxn',
            verb: 'polish_relic',
            sourceMatcher: { targetType: 'entity' },
            targetMatcher: {
              targetType: 'entity',
              requiredTags: ['ancient_relic']
            },
            consequences: [],
            message: 'You polish the ancient relic until it gleams.'
          }
        ]
      }
    };

    const validRelicVerbs = getValidVerbsForTarget(state, playerId, { type: 'entity', entityId: relicEid });
    expect(validRelicVerbs).toContain('polish_relic');
    const optionList = getVerbOptionsForTarget(state, playerId, { type: 'entity', entityId: relicEid });
    expect(optionList.some((o) => o.verb === 'polish_relic' && o.valid)).toBe(true);

    const execRelic = processApplyIntent(state, {
      type: IntentType.Apply,
      entityId: playerId,
      verb: 'polish_relic',
      target: { type: 'entity', entityId: relicEid }
    });
    expect(execRelic.success).toBe(true);

    // 1b. 'build' verb projected on tile with a colony designation blueprint
    const buildKey = formatDesignationKey(state.currentAreaId, playerPos.x + 1, playerPos.y, playerPos.z ?? 0);
    const buildState: GameState = {
      ...state,
      colonyState: {
        designations: {
          [buildKey]: {
            key: buildKey,
            areaId: state.currentAreaId,
            x: playerPos.x + 1,
            y: playerPos.y,
            z: playerPos.z ?? 0,
            kind: 'build',
            blueprintId: 'stone_wall',
            createdTurn: 0
          }
        },
        stockpiles: {},
        workshops: {},
        pastures: {},
        cropPlots: {},
        beds: {}
      }
    };
    const buildVerbs = getValidVerbsForTarget(buildState, playerId, {
      type: 'tile',
      x: playerPos.x + 1,
      y: playerPos.y,
      z: playerPos.z ?? 0
    });
    expect(buildVerbs).toContain('build');

    // 1c. 'talk' on tile defaults z to actorPos.z instead of 0
    let elevNpcId: number;
    [state, elevNpcId] = createEntity(state);
    const npcEid = elevNpcId as typeof playerId;
    state = addComponent(state, playerId, { ...playerPos, z: 1 });
    state = addComponent(state, npcEid, {
      type: ComponentType.Position,
      x: playerPos.x + 1,
      y: playerPos.y,
      z: 1
    });
    state = addComponent(state, npcEid, {
      type: ComponentType.Dialogue,
      treeId: 'innkeeper_default',
      greetingNodeId: 'root'
    } as unknown as DialogueComponent);
    const talkTileVerbs = getValidVerbsForTarget(state, playerId, {
      type: 'tile',
      x: playerPos.x + 1,
      y: playerPos.y
    });
    expect(talkTileVerbs).toContain('talk');
  });

  test('2. resolveItemDisplayName honors customName & identification; collectConeTiles guards self-target', async () => {
    rng.setSeed(25462);
    let state = await createLiveSessionFromCampaign('default');
    const firstItemDef = Object.values(state.campaign.items)[0]!;
    const itemComp: ItemComponent = {
      type: ComponentType.Item,
      itemId: firstItemDef.id,
      customName: 'Starforged Relic',
      quantity: 1
    };
    expect(resolveItemDisplayName(state, itemComp, firstItemDef)).toBe('Starforged Relic');
    expect(resolveItemDisplayName(state, undefined, undefined, 'fallback_item')).toBe('fallback_item');

    expect(collectConeTiles(5, 5, 5, 5, 4)).toEqual([]);
    const eastCone = collectConeTiles(5, 5, 8, 5, 3);
    expect(eastCone.length).toBeGreaterThan(0);
    expect(eastCone.every((p) => p.x > 5)).toBe(true);
  });

  test('3. Unified isOffensiveItemEffect, rollDeterministicDice in field.system, and getEntityMovementModes in gravity.system', async () => {
    rng.setSeed(25463);
    let state = await createLiveSessionFromCampaign('default');
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;

    expect(isOffensiveItemEffect(state, undefined)).toBe(true);
    expect(isOffensiveItemEffect(state, undefined, { defaultWhenUndefined: false })).toBe(false);
    expect(isOffensiveItemEffect(state, { type: 'spawn_actor_link' })).toBe(false);
    expect(
      isOffensiveItemEffect(state, {
        type: 'heal',
        targetFilters: { factions: ['hostile'] }
      })
    ).toBe(true);

    const missingIntentRes = isOffensiveUseAbilityIntent(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'nonexistent_effect_id'
    });
    expect(missingIntentRes).toBe(false);

    // field.system.ts uses rollDeterministicDice cleanly (smoke test with empty field interactions)
    const fieldRes = evaluateFieldInteractionsAtTile(state, 'lightning', 1, 1, 0);
    expect(fieldRes.entities).toBeDefined();

    // gravity.system.ts uses acyclic getEntityMovementModes leaf
    state = { ...state, map: buildMinimalZMap(state.map, 10, 10) };
    expect(isEntitySupportedAt(state, playerId, 2, 2, 1)).toBe(false);
    state = addComponent(state, playerId, {
      type: ComponentType.PropertyOverlay,
      movementModesOverride: { fly: 30 }
    } as PropertyOverlayComponent);
    expect(isEntitySupportedAt(state, playerId, 2, 2, 1)).toBe(true);
  });

  test('4. SITE_DELTA_BEHAVIOR_PROFILES, durability maps, classic_stats aliases, and chunk_catchup SPOC parity', async () => {
    rng.setSeed(25464);
    let state = await createLiveSessionFromCampaign('default');
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;

    expect(SITE_DELTA_BEHAVIOR_PROFILES.site_burned.isRaidOrBurn).toBe(true);
    expect(SITE_DELTA_BEHAVIOR_PROFILES.site_burned.spawnsEmbersAndSmoke).toBe(true);
    expect(SITE_DELTA_BEHAVIOR_PROFILES.site_raided.isRaidOrBurn).toBe(true);
    expect(SITE_DELTA_BEHAVIOR_PROFILES.caravan_arrived.effectKind).toBe('caravan_arrival');
    expect(SITE_DELTA_BEHAVIOR_PROFILES.site_rebuilt.effectKind).toBe('rebuild_guard');

    const repairTags = resolveDurabilityToolTags(state, 'repair');
    expect(repairTags.length).toBeGreaterThan(0);

    let itemId: number;
    [state, itemId] = createEntity(state);
    const itemEid = itemId as typeof playerId;
    state = addComponent(state, itemEid, {
      type: ComponentType.Structural,
      hp: 10,
      maxHp: 10,
      hardness: 5
    } as StructuralComponent);
    const wearRes = evaluateOptInCombatWear(state, itemEid, 'fumble', 0.99);
    expect(wearRes.triggered).toBe(false);

    // classic_stats accumulateClassicStatModifier handles attack_bonus and max_hp aliases on life stage/bonds
    state = addComponent(state, playerId, {
      type: ComponentType.Actor,
      speed: 100
    } as ActorComponent);
    state = addComponent(state, playerId, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      attack: 5,
      defense: 10
    } as FighterComponent);
    const stats = computeClassicEffectiveStats(state, playerId);
    expect(stats.maxHp).toBeGreaterThanOrEqual(20);

    // chunk_catchup.ts shared syncSingleActorLifeCycleToTurn parity
    state = addComponent(state, playerId, {
      type: ComponentType.LifeCycle,
      birthTurn: 0,
      maxAgeTurns: 10000
    } as LifeCycleComponent);
    const synced1 = syncActiveActorsLifeCycleToTurn(state, 5);
    const synced2 = applyAnalyticalActorCatchUp({ ...state, globalTurn: 5 }, [playerId]);
    expect(getComponent(synced1, playerId, ComponentType.Death)).toBeUndefined();
    expect(getComponent(synced2, playerId, ComponentType.Death)).toBeUndefined();
  });
});
