import { type Component, ComponentType, type PositionComponent } from '../../types/components.types.ts';
import { type EntityId, type GameState, toEntityId } from '../../types/game-state.types.ts';
import { patchSpatialIndexForEntity } from './ecs_spatial.ts';
import { isEntityIdInUse } from './ecs_world_storage.ts';

/**
 * Creates a new entity in the active game state, returning the updated state and collision-free EntityId.
 *
 * @param state The current game state.
 * @returns A tuple of the updated game state and the newly created EntityId.
 */
export function createEntity(state: GameState): [GameState, EntityId] {
  let candidateId = state.nextEntityId;
  let newId: EntityId = toEntityId(candidateId);
  while (isEntityIdInUse(state, newId)) {
    candidateId++;
    newId = toEntityId(candidateId);
  }

  const nextEntities: ReadonlyArray<EntityId> = [...state.entities, newId];
  const nextComponents: Map<EntityId, Readonly<Record<string, Component>>> = new Map(state.components);
  nextComponents.set(newId, {});

  return [
    {
      ...state,
      entities: nextEntities,
      components: nextComponents,
      nextEntityId: candidateId + 1
    },
    newId
  ];
}

/**
 * Attaches or replaces a component on an active entity in the game state.
 *
 * @param state The current game state.
 * @param entityId The target EntityId to add the component to.
 * @param component The Component to add.
 * @returns The updated game state.
 */
export function addComponent<C extends Component>(state: GameState, entityId: EntityId, component: C): GameState {
  const entityComponents = state.components.get(entityId) ?? {};
  const prevPos =
    component.type === ComponentType.Position
      ? (entityComponents[ComponentType.Position] as PositionComponent | undefined)
      : undefined;

  const nextComponents = new Map(state.components);
  nextComponents.set(entityId, { ...entityComponents, [component.type]: component });

  const nextSpatialIndex =
    component.type === ComponentType.Position
      ? patchSpatialIndexForEntity(state.spatialIndex, entityId, prevPos, component)
      : state.spatialIndex;

  return {
    ...state,
    components: nextComponents,
    spatialIndex: nextSpatialIndex
  };
}

/**
 * Removes a component of a specific type from an active entity.
 *
 * @param state The current game state.
 * @param entityId The EntityId to modify.
 * @param type The ComponentType to remove.
 * @returns The updated game state.
 */
export function removeComponent<T extends ComponentType>(state: GameState, entityId: EntityId, type: T): GameState {
  const entityComponents = state.components.get(entityId);
  if (!entityComponents || entityComponents[type] === undefined) return state;

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { [type]: removed, ...rest } = entityComponents;

  const nextComponents = new Map(state.components);
  nextComponents.set(entityId, rest);

  const prevPos =
    type === (ComponentType.Position as ComponentType) ? (removed as PositionComponent | undefined) : undefined;
  const nextSpatialIndex =
    prevPos !== undefined
      ? patchSpatialIndexForEntity(state.spatialIndex, entityId, prevPos, undefined)
      : state.spatialIndex;

  return { ...state, components: nextComponents, spatialIndex: nextSpatialIndex };
}

/**
 * Retrieves a component of a specific type from an active entity.
 *
 * @param state The current game state.
 * @param entityId The EntityId to inspect.
 * @param type The ComponentType to search for.
 * @returns The matching Component, or undefined if not found.
 */
export function getComponent<T extends ComponentType>(
  state: GameState,
  entityId: EntityId,
  type: T
): Extract<Component, { readonly type: T }> | undefined {
  const entityComponents = state.components.get(entityId);
  if (entityComponents === undefined) {
    return undefined;
  }
  return entityComponents[type] as Extract<Component, { readonly type: T }> | undefined;
}

/**
 * Queries all active entities that possess all of the requested component types.
 *
 * @param state The current game state.
 * @param types The list of ComponentTypes that entities must have.
 * @returns An array of EntityIds that match the query.
 */
export function queryEntities<T extends ComponentType>(
  state: GameState,
  types: ReadonlyArray<T>
): ReadonlyArray<EntityId> {
  return state.entities.filter((entityId: EntityId) => {
    const entityComponents = state.components.get(entityId);
    if (entityComponents === undefined) {
      return false;
    }
    return types.every((type: T) => entityComponents[type] !== undefined);
  });
}

/**
 * Completely removes an active entity and its components from the active floor game state.
 *
 * @param state The current game state.
 * @param entityId The ID of the entity to remove.
 * @returns The updated game state.
 */
export function removeEntity(state: GameState, entityId: EntityId): GameState {
  const prevPos = getComponent(state, entityId, ComponentType.Position);
  const nextEntities = state.entities.filter((id) => id !== entityId);
  const nextComponents = new Map(state.components);
  nextComponents.delete(entityId);

  return {
    ...state,
    entities: nextEntities,
    components: nextComponents,
    spatialIndex:
      prevPos !== undefined
        ? patchSpatialIndexForEntity(state.spatialIndex, entityId, prevPos, undefined)
        : state.spatialIndex
  };
}

/**
 * Returns `true` when `entityId` currently carries a `PlayerComponent`.
 *
 * @param state The current game state.
 * @param entityId EntityId to check.
 * @returns True if player entity.
 */
export function isPlayerEntity(state: Readonly<GameState>, entityId: EntityId): boolean {
  return state.components.get(entityId)?.[ComponentType.Player] !== undefined;
}

/**
 * Resolves the active player's `EntityId` from `GameState`, or `undefined` if none exists.
 *
 * @param state The current game state.
 * @returns Active player EntityId or undefined.
 */
export function getPlayerEntityId(state: Readonly<GameState>): EntityId | undefined {
  return state.entities.find((id) => state.components.get(id)?.[ComponentType.Player] !== undefined);
}
