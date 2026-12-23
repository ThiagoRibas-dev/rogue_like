import { type Component, ComponentType, type MemoryComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { locateEntityInWorld } from './ecs_world_storage.ts';

/**
 * Resolves the human-readable display name for any entity or item reactively from its ECS components
 * across all 5 world storage buckets using the fallback hierarchy: Name -> ID -> Icon (glyph) -> fallback.
 *
 * @param state The current GameState.
 * @param entityId The target entity ID.
 * @param fallback Optional fallback label if the entity has no name, ID, or glyph.
 * @returns The resolved display name string.
 */
export function resolveEntityDisplayName(state: Readonly<GameState>, entityId: EntityId, fallback?: string): string {
  const compMap = locateEntityInWorld(state, entityId)?.components;
  if (!compMap) {
    const archived = state.deceasedActors?.[String(entityId)];
    if (archived && archived.displayName.trim().length > 0) {
      return archived.displayName;
    }
  }
  const readComp = <T extends ComponentType>(type: T): Extract<Component, { readonly type: T }> | undefined =>
    compMap?.[type] as Extract<Component, { readonly type: T }> | undefined;

  const identity = readComp(ComponentType.Identity);
  if (identity && identity.name.trim().length > 0) {
    return `${identity.name} ${identity.title ?? ''}`.trim();
  }

  const item = readComp(ComponentType.Item);
  if (item) {
    if (item.customName && item.customName.trim().length > 0) {
      return item.customName;
    }
    const itemDef = state.campaign.items[item.itemId];
    const isIdentified = state.identifiedItems.has(item.itemId);
    const resolvedItemName = isIdentified
      ? itemDef?.name
      : (state.itemUnidentifiedNames.get(item.itemId) ?? itemDef?.unidentifiedName);
    if (resolvedItemName && resolvedItemName.trim().length > 0) {
      return resolvedItemName;
    }
    if (item.itemId.trim().length > 0) {
      return item.itemId;
    }
  }

  const field = readComp(ComponentType.Field);
  if (field) {
    const fieldName = state.campaign.fields[field.fieldType]?.name;
    if (fieldName && fieldName.trim().length > 0) {
      return fieldName;
    }
    if (field.fieldType.trim().length > 0) {
      return field.fieldType;
    }
  }

  const template = readComp(ComponentType.Template);
  if (template) {
    const templateDef = state.campaign.entities[template.templateId];
    if (templateDef?.name && templateDef.name.trim().length > 0) {
      return templateDef.name;
    }
    if (template.templateId.trim().length > 0) {
      return template.templateId;
    }
  }

  if (readComp(ComponentType.Player) !== undefined) {
    return 'Adventurer';
  }

  const portal = readComp(ComponentType.Portal);
  if (portal) {
    const targetAreaName = state.campaign.areas[portal.targetAreaId]?.name ?? portal.targetAreaId;
    return `Passage (${targetAreaName})`;
  }

  const renderable = readComp(ComponentType.Renderable);
  if (renderable && renderable.glyph.trim().length > 0) {
    return renderable.glyph;
  }

  if (fallback !== undefined) {
    return fallback;
  }

  return readComp(ComponentType.Actor) !== undefined ? 'Actor' : 'Feature';
}

/**
 * Returns an initialized default `MemoryComponent` for players, merchants, and dialogue NPCs.
 *
 * @returns Initialized empty MemoryComponent.
 */
export function createDefaultMemoryComponent(): MemoryComponent {
  return {
    type: ComponentType.Memory,
    factionStandings: {},
    grudges: [],
    facts: [],
    knowledge: {}
  };
}
