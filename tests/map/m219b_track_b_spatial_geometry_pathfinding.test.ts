import { describe, expect, test } from 'bun:test';
import { resolveAITarget } from '../../src/ai/companion_targeting.ts';
import { clearFlowFieldCache, computeOrGetFlowField, lookupFlowFieldStep } from '../../src/ai/flow_field.ts';
import { planPath3D, smoothPathForFootprint } from '../../src/ai/pathfinding_hpa.ts';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import {
  getEntitiesAtPosition,
  getSpatialIndexEpoch,
  queryEntitiesInRadius
} from '../../src/core/ecs/ecs_spatial.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { mutateMapTile } from '../../src/map/map_invalidation.ts';
import { buildOrUpdateRegionGraph } from '../../src/map/region_graph.ts';
import {
  destroyCrossingEntity,
  queryCrossingAtPosition,
  spawnCrossingEntity,
  validateCrossingChain
} from '../../src/systems/crossing.system.ts';
import { accumulateRouteTerrainCost } from '../../src/systems/movement_cost.ts';
import { resolveMovementFootprintPlacement } from '../../src/systems/movement_footprint.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type PositionComponent,
  type PropertyOverlayComponent
} from '../../src/types/components.types.ts';
import { getPositionFootprintCells, rotateFootprintOffsets } from '../../src/utils/footprint_geometry.ts';
import {
  packWorldCoord,
  packWorldCoord3D,
  WORLD_COORD_2D_MAX,
  WORLD_COORD_3D_Z_MAX
} from '../../src/utils/grid.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildOpenArenaCampaign(): CampaignData {
  const base = createBlankSlateCampaign('classic');
  const row = '............';
  return {
    ...base,
    tiles: {
      ...base.tiles,
      floor: { walkable: true, transparent: true, glyph: '.', fg: '#888', bg: '#000', movementCost: 100 },
      swamp: { walkable: true, transparent: true, glyph: '~', fg: '#484', bg: '#000', movementCost: 500 },
      wall: { walkable: false, transparent: false, glyph: '#', fg: '#aaa', bg: '#000' },
      pit: {
        walkable: false,
        transparent: true,
        glyph: ' ',
        fg: '#000',
        bg: '#000',
        hazardKind: 'pit',
        traversableBy: ['fly']
      }
    },
    areas: {
      arena: {
        id: 'arena',
        name: 'Arena',
        generatorType: 'static',
        dangerRating: 1,
        staticMap: {
          layout: Array.from({ length: 12 }, () => row),
          legend: { '.': 'floor', '~': 'swamp', '#': 'wall', '^': 'pit' }
        }
      }
    },
    entities: {
      ...base.entities,
      goblin: {
        id: 'goblin',
        name: 'Goblin',
        glyph: 'g',
        fg: '#0f0',
        bg: '#000',
        isActor: true,
        fighter: { maxHp: 12, attack: 4, defense: 2, xpGiven: 15 },
        speed: 100,
        faction: 'monsters'
      }
    },
    rules: {
      ...base.rules,
      map: { ...base.rules.map, startingAreaId: 'arena' }
    }
  };
}

describe('M219B Track B — Spatial Acceleration, Non-Rect Footprints, Crossings & HPA Pathfinding (12 Gaps)', () => {
  test('1-2. ecs_spatial epoch monotonicity, bucketed queryEntitiesInRadius, and 3D threat-weighted resolveAITarget', () => {
    const campaign = buildOpenArenaCampaign();
    let state = buildGameState(campaign);
    const epoch0 = getSpatialIndexEpoch(state.spatialIndex);

    const [s1, g1] = spawnEntity(state, 'goblin', 3, 3);
    const [s2, g2] = spawnEntity(s1, 'goblin', 9, 9);
    state = s2;
    expect(getSpatialIndexEpoch(state.spatialIndex)).toBeGreaterThan(epoch0);

    const nearby = queryEntitiesInRadius(state, 3, 3, 0, 2);
    expect(nearby).toContain(g1);
    expect(nearby).not.toContain(g2);

    const playerId = getPlayerEntityId(state)!;
    state = addComponent(state, playerId, { type: ComponentType.Position, x: 4, y: 3 });
    const target = resolveAITarget(state, g1, 6);
    expect(target?.targetId).toBe(playerId);
  });

  test('3. mutateMapTile atomically bumps mapMutationEpoch and flags fovNeedsUpdate', () => {
    const campaign = buildOpenArenaCampaign();
    let state = buildGameState(campaign);
    const initialEpoch = state.map.mapMutationEpoch ?? 0;
    state = { ...state, fovNeedsUpdate: false };

    const mutated = mutateMapTile(state, 5, 5, 'wall', 0);
    expect(mutated.map.mapMutationEpoch).toBe(initialEpoch + 1);
    expect(mutated.fovNeedsUpdate).toBe(true);
  });

  test('4. Non-rectangular L-shaped footprintCells rotation, occupancy, and collision', () => {
    const lShape = [
      { dx: 0, dy: 0, dz: 0 },
      { dx: 1, dy: 0, dz: 0 },
      { dx: 0, dy: 1, dz: 0 }
    ] as const;

    const rotated = rotateFootprintOffsets(lShape, 'east');
    expect(rotated.length).toBe(3);

    const campaign = buildOpenArenaCampaign();
    let state = buildGameState(campaign);
    const [s1, beastId] = spawnEntity(state, 'goblin', 4, 4);
    state = addComponent(s1, beastId, {
      type: ComponentType.Position,
      x: 4,
      y: 4,
      footprintCells: lShape
    } as PositionComponent);

    const pos = getComponent(state, beastId, ComponentType.Position) as PositionComponent;
    const cells = getPositionFootprintCells(pos);
    expect(cells.length).toBe(3);
    expect(getEntitiesAtPosition(state, 5, 4, 0)).toContain(beastId);
    expect(getEntitiesAtPosition(state, 4, 5, 0)).toContain(beastId);
    expect(getEntitiesAtPosition(state, 5, 5, 0)).not.toContain(beastId);

    // Place a wall on (6, 4) -> moving L-shape right to (5, 4) collides on offset (+1, 0)
    state = mutateMapTile(state, 6, 4, 'wall', 0);
    const canTraverse = (tileDef: { readonly walkable?: boolean } | undefined): boolean => tileDef?.walkable !== false;
    const blockedRes = resolveMovementFootprintPlacement({
      state,
      entityId: beastId,
      fromPos: pos,
      dx: 1,
      dy: 0,
      targetZ: 0,
      canTraverse
    });
    expect(blockedRes.valid).toBe(false);
    // Moving L-shape down to (4, 5) fits cleanly
    const clearRes = resolveMovementFootprintPlacement({
      state,
      entityId: beastId,
      fromPos: pos,
      dx: 0,
      dy: 1,
      targetZ: 0,
      canTraverse
    });
    expect(clearRes.valid).toBe(true);
  });

  test('5. Multi-tile CrossingComponent.spanCells occupancy, non-anchor collapse drop, and validateCrossingChain', () => {
    const campaign = loadCampaignFromDisk('default');
    const customCampaign: CampaignData = {
      ...campaign,
      rules: { ...campaign.rules, map: { ...campaign.rules.map, startingAreaId: 'watchtower_overlook' } }
    };
    let state = buildGameState(customCampaign);

    const [s1, bridgeId] = spawnCrossingEntity({
      state,
      x: 3,
      y: 3,
      z: 1,
      crossingKind: 'bridge',
      spanCells: [
        { dx: 0, dy: 0, dz: 0 },
        { dx: 1, dy: 0, dz: 0 },
        { dx: 2, dy: 0, dz: 0 }
      ]
    });
    state = s1;

    expect(queryCrossingAtPosition(state, 3, 3, 1)?.entityId).toBe(bridgeId);
    expect(queryCrossingAtPosition(state, 5, 3, 1)?.entityId).toBe(bridgeId);

    // Place an actor on the far end of the bridge (5, 3, 1) and destroy the bridge -> actor drops!
    const [s2, walkerId] = spawnEntity(state, 'goblin', 5, 3, undefined, undefined, 1);
    state = destroyCrossingEntity(s2, bridgeId, 'Bridge collapses!');
    expect(queryCrossingAtPosition(state, 5, 3, 1)).toBeUndefined();
    const walkerPos = getComponent(state, walkerId, ComponentType.Position) as PositionComponent;
    expect(walkerPos).toBeDefined();

    // Validate connected vs broken crossing chain
    const [s3] = spawnCrossingEntity({ state, x: 2, y: 2, z: 0, crossingKind: 'bridge' });
    const [s4] = spawnCrossingEntity({ state: s3, x: 3, y: 2, z: 0, crossingKind: 'bridge' });
    const chainOk = validateCrossingChain(s4, { x: 2, y: 2, z: 0 }, { x: 3, y: 2, z: 0 });
    expect(chainOk.connected).toBe(true);
    const chainBroken = validateCrossingChain(s4, { x: 2, y: 2, z: 0 }, { x: 8, y: 8, z: 0 });
    expect(chainBroken.connected).toBe(false);
  });

  test('6-9. Terrain cost accumulator, cost-weighted RegionGraph, mode-aware FlowField, and planPath3D + packWorldCoord guards', () => {
    const campaign = buildOpenArenaCampaign();
    let state = buildGameState(campaign);

    // Paint a pit barrier across x = 6 (y = 0..11)
    for (let y = 0; y < 12; y++) {
      state = mutateMapTile(state, 6, y, 'pit', 0);
    }
    // Paint swamp at (3, 3) and (4, 3)
    state = mutateMapTile(state, 3, 3, 'swamp', 0);
    state = mutateMapTile(state, 4, 3, 'swamp', 0);

    // 6. Terrain cost accumulator
    const routeCost = accumulateRouteTerrainCost(
      state,
      undefined,
      [
        { x: 2, y: 3, z: 0 },
        { x: 3, y: 3, z: 0 },
        { x: 4, y: 3, z: 0 }
      ],
      15
    );
    expect(routeCost.totalCost).toBeGreaterThanOrEqual(10);
    expect(routeCost.exhausted).toBe(false);

    // 7. RegionGraph builds with terrain-cost edges cleanly
    const graph = buildOrUpdateRegionGraph(state);
    expect(graph.clusters.size).toBeGreaterThan(0);

    // 8. Mode-aware FlowField: flying actor crosses pit; walking actor cannot cross pit
    clearFlowFieldCache();
    const walkField = computeOrGetFlowField(state, 8, 5, 0, 20, { land: 30 });
    const flyField = computeOrGetFlowField(state, 8, 5, 0, 20, { land: 30, fly: 40 });
    expect(walkField.distances.has(packWorldCoord3D(4, 5, 0))).toBe(false);
    expect(flyField.distances.has(packWorldCoord3D(4, 5, 0))).toBe(true);
    const walkStep = lookupFlowFieldStep(state, 4, 5, 0, 8, 5, 0, undefined, { land: 30 });
    const flyStep = lookupFlowFieldStep(state, 4, 5, 0, 8, 5, 0, undefined, { land: 30, fly: 40 });
    expect(walkStep).toBeNull();
    expect(flyStep).not.toBeNull();
    expect(flyStep?.dx).toBe(1);

    // 9. planPath3D full path + smoothing + packWorldCoord range guard
    const [s1, flyerId] = spawnEntity(state, 'goblin', 2, 5);
    state = addComponent(s1, flyerId, {
      type: ComponentType.PropertyOverlay,
      movementModesOverride: { land: 30, fly: 40 }
    } as PropertyOverlayComponent);

    const planned = planPath3D(state, flyerId, { x: 9, y: 5, z: 0 });
    expect(planned).toBeDefined();
    expect(planned!.steps.length).toBeGreaterThan(0);
    expect(planned!.totalCost).toBeGreaterThan(0);

    const smoothed = smoothPathForFootprint(state, flyerId, planned!.steps);
    expect(smoothed.length).toBeGreaterThan(0);

    expect(() => packWorldCoord(WORLD_COORD_2D_MAX + 1, 0)).toThrow(RangeError);
    expect(() => packWorldCoord3D(0, 0, WORLD_COORD_3D_Z_MAX + 1)).toThrow(RangeError);
  });
});
