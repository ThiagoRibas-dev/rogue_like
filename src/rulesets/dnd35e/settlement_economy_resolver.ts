import { getComponent } from '../../core/ecs/ecs_core.ts';
import { matchesEntityTagCondition } from '../../systems/reaction.system.ts';
import type { SocialActionDefinition } from '../../types/campaign/social.ts';
import {
  ComponentType,
  type AttitudeTier,
  type EquipmentComponent,
  type ItemComponent,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type { ActorSettlementEconomyModifiers } from '../../types/ruleset.types.ts';
import { evaluateDnD35eEntityDAG } from './cartridge/dnd35e_dag_adapter.ts';
import { parseParameterizedFeatId, resolveFeatEffectBundle } from './effect_bundle.ts';
import { resolveEffectiveItemDefinition } from './equipment/item_inheritance.ts';
import { resolveTypedModifiersWithBreakdown } from './modifiers/stacking_engine.ts';
import { getDnD35ItemDefinition, getDnD35ItemsRegistry } from './srd_registry.ts';
import { getDnD35SystemContent } from './types/dnd35e_system.types.ts';

const SETTLEMENT_GP_LIMIT_STEPS_STAT = 'settlement_gp_limit_category_steps';
const SUPPLIER_ACCESS_STATUS_ID = 'social_supplier_access';
const SUPPLIER_STEP_TAG_PREFIX = 'supplier_step:';

const DIPLOMACY_LADDER: ReadonlyArray<AttitudeTier> = ['hostile', 'unfriendly', 'indifferent', 'friendly', 'helpful'];

const DIPLOMACY_DC_MATRIX: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  hostile: { unfriendly: 20, indifferent: 25, friendly: 35, helpful: 50 },
  unfriendly: { indifferent: 15, friendly: 25, helpful: 40 },
  indifferent: { friendly: 15, helpful: 30 },
  friendly: { helpful: 20 }
};

function normalizeDiplomacyTier(tier: AttitudeTier): AttitudeTier {
  return tier === 'neutral' ? 'indifferent' : tier;
}

/**
 * Evaluates actor-scoped settlement economy adjustments (`settlement_gp_limit_category_steps` `StatModifier`s
 * plus active `social_supplier_access` status effects) for Trade UI, Buyback, and Merchant Stock (`Gap 34`).
 */
export function resolveDnD35eActorSettlementEconomyModifiers(
  state: Readonly<GameState>,
  actorId: EntityId,
  context: { readonly areaId: string; readonly transactionKind: 'buy' | 'sell' | 'lookup' }
): ActorSettlementEconomyModifiers {
  const dag = evaluateDnD35eEntityDAG(state as GameState, actorId);
  if (!dag) return {};

  const stepMods = (dag.statModifiers ?? []).filter((m) => m.targetStat === SETTLEMENT_GP_LIMIT_STEPS_STAT);
  const effectTags = [`transaction:${context.transactionKind}`];
  const featSteps = resolveTypedModifiersWithBreakdown(stepMods, {
    selfTags: dag.selfTags,
    effectTags
  }).total;

  let supplierStep = 0;
  const statuses = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const supplierEffect = statuses?.activeEffects.find(
    (e) => e.effectId === SUPPLIER_ACCESS_STATUS_ID && e.duration > 0
  );
  if (supplierEffect) {
    const tag = supplierEffect.grantedTags?.find((t) => t.startsWith(SUPPLIER_STEP_TAG_PREFIX));
    supplierStep = tag ? Number.parseInt(tag.slice(SUPPLIER_STEP_TAG_PREFIX.length), 10) || 1 : 1;
  }

  const totalSteps = featSteps + supplierStep;
  return {
    ...(totalSteps !== 0 ? { settlementCategoryStepBonus: totalSteps } : {})
  };
}

/**
 * Collects declarative social actions granted by an actor's active feats and equipped items (`Gap 35`).
 */
export function resolveDnD35eActorSocialActions(
  state: Readonly<GameState>,
  initiatorId: EntityId,
  _targetId: EntityId
): ReadonlyArray<SocialActionDefinition> {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dag = evaluateDnD35eEntityDAG(state as GameState, initiatorId);
  if (!sysContent || !dag) return [];

  const suppressed = new Set(dag.dndData.suppressedBundleIds ?? []);
  const collected: SocialActionDefinition[] = [];
  const seen = new Set<string>();

  const appendActions = (actions: ReadonlyArray<SocialActionDefinition> | undefined): void => {
    if (!actions) return;
    for (const action of actions) {
      if (seen.has(action.id)) continue;
      seen.add(action.id);
      collected.push(action);
    }
  };

  for (const rawFeatId of dag.dndData.feats ?? []) {
    const { baseFeatId, targetId } = parseParameterizedFeatId(rawFeatId);
    if (suppressed.has(baseFeatId) || suppressed.has(rawFeatId)) continue;
    const featDef = sysContent.feats[baseFeatId];
    if (!featDef) continue;
    const bundle = resolveFeatEffectBundle(featDef, targetId);
    if (bundle.activationCondition && !matchesEntityTagCondition(bundle.activationCondition, dag.selfTags)) {
      continue;
    }
    appendActions(bundle.grantedSocialActions);
  }

  const eq = getComponent(state, initiatorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  const itemRegistry = getDnD35ItemsRegistry(state.campaign);
  for (const slot of eq?.slots ?? []) {
    if (slot.equippedItem === null) continue;
    const ic = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const rawDef = ic ? getDnD35ItemDefinition(state.campaign, ic.itemId) : undefined;
    if (!ic || !rawDef) continue;
    const effDef = resolveEffectiveItemDefinition(rawDef, itemRegistry, ic);
    const bundle = effDef.effectBundle;
    if (!bundle || suppressed.has(bundle.bundleId)) continue;
    if (bundle.activationCondition && !matchesEntityTagCondition(bundle.activationCondition, dag.selfTags)) {
      continue;
    }
    appendActions(bundle.grantedSocialActions);
  }

  return collected;
}

/**
 * Evaluates a D&D 3.5e Diplomacy attitude-shift check (PHB p. 72 DC ladder) and returns
 * bounded shifted & post-expiry regression attitudes for two-phase temporary shifts (`Gap 35`).
 */
export function resolveDnD35eSocialAttitudeShift(
  _state: Readonly<GameState>,
  request: {
    readonly actorId: EntityId;
    readonly targetId: EntityId;
    readonly actionDef: SocialActionDefinition;
    readonly checkTotal: number;
    readonly startingAttitude: AttitudeTier;
  }
): {
  readonly success: boolean;
  readonly shiftedAttitude?: AttitudeTier | undefined;
  readonly postExpiryAttitude?: AttitudeTier | undefined;
  readonly postExpiryDurationTurns?: number | undefined;
} {
  const startNorm = normalizeDiplomacyTier(request.startingAttitude);
  const startIdx = DIPLOMACY_LADDER.indexOf(startNorm);
  if (startIdx < 0) {
    return { success: false };
  }

  const dcRow = DIPLOMACY_DC_MATRIX[startNorm] ?? {};
  const maxStepUp = request.actionDef.temporaryAttitudeShift?.maxStepUp ?? DIPLOMACY_LADDER.length - 1;
  const maxIdx = Math.min(DIPLOMACY_LADDER.length - 1, startIdx + maxStepUp);

  let bestIdx = startIdx;
  for (let i = startIdx + 1; i <= maxIdx; i++) {
    const candidateTier = DIPLOMACY_LADDER[i]!;
    const reqDc = dcRow[candidateTier];
    if (reqDc !== undefined && request.checkTotal >= reqDc) {
      bestIdx = i;
    }
  }

  if (bestIdx <= startIdx) {
    return { success: false };
  }

  const shiftedAttitude = DIPLOMACY_LADDER[bestIdx]!;
  const shiftCfg = request.actionDef.temporaryAttitudeShift;
  const postDelta = shiftCfg?.postExpiryStepDelta;
  const postIdx =
    postDelta !== undefined ? Math.max(0, Math.min(DIPLOMACY_LADDER.length - 1, startIdx + postDelta)) : undefined;
  const postExpiryAttitude = postIdx !== undefined ? DIPLOMACY_LADDER[postIdx] : undefined;

  return {
    success: true,
    shiftedAttitude,
    ...(postExpiryAttitude !== undefined ? { postExpiryAttitude } : {}),
    ...(shiftCfg?.postExpiryDurationTurns !== undefined
      ? { postExpiryDurationTurns: shiftCfg.postExpiryDurationTurns }
      : {})
  };
}
