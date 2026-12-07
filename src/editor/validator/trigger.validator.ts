import { isSupportedConditionPredicateType, isSupportedConsequenceActionType } from '../../systems/trigger.system.ts';
import type { CampaignData } from '../../types/campaign.types.ts';
import { TriggerTemplateSchema } from '../../types/trigger.types.ts';
import { sortTriggersByDependencyOrder } from '../../utils/trigger_ordering.ts';
import type { ValidationError } from './validator.types.ts';

export async function validateTriggers(campaign: Readonly<CampaignData>): Promise<ReadonlyArray<ValidationError>> {
  const errors: ValidationError[] = [];

  // 0. Validate trigger templates against TriggerTemplateSchema
  for (const [templateId, template] of Object.entries(campaign.triggerTemplates ?? {})) {
    const parsed = TriggerTemplateSchema.safeParse(template);
    if (!parsed.success) {
      errors.push({
        path: `/triggerTemplates/${templateId}`,
        message: `Invalid trigger template "${templateId}": ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        severity: 'error',
        fixSuggestion: 'Ensure the trigger template conforms to TriggerTemplateSchema.'
      });
    }
  }

  // 1. Map events to triggers that listen for them and validate condition/consequence types
  const eventToTriggers = new Map<string, string[]>();
  for (const [triggerId, trigger] of Object.entries(campaign.triggers)) {
    if (!eventToTriggers.has(trigger.eventType)) {
      eventToTriggers.set(trigger.eventType, []);
    }
    eventToTriggers.get(trigger.eventType)!.push(triggerId);

    for (let i = 0; i < trigger.conditions.length; i++) {
      const cond = trigger.conditions[i]!;
      const condType = (cond as { type: string }).type;
      if (!isSupportedConditionPredicateType(condType)) {
        errors.push({
          path: `/triggers/${triggerId}/conditions/${i}/type`,
          message: `Unknown trigger condition predicate type "${condType}" on trigger "${triggerId}".`,
          severity: 'error',
          fixSuggestion: 'Use a supported built-in condition predicate type or register a custom predicate handler.'
        });
      } else if (
        cond.type === 'custom_predicate' &&
        !isSupportedConditionPredicateType(cond.predicateId) &&
        !campaign.triggerPredicates?.[cond.predicateId]
      ) {
        errors.push({
          path: `/triggers/${triggerId}/conditions/${i}/predicateId`,
          message: `Unknown custom trigger predicateId "${cond.predicateId}" on trigger "${triggerId}".`,
          severity: 'error',
          fixSuggestion: 'Register the predicate in campaign.triggerPredicates or registerTriggerPredicateHandler.'
        });
      }
    }

    const allConsequences = [
      ...trigger.consequences.map((c, idx) => ({ c, field: 'consequences', idx })),
      ...(trigger.fallbackConsequences ?? []).map((c, idx) => ({ c, field: 'fallbackConsequences', idx }))
    ];
    for (const { c, field, idx } of allConsequences) {
      const consType = (c as { type: string }).type;
      if (!isSupportedConsequenceActionType(consType)) {
        errors.push({
          path: `/triggers/${triggerId}/${field}/${idx}/type`,
          message: `Unknown trigger consequence type "${consType}" on trigger "${triggerId}".`,
          severity: 'error',
          fixSuggestion: 'Use a supported consequence action type or register a custom consequence handler.'
        });
      }
    }
  }

  // 1b. Validate explicit `dependsOnTriggerIds` topological acyclicity within each event bucket
  for (const [eventType, ids] of eventToTriggers.entries()) {
    const bucket = ids.map((id) => campaign.triggers[id]!);
    const { cyclicTriggerIds } = sortTriggersByDependencyOrder(bucket);
    if (cyclicTriggerIds.length > 0) {
      errors.push({
        path: `/triggers`,
        message: `Cyclic dependsOnTriggerIds detected in event bucket "${eventType}": ${cyclicTriggerIds.join(', ')}`,
        severity: 'error',
        fixSuggestion: 'Remove circular dependsOnTriggerIds references so trigger dependencies form a DAG.'
      });
    }
  }

  // 2. Build dependency graph (Trigger -> triggers it emits events for)
  const graph = new Map<string, Set<string>>();
  for (const [triggerId, trigger] of Object.entries(campaign.triggers)) {
    const dependencies = new Set<string>();
    for (const consequence of trigger.consequences) {
      if (consequence.type !== 'emit_event') continue;

      const emittedEventType = consequence.type === 'emit_event' ? consequence.eventType : undefined;
      if (!emittedEventType) continue;

      const chainedTriggers = eventToTriggers.get(emittedEventType) || [];
      for (const chained of chainedTriggers) {
        dependencies.add(chained);
      }
    }
    graph.set(triggerId, dependencies);
  }

  // 3. Cycle detection (DFS)
  const visited = new Set<string>();
  const recursionStack = new Set<string>();

  const hasCycle = (node: string, path: string[]): boolean => {
    if (recursionStack.has(node)) {
      reportCycle(node, path, campaign, errors);
      return true;
    }
    if (visited.has(node)) return false;

    visited.add(node);
    recursionStack.add(node);
    path.push(node);

    const neighbors = graph.get(node) || new Set();
    for (const neighbor of neighbors) {
      hasCycle(neighbor, path);
    }

    path.pop();
    recursionStack.delete(node);
    return false;
  };

  for (const triggerId of Object.keys(campaign.triggers)) {
    if (!visited.has(triggerId)) {
      hasCycle(triggerId, []);
    }
    // Yield outside recursive traversal to keep UI responsive
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return errors;
}

/**
 * Helper to analyze and report a cycle. Only reports errors if the cycle lacks gating conditions.
 */
function reportCycle(
  node: string,
  path: ReadonlyArray<string>,
  campaign: Readonly<CampaignData>,
  errors: ValidationError[]
): void {
  const cycleStartIndex = path.indexOf(node);
  const cycleNodes = path.slice(cycleStartIndex);

  // Check if any trigger in the cycle has conditions (gating)
  const hasGating = cycleNodes.some((cNode) => {
    const trigger = campaign.triggers[cNode];
    return trigger && trigger.conditions.length > 0;
  });

  if (!hasGating) {
    errors.push({
      path: `/triggers`,
      message: `Unconditional trigger recursion loop detected: ${cycleNodes.join(' -> ')} -> ${node}`,
      severity: 'error',
      fixSuggestion: `Add a condition to at least one trigger in the loop (e.g. check a fact set during execution) so it doesn't fire infinitely.`
    });
  }
}
