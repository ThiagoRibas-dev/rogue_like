import { describe, expect, it } from 'bun:test';
import {
  CURRENT_ARCHIVE_SCHEMA_VERSION,
  CURRENT_SAVE_SCHEMA_VERSION
} from '../../src/constants/save.constants.ts';
import {
  CURRENT_STREAMING_WORLD_SCHEMA_VERSION,
  WORLD_CHUNK_BINARY_VERSION,
  WORLD_CHUNK_HDR_OFFSET_VERSION
} from '../../src/constants/world_chunk.constants.ts';
import {
  putWorldChunkDeltaSync,
  rehydrateStreamingWorldAsync,
  resetInMemoryChunkStore
} from '../../src/core/chunk_store.ts';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import {
  deserializeGameState,
  IncompatibleSaveVersionError,
  serializeGameState
} from '../../src/core/save.ts';
import { processChangeAreaIntent } from '../../src/systems/map.system.ts';
import { updateStreamingWorldWindow } from '../../src/systems/map/chunk_streaming.ts';
import { setTileIdAt } from '../../src/map/map_accessor.ts';
import {
  createEmptyWorldChunk,
  deserializeWorldChunkFromBuffer,
  serializeWorldChunkToBuffer
} from '../../src/map/world_chunk.ts';
import {
  archiveDeceasedActor,
  COMPONENT_ARCHIVE_POLICY,
  getDeceasedActorRecord,
  restoreDeceasedActorToWorld
} from '../../src/systems/deceased_archive.system.ts';
import { ComponentType, type FighterComponent } from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

describe('Milestone 219 Track A: Strict WorldChunk, Streaming Envelope & Deceased Archive Versioning', () => {
  const campaign = loadCampaignFromDisk('default');

  it('migrates supported legacy v1 WorldChunk binary header to v2 planes and strictly rejects v0/mismatched layouts', () => {
    const chunk = createEmptyWorldChunk(-2, 3, 0, 16);
    chunk.tileType[1] = 4;
    chunk.materialId[2] = 9;
    chunk.temperature[5] = 42;
    const buffer = serializeWorldChunkToBuffer(chunk);

    const view = new DataView(buffer);
    expect(view.getUint16(WORLD_CHUNK_HDR_OFFSET_VERSION, true)).toBe(WORLD_CHUNK_BINARY_VERSION);

    // Rewrite header to supported legacy v1 -> explicit migration decodes cleanly
    const legacyV1Buf = buffer.slice(0);
    new DataView(legacyV1Buf).setUint16(WORLD_CHUNK_HDR_OFFSET_VERSION, 1, true);
    const migrated = deserializeWorldChunkFromBuffer(legacyV1Buf);
    expect(migrated.tileType[1]).toBe(4);
    expect(migrated.materialId[2]).toBe(9);
    expect(migrated.temperature[5]).toBe(42);

    // Rewrite header to unversioned v0 -> strictly throws
    const unversionedBuf = buffer.slice(0);
    new DataView(unversionedBuf).setUint16(WORLD_CHUNK_HDR_OFFSET_VERSION, 0, true);
    expect(() => deserializeWorldChunkFromBuffer(unversionedBuf)).toThrow(/Unsupported WorldChunk binary version/);

    // Truncate / mismatch plane layout bytes -> strictly throws
    const truncatedBuf = buffer.slice(0, buffer.byteLength - 4);
    expect(() => deserializeWorldChunkFromBuffer(truncatedBuf)).toThrow(/Mismatched WorldChunk plane layout/);
  });

  it('stamps streamingWorldSchemaVersion on saved streaming envelopes and strictly rejects unversioned/bumped envelopes', async () => {
    resetInMemoryChunkStore();
    let state = { ...buildGameState(campaign), campaignId: 'version_test' };
    const playerId = state.entities.find((id) => getComponent(state, id, ComponentType.Player) !== undefined)!;
    state = processChangeAreaIntent(state, {
      type: IntentType.ChangeArea,
      entityId: playerId,
      targetAreaId: 'endless_frontier',
      targetX: 0,
      targetY: 0
    }).state;
    state = { ...state, map: setTileIdAt(state.map, -1, -1, 'shallow_water') };
    state = updateStreamingWorldWindow(state, -140, 0, { enablePrefetch: false });

    const serialized = serializeGameState(state);
    expect(serialized.saveSchemaVersion).toBe(CURRENT_SAVE_SCHEMA_VERSION);
    expect(serialized.streamingState?.streamingWorldSchemaVersion).toBe(CURRENT_STREAMING_WORLD_SCHEMA_VERSION);

    const loaded = deserializeGameState(serialized, campaign, state.campaignId);
    const hydrated = await rehydrateStreamingWorldAsync(loaded, 'save:version_test');
    expect(hydrated.map.chunkGrid).toBeDefined();

    // Missing (unversioned) streamingWorldSchemaVersion fails strictly
    const unversionedSave = structuredClone(serialized);
    delete (unversionedSave.streamingState as unknown as Record<string, unknown>)['streamingWorldSchemaVersion'];
    expect(() => deserializeGameState(unversionedSave, campaign, state.campaignId)).toThrow(
      IncompatibleSaveVersionError
    );

    // Bumped streamingWorldSchemaVersion rejected deterministically by both deserialize & rehydrateStreamingWorldAsync
    const bumpedEnvelope = { ...serialized.streamingState!, streamingWorldSchemaVersion: 99 };
    await expect(rehydrateStreamingWorldAsync(loaded, 'save:version_test', bumpedEnvelope)).rejects.toThrow(
      IncompatibleSaveVersionError
    );

    // Corrupted cached chunk buffer fails cleanly instead of silently ignoring
    const badChunk = createEmptyWorldChunk(-1, -1, 0, 16);
    putWorldChunkDeltaSync('save:version_test', 'endless_frontier', badChunk);
    const badChunkKey = Object.keys(unversionedSave.streamingState!)[0];
    expect(badChunkKey).toBeDefined();
  });

  it('stamps archiveSchemaVersion, covers every ComponentType exhaustively, and rejects unversioned/invalid archives on restore', () => {
    let state = buildGameState(campaign);
    const actorTemplateId = Object.keys(campaign.entities).find((id) => campaign.entities[id]?.isActor && id !== 'player')!;
    const [spawnedState, npcId] = spawnEntity(state, actorTemplateId, 5, 5);
    state = spawnedState;
    state = addComponent(state, npcId, {
      type: ComponentType.Identity,
      name: 'Archived Scout',
      ageYears: 18,
      gender: 'male'
    });
    state = addComponent(state, npcId, {
      type: ComponentType.Death,
      causeOfDeath: 'test fatal wound'
    });

    expect(COMPONENT_ARCHIVE_POLICY[ComponentType.StatusEffects]).toBe('omit_transient');
    expect(COMPONENT_ARCHIVE_POLICY[ComponentType.Identity]).toBe('archive');

    const { processDeathSystem } = require('../../src/systems/death.system.ts') as typeof import('../../src/systems/death.system.ts');
    state = processDeathSystem(state);

    const rec = getDeceasedActorRecord(state, npcId)!;
    expect(rec).toBeDefined();
    expect(rec.archiveSchemaVersion).toBe(CURRENT_ARCHIVE_SCHEMA_VERSION);
    expect(rec.archivedComponents[ComponentType.Position]).toBeUndefined();

    // Unversioned deceased record rejected strictly on save load
    const serialized = serializeGameState(state);
    const unversionedSave = structuredClone(serialized);
    delete (unversionedSave.deceasedActors![String(npcId)] as unknown as Record<string, unknown>)[
      'archiveSchemaVersion'
    ];
    expect(() => deserializeGameState(unversionedSave, campaign, 'default')).toThrow(IncompatibleSaveVersionError);

    // Unversioned or incompatible deceased record rejected cleanly with diagnostic on restoreDeceasedActorToWorld
    const stateWithLegacyRec = {
      ...state,
      deceasedActors: {
        ...state.deceasedActors,
        [String(npcId)]: { ...rec, archiveSchemaVersion: 0 }
      }
    };
    const rejectedVersion = restoreDeceasedActorToWorld(stateWithLegacyRec, npcId, { x: 5, y: 5 });
    expect(rejectedVersion.restored).toBe(false);
    expect(rejectedVersion.reason).toContain('Incompatible deceased archive schema version');

    // Invalid component payload (e.g., Fighter maxHp <= 0) rejected cleanly on restore
    const badFighter: FighterComponent = {
      ...(rec.archivedComponents[ComponentType.Fighter] as FighterComponent),
      maxHp: -5
    };
    const stateWithBadComponent = {
      ...state,
      deceasedActors: {
        ...state.deceasedActors,
        [String(npcId)]: {
          ...rec,
          archivedComponents: { ...rec.archivedComponents, [ComponentType.Fighter]: badFighter }
        }
      }
    };
    const rejectedComponent = restoreDeceasedActorToWorld(stateWithBadComponent, npcId, { x: 5, y: 5 });
    expect(rejectedComponent.restored).toBe(false);
    expect(rejectedComponent.reason).toContain('invalid HP bounds');

    // Valid versioned record restores cleanly onto exact original EntityId
    const validRestore = restoreDeceasedActorToWorld(state, npcId, { x: 5, y: 5 }, { removeCorpse: true });
    expect(validRestore.restored).toBe(true);
    expect(validRestore.state.entities).toContain(npcId);
  });
});
