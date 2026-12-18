import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { ComponentType, type TacticalDoctrineComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_FEATURE_TAG } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SkillActionCostOverride } from '../types/system/effect_system.types.ts';

export type ActiveSkillActionCost = 'standard' | 'move' | 'full_round' | 'swift' | 'immediate' | 'free' | 'none';

/** Result of resolving an active skill's effective action cost for the current round. */
export interface ActiveSkillActionCostResolution {
  readonly actionCost: ActiveSkillActionCost;
  readonly overrideKey?: string | undefined;
  readonly usesPerRound?: number | undefined;
}

/**
 * Resolves the effective action cost of actively using `skillId` this round, checking
 * declarative `skillActionCostOverrides` from active feats (e.g., *Quick Reconnoiter*
 * making Spot or Listen a free action once per round) against `triggeredUsesThisRound`.
 */
export function resolveActiveSkillActionCost(
  state: Readonly<GameState>,
  actorId: EntityId,
  skillId: string,
  defaultActionCost: ActiveSkillActionCost = 'move'
): ActiveSkillActionCostResolution {
  const sysContent = getDnD35SystemContent(state.campaign);
  if (!sysContent) {
    return { actionCost: defaultActionCost };
  }
  const dndData = getDnD35EntityData(state, actorId);
  const suppressedIds = dndData.suppressedBundleIds ?? [];
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  const triggerKey = `${DND35E_FEATURE_TAG.FreeSkillUsePrefix}${skillId}`;

  const candidates: DnD35SkillActionCostOverride[] = [];
  for (const rawFeat of dndData.feats ?? []) {
    const { baseFeatId } = parseParameterizedFeatId(rawFeat);
    if (suppressedIds.includes(rawFeat) || suppressedIds.includes(baseFeatId)) continue;
    const featDef = sysContent.feats[rawFeat] ?? sysContent.feats[baseFeatId];
    if (!featDef) continue;
    for (const ov of [
      ...(featDef.skillActionCostOverrides ?? []),
      ...(featDef.effectBundle?.skillActionCostOverrides ?? [])
    ]) {
      if (ov.skillId === skillId) {
        candidates.push(ov);
      }
    }
  }

  for (const ov of candidates) {
    if (canUseTriggeredReactionThisRound(doctrine, triggerKey, ov.usesPerRound)) {
      return {
        actionCost: ov.actionCost,
        overrideKey: triggerKey,
        usesPerRound: ov.usesPerRound
      };
    }
  }

  return { actionCost: defaultActionCost };
}

/**
 * Records consumption of one per-round override use for an active skill check in `TacticalDoctrineComponent`.
 */
export function consumeActiveSkillActionUse(
  state: GameState,
  actorId: EntityId,
  overrideKey: string | undefined
): GameState {
  if (!overrideKey) return state;
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  return addComponent(state, actorId, incrementTriggeredReactionUse(doctrine, overrideKey));
}
