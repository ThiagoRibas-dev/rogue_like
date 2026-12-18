import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { ComponentType, type ItemComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { getDnD35ItemDefinition, getDnD35ItemsRegistry } from '../srd_registry.ts';
import {
  type DnD35ActivatedAbilityDescriptor,
  type DnD35ItemDefinition,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { collectItemEnhancementIds, resolveEffectiveItemDefinition } from './item_inheritance.ts';

/** Resolved item ability descriptor paired with its optional owning `ResourcePool` config. */
export interface ResolvedItemAbilityMatch {
  readonly itemComp: ItemComponent;
  readonly itemDef: DnD35ItemDefinition;
  readonly ability: DnD35ActivatedAbilityDescriptor;
  readonly resourcePool?: NonNullable<DnD35ItemDefinition['effectBundle']>['resourcePool'] | undefined;
}

/**
 * Looks up an activated ability descriptor and its resource pool on an item or its enhancements.
 * Leaf helper shared between turn budget checks and item activation execution.
 */
export function resolveItemAbilityDescriptor(
  state: GameState,
  itemEntityId: EntityId,
  abilityId: string
): ResolvedItemAbilityMatch | undefined {
  const itemComp = getComponent(state, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
  const rawDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
  if (!itemComp || !rawDef) return undefined;
  const itemDef = resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(state.campaign), itemComp);

  if (itemDef.effectBundle) {
    const found = itemDef.effectBundle.activatedAbilities.find((a) => a.abilityId === abilityId);
    if (found) {
      return {
        itemComp,
        itemDef,
        ability: found,
        ...(itemDef.effectBundle.resourcePool ? { resourcePool: itemDef.effectBundle.resourcePool } : {})
      };
    }
  }

  const enhReg = getDnD35SystemContent(state.campaign)?.itemEnhancements ?? {};
  const enhIds = collectItemEnhancementIds(itemDef, itemComp);
  for (const enhId of enhIds) {
    const bundle = enhReg[enhId]?.effectBundle;
    if (!bundle) continue;
    const found = bundle.activatedAbilities.find((a) => a.abilityId === abilityId);
    if (found) {
      return {
        itemComp,
        itemDef,
        ability: found,
        ...(bundle.resourcePool ? { resourcePool: bundle.resourcePool } : {})
      };
    }
  }

  return undefined;
}
