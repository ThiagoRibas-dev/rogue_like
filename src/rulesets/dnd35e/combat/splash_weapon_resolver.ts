/**
 * @file Declarative D&D 3.5e alchemical & splash thrown weapon impact resolver (`M250`).
 * Evaluates `itemDef.throwable` profiles (`damageDice`, `splashRadiusFt`, `splashDamage`,
 * `targetTagsAny`, `secondaryBurn`, `areaStatusEffect`, `deployFieldOnImpact`) through
 * existing combat, status, stealth, acoustic, and floor-hazard SPOCs.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { emitSoundEvent } from '../../../systems/sound.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import type { ItemDefinition } from '../../../types/campaign/item.ts';
import {
  ComponentType,
  type DamageComponent,
  type DamageInstance,
  type FighterComponent,
  type InteractionChain,
  type ItemComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_damage_processor.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { applyFlourPouchDust } from '../spatial/stealth_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';
import { deployTacticalFloorHazardItem } from './floor_hazard_item_utils.ts';

/** Default status ID applied when `secondaryBurn.statusId` is omitted. */
const DEFAULT_SECONDARY_BURN_STATUS_ID = 'burning';

/** Default color used when dynamically synthesizing a missing burn status definition. */
const DEFAULT_BURN_STATUS_COLOR = '#e67e22';

/** Parameters passed by Tier 1 `processProjectileThrow` into `resolveDnD35eProjectileImpact`. */
export interface DnD35eProjectileImpactParams {
  readonly throwerId: EntityId;
  readonly itemEntityId: EntityId;
  readonly itemComp: ItemComponent;
  readonly itemDef: ItemDefinition;
  readonly impactX: number;
  readonly impactY: number;
  readonly impactZ: number;
  readonly hitEntityId?: EntityId | undefined;
  readonly missed: boolean;
  readonly interaction?: InteractionChain | undefined;
}

function hasDeclarativeSplashProfile(throwable: ItemDefinition['throwable']): boolean {
  if (!throwable) return false;
  return (
    throwable.damageDice !== undefined ||
    throwable.damageType !== undefined ||
    (throwable.splashRadiusFt !== undefined && throwable.splashRadiusFt > 0) ||
    (throwable.splashDamage !== undefined && throwable.splashDamage > 0) ||
    throwable.secondaryBurn !== undefined ||
    throwable.areaStatusEffect !== undefined ||
    throwable.deployFieldOnImpact === true
  );
}

function actorMatchesTargetTags(
  state: GameState,
  targetId: EntityId,
  targetTagsAny: ReadonlyArray<string> | undefined
): boolean {
  if (!targetTagsAny || targetTagsAny.length === 0) return true;
  const dag = evaluateDnD35eEntityDAG(state, targetId);
  const tagSet = new Set<string>(dag?.selfTags ?? []);
  return targetTagsAny.some((tag) => tagSet.has(tag));
}

function queueDamageInstance(state: GameState, targetId: EntityId, instance: DamageInstance): GameState {
  const existing = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
  return addComponent(state, targetId, {
    type: ComponentType.Damage,
    instances: [...(existing?.instances ?? []), instance]
  });
}

function attachConditionIfRulesetKnown(
  state: GameState,
  targetId: EntityId,
  statusId: string,
  durationTurns: number,
  sourceEntityId: EntityId,
  sourcePath: string,
  interaction?: InteractionChain
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  const isKnownCondition = sysContent?.conditionEffects?.[statusId] !== undefined;
  let nextState = applyStatusEffect(state, targetId, statusId, durationTurns, sourceEntityId, interaction, {
    sourcePath,
    ...(isKnownCondition ? { linkedConditionId: statusId } : {})
  });
  if (isKnownCondition) {
    const dndData = getDnD35EntityData(nextState, targetId);
    const prevConds = dndData.conditions ?? [];
    if (!prevConds.includes(statusId as DnD35ConditionId)) {
      nextState = setDnD35EntityData(nextState, targetId, {
        ...dndData,
        conditions: [...prevConds, statusId as DnD35ConditionId]
      });
    }
  }
  return nextState;
}

function collectLivingFightersInRadiusFt(
  state: Readonly<GameState>,
  centerX: number,
  centerY: number,
  centerZ: number,
  radiusFt: number
): ReadonlyArray<EntityId> {
  const radiusTiles = Math.max(0, Math.floor(radiusFt / FEET_PER_GRID_SQUARE));
  const result: EntityId[] = [];
  for (const entityId of state.entities) {
    const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;
    const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    const dz = Math.abs((pos.z ?? 0) - centerZ);
    if (dz > 0) continue;
    const chebyshev = Math.max(Math.abs(pos.x - centerX), Math.abs(pos.y - centerY));
    if (chebyshev <= radiusTiles) {
      result.push(entityId);
    }
  }
  return result;
}

/**
 * Resolves declarative D&D 3.5e alchemical/splash weapon impacts invoked by Tier 1 `processProjectileThrow`.
 * Returns `{ state, handled: false }` for mundane thrown objects without a declarative splash profile
 * so the caller retains its flat weight-based damage fallback.
 *
 * @param state Current immutable GameState.
 * @param params Projectile impact parameters supplied by `processProjectileThrow`.
 * @returns Updated GameState and whether a declarative splash profile handled impact resolution.
 */
export function resolveDnD35eProjectileImpact(
  state: GameState,
  params: DnD35eProjectileImpactParams
): { readonly state: GameState; readonly handled: boolean } {
  const throwable = params.itemDef.throwable;
  if (!hasDeclarativeSplashProfile(throwable) || !throwable) {
    return { state, handled: false };
  }

  let nextState = state;
  let queuedAnyDamage = false;
  const baseTags = ['throw', 'splash_weapon', params.itemDef.category, ...(params.itemDef.tags ?? [])];
  const dmgType = throwable.damageType;
  const damageTags = dmgType ? [...baseTags, dmgType] : baseTags;
  const sourcePath = `item:${params.itemDef.id}/throwable`;

  // 1. Direct hit damage (respecting optional targetTagsAny filter, e.g. holy_water vs undead/evil)
  if (params.hitEntityId !== undefined) {
    const targetAllowed = actorMatchesTargetTags(nextState, params.hitEntityId, throwable.targetTagsAny);
    if (targetAllowed) {
      const rolledAmount =
        throwable.damageDice !== undefined
          ? Math.max(0, evaluateDiceExpression(throwable.damageDice).total)
          : (throwable.damage ?? 0);
      if (rolledAmount > 0) {
        nextState = queueDamageInstance(nextState, params.hitEntityId, {
          sourceEntityId: params.throwerId,
          amount: rolledAmount,
          tags: damageTags,
          ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
        });
        queuedAnyDamage = true;
      }

      // 2. Secondary burn via canonical ActiveStatusEffect.ongoingBurn SPOC (never mutates static campaign.status)
      if (throwable.secondaryBurn !== undefined) {
        const burn = throwable.secondaryBurn;
        const burnStatusId = burn.statusId ?? DEFAULT_SECONDARY_BURN_STATUS_ID;
        nextState = applyStatusEffect(
          nextState,
          params.hitEntityId,
          `${burnStatusId}:${params.itemDef.id}`,
          burn.durationTurns,
          params.throwerId,
          params.interaction,
          {
            displayName: `${params.itemDef.name} Burn`,
            polarity: 'debuff',
            color: DEFAULT_BURN_STATUS_COLOR,
            sourcePath: `${sourcePath}/secondary_burn`,
            grantedTags: [burnStatusId],
            ongoingBurn: {
              damageDice: burn.damageDice,
              damageType: burn.damageType
            },
            replaceExisting: true
          }
        );
      }
    } else {
      nextState = addMessage(
        nextState,
        `The ${params.itemDef.name} has no effect on the target.`,
        MessageLogCategory.System
      );
    }
  }

  // 3. Splash damage (5-ft burst around impact tile, excluding the direct-hit victim)
  const splashRadiusFt = throwable.splashRadiusFt ?? 0;
  const splashDamage = throwable.splashDamage ?? 0;
  if (splashRadiusFt > 0 && splashDamage > 0) {
    const victims = collectLivingFightersInRadiusFt(
      nextState,
      params.impactX,
      params.impactY,
      params.impactZ,
      splashRadiusFt
    );
    for (const victimId of victims) {
      if (victimId === params.hitEntityId) continue;
      if (victimId === params.throwerId && params.hitEntityId === params.throwerId) continue;
      if (!actorMatchesTargetTags(nextState, victimId, throwable.targetTagsAny)) continue;
      nextState = queueDamageInstance(nextState, victimId, {
        sourceEntityId: params.throwerId,
        amount: splashDamage,
        tags: [...damageTags, 'splash'],
        ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
      });
      queuedAnyDamage = true;
    }
  }

  if (queuedAnyDamage) {
    nextState = processDnD35eDamage(nextState);
  }

  // 4. Area status effects (thunderstone deafness/noise, tanglefoot bag entangle+ref, flour pouch dust)
  if (throwable.areaStatusEffect !== undefined) {
    const areaFx = throwable.areaStatusEffect;
    if (areaFx.revealsStealth === true) {
      nextState = applyFlourPouchDust(
        nextState,
        params.throwerId,
        params.impactX,
        params.impactY,
        params.impactZ
      ).state;
    } else {
      // Direct-target (radiusFt === 0) effects only apply on an actual hit, never to a scattered-onto tile on a miss.
      const victims =
        areaFx.radiusFt === 0
          ? params.hitEntityId !== undefined
            ? [params.hitEntityId]
            : []
          : collectLivingFightersInRadiusFt(nextState, params.impactX, params.impactY, params.impactZ, areaFx.radiusFt);
      const effectDuration =
        areaFx.durationDice !== undefined
          ? Math.max(1, evaluateDiceExpression(areaFx.durationDice).total)
          : areaFx.durationTurns;
      for (const victimId of victims) {
        if (areaFx.directHitAlsoAppliesStatusId !== undefined && victimId === params.hitEntityId) {
          nextState = attachConditionIfRulesetKnown(
            nextState,
            victimId,
            areaFx.directHitAlsoAppliesStatusId,
            effectDuration,
            params.throwerId,
            `${sourcePath}/direct_status`,
            params.interaction
          );
        }

        let resisted = false;
        if (areaFx.saveType !== undefined && areaFx.saveDc !== undefined) {
          const victimDag = evaluateDnD35eEntityDAG(nextState, victimId);
          const saveMod = victimDag?.dagResult.saves[areaFx.saveType] ?? 0;
          const saveRes = resolveActorSavingThrow({
            state: nextState,
            entityId: victimId,
            saveType: areaFx.saveType,
            saveModifier: saveMod,
            dc: areaFx.saveDc,
            saveEffect: 'negates',
            effectId: params.itemDef.id,
            effectTags: baseTags,
            sourceEntityId: params.throwerId
          });
          nextState = saveRes.state;
          resisted = saveRes.success;
        }

        if (!resisted) {
          nextState = attachConditionIfRulesetKnown(
            nextState,
            victimId,
            areaFx.statusId,
            effectDuration,
            params.throwerId,
            `${sourcePath}/area_status`,
            params.interaction
          );
        }
      }
    }

    if (areaFx.acousticDb !== undefined && areaFx.acousticDb > 0) {
      nextState = emitSoundEvent(nextState, params.impactX, params.impactY, areaFx.acousticDb, params.throwerId, {
        cueLabel: `a ${params.itemDef.name.toLowerCase()} detonation`,
        originZ: params.impactZ,
        ...(params.interaction !== undefined ? { interaction: params.interaction } : {})
      }).state;
    }
  }

  // 5. Optional floor hazard field deployment (e.g. smokestick smoke cloud, oil_flask oil slick)
  // Item consumption/destruction is owned solely by processProjectileThrow (`skipConsume: true`).
  if (throwable.deployFieldOnImpact === true) {
    const hasFieldCfg =
      params.itemDef.deployment?.fieldId !== undefined ||
      (params.itemDef.tags ?? []).some(
        (t) => t === 'caltrops_hazard' || t === 'marbles_hazard' || t === 'flammable_oil' || t === 'smoke_emitter'
      );
    if (hasFieldCfg) {
      const deployRes = deployTacticalFloorHazardItem(
        nextState,
        params.throwerId,
        params.itemEntityId,
        params.impactX,
        params.impactY,
        params.interaction,
        { skipConsume: true }
      );
      nextState = deployRes.state;
    }
  }

  return { state: nextState, handled: true };
}
