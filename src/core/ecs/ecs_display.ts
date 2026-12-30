import type { ItemDefinition } from '../../types/campaign.types.ts';
import {
  type Component,
  ComponentType,
  type ItemComponent,
  type MemoryComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { locateEntityInWorld } from './ecs_world_storage.ts';

/**
 * Resolves the human-readable display name for an item component & optional definition,
 * honoring custom names, identification state, and unidentified name overrides.
 *
 * @param state Current GameState.
 * @param itemComp Optional item component.
 * @param itemDef Optional pre-resolved item definition.
 * @param fallback Fallback label if no name or ID is available (default `'item'`).
 * @returns Resolved display name string.
 */
export function resolveItemDisplayName(
  state: Readonly<GameState>,
  itemComp: Readonly<ItemComponent> | undefined,
  itemDef?: Readonly<ItemDefinition> | undefined,
  fallback = 'item'
): string {
  if (!itemComp) return fallback;
  if (itemComp.customName && itemComp.customName.trim().length > 0) {
    return itemComp.customName;
  }
  const resolvedDef = itemDef ?? state.campaign.items[itemComp.itemId];
  const isIdentified = state.identifiedItems.has(itemComp.itemId);
  const candidate = isIdentified
    ? resolvedDef?.name
    : (state.itemUnidentifiedNames.get(itemComp.itemId) ?? resolvedDef?.unidentifiedName);
  if (candidate && candidate.trim().length > 0) {
    return candidate;
  }
  return itemComp.itemId.trim().length > 0 ? itemComp.itemId : fallback;
}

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
    const resolvedItemName = resolveItemDisplayName(state, item, undefined, '');
    if (resolvedItemName.length > 0) {
      return resolvedItemName;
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
