// Re-export all ECS Core primitives, storage, queries, and spatial indexing
export {
  createEntity,
  updateSpatialIndex,
  patchSpatialIndexForEntity,
  patchSpatialIndexInPlace,
  getEntitiesAtPosition,
  addComponent,
  removeComponent,
  getComponent,
  queryEntities,
  removeEntity,
  resolveEntityDisplayName,
  createDefaultMemoryComponent,
  isPlayerEntity,
  getPlayerEntityId
} from './ecs/ecs_core.ts';

// Re-export batched ECS transaction helpers
export { withEcsBatch, withEcsBatchState, type EcsBatch } from './ecs/ecs_batch.ts';

// Re-export entity spawning, item creation, and promotion
export { spawnEntity, spawnItem, promoteEntity } from './ecs/ecs_spawner.ts';

// Re-export ownership traversal, limbo packaging, controller links, and resource pools
export {
  collectOwnedEntityIds,
  shouldControlledEntityFollowAcrossAreas,
  type ExtraEntityRefCollector,
  tickControllerLinksAndOverlays,
  tickEntityItemOverlays,
  consumeResourcePool,
  refreshResourcePools,
  moveToLimbo
} from './ecs/ecs_lifecycle.ts';

// Re-export 5-bucket World-Storage ECS SPOC primitives
export {
  type WorldStorageBucket,
  type WorldEntityLocation,
  locateEntityInWorld,
  getWorldEntityComponent,
  updateEntityComponentsInWorld,
  mapAllWorldEntityComponents,
  someWorldEntityComponents,
  wakeEntityIntoActiveArea
} from './ecs/ecs_world_storage.ts';
