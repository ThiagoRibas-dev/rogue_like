import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { has3DLineOfSight } from '../../../map/fov_3d.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { resolveCardinalFacingVector } from '../../../systems/movement_footprint.ts';
import { applyStatusEffect, removeStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type ItemOverlayEntry,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { applyDnD35eAbilityLossToActor } from './ability_loss_helper.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_damage_processor.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  DND35E_BREATH_KEY,
  DND35E_DELIVERY_TAG,
  DND35E_FEATURE_TAG,
  DND35E_IMMUNITY_KEY
} from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import {
  BREATH_WEAPON_POOL_PREFIX,
  findActorBreathWeaponPoolDescriptor,
  resolveActorBreathWeaponModes
} from '../families/dragon_tier_effects.ts';
import { resolveEffectiveProgressionTier } from '../families/progression_tier_projection.ts';
import { isEntityInAntimagicZone, isTargetInsideEmitterAntimagicCone } from '../magic/antimagic_zone.ts';
import { computeAoEAffectedSquares } from '../magic/aoe_rest.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE, SIZE_METRICS } from '../spatial/grid_geometry.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  setDnD35EntityData
} from '../srd_registry.ts';
import type {
  AbilityId,
  DnD35ConditionId,
  DnD35EntityData,
  DnD35ResolvedActorStats,
  StatModifier
} from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35BreathWeaponMode,
  type DnD35FeatDefinition,
  type DnD35ItemDefinition,
  type DnD35SpecialAttackUnit,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { applyConditionWithEscalation } from './condition_registry.ts';
import { resolveActorSaveDcBonusFromModifiers } from './invariant_scaling.ts';
import { resolveActorSavingThrow } from './saving_throw_resolver.ts';

export { BREATH_WEAPON_POOL_PREFIX, findActorBreathWeaponPoolDescriptor, resolveActorBreathWeaponModes };

/** Standard SRD cone length at Medium size when not overridden (`30 ft`). */
const DEFAULT_BREATH_RANGE_FT = 30;
/** Standard half-HD divisor (`2`) for Breath Weapon Save DC `10 + floor(HD / 2) + abilityMod`. */
const BREATH_DC_HD_DIVISOR = 2;
/** Ongoing meta-breath burn duration fallback if dice roll < 1 (`1`). */
const MIN_ENTANGLING_DURATION_ROUNDS = 1;

/** Optional runtime parameters for deterministic tests or targeted breath casts. */
export interface BreathWeaponExecutionOptions {
  readonly targetEntityId?: EntityId | undefined;
  readonly targetPos?: { readonly x: number; readonly y: number } | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedRechargeRoll?: number | undefined;
  readonly forceEntangle?: boolean | undefined;
}

/** Canonical SPOC formula for ability-damage breath modes (e.g., Gold Dragon *Weakening Gas*: `1` STR/age tier). */
export function computeBreathAbilityDamageCount(mode: DnD35BreathWeaponMode, currentTierIndex: number): number {
  if (mode.abilityDamageFixed !== undefined) return Math.max(1, mode.abilityDamageFixed);
  const divisor = Math.max(1, mode.abilityDamagePerTwoTiers ?? 2);
  return Math.max(1, Math.ceil(Math.max(1, currentTierIndex) / divisor));
}

/** Returns all declarative meta-breath feats (e.g. *Entangling Exhalation*) owned by the actor. */
export function collectActorMetaBreathFeats(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | undefined
): ReadonlyArray<DnD35FeatDefinition> {
  if (!sysContent?.feats) return [];
  const out: DnD35FeatDefinition[] = [];
  const seen = new Set<string>();
  for (const rawId of dndData.feats ?? []) {
    const baseId = rawId.split(':')[0]!;
    const fDef = sysContent.feats[rawId] ?? sysContent.feats[baseId];
    if (fDef?.metaBreathProfile && !seen.has(fDef.id)) {
      seen.add(fDef.id);
      out.push(fDef);
    }
  }
  return out;
}

function collectActiveMetaBreathFeats(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent,
  forceAll = false
): ReadonlyArray<DnD35FeatDefinition> {
  const owned = collectActorMetaBreathFeats(dndData, sysContent);
  if (forceAll) return owned;
  const activeSet = new Set(dndData.activeMetaBreathFeatIds ?? []);
  return owned.filter((f) => activeSet.has(f.id));
}

/** Builds canonical semantic tags for a breath weapon mode (`breath_weapon`, `breath:<id>`, energy types, `effectTags`, `damage_mode:nonlethal`). */
export function buildBreathWeaponEffectTags(mode: DnD35BreathWeaponMode): ReadonlyArray<string> {
  const isNonlethal = mode.effectKind === 'ability_damage' || mode.effectKind === 'condition';
  return Array.from(
    new Set([
      'breath_weapon',
      `breath:${mode.modeId}`,
      ...(isNonlethal ? ['damage_mode:nonlethal', 'nonlethal', 'save_or_disable'] : []),
      ...(mode.damageTypes ?? []),
      ...(mode.effectTags ?? [])
    ])
  );
}

/**
 * Canonical SPOC Save DC computation for a breath weapon mode (`mode.dcBase + floor(HD / 2) + abilityMod + feat/vow DC bonuses`).
 */
export function resolveBreathWeaponSaveDc(
  dndData: DnD35EntityData,
  mode: DnD35BreathWeaponMode,
  totalHd: number,
  dag: { readonly dagResult: DnD35ResolvedActorStats; readonly selfTags: ReadonlyArray<string> } | undefined,
  sysContent: DnD35SystemContent | undefined
): number {
  const dcMod = dag?.dagResult.effectiveAbilityModifiers[mode.dcAbility as AbilityId] ?? 0;
  const breathTags = buildBreathWeaponEffectTags(mode);
  const featDcBonus = sysContent
    ? resolveActorSaveDcBonusFromModifiers(dndData, sysContent, dag?.selfTags ?? [], undefined, breathTags)
    : 0;
  return mode.dcBase + dndFloor(Math.max(1, totalHd) / BREATH_DC_HD_DIVISOR) + dcMod + featDcBonus;
}

/**
 * Toggles a meta-breath feat (e.g. *Entangling Exhalation*) on or off for subsequent breath weapon activations.
 */
export function executeMetaBreathToggle(
  state: GameState,
  actorId: EntityId,
  featId: string
): { readonly state: GameState; readonly enabled: boolean } {
  const dndData = getDnD35EntityData(state, actorId);
  const sysContent = getDnD35SystemContent(state.campaign);
  const featDef = sysContent?.feats?.[featId];
  const currentActive = dndData.activeMetaBreathFeatIds ?? [];
  const nextActive = !currentActive.includes(featId);
  const nextIds = nextActive
    ? Array.from(new Set([...currentActive, featId]))
    : currentActive.filter((id) => id !== featId);
  let nextState = setDnD35EntityData(state, actorId, {
    ...dndData,
    activeMetaBreathFeatIds: nextIds
  });
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Creature');
  const label = featDef?.name ?? featId;
  nextState = addMessage(
    nextState,
    `${actorName} ${nextActive ? 'prepares' : 'disarms'} ${label} for next breath weapon.`,
    MessageLogCategory.System
  );
  return { state: nextState, enabled: nextActive };
}

/**
 * Ticks shared Dragon Breath Weapon cooldown and clears expired Ephemeral Weapons (e.g. Energy Blade) at Turn Start,
 * and ticks any ongoing Entangling Exhalation energy damage status effects on victims at Turn Start.
 */
export function processTurnStartBreathAndOngoingEffects(state: GameState, entityId: EntityId): GameState {
  let nextState = state;
  const dndData = getDnD35EntityData(nextState, entityId);
  let nextDnd = dndData;
  let dirty = false;

  if ((dndData.breathCooldownRemainingRounds ?? 0) > 0) {
    const nextCd = Math.max(0, (dndData.breathCooldownRemainingRounds ?? 0) - 1);
    nextDnd = { ...nextDnd, breathCooldownRemainingRounds: nextCd };
    dirty = true;
    if (nextCd === 0) {
      const name = resolveEntityDisplayName(nextState, entityId, 'Dragon');
      nextState = addMessage(nextState, `${name}'s breath weapon is recharged!`, MessageLogCategory.System);
    }
  }
  if (dndData.ephemeralWeapon && dndData.ephemeralWeapon.expiresOnTurn <= nextState.globalTurn) {
    const { ephemeralWeapon: _expired, ...rest } = nextDnd;
    nextDnd = rest;
    dirty = true;
  }
  if (dirty) {
    nextState = setDnD35EntityData(nextState, entityId, nextDnd);
  }

  const statuses = getComponent(nextState, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const ongoingEffects = (statuses?.activeEffects ?? []).filter(
    (e) =>
      e.duration > 0 && (e.effectId.startsWith(DND35E_BREATH_KEY.MetaBreathBurnPrefix) || e.ongoingBurn !== undefined)
  );
  for (const eff of ongoingEffects) {
    let diceExpr = '1d6';
    let energyType = 'fire';
    let sourceTag = 'breath_weapon';
    if (eff.ongoingBurn !== undefined) {
      diceExpr = eff.ongoingBurn.damageDice;
      energyType = eff.ongoingBurn.damageType;
      sourceTag = 'spell';
    } else if (eff.effectId.startsWith(DND35E_BREATH_KEY.MetaBreathBurnPrefix)) {
      const payload = eff.effectId.slice(DND35E_BREATH_KEY.MetaBreathBurnPrefix.length);
      const parts = payload.split(':');
      diceExpr = parts[0] ?? '1d6';
      energyType = parts[1] ?? 'fire';
    }
    const burnDmg = Math.max(1, evaluateDiceExpression(diceExpr).total);
    const existingDmg = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Damage,
      instances: [
        ...(existingDmg?.instances ?? []),
        {
          amount: burnDmg,
          sourceEntityId: eff.sourceEntityId,
          tags: [sourceTag, 'ongoing', energyType]
        }
      ]
    });
    const targetName = resolveEntityDisplayName(nextState, entityId, 'Creature');
    nextState = addMessage(
      nextState,
      `${targetName} takes ${burnDmg} ${energyType} damage from ${eff.displayName ?? 'ongoing burn'}.`,
      MessageLogCategory.CombatHit
    );
    nextState = processDnD35eDamage(nextState);
  }

  return processTurnStartItemSpecialAttacks(nextState, entityId);
}

/**
 * Executes a declarative Dragon Breath Weapon mode (`damage`, `ability_damage`, `condition`, or `ephemeral_weapon`),
 * enforcing the shared `1d4`-round recharge clock, computing Save DC with *Vow of Nonviolence* / feat modifiers,
 * handling split energy types (Iron Dragon fire/electricity), and applying *Entangling Exhalation* when active.
 */
export function executeDragonBreathWeaponMode(
  state: GameState,
  actorId: EntityId,
  modeId: string,
  options?: BreathWeaponExecutionOptions
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign);
  const dndData = getDnD35EntityData(state, actorId);
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const { modes, currentTierIndex, tierBreathDiceCount } = resolveActorBreathWeaponModes(
    dndData,
    sysContent,
    statusComp
  );
  const mode = modes.find((m) => m.modeId === modeId);
  if (!mode || !sysContent) return state;

  const actorName = resolveEntityDisplayName(state, actorId, 'Dragon');
  const usesRechargeClock = mode.rechargeDice !== '0' && mode.usagePoolId === undefined;
  if (usesRechargeClock && (dndData.breathCooldownRemainingRounds ?? 0) > 0) {
    return addMessage(
      state,
      `${actorName}'s breath weapon is recharging (${dndData.breathCooldownRemainingRounds} round(s) remaining).`,
      MessageLogCategory.System
    );
  }

  let preSpentState = state;
  if (mode.usagePoolId !== undefined) {
    const spent = consumeResourcePool(preSpentState, actorId, mode.usagePoolId, 1);
    if (!spent.allowed) {
      return addMessage(
        preSpentState,
        `${actorName} has no remaining uses of ${mode.name}.`,
        MessageLogCategory.System
      );
    }
    preSpentState = spent.state;
    const poolCompAfter = getComponent(preSpentState, actorId, ComponentType.ResourcePool) as
      ResourcePoolComponent | undefined;
    if ((poolCompAfter?.pools[mode.usagePoolId]?.current ?? 0) <= 0) {
      const grantStatusId = `item_consume_special:${mode.modeId}`;
      preSpentState = removeStatusEffect(preSpentState, actorId, grantStatusId, 'removed');
    }
  }

  const dag = evaluateDnD35eEntityDAG(preSpentState, actorId);
  const totalHd = Math.max(
    1,
    dndData.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const breathTags = buildBreathWeaponEffectTags(mode);
  const saveDc = mode.dcOverride ?? resolveBreathWeaponSaveDc(dndData, mode, totalHd, dag, sysContent);

  const activeMetaFeats = collectActiveMetaBreathFeats(dndData, sysContent, options?.forceEntangle === true);
  const activeMetaProfiles = activeMetaFeats
    .map((f) => f.metaBreathProfile)
    .filter((p): p is NonNullable<typeof p> => p !== undefined);
  const metaDamageMultiplier = activeMetaProfiles.reduce((acc, p) => acc * p.damageMultiplier, 1);
  const metaExtraCooldown = activeMetaProfiles.reduce(
    (acc, p) => acc + p.extraCooldownRounds + (p.cooldownDeltaRounds ?? 0),
    0
  );
  const metaShapeOverride = activeMetaProfiles.find((p) => p.shapeOverride !== undefined)?.shapeOverride;
  const effectiveShape = metaShapeOverride ?? mode.shape;

  const rechargeRoll = usesRechargeClock
    ? (options?.forcedRechargeRoll ?? Math.max(1, evaluateDiceExpression(mode.rechargeDice).total))
    : 0;
  const totalCooldown = usesRechargeClock ? Math.max(1, rechargeRoll + metaExtraCooldown) : 0;

  const raceDef = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
  const effectiveTierRes = resolveEffectiveProgressionTier(
    preSpentState,
    actorId,
    dndData,
    raceDef,
    sysContent.classes
  );
  const effectiveTierIndex = effectiveTierRes?.effective.tier.tierIndex ?? currentTierIndex;
  const baseDiceCount =
    mode.diceCountOverride ?? effectiveTierRes?.effective.breathDiceCount ?? tierBreathDiceCount ?? 2;

  // Handle Ephemeral Weapon mode (e.g. Purple Dragon Energy Blade)
  if (mode.effectKind === 'ephemeral_weapon') {
    const bladeDiceCount = Math.max(1, dndFloor(baseDiceCount / 2));
    const bladeDice = `${bladeDiceCount}${mode.dieType}`;
    const nextDnd: DnD35EntityData = {
      ...dndData,
      ...(usesRechargeClock ? { breathCooldownRemainingRounds: totalCooldown } : {}),
      ephemeralWeapon: {
        sourceId: `breath:${mode.modeId}`,
        name: mode.name,
        damageDice: bladeDice,
        damageTypes: mode.damageTypes,
        isTouchAttack: true,
        addStrToDamage: false,
        useIterativeBab: true,
        maxAttacks: mode.maxIterativeAttacks ?? 4,
        excludesNaturalWeaponIds: mode.excludesNaturalWeaponIds,
        expiresOnTurn: preSpentState.globalTurn + (mode.durationRounds ?? 1)
      }
    };
    let nextState = setDnD35EntityData(preSpentState, actorId, nextDnd);
    nextState = addFloatingText(nextState, actorId, mode.name.toUpperCase(), '#a855f7');
    return addMessage(
      nextState,
      `${actorName} breathes forth a ${mode.name} (${bladeDice} ${mode.damageTypes.join('/')} touch, no Bite this round; recharge ${totalCooldown} rds).`,
      MessageLogCategory.CombatHit
    );
  }

  let nextState = usesRechargeClock
    ? setDnD35EntityData(preSpentState, actorId, {
        ...dndData,
        breathCooldownRemainingRounds: totalCooldown
      })
    : preSpentState;

  const actorPos = getComponent(nextState, actorId, ComponentType.Position) as PositionComponent | undefined;
  const effSize = dag?.dagResult.effectiveSize ?? dndData.sizeCategory;
  const rawBreathRangeFt = mode.rangeFtBySize?.[effSize] ?? mode.baseRangeFt ?? DEFAULT_BREATH_RANGE_FT;
  const breathRangeFt =
    metaShapeOverride !== undefined && metaShapeOverride !== mode.shape
      ? metaShapeOverride === 'line' && mode.shape === 'cone'
        ? rawBreathRangeFt * 2
        : metaShapeOverride === 'cone' && mode.shape === 'line'
          ? Math.max(FEET_PER_GRID_SQUARE, dndFloor(rawBreathRangeFt / 2))
          : rawBreathRangeFt
      : rawBreathRangeFt;

  const targets: EntityId[] = [];
  if (options?.targetEntityId !== undefined) {
    if (
      canAttackHarmTarget(nextState, actorId, options.targetEntityId, AttackDeliveryKind.Breath, {
        isOffensive: true,
        isExplicitTarget: true,
        allowSelfHit: false
      })
    ) {
      targets.push(options.targetEntityId);
    }
  } else {
    let aoeTileSet: ReadonlySet<string> | undefined;
    if (actorPos && (effectiveShape === 'cone' || effectiveShape === 'line')) {
      const fw = actorPos.footprintWidth ?? 1;
      const fh = actorPos.footprintHeight ?? 1;
      const rawAim = options?.targetPos;
      const facingVec = resolveCardinalFacingVector(actorPos.facing);
      const minX = actorPos.x;
      const maxX = actorPos.x + fw - 1;
      const minY = actorPos.y;
      const maxY = actorPos.y + fh - 1;

      let originX: number;
      let originY: number;
      let dirX: number;
      let dirY: number;

      if (rawAim && (rawAim.x < minX || rawAim.x > maxX || rawAim.y < minY || rawAim.y > maxY)) {
        if (rawAim.x > maxX) {
          originX = maxX;
          dirX = rawAim.x - maxX;
        } else if (rawAim.x < minX) {
          originX = minX;
          dirX = rawAim.x - minX;
        } else {
          originX = rawAim.x;
          dirX = 0;
        }

        if (rawAim.y > maxY) {
          originY = maxY;
          dirY = rawAim.y - maxY;
        } else if (rawAim.y < minY) {
          originY = minY;
          dirY = rawAim.y - minY;
        } else {
          originY = rawAim.y;
          dirY = 0;
        }
      } else {
        dirX = facingVec.dx || 1;
        dirY = facingVec.dy;
        originX = dirX > 0 ? maxX : dirX < 0 ? minX : actorPos.x + Math.floor((fw - 1) / 2);
        originY = dirY > 0 ? maxY : dirY < 0 ? minY : actorPos.y + Math.floor((fh - 1) / 2);
      }

      const origin = { x: originX, y: originY };
      const tileRadius = Math.max(1, dndFloor(breathRangeFt / FEET_PER_GRID_SQUARE));
      const len = Math.hypot(dirX, dirY) || 1;
      const aimTarget =
        effectiveShape === 'line'
          ? {
              x: origin.x + Math.round((dirX / len) * tileRadius),
              y: origin.y + Math.round((dirY / len) * tileRadius)
            }
          : rawAim && (rawAim.x !== origin.x || rawAim.y !== origin.y)
            ? rawAim
            : { x: origin.x + (Math.sign(dirX) || 1), y: origin.y + Math.sign(dirY) };
      const isWallAt = (x: number, y: number): boolean =>
        !isInMapBounds(nextState.map, x, y) || !(getTileDefAt(nextState, x, y)?.transparent ?? false);
      const affectedSquares = computeAoEAffectedSquares(effectiveShape, origin, aimTarget, breathRangeFt, isWallAt, {
        state: nextState
      });
      aoeTileSet = new Set(affectedSquares.map((sq) => `${sq.x},${sq.y}`));
    }

    for (const candId of nextState.entities) {
      if (candId === actorId) continue;
      const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !candPos) continue;
      if (
        !canAttackHarmTarget(nextState, actorId, candId, AttackDeliveryKind.Breath, {
          isOffensive: true,
          allowSelfHit: false
        })
      ) {
        continue;
      }
      if (aoeTileSet) {
        const cw = candPos.footprintWidth ?? 1;
        const ch = candPos.footprintHeight ?? 1;
        let overlaps = false;
        for (let oy = 0; oy < ch && !overlaps; oy++) {
          for (let ox = 0; ox < cw && !overlaps; ox++) {
            if (aoeTileSet.has(`${candPos.x + ox},${candPos.y + oy}`)) {
              overlaps = true;
            }
          }
        }
        if (!overlaps) continue;
      } else if (actorPos) {
        const distFt = measureFootprintToFootprintDistanceFt(
          actorPos.x,
          actorPos.y,
          actorPos.footprintWidth ?? 1,
          actorPos.footprintHeight ?? 1,
          candPos.x,
          candPos.y,
          candPos.footprintWidth ?? 1,
          candPos.footprintHeight ?? 1
        );
        if (distFt > breathRangeFt) continue;
      }
      targets.push(candId);
    }
  }

  nextState = addMessage(
    nextState,
    `${actorName} uses ${mode.name} (${breathRangeFt}-ft ${mode.shape}, ${mode.saveType.toUpperCase()} DC ${saveDc}; recharge ${totalCooldown} rounds)!`,
    MessageLogCategory.CombatHit
  );

  const actorSelfTags = dag?.selfTags ?? [];
  for (const tid of targets) {
    const tName = resolveEntityDisplayName(nextState, tid, `Creature #${tid}`);
    const tDag =
      evaluateDnD35eEntityDAG(nextState, tid, { effectTags: breathTags, targetTags: actorSelfTags }) ??
      evaluateDnD35eEntityDAG(nextState, tid);
    if (mode.effectKind === 'condition' || mode.effectKind === 'ability_damage') {
      const tDndForImm = tDag?.dndData ?? getDnD35EntityData(nextState, tid);
      const tTagsForImm = tDag?.selfTags ?? [];
      const mappedCondKey =
        mode.applyConditionId === 'asleep'
          ? DND35E_IMMUNITY_KEY.Sleep
          : mode.applyConditionId === 'paralyzed'
            ? DND35E_IMMUNITY_KEY.Paralysis
            : mode.applyConditionId;
      const immKeys = Array.from(
        new Set([
          ...(mode.effectTags ?? []),
          ...(mappedCondKey ? [mappedCondKey] : []),
          ...(mode.effectKind === 'ability_damage' ? [DND35E_IMMUNITY_KEY.AbilityDamage] : [])
        ])
      );
      if (immKeys.some((k) => hasActorImmunity(tDndForImm.immunities, tTagsForImm, k))) {
        nextState = addMessage(nextState, `${tName} is immune to ${mode.name}!`, MessageLogCategory.CombatMiss);
        continue;
      }
    }
    const saveMod = tDag?.dagResult.saves[mode.saveType] ?? 0;
    const evasionTier =
      mode.saveType === 'ref' && (tDag?.selfTags.includes(DND35E_FEATURE_TAG.ImprovedEvasion) ?? false)
        ? ('improved_evasion' as const)
        : mode.saveType === 'ref' && (tDag?.selfTags.includes(DND35E_FEATURE_TAG.Evasion) ?? false)
          ? ('evasion' as const)
          : ('none' as const);

    const saveRes = resolveActorSavingThrow({
      state: nextState,
      entityId: tid,
      saveType: mode.saveType,
      saveModifier: saveMod,
      dc: saveDc,
      saveEffect: mode.saveEffect,
      evasionTier,
      effectId: `breath:${mode.modeId}`,
      effectTags: breathTags,
      sourceEntityId: actorId,
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    nextState = saveRes.state;

    if (mode.effectKind === 'damage') {
      const rolledRaw = Math.max(1, evaluateDiceExpression(`${baseDiceCount}${mode.dieType}`).total);
      const afterMetaRaw =
        activeMetaProfiles.length > 0 ? Math.max(1, Math.floor(rolledRaw * metaDamageMultiplier)) : rolledRaw;
      const finalAmt = Math.floor(afterMetaRaw * saveRes.damageMultiplier);
      if (finalAmt > 0) {
        const types = mode.damageTypes.length > 0 ? mode.damageTypes : ['untyped'];
        const existingDmg = getComponent(nextState, tid, ComponentType.Damage) as DamageComponent | undefined;
        const perType = Math.floor(finalAmt / types.length);
        const remainder = finalAmt % types.length;
        const instances = types
          .map((dType, idx) => ({
            amount: perType + (idx === 0 ? remainder : 0),
            sourceEntityId: actorId,
            tags: ['breath_weapon', `breath:${mode.modeId}`, DND35E_DELIVERY_TAG.Area, dType]
          }))
          .filter((inst) => inst.amount > 0);
        nextState = addComponent(nextState, tid, {
          type: ComponentType.Damage,
          instances: existingDmg ? [...existingDmg.instances, ...instances] : instances
        });
        nextState = addMessage(
          nextState,
          `${tName} takes ${finalAmt} ${types.join('/')} damage from ${mode.name} (${saveRes.success ? 'Save' : 'Fail'}: ${saveRes.total} vs DC ${saveDc}).`,
          MessageLogCategory.CombatHit
        );
        nextState = processDnD35eDamage(nextState);

        for (const metaProfile of activeMetaProfiles) {
          if (!metaProfile.applyConditionId) continue;
          const entRounds = Math.max(
            MIN_ENTANGLING_DURATION_ROUNDS,
            metaProfile.durationDice ? evaluateDiceExpression(metaProfile.durationDice).total : 1
          );
          const tDnd = getDnD35EntityData(nextState, tid);
          nextState = setDnD35EntityData(nextState, tid, {
            ...tDnd,
            conditions: applyConditionWithEscalation(tDnd.conditions, metaProfile.applyConditionId as DnD35ConditionId)
          });
          nextState = applyStatusEffect(nextState, tid, metaProfile.applyConditionId, entRounds, actorId, undefined, {
            displayName: metaProfile.name,
            linkedConditionId: metaProfile.applyConditionId,
            replaceExisting: true,
            polarity: 'debuff'
          });
          if (metaProfile.ongoingDamageDice && types[0]) {
            nextState = applyStatusEffect(
              nextState,
              tid,
              `${DND35E_BREATH_KEY.MetaBreathBurnPrefix}${metaProfile.ongoingDamageDice}:${types[0]}`,
              entRounds,
              actorId,
              undefined,
              {
                displayName: `${metaProfile.name} Burn`,
                replaceExisting: true,
                polarity: 'debuff'
              }
            );
          }
          nextState = addMessage(
            nextState,
            `${tName} becomes ${metaProfile.applyConditionId} for ${entRounds} round(s) by ${metaProfile.name}!`,
            MessageLogCategory.CombatHit
          );
        }
      } else {
        nextState = addMessage(
          nextState,
          `${tName} evades all damage from ${mode.name}!`,
          MessageLogCategory.CombatMiss
        );
      }
      continue;
    }

    if (saveRes.success) {
      nextState = addMessage(
        nextState,
        `${tName} resists ${mode.name} (Save ${saveRes.total} vs DC ${saveDc}).`,
        MessageLogCategory.CombatMiss
      );
      continue;
    }

    if (mode.effectKind === 'ability_damage' && mode.abilityDamageStat) {
      const dmgCount = computeBreathAbilityDamageCount(mode, effectiveTierIndex);
      const lossRes = applyDnD35eAbilityLossToActor(
        nextState,
        tid,
        [{ ability: mode.abilityDamageStat, kind: 'damage', amount: dmgCount }],
        { killerId: actorId }
      );
      nextState = lossRes.state;
      const appliedAmount = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
      if (appliedAmount > 0) {
        nextState = addMessage(
          nextState,
          `${tName} suffers ${appliedAmount} ${mode.abilityDamageStat.toUpperCase()} damage from ${mode.name}!`,
          MessageLogCategory.CombatHit
        );
      }
      continue;
    }

    if (mode.effectKind === 'condition' && mode.applyConditionId) {
      const baseDur = mode.conditionDurationDice
        ? Math.max(1, evaluateDiceExpression(mode.conditionDurationDice).total)
        : 1;
      const totalDur = baseDur + (mode.durationAddTierIndex ? effectiveTierIndex : 0);
      const condDef = sysContent.conditionEffects[mode.applyConditionId];
      if (condDef !== undefined) {
        const tDnd = getDnD35EntityData(nextState, tid);
        nextState = setDnD35EntityData(nextState, tid, {
          ...tDnd,
          conditions: applyConditionWithEscalation(tDnd.conditions, mode.applyConditionId as DnD35ConditionId)
        });
      }
      const condEffectTags = Array.from(
        new Set([
          ...(condDef?.grantedTags ?? []),
          ...(mode.effectTags ?? []).map((t) => (t.startsWith('effect:') ? t : `effect:${t}`))
        ])
      );
      nextState = applyStatusEffect(nextState, tid, mode.applyConditionId, totalDur, actorId, undefined, {
        displayName: mode.name,
        ...(condDef !== undefined ? { linkedConditionId: mode.applyConditionId } : {}),
        ...(condEffectTags.length > 0 ? { grantedTags: condEffectTags } : {}),
        ...(mode.conditionPermanent ? { isPermanent: true } : {}),
        replaceExisting: true,
        polarity: 'debuff'
      });
      nextState = addMessage(
        nextState,
        mode.conditionPermanent
          ? `${tName} is permanently afflicted with ${mode.applyConditionId} by ${mode.name}!`
          : `${tName} is afflicted with ${mode.applyConditionId} for ${totalDur} round(s) by ${mode.name}!`,
        MessageLogCategory.CombatHit
      );
    }
  }

  return nextState;
}

/**
 * Executes a declarative Creature Special Attack Effect Unit (`cartridge:generic-special-attack-effect-units`,
 * `cartridge:special-attack-live-verification`, e.g., Gaze, Roar, Trample, Web, Poison, Energy Drain,
 * Paralysis, Swallow Whole, Constrict, Rend, Pounce Rake, Aura Pulse):
 * - Computes Save DC (`dcBase + floor(HD / 2) + abilityMod + special_ability_save_dc` or `full_hd` / `fixed` scaling).
 * - Resolves saving throws, damage (`half` or `negates`), conditions, ability damage, and negative levels.
 */
export function executeDnD35eSpecialAttackUnit(params: {
  readonly unit: {
    readonly id?: string | undefined;
    readonly attackId?: string | undefined;
    readonly name: string;
    readonly kind: string;
    readonly saveType?: 'fort' | 'ref' | 'will' | 'none' | undefined;
    readonly dcBase?: number | undefined;
    readonly dcAbility?: AbilityId | undefined;
    readonly dcScaling?: 'half_hd' | 'full_hd' | 'fixed' | 'none' | undefined;
    readonly saveEffect?: 'negates' | 'half' | 'partial' | 'none' | undefined;
    readonly saveOutcome?: 'negates' | 'half' | 'partial' | undefined;
    readonly damageDice?: string | undefined;
    readonly damageType?: string | undefined;
    readonly conditionId?: string | undefined;
    readonly abilityDamage?: { readonly ability: AbilityId; readonly dice: string } | undefined;
    readonly abilityDamageStat?: AbilityId | undefined;
    readonly abilityDamageDice?: string | undefined;
    readonly negativeLevels?: number | undefined;
    readonly negativeLevelsDice?: string | undefined;
  };
  readonly attackerHd: number;
  readonly attackerAbilityMod: number;
  readonly specialAbilitySaveDcBonus?: number | undefined;
  readonly targetSaveModifier: number;
  readonly forcedSaveRoll?: number | undefined;
}): {
  readonly saveDc: number;
  readonly saveSucceeded: boolean;
  readonly damageDealt: number;
  readonly appliedConditionId: string | null;
  readonly abilityDamageDealt: number;
  readonly negativeLevelsApplied: number;
} {
  const { unit } = params;
  const dcBase = unit.dcBase ?? 10;
  const hdContribution =
    unit.dcScaling === 'full_hd'
      ? Math.max(1, params.attackerHd)
      : unit.dcScaling === 'fixed' || unit.dcScaling === 'none'
        ? 0
        : dndFloor(Math.max(1, params.attackerHd) / BREATH_DC_HD_DIVISOR);
  const saveDc = dcBase + hdContribution + params.attackerAbilityMod + (params.specialAbilitySaveDcBonus ?? 0);

  const hasSave = unit.saveType !== undefined && unit.saveType !== 'none';
  const natRoll = params.forcedSaveRoll ?? 10;
  const saveSucceeded = hasSave && natRoll !== 1 && (natRoll === 20 || natRoll + params.targetSaveModifier >= saveDc);
  const saveEffect = unit.saveOutcome ?? unit.saveEffect ?? 'negates';

  const rawDamage = unit.damageDice ? Math.max(1, evaluateDiceExpression(unit.damageDice).total) : 0;
  const damageDealt =
    rawDamage <= 0
      ? 0
      : !saveSucceeded
        ? rawDamage
        : saveEffect === 'half'
          ? dndFloor(rawDamage / 2)
          : saveEffect === 'negates'
            ? 0
            : rawDamage;

  const negatesSecondary = saveSucceeded && (saveEffect === 'negates' || saveEffect === 'half');
  const appliedConditionId = !negatesSecondary && unit.conditionId ? unit.conditionId : null;
  const abDice = unit.abilityDamageDice ?? unit.abilityDamage?.dice;
  const abilityDamageDealt = !negatesSecondary && abDice ? Math.max(1, evaluateDiceExpression(abDice).total) : 0;
  const negativeLevelsApplied = !negatesSecondary
    ? unit.negativeLevels !== undefined
      ? unit.negativeLevels
      : unit.negativeLevelsDice
        ? Math.max(1, evaluateDiceExpression(unit.negativeLevelsDice).total)
        : 0
    : 0;

  return {
    saveDc,
    saveSucceeded,
    damageDealt,
    appliedConditionId,
    abilityDamageDealt,
    negativeLevelsApplied
  };
}

const ITEM_SPECIAL_RAMP_PREFIX = 'item_special_ramp:';
const ITEM_RAMP_ROUND_TAG_PREFIX = 'ramping_concealment_round:';

/** Optional spell-execution callback passed to `executeLiveDnD35eSpecialAttackUnit` to keep module graph acyclic. */
export type SpecialAttackSpellCastCallback = (
  state: GameState,
  casterId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  options: {
    readonly spellId: string;
    readonly casterLevel: number;
    readonly saveAbilityId?: AbilityId | undefined;
    readonly fixedSaveDc?: number | undefined;
  }
) => { readonly state: GameState; readonly success: boolean };

/** Optional parameters for `executeLiveDnD35eSpecialAttackUnit`. */
export interface ExecuteSpecialAttackUnitOptions {
  readonly targetEntityId?: EntityId | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedAttackRoll?: number | undefined;
  readonly spellCastCallback?: SpecialAttackSpellCastCallback | undefined;
}

const SPECIAL_ATTACK_CD_PREFIX = 'special_attack_cd:';
const SPECIAL_ATTACK_ARC_PREFIX = 'special_attack_arc:';

/**
 * Stateful live execution of a declarative `DnD35SpecialAttackUnit` against targeted or AoE enemies (`Gap 31` + `M241`).
 */
export function executeLiveDnD35eSpecialAttackUnit(
  state: GameState,
  attackerId: EntityId,
  unit: DnD35SpecialAttackUnit,
  options?: ExecuteSpecialAttackUnitOptions
): { readonly state: GameState; readonly affectedTargetIds: ReadonlyArray<EntityId> } {
  const isMagicSuppressedKind = unit.category === 'su' || unit.category === 'sp';
  const attackerName = resolveEntityDisplayName(state, attackerId, 'Creature');
  if (isMagicSuppressedKind && isEntityInAntimagicZone(state, attackerId)) {
    return {
      state: addMessage(
        state,
        `${attackerName}'s ${unit.name} is suppressed by an antimagic field or cone.`,
        MessageLogCategory.System
      ),
      affectedTargetIds: []
    };
  }

  const attackerStatuses = getComponent(state, attackerId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (unit.cooldownRounds !== undefined && unit.cooldownRounds > 0) {
    const cdId = `${SPECIAL_ATTACK_CD_PREFIX}${unit.id}`;
    const onCd = (attackerStatuses?.activeEffects ?? []).some((e) => e.effectId === cdId && e.duration > 0);
    if (onCd) {
      return {
        state: addMessage(state, `${attackerName}'s ${unit.name} is still recharging.`, MessageLogCategory.System),
        affectedTargetIds: []
      };
    }
  }

  let arcSlotId: string | undefined;
  if (unit.arcGroupId !== undefined && unit.maxUsesPerRoundInArc !== undefined) {
    const activeArcIds = new Set(
      (attackerStatuses?.activeEffects ?? [])
        .filter((e) => e.duration > 0 && e.effectId.startsWith(`${SPECIAL_ATTACK_ARC_PREFIX}${unit.arcGroupId}:`))
        .map((e) => e.effectId)
    );
    if (activeArcIds.size >= unit.maxUsesPerRoundInArc) {
      return {
        state: addMessage(
          state,
          `${attackerName} has reached the per-round limit for ${unit.arcGroupId} (${unit.maxUsesPerRoundInArc}/round).`,
          MessageLogCategory.System
        ),
        affectedTargetIds: []
      };
    }
    arcSlotId = `${SPECIAL_ATTACK_ARC_PREFIX}${unit.arcGroupId}:${activeArcIds.size}`;
  }

  const sysContent = getDnD35SystemContent(state.campaign);
  const attackerDnd = getDnD35EntityData(state, attackerId);
  const attackerDag = evaluateDnD35eEntityDAG(state, attackerId);
  const attackerHd = Math.max(
    1,
    attackerDnd.tracks.reduce((sum, t) => sum + t.levels, 0)
  );
  const abilityMod = unit.dcAbility ? (attackerDag?.dagResult.effectiveAbilityModifiers[unit.dcAbility] ?? 0) : 0;
  const hdContrib =
    unit.dcScaling === 'full_hd'
      ? attackerHd
      : unit.dcScaling === 'none'
        ? 0
        : dndFloor(attackerHd / BREATH_DC_HD_DIVISOR);
  const effectTags = Array.from(new Set([`special_attack:${unit.kind}`, ...unit.effectTags]));
  const bonusDc = sysContent
    ? resolveActorSaveDcBonusFromModifiers(attackerDnd, sysContent, attackerDag?.selfTags ?? [], undefined, effectTags)
    : 0;
  const saveDc = unit.fixedSaveDc ?? unit.dcBase + hdContrib + abilityMod + bonusDc;

  const targetIds: EntityId[] = [];
  if (options?.targetEntityId !== undefined) {
    targetIds.push(options.targetEntityId);
  } else {
    const attackerPos = getComponent(state, attackerId, ComponentType.Position) as PositionComponent | undefined;
    for (const candId of state.entities) {
      if (candId === attackerId) continue;
      if (
        !canAttackHarmTarget(state, attackerId, candId, AttackDeliveryKind.Breath, {
          isOffensive: true,
          allowSelfHit: false
        })
      ) {
        continue;
      }
      const candPos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
      if (attackerPos && candPos && unit.rangeFt > 0) {
        const distFt = measureFootprintToFootprintDistanceFt(
          attackerPos.x,
          attackerPos.y,
          attackerPos.footprintWidth ?? 1,
          attackerPos.footprintHeight ?? 1,
          candPos.x,
          candPos.y,
          candPos.footprintWidth ?? 1,
          candPos.footprintHeight ?? 1
        );
        if (distFt > unit.rangeFt) continue;
        if (
          (unit.kind === 'gaze' || unit.shape === 'line' || unit.shape === 'cone') &&
          !has3DLineOfSight(
            state,
            attackerPos.x,
            attackerPos.y,
            attackerPos.z ?? 0,
            candPos.x,
            candPos.y,
            candPos.z ?? 0
          )
        ) {
          continue;
        }
      }
      targetIds.push(candId);
    }
  }

  let runningState = state;
  if (unit.cooldownRounds !== undefined && unit.cooldownRounds > 0) {
    runningState = applyStatusEffect(
      runningState,
      attackerId,
      `${SPECIAL_ATTACK_CD_PREFIX}${unit.id}`,
      unit.cooldownRounds,
      attackerId,
      undefined,
      { displayName: `${unit.name} Recharge`, replaceExisting: true, polarity: 'neutral' }
    );
  }
  if (arcSlotId !== undefined) {
    runningState = applyStatusEffect(runningState, attackerId, arcSlotId, 1, attackerId, undefined, {
      displayName: `${unit.arcGroupId} slot`,
      replaceExisting: true,
      polarity: 'neutral'
    });
  }

  const affectedTargetIds: EntityId[] = [];
  for (const tid of targetIds) {
    if (isMagicSuppressedKind && isTargetInsideEmitterAntimagicCone(runningState, attackerId, tid)) {
      const blockedName = resolveEntityDisplayName(runningState, tid, 'Target');
      runningState = addMessage(
        runningState,
        `${attackerName}'s ${unit.name} fizzles against ${blockedName} inside the antimagic cone.`,
        MessageLogCategory.System
      );
      continue;
    }

    const tName = resolveEntityDisplayName(runningState, tid, 'Target');
    const targetDag = evaluateDnD35eEntityDAG(runningState, tid, { effectTags });
    const targetTags = targetDag?.selfTags ?? [];
    if (unit.excludedTargetTagsAny.length > 0 && unit.excludedTargetTagsAny.some((t) => targetTags.includes(t))) {
      continue;
    }
    const targetImmunities = targetDag?.dndData.immunities ?? getDnD35EntityData(runningState, tid).immunities;
    const immunityTokens = [...effectTags, unit.kind, ...(unit.conditionId ? [unit.conditionId] : [])];
    if (immunityTokens.some((tok) => hasActorImmunity(targetImmunities, targetTags, tok))) {
      runningState = addMessage(runningState, `${tName} is immune to ${unit.name}.`, MessageLogCategory.System);
      continue;
    }

    if (unit.requiresRangedTouch === true) {
      const dexMod = attackerDag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
      const bab = attackerDag?.dagResult.effectiveBab ?? 0;
      const effSize = attackerDag?.dagResult.effectiveSize ?? attackerDnd.sizeCategory;
      const sizeMod = SIZE_METRICS[effSize].attackAndAcModifier;
      const atkRoll = rollD20('attack', bab + dexMod + sizeMod, options?.forcedAttackRoll);
      const touchAc = targetDag?.dagResult.touchAcResolution.total ?? 10;
      if (atkRoll.isAutoFailure || (!atkRoll.isAutoSuccess && atkRoll.total < touchAc)) {
        runningState = addMessage(
          runningState,
          `${attackerName}'s ${unit.name} misses ${tName}'s touch AC (${atkRoll.total} vs ${touchAc}).`,
          MessageLogCategory.CombatMiss
        );
        continue;
      }
    }

    if (unit.castSpellId !== undefined && options?.spellCastCallback !== undefined) {
      const tPos = getComponent(runningState, tid, ComponentType.Position) as PositionComponent | undefined;
      if (tPos) {
        const castRes = options.spellCastCallback(
          runningState,
          attackerId,
          { x: tPos.x, y: tPos.y, ...(tPos.z !== undefined ? { z: tPos.z } : {}) },
          {
            spellId: unit.castSpellId,
            casterLevel: unit.fixedCasterLevel ?? attackerHd,
            ...(unit.dcAbility !== undefined ? { saveAbilityId: unit.dcAbility } : {}),
            ...(unit.fixedSaveDc !== undefined ? { fixedSaveDc: unit.fixedSaveDc } : {})
          }
        );
        runningState = castRes.state;
        if (castRes.success) {
          affectedTargetIds.push(tid);
        }
        continue;
      }
    }

    let saveSucceeded = false;
    let damageMult = 1;
    if (unit.saveType !== undefined) {
      const saveMod = targetDag?.dagResult.saves[unit.saveType] ?? 0;
      const saveRes = resolveActorSavingThrow({
        state: runningState,
        entityId: tid,
        saveType: unit.saveType,
        saveModifier: saveMod,
        dc: saveDc,
        saveEffect: unit.saveOutcome,
        effectId: `special_attack:${unit.id}`,
        effectTags,
        sourceEntityId: attackerId,
        ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
      });
      runningState = saveRes.state;
      saveSucceeded = saveRes.success;
      damageMult = saveRes.damageMultiplier;
    }

    if (unit.damageDice && damageMult > 0) {
      const rawDmg = Math.max(1, evaluateDiceExpression(unit.damageDice).total);
      const dmgAmt = damageMult === 0.5 ? Math.max(1, dndFloor(rawDmg / 2)) : rawDmg;
      const existingDmg = getComponent(runningState, tid, ComponentType.Damage) as DamageComponent | undefined;
      runningState = addComponent(runningState, tid, {
        type: ComponentType.Damage,
        instances: [
          ...(existingDmg?.instances ?? []),
          { amount: dmgAmt, sourceEntityId: attackerId, tags: [...effectTags, unit.damageType ?? 'untyped'] }
        ]
      });
      runningState = processDnD35eDamage(runningState);
    }

    const blocksSecondary = saveSucceeded && (unit.saveOutcome === 'negates' || unit.saveOutcome === 'half');
    if (!blocksSecondary) {
      affectedTargetIds.push(tid);
      if (unit.conditionId) {
        const isPermanentCond = unit.conditionId === 'petrified';
        const dur = unit.conditionDurationDice
          ? Math.max(1, evaluateDiceExpression(unit.conditionDurationDice).total)
          : unit.conditionDurationRounds;
        const tDnd = getDnD35EntityData(runningState, tid);
        runningState = setDnD35EntityData(runningState, tid, {
          ...tDnd,
          conditions: applyConditionWithEscalation(tDnd.conditions, unit.conditionId as DnD35ConditionId)
        });
        runningState = applyStatusEffect(
          runningState,
          tid,
          `special_attack:${unit.id}:${unit.conditionId}`,
          dur,
          attackerId,
          undefined,
          {
            displayName: unit.name,
            linkedConditionId: unit.conditionId,
            replaceExisting: true,
            polarity: 'debuff',
            ...(isPermanentCond ? { isPermanent: true } : {})
          }
        );
        runningState = addMessage(
          runningState,
          `${tName} is ${unit.conditionId}${isPermanentCond ? ' permanently' : ` for ${dur} round(s)`} (${unit.name})!`,
          MessageLogCategory.CombatHit
        );
      }
      if (unit.ongoingDamageDice && unit.ongoingDamageRounds) {
        const ongoingType = unit.ongoingDamageType ?? unit.damageType ?? 'acid';
        runningState = applyStatusEffect(
          runningState,
          tid,
          `special_attack_ongoing:${unit.id}`,
          unit.ongoingDamageRounds,
          attackerId,
          undefined,
          {
            displayName: `${unit.name} (ongoing)`,
            replaceExisting: true,
            polarity: 'debuff',
            ongoingBurn: { damageDice: unit.ongoingDamageDice, damageType: ongoingType }
          }
        );
      }
      if (unit.abilityDamageStat && unit.abilityDamageDice) {
        const abDmg = Math.max(1, evaluateDiceExpression(unit.abilityDamageDice).total);
        runningState = applyDnD35eAbilityLossToActor(
          runningState,
          tid,
          [{ ability: unit.abilityDamageStat, kind: 'damage', amount: abDmg }],
          { killerId: attackerId }
        ).state;
      }
      if (unit.negativeLevels !== undefined && unit.negativeLevels > 0) {
        const tDnd = getDnD35EntityData(runningState, tid);
        runningState = setDnD35EntityData(runningState, tid, {
          ...tDnd,
          negativeLevels: (tDnd.negativeLevels ?? 0) + unit.negativeLevels
        });
      }
    }
  }
  return { state: runningState, affectedTargetIds };
}

function buildRampingConcealmentOverlay(
  itemComp: ItemComponent,
  unit: DnD35SpecialAttackUnit,
  actorId: EntityId,
  roundIdx: number,
  remainingTurns: number
): ItemOverlayEntry {
  const ramp = unit.rampingConcealmentPerRound ?? [0];
  const val = ramp[Math.min(Math.max(0, roundIdx), ramp.length - 1)] ?? 0;
  const mod: StatModifier = {
    targetStat: 'miss_chance',
    value: val,
    bonusType: 'untyped',
    sourceId: `${ITEM_SPECIAL_RAMP_PREFIX}${itemComp.itemId}:${unit.id}`,
    sourcePath: `item:${itemComp.itemId}/special:${unit.id}`
  };
  return {
    overlayId: `${ITEM_SPECIAL_RAMP_PREFIX}${unit.id}`,
    sourceId: `${ITEM_SPECIAL_RAMP_PREFIX}${unit.id}`,
    sourcePath: `item:${itemComp.itemId}/special:${unit.id}`,
    applierId: actorId,
    remainingTurns,
    grantedTags: [
      `${ITEM_RAMP_ROUND_TAG_PREFIX}${roundIdx}`,
      ...(unit.lightRadiusFt ? [`light_radius:${unit.lightRadiusFt}`] : [])
    ],
    statModifiers: [mod]
  };
}

/**
 * Executes item-authored `specialAttacks` matching `triggerFilter` (`'on_activate' | 'on_hit' | 'passive_gaze'`).
 */
export function activateItemSpecialAttacks(
  state: GameState,
  actorId: EntityId,
  itemEntityId: EntityId,
  itemDef: DnD35ItemDefinition,
  triggerFilter: 'on_activate' | 'on_hit' | 'passive_gaze',
  options?: { readonly targetEntityId?: EntityId | undefined; readonly forcedSaveRoll?: number | undefined }
): GameState {
  const units = (itemDef.specialAttacks ?? []).filter((u) => u.trigger === triggerFilter);
  if (units.length === 0) return state;

  let runningState = state;
  for (const unit of units) {
    if (
      triggerFilter === 'on_activate' &&
      unit.rampingConcealmentPerRound &&
      unit.rampingConcealmentPerRound.length > 0
    ) {
      const itemComp = getComponent(runningState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
      if (itemComp) {
        const dur = unit.grantDurationRounds ?? 10;
        const overlay = buildRampingConcealmentOverlay(itemComp, unit, actorId, 0, dur);
        const nextOverlays = [
          ...(itemComp.itemOverlays ?? []).filter((o) => o.overlayId !== overlay.overlayId),
          overlay
        ];
        runningState = addComponent(runningState, itemEntityId, { ...itemComp, itemOverlays: nextOverlays });
      }
    }
    runningState = executeLiveDnD35eSpecialAttackUnit(runningState, actorId, unit, options).state;
  }
  return runningState;
}

/**
 * Advances active ramping special-attack item overlays (`rampingConcealmentPerRound`) and passive gazes at Turn Start (`Gap 31`).
 */
export function processTurnStartItemSpecialAttacks(state: GameState, entityId: EntityId): GameState {
  const eq = getComponent(state, entityId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (!eq) return state;

  let runningState = state;
  const registry = getDnD35ItemsRegistry(runningState.campaign);
  for (const slot of eq.slots) {
    if (slot.equippedItem === null) continue;
    const itemComp = getComponent(runningState, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const rawDef = itemComp ? getDnD35ItemDefinition(runningState.campaign, itemComp.itemId) : undefined;
    if (!itemComp || !rawDef) continue;
    const effDef = resolveEffectiveItemDefinition(rawDef, registry, itemComp);

    const activeOverlays = itemComp.itemOverlays ?? [];
    let overlayChanged = false;
    const updatedOverlays: ItemOverlayEntry[] = [];
    for (const ov of activeOverlays) {
      if (!ov.overlayId.startsWith(ITEM_SPECIAL_RAMP_PREFIX)) {
        updatedOverlays.push(ov);
        continue;
      }
      const unitId = ov.overlayId.slice(ITEM_SPECIAL_RAMP_PREFIX.length);
      const unit = effDef.specialAttacks?.find((u) => u.id === unitId);
      const nextRemaining = ov.remainingTurns - 1;
      overlayChanged = true;
      if (!unit || nextRemaining <= 0) {
        continue;
      }
      const roundTag = ov.grantedTags?.find((t) => t.startsWith(ITEM_RAMP_ROUND_TAG_PREFIX));
      const curRound = roundTag ? Number.parseInt(roundTag.slice(ITEM_RAMP_ROUND_TAG_PREFIX.length), 10) || 0 : 0;
      const nextOv = buildRampingConcealmentOverlay(itemComp, unit, entityId, curRound + 1, nextRemaining);
      updatedOverlays.push(nextOv);
      runningState = executeLiveDnD35eSpecialAttackUnit(runningState, entityId, unit).state;
    }
    if (overlayChanged) {
      const latestComp =
        (getComponent(runningState, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined) ?? itemComp;
      const { itemOverlays: _dropped, ...restItem } = latestComp;
      runningState = addComponent(runningState, slot.equippedItem, {
        ...restItem,
        ...(updatedOverlays.length > 0 ? { itemOverlays: updatedOverlays } : {})
      });
    }

    if (effDef.specialAttacks?.some((u) => u.trigger === 'passive_gaze')) {
      runningState = activateItemSpecialAttacks(runningState, entityId, slot.equippedItem, effDef, 'passive_gaze');
    }
  }
  return runningState;
}

/**
 * Grants temporary breath-weapon / special-attack pool uses when consuming an item with `on_consume_grant` units (`Gap 31`).
 */
export function resolveItemConsumeSpecialAttackGrants(
  state: GameState,
  userId: EntityId,
  itemDef: DnD35ItemDefinition
): GameState {
  const grants = (itemDef.specialAttacks ?? []).filter((u) => u.trigger === 'on_consume_grant');
  if (grants.length === 0) return state;

  let runningState = state;
  for (const unit of grants) {
    const uses = unit.grantPoolUses ?? 3;
    const dur = unit.grantDurationRounds ?? 600;
    const poolId = unit.usagePoolId ?? `item_special:${unit.id}`;
    const existingPools = getComponent(runningState, userId, ComponentType.ResourcePool) as
      ResourcePoolComponent | undefined;
    runningState = addComponent(runningState, userId, {
      type: ComponentType.ResourcePool,
      pools: {
        ...(existingPools?.pools ?? {}),
        [poolId]: {
          current: uses,
          max: uses,
          resetOnRest: false,
          label: unit.name,
          refreshCycle: 'daily'
        }
      }
    });

    const matchDice = /^(\d+)d(4|6|8|10|12)$/i.exec((unit.damageDice ?? '4d6').trim());
    const diceCountOverride = matchDice ? Number.parseInt(matchDice[1]!, 10) : 4;
    const dieType = (matchDice ? `d${matchDice[2]}` : 'd6') as 'd4' | 'd6' | 'd8' | 'd10' | 'd12';
    runningState = applyStatusEffect(runningState, userId, `item_consume_special:${unit.id}`, dur, userId, undefined, {
      displayName: unit.name,
      replaceExisting: true,
      polarity: 'buff',
      grantedBreathModes: [
        {
          modeId: unit.id,
          name: unit.name,
          shape: unit.shape === 'line' ? 'line' : 'cone',
          baseRangeFt: unit.rangeFt || 25,
          damageTypes: [unit.damageType ?? 'fire'],
          dieType,
          diceCountOverride,
          saveType: unit.saveType ?? 'ref',
          saveEffect: unit.saveOutcome === 'half' ? 'half' : 'negates',
          rechargeDice: unit.cooldownDice ?? '0',
          dcOverride: unit.dcBase,
          usagePoolId: poolId
        }
      ]
    });
    runningState = addMessage(
      runningState,
      `${resolveEntityDisplayName(runningState, userId, 'Creature')} gains ${uses} uses of ${unit.name} (${unit.damageDice ?? '4d6'} ${unit.damageType ?? 'fire'}).`,
      MessageLogCategory.System
    );
  }
  return runningState;
}
