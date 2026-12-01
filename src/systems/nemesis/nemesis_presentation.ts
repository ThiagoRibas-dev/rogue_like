import { ComponentType, type TagsComponent, type TraitsComponent } from '../../types/components.types.ts';
import { type EntityId, type GameState } from '../../types/game-state.types.ts';
import { getComponent, queryEntities } from '../../core/ecs.ts';
import { composeProceduralDialogueLine } from '../social/procedural_dialogue.ts';

/**
 * Centralized helper to pool and resolve barks from an entity's active tags, traits,
 * and Stage 2 Ruskin procedural dialogue pools (`dialogue_pools.json`).
 *
 * @param state The current global game state.
 * @param entityId The EntityId of the entity to retrieve barks for.
 * @param barkType The category of bark (e.g., 'encounter_nemesis', 'cheat_death', 'victory_taunt', 'bark_combat').
 * @returns An array of matching bark strings.
 */
export function getEntityBarks(state: GameState, entityId: EntityId, barkType: string): string[] {
  const barks: string[] = [];

  const tagsComp = getComponent(state, entityId, ComponentType.Tags) as TagsComponent | undefined;
  if (tagsComp) {
    for (const tag of tagsComp.tags) {
      const tagDef = state.campaign.tagRegistry[tag];
      if (tagDef && tagDef.barks && tagDef.barks[barkType]) {
        barks.push(...tagDef.barks[barkType]);
      }
    }
  }

  const traitsComp = getComponent(state, entityId, ComponentType.Traits) as TraitsComponent | undefined;
  if (traitsComp) {
    for (const trait of traitsComp.traits) {
      const traitDef = state.campaign.traitRegistry[trait];
      if (traitDef && traitDef.barks && traitDef.barks[barkType]) {
        barks.push(...(traitDef.barks[traitTypeOrBark(barkType)] ?? []));
      }
    }
  }

  if (barks.length === 0) {
    const listenerId = queryEntities(state, [ComponentType.Player])[0] ?? entityId;
    const poolCategory = barkType.startsWith('bark_') ? barkType : 'bark_combat';
    const composed = composeProceduralDialogueLine(state, entityId, listenerId, poolCategory);
    if (composed.ruleId !== 'fallback_empty') {
      barks.push(composed.text);
    }
  }

  return barks;
}

function traitTypeOrBark(barkType: string): string {
  return barkType;
}
