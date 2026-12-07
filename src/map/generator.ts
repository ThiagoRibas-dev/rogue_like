import { type CampaignData } from '../types/campaign.types.ts';
import { type GameMap } from '../types/game-state.types.ts';
import { runEncounterDirector } from './encounter_director.ts';
import type { DirectorContext } from '../types/encounter.types.ts';
import type { GeneratedArea } from '../types/generation.types.ts';
import { parseStaticMap } from './static-parser.ts';
import { createInitialStreamingGrid } from './chunk_generator.ts';
import { resolvePalette, runDungeonGenerationPipeline, type PlacedEntityDef } from './generator_stages.ts';

export type { GeneratedArea };

/**
 * Generates an area map based on its definition using modular generator stages.
 */
export function generateArea(campaign: CampaignData, areaId: string, context?: DirectorContext): GeneratedArea {
  const areaDef = campaign.areas[areaId];
  if (!areaDef) {
    throw new Error(`Area ${areaId} not found in campaign.`);
  }

  if (areaDef.generatorType === 'static' && areaDef.staticMap) {
    const { map, parsedEntities } = parseStaticMap(areaDef.staticMap);
    const portals = (areaDef.connections ?? []).map((conn, idx) => ({
      x: conn.placementX ?? 1 + idx,
      y: conn.placementY ?? 1,
      ...(conn.placementZ !== undefined ? { z: conn.placementZ } : {}),
      connection: conn
    }));
    return {
      map,
      startPos: { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) },
      portals,
      rooms: [],
      placedEntities: [...(areaDef.placedEntities || []), ...parsedEntities]
    };
  }

  if (areaDef.generatorType === 'streaming_overworld') {
    const chunkGrid = createInitialStreamingGrid(campaign, areaDef, 0, 0);
    const portals = (areaDef.connections ?? []).map((conn, idx) => ({
      x: conn.placementX ?? idx + 1,
      y: conn.placementY ?? 0,
      ...(conn.placementZ !== undefined ? { z: conn.placementZ } : {}),
      connection: conn
    }));
    return {
      map: {
        width: 0,
        height: 0,
        tiles: [],
        minZ: chunkGrid.minZ,
        maxZ: chunkGrid.maxZ,
        chunkGrid
      },
      startPos: { x: 0, y: 0 },
      portals,
      rooms: [],
      placedEntities: areaDef.placedEntities
    };
  }

  const rules = campaign.rules.map;
  const width = rules.width;
  const height = rules.height;
  const palette = resolvePalette(areaDef);

  // Stages 1–4 executed through the verified stage ordering contract
  const pipeline = runDungeonGenerationPipeline(areaDef, width, height, palette, rules);

  const map: GameMap = {
    width,
    height,
    tiles: pipeline.tiles
  };

  const rooms = pipeline.rooms;
  const effectiveContext: DirectorContext = {
    playerLevel: context?.playerLevel ?? 1,
    tokenPool: context?.tokenPool ?? new Set<string>(),
    areaMutation: context?.areaMutation,
    reservedTokens: context?.reservedTokens,
    hotPathCoords: pipeline.hotPathCoords
  };

  // Stage 5: Encounter ecology synthesis
  const extraOccupiedCoordinates = new Set<string>();
  if (pipeline.startPos.x >= 0 && pipeline.startPos.y >= 0) {
    extraOccupiedCoordinates.add(`${pipeline.startPos.x},${pipeline.startPos.y}`);
  }
  for (const p of pipeline.portals) {
    extraOccupiedCoordinates.add(`${p.x},${p.y}`);
  }

  const finalPlacedEntities: PlacedEntityDef[] = [...pipeline.placedEntities];
  const portalsResult = { startPos: pipeline.startPos, portals: pipeline.portals };
  const directorResult = runEncounterDirector(
    campaign,
    areaDef,
    map,
    rooms,
    finalPlacedEntities,
    effectiveContext,
    extraOccupiedCoordinates
  );

  if (directorResult.newEntities.length > 0) {
    finalPlacedEntities.push(...directorResult.newEntities);
  }

  return {
    map,
    startPos: portalsResult.startPos,
    portals: portalsResult.portals,
    rooms,
    placedEntities: finalPlacedEntities.length > 0 ? finalPlacedEntities : undefined,
    directorReceipt: directorResult.receipt
  };
}
