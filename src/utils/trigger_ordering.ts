/**
 * @file Deterministic topological + priority ordering for declarative event triggers (`M219`).
 */

import type { TriggerDefinition } from '../types/trigger.types.ts';

/** Result of dependency-ordering a trigger bucket via Kahn's algorithm. */
export interface OrderedTriggerBucketResult {
  readonly ordered: ReadonlyArray<TriggerDefinition>;
  readonly cyclicTriggerIds: ReadonlyArray<string>;
}

/**
 * Orders a list of triggers honoring declared `dependsOnTriggerIds` edges first (dependencies execute before
 * dependents) and breaking ties deterministically by `priority` (higher first), then lexical `id`.
 * If a dependency cycle is present, remaining cyclic nodes are appended in deterministic `(priority desc, id asc)`
 * order and returned in `cyclicTriggerIds` for static campaign validation.
 *
 * @param triggers Unordered trigger definitions (typically within one `eventType` bucket).
 * @returns Deterministically dependency-ordered triggers and any cyclic trigger IDs.
 */
export function sortTriggersByDependencyOrder(triggers: ReadonlyArray<TriggerDefinition>): OrderedTriggerBucketResult {
  if (triggers.length <= 1) {
    return { ordered: [...triggers], cyclicTriggerIds: [] };
  }

  const byId = new Map<string, TriggerDefinition>();
  for (const trigger of triggers) {
    byId.set(trigger.id, trigger);
  }

  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const trigger of triggers) {
    inDegree.set(trigger.id, 0);
    dependents.set(trigger.id, []);
  }

  for (const trigger of triggers) {
    const seenDeps = new Set<string>();
    for (const depId of trigger.dependsOnTriggerIds ?? []) {
      if (depId === trigger.id) {
        // Self-cycle: keep in-degree positive so cycle detector reports it.
        inDegree.set(trigger.id, (inDegree.get(trigger.id) ?? 0) + 1);
        continue;
      }
      if (!byId.has(depId) || seenDeps.has(depId)) continue;
      seenDeps.add(depId);
      dependents.get(depId)!.push(trigger.id);
      inDegree.set(trigger.id, (inDegree.get(trigger.id) ?? 0) + 1);
    }
  }

  const compareReady = (aId: string, bId: string): number => {
    const a = byId.get(aId)!;
    const b = byId.get(bId)!;
    const prioDiff = (b.priority ?? 0) - (a.priority ?? 0);
    if (prioDiff !== 0) return prioDiff;
    return a.id.localeCompare(b.id);
  };

  const ready: string[] = [];
  for (const [id, deg] of inDegree.entries()) {
    if (deg === 0) ready.push(id);
  }
  ready.sort(compareReady);

  const ordered: TriggerDefinition[] = [];
  const emitted = new Set<string>();

  while (ready.length > 0) {
    const nextId = ready.shift()!;
    if (emitted.has(nextId)) continue;
    emitted.add(nextId);
    ordered.push(byId.get(nextId)!);

    for (const depTargetId of dependents.get(nextId) ?? []) {
      const nextDeg = (inDegree.get(depTargetId) ?? 0) - 1;
      inDegree.set(depTargetId, nextDeg);
      if (nextDeg === 0) {
        ready.push(depTargetId);
      }
    }
    ready.sort(compareReady);
  }

  const cyclicIds: string[] = [];
  if (ordered.length < triggers.length) {
    for (const trigger of triggers) {
      if (!emitted.has(trigger.id)) {
        cyclicIds.push(trigger.id);
      }
    }
    cyclicIds.sort(compareReady);
    for (const id of cyclicIds) {
      ordered.push(byId.get(id)!);
    }
  }

  return { ordered, cyclicTriggerIds: cyclicIds };
}
