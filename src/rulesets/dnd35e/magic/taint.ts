/**
 * @file D&D 3.5e Heroes of Horror Dual-Axis Taint Mutation (`taint.ts` — Gap 10).
 * Mutates Corruption & Depravity scores safely while enforcing `taint_immunity`.
 */

import { addComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { ComponentType } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { isActorTaintImmune, readTaintEntityData } from './taint_summary.ts';

/** Result of mutating an actor's Corruption / Depravity scores via `applyTaintDelta`. */
export interface TaintDeltaResult {
  readonly state: GameState;
  readonly blockedByImmunity: boolean;
  readonly previousCorruption: number;
  readonly nextCorruption: number;
  readonly previousDepravity: number;
  readonly nextDepravity: number;
}

/** Mutates an actor's Corruption and/or Depravity score safely, enforcing `taint_immunity` on positive gains. */
export function applyTaintDelta(
  state: GameState,
  entityId: EntityId,
  params: {
    readonly axis: 'corruption' | 'depravity' | 'both';
    readonly delta: number;
    readonly ignoreImmunity?: boolean | undefined;
    readonly reasonLabel?: string | undefined;
    readonly explicitDndData?: DnD35EntityData | undefined;
  }
): TaintDeltaResult {
  const dndData = params.explicitDndData ?? readTaintEntityData(state, entityId);
  const prevC = Math.max(0, dndData?.taint?.corruption ?? 0);
  const prevD = Math.max(0, dndData?.taint?.depravity ?? 0);
  if (!dndData) {
    return {
      state,
      blockedByImmunity: false,
      previousCorruption: prevC,
      nextCorruption: prevC,
      previousDepravity: prevD,
      nextDepravity: prevD
    };
  }
  const targetName = resolveEntityDisplayName(state, entityId, 'Creature');
  if (!params.ignoreImmunity && params.delta > 0 && isActorTaintImmune(state, dndData)) {
    const nextState = addMessage(
      state,
      `${targetName} is immune to Taint (${params.reasonLabel ?? 'Pure Soul'}).`,
      MessageLogCategory.System
    );
    return {
      state: nextState,
      blockedByImmunity: true,
      previousCorruption: prevC,
      nextCorruption: prevC,
      previousDepravity: prevD,
      nextDepravity: prevD
    };
  }
  const nextC = params.axis === 'corruption' || params.axis === 'both' ? Math.max(0, prevC + params.delta) : prevC;
  const nextD = params.axis === 'depravity' || params.axis === 'both' ? Math.max(0, prevD + params.delta) : prevD;
  const updated: DnD35EntityData = {
    ...dndData,
    taint: { ...(dndData.taint ?? {}), corruption: nextC, depravity: nextD }
  };
  let nextState = addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: updated as unknown as Readonly<Record<string, unknown>>
  });
  nextState = addMessage(
    nextState,
    `${targetName}'s taint updated (Corruption ${nextC}, Depravity ${nextD}).`,
    MessageLogCategory.System
  );
  return {
    state: nextState,
    blockedByImmunity: false,
    previousCorruption: prevC,
    nextCorruption: nextC,
    previousDepravity: prevD,
    nextDepravity: nextD
  };
}
