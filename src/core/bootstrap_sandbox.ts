import * as ROT from 'rot-js';
import type { GeneratedArea } from '../map/generator.ts';
import { syncDisplayLayout, configureDisplayForCampaign } from '../rendering/display.ts';
import { updateExploredTiles } from '../systems/map.system.ts';
import { addMessage, MessageLogCategory } from '../systems/message.system.ts';
import { ComponentType } from '../types/components.types.ts';
import type { CampaignData } from '../types/campaign.types.ts';
import { type GameState, UIMode } from '../types/game-state.types.ts';
import { resolveCampaignAssetBasePath, resolveCampaignDefaults } from '../utils/campaign_defaults.ts';
import { getComponent } from './ecs/ecs_core.ts';
import { spawnItem } from './ecs/ecs_item_promoter.ts';
import { spawnEntity } from './ecs/ecs_spawner.ts';
import { loadCampaign } from './loader.ts';
import { setTelemetryStore } from './telemetry.ts';
import { clearChunkStoreScope, resolveDefaultChunkScopeKey } from './chunk_store.ts';
import { clearStreamingPrefetchCache } from '../systems/map/chunk_streaming.ts';
import { addActor, clearScheduler, initEngine, startEngine } from './scheduler.ts';
import { initializeCampaignWorldEntities } from './bootstrap.ts';
import { createFreshGameState } from './bootstrap/world_entities_bootstrap.ts';

/**
 * Bootstraps and starts a test encounter sandbox for the encounter director
 * or developer encounter testing.
 *
 * @param campaignId The campaign identifier to load.
 * @param currentState The current game state to extend.
 * @param display The ROT.js display instance to attach.
 * @param generatedArea The generated area data to place entities in.
 * @param setGlobalState State setter callback for the session controller.
 * @param preloadedCampaign Optional active campaign document to avoid re-fetching from disk.
 */
export async function startSandboxEncounter(
  campaignId: string,
  currentState: GameState,
  display: ROT.Display,
  generatedArea: GeneratedArea,
  setGlobalState: (s: GameState) => void,
  preloadedCampaign?: CampaignData
): Promise<void> {
  const newCampaign = preloadedCampaign ?? (await loadCampaign(campaignId));

  let state: GameState = {
    ...currentState,
    campaignId,
    campaign: newCampaign,
    isSandbox: true
  };

  const basePath = resolveCampaignAssetBasePath(newCampaign);
  await configureDisplayForCampaign(display, newCampaign, basePath);

  display.setOptions({
    bg: newCampaign.theme.colors.background ?? '#000000',
    fg: newCampaign.theme.colors.playerFg ?? '#ffffff'
  });
  syncDisplayLayout(display, state);

  const scopeKey = resolveDefaultChunkScopeKey(campaignId);
  clearStreamingPrefetchCache(undefined, scopeKey);
  await clearChunkStoreScope(scopeKey);
  clearScheduler();
  initEngine();

  const worldEntities = initializeCampaignWorldEntities(newCampaign, state.nextEntityId || 1);

  const { map, startPos, rooms, placedEntities } = generatedArea;

  state = {
    ...createFreshGameState({
      campaignId,
      campaign: newCampaign,
      uiMode: UIMode.Game,
      map,
      currentAreaId: newCampaign.rules.map.startingAreaId,
      activeRooms: rooms ?? [],
      worldEntities,
      isRotated: state.isRotated,
      is3D: state.is3D,
      zoomLevel: state.zoomLevel,
      isSandbox: true
    }),
    rtwpState: state.rtwpState,
    engineMode: state.engineMode
  };

  // Spawn the player entity using dynamic campaign defaults (never hostile director 'protein' tag)
  const resolvedPlayerId = resolveCampaignDefaults(newCampaign).playerTemplateId;
  if (!resolvedPlayerId || !newCampaign.entities[resolvedPlayerId]) {
    throw new Error(`Sandbox encounter cannot start: campaign "${campaignId}" has no player entity template.`);
  }
  const [stateAfterPlayerSpawn] = spawnEntity(state, resolvedPlayerId, startPos.x, startPos.y);
  state = stateAfterPlayerSpawn;

  if (placedEntities) {
    for (const ent of placedEntities) {
      if (state.campaign.items[ent.templateId]) {
        [state] = spawnItem(state, ent.templateId, ent.x, ent.y);
      } else if (state.campaign.entities[ent.templateId]) {
        [state] = spawnEntity(
          state,
          ent.templateId,
          ent.x,
          ent.y,
          ent.dynamicTraits,
          ent.preExistingEntityId ? undefined : undefined
        );
      } else {
        console.warn(`Placed entity template ${ent.templateId} not found in registries.`);
      }
    }
  }

  state = updateExploredTiles(state);
  state = addMessage(state, 'Entering Encounter Sandbox...', MessageLogCategory.System);

  for (const id of state.entities) {
    const actor = getComponent(state, id, ComponentType.Actor);
    if (actor) {
      addActor(id);
    }
  }

  setTelemetryStore(state.telemetry);
  setGlobalState(state);
  startEngine();
}
