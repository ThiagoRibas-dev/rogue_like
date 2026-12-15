import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getTileDefAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { resolveCardinalFacingVector } from '../../../systems/movement_footprint.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_BREATH_KEY, DND35E_FEATURE_TAG } from '../constants/protocol_keys.constants.ts';
import {
  BREATH_WEAPON_POOL_PREFIX,
  findActorBreathWeaponPoolDescriptor,
  resolveActorBreathWeaponModes,
  resolveDragonTierSnapshot
} from '../families/dragon_tier_effects.ts';
import { computeAoEAffectedSquares } from '../magic/aoe_rest.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, DnD35ConditionId, DnD35EntityData, DnD35ResolvedActorStats } from '../types/dnd35e.types.ts';
import {
  getDnD35SystemContent,
  type DnD35BreathWeaponMode,
  type DnD35FeatDefinition,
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

/** Builds canonical semantic tags for a breath weapon mode (`breath_weapon`, `breath:<id>`, energy types, `damage_mode:nonlethal`). */
export function buildBreathWeaponEffectTags(mode: DnD35BreathWeaponMode): ReadonlyArray<string> {
  const isNonlethal = mode.effectKind === 'ability_damage' || mode.effectKind === 'condition';
  return [
    'breath_weapon',
    `breath:${mode.modeId}`,
    ...(isNonlethal ? ['damage_mode:nonlethal', 'nonlethal', 'save_or_disable'] : []),
    ...(mode.damageTypes ?? [])
  ];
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

  return nextState;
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
  if ((dndData.breathCooldownRemainingRounds ?? 0) > 0) {
    return addMessage(
      state,
      `${actorName}'s breath weapon is recharging (${dndData.breathCooldownRemainingRounds} round(s) remaining).`,
      MessageLogCategory.System
    );
  }

  const dag = evaluateDnD35eEntityDAG(state, actorId);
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

  const rechargeRoll = options?.forcedRechargeRoll ?? Math.max(1, evaluateDiceExpression(mode.rechargeDice).total);
  const totalCooldown = Math.max(1, rechargeRoll + metaExtraCooldown);

  const raceDef = dndData.raceId ? sysContent.races[dndData.raceId] : undefined;
  const tierSnap =
    dndData.ageCategoryId && raceDef ? resolveDragonTierSnapshot(raceDef, dndData.ageCategoryId) : undefined;
  const baseDiceCount = mode.diceCountOverride ?? tierBreathDiceCount ?? tierSnap?.tier.breathDiceCount ?? 2;

  // Handle Ephemeral Weapon mode (e.g. Purple Dragon Energy Blade)
  if (mode.effectKind === 'ephemeral_weapon') {
    const bladeDiceCount = Math.max(1, dndFloor(baseDiceCount / 2));
    const bladeDice = `${bladeDiceCount}${mode.dieType}`;
    const nextDnd: DnD35EntityData = {
      ...dndData,
      breathCooldownRemainingRounds: totalCooldown,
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
        expiresOnTurn: state.globalTurn + (mode.durationRounds ?? 1)
      }
    };
    let nextState = setDnD35EntityData(state, actorId, nextDnd);
    nextState = addFloatingText(nextState, actorId, mode.name.toUpperCase(), '#a855f7');
    return addMessage(
      nextState,
      `${actorName} breathes forth a ${mode.name} (${bladeDice} ${mode.damageTypes.join('/')} touch, no Bite this round; recharge ${totalCooldown} rds).`,
      MessageLogCategory.CombatHit
    );
  }

  let nextState = setDnD35EntityData(state, actorId, {
    ...dndData,
    breathCooldownRemainingRounds: totalCooldown
  });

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
      const dirX =
        rawAim && (rawAim.x !== actorPos.x || rawAim.y !== actorPos.y) ? rawAim.x - actorPos.x : facingVec.dx;
      const dirY =
        rawAim && (rawAim.x !== actorPos.x || rawAim.y !== actorPos.y) ? rawAim.y - actorPos.y : facingVec.dy;
      const originX = dirX > 0 ? actorPos.x + fw - 1 : dirX < 0 ? actorPos.x : actorPos.x + Math.floor((fw - 1) / 2);
      const originY = dirY > 0 ? actorPos.y + fh - 1 : dirY < 0 ? actorPos.y : actorPos.y + Math.floor((fh - 1) / 2);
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
            : { x: origin.x + Math.sign(dirX || 1), y: origin.y + Math.sign(dirY) };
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

  for (const tid of targets) {
    const tName = resolveEntityDisplayName(nextState, tid, `Creature #${tid}`);
    const tDag = evaluateDnD35eEntityDAG(nextState, tid);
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
            tags: ['breath_weapon', `breath:${mode.modeId}`, dType]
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
      const dmgCount = computeBreathAbilityDamageCount(mode, currentTierIndex);
      const tDnd = getDnD35EntityData(nextState, tid);
      const abState = tDnd.abilityScores[mode.abilityDamageStat];
      if (abState.base !== null) {
        nextState = setDnD35EntityData(nextState, tid, {
          ...tDnd,
          abilityScores: {
            ...tDnd.abilityScores,
            [mode.abilityDamageStat]: { ...abState, damage: abState.damage + dmgCount }
          }
        });
        nextState = addMessage(
          nextState,
          `${tName} suffers ${dmgCount} ${mode.abilityDamageStat.toUpperCase()} damage from ${mode.name}!`,
          MessageLogCategory.CombatHit
        );
      }
      continue;
    }

    if (mode.effectKind === 'condition' && mode.applyConditionId) {
      const baseDur = mode.conditionDurationDice
        ? Math.max(1, evaluateDiceExpression(mode.conditionDurationDice).total)
        : 1;
      const totalDur = baseDur + (mode.durationAddTierIndex ? currentTierIndex : 0);
      const tDnd = getDnD35EntityData(nextState, tid);
      nextState = setDnD35EntityData(nextState, tid, {
        ...tDnd,
        conditions: applyConditionWithEscalation(tDnd.conditions, mode.applyConditionId as DnD35ConditionId)
      });
      nextState = applyStatusEffect(nextState, tid, mode.applyConditionId, totalDur, actorId, undefined, {
        displayName: mode.name,
        linkedConditionId: mode.applyConditionId,
        replaceExisting: true,
        polarity: 'debuff'
      });
      nextState = addMessage(
        nextState,
        `${tName} is afflicted with ${mode.applyConditionId} for ${totalDur} round(s) by ${mode.name}!`,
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
    readonly attackId: string;
    readonly name: string;
    readonly kind: string;
    readonly saveType?: 'fort' | 'ref' | 'will' | 'none' | undefined;
    readonly dcBase?: number | undefined;
    readonly dcAbility?: AbilityId | undefined;
    readonly dcScaling?: 'half_hd' | 'full_hd' | 'fixed' | undefined;
    readonly saveEffect?: 'negates' | 'half' | 'partial' | 'none' | undefined;
    readonly damageDice?: string | undefined;
    readonly damageType?: string | undefined;
    readonly conditionId?: string | undefined;
    readonly abilityDamage?: { readonly ability: AbilityId; readonly dice: string } | undefined;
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
      : unit.dcScaling === 'fixed'
        ? 0
        : dndFloor(Math.max(1, params.attackerHd) / BREATH_DC_HD_DIVISOR);
  const saveDc = dcBase + hdContribution + params.attackerAbilityMod + (params.specialAbilitySaveDcBonus ?? 0);

  const hasSave = unit.saveType !== undefined && unit.saveType !== 'none';
  const natRoll = params.forcedSaveRoll ?? 10;
  const saveSucceeded = hasSave && natRoll !== 1 && (natRoll === 20 || natRoll + params.targetSaveModifier >= saveDc);
  const saveEffect = unit.saveEffect ?? 'negates';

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
  const abilityDamageDealt =
    !negatesSecondary && unit.abilityDamage ? Math.max(1, evaluateDiceExpression(unit.abilityDamage.dice).total) : 0;
  const negativeLevelsApplied =
    !negatesSecondary && unit.negativeLevelsDice
      ? Math.max(1, evaluateDiceExpression(unit.negativeLevelsDice).total)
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
