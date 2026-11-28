import { addComponent, getComponent, resolveEntityDisplayName } from '../../../core/ecs.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { isHostile } from '../../../utils/faction.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  BREATH_WEAPON_POOL_PREFIX,
  findActorBreathWeaponPoolDescriptor,
  resolveActorBreathWeaponModes,
  resolveDragonTierSnapshot
} from '../families/dragon_tier_effects.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { dndFloor } from '../math/multipliers.ts';
import { measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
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

/** Standard SRD cone length at Medium size when not overridden (`15 ft`). */
const DEFAULT_BREATH_RANGE_FT = 30;
/** Standard half-HD divisor (`2`) for Breath Weapon Save DC `10 + floor(HD / 2) + abilityMod`. */
const BREATH_DC_HD_DIVISOR = 2;
/** Ongoing Entangling Exhalation status duration fallback if dice roll < 1 (`1`). */
const MIN_ENTANGLING_DURATION_ROUNDS = 1;

/** Optional runtime parameters for deterministic tests or targeted breath casts. */
export interface BreathWeaponExecutionOptions {
  readonly targetEntityId?: EntityId | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedRechargeRoll?: number | undefined;
  readonly forceEntangle?: boolean | undefined;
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

function findActiveMetaBreathFeat(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent
): DnD35FeatDefinition | undefined {
  return collectActorMetaBreathFeats(dndData, sysContent)[0];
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
  const nextActive = !(dndData.entanglingExhalationActive === true);
  let nextState = setDnD35EntityData(state, actorId, {
    ...dndData,
    entanglingExhalationActive: nextActive
  });
  const actorName = resolveEntityDisplayName(nextState, actorId, 'Creature');
  const label = featDef?.name ?? 'Entangling Exhalation';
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
    (e) => e.duration > 0 && e.effectId.startsWith('entangling_exhalation_burn:')
  );
  for (const eff of ongoingEffects) {
    const parts = eff.effectId.split(':');
    const diceExpr = parts[1] ?? '1d6';
    const energyType = parts[2] ?? 'fire';
    const burnDmg = Math.max(1, evaluateDiceExpression(diceExpr).total);
    const existingDmg = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
    nextState = addComponent(nextState, entityId, {
      type: ComponentType.Damage,
      instances: [
        ...(existingDmg?.instances ?? []),
        {
          amount: burnDmg,
          sourceEntityId: eff.sourceEntityId,
          tags: ['breath_weapon', 'ongoing', energyType]
        }
      ]
    });
    const targetName = resolveEntityDisplayName(nextState, entityId, 'Creature');
    nextState = addMessage(
      nextState,
      `${targetName} takes ${burnDmg} ${energyType} damage from Entangling Exhalation.`,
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
  const { modes, currentTierIndex, tierBreathDiceCount } = resolveActorBreathWeaponModes(dndData, sysContent);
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
  const saveDc = resolveBreathWeaponSaveDc(dndData, mode, totalHd, dag, sysContent);

  const metaFeat = findActiveMetaBreathFeat(dndData, sysContent);
  const useEntangle =
    (options?.forceEntangle ?? dndData.entanglingExhalationActive === true) &&
    metaFeat?.metaBreathProfile !== undefined;
  const metaProfile = useEntangle ? metaFeat?.metaBreathProfile : undefined;

  const rechargeRoll = options?.forcedRechargeRoll ?? Math.max(1, evaluateDiceExpression(mode.rechargeDice).total);
  const totalCooldown = rechargeRoll + (metaProfile?.extraCooldownRounds ?? 0);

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
  const breathRangeFt = mode.rangeFtBySize?.[effSize] ?? mode.baseRangeFt ?? DEFAULT_BREATH_RANGE_FT;

  const targets: EntityId[] = [];
  if (options?.targetEntityId !== undefined) {
    targets.push(options.targetEntityId);
  } else {
    for (const candId of nextState.entities) {
      if (candId === actorId) continue;
      const fighter = getComponent(nextState, candId, ComponentType.Fighter) as FighterComponent | undefined;
      const candPos = getComponent(nextState, candId, ComponentType.Position) as PositionComponent | undefined;
      if (!fighter || fighter.hp <= 0 || !candPos) continue;
      if (!isHostile(nextState, actorId, candId)) continue;
      if (actorPos) {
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
      mode.saveType === 'ref' && (tDag?.selfTags.includes('feature:improved_evasion') ?? false)
        ? ('improved_evasion' as const)
        : mode.saveType === 'ref' && (tDag?.selfTags.includes('feature:evasion') ?? false)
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
      const afterMetaRaw = metaProfile ? Math.max(1, Math.floor(rolledRaw * metaProfile.damageMultiplier)) : rolledRaw;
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

        if (metaProfile?.applyConditionId) {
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
            polarity: 'debuff'
          });
          if (metaProfile.ongoingDamageDice && types[0]) {
            nextState = applyStatusEffect(
              nextState,
              tid,
              `entangling_exhalation_burn:${metaProfile.ongoingDamageDice}:${types[0]}`,
              entRounds,
              actorId,
              undefined,
              {
                displayName: `${metaProfile.name} Burn`,
                polarity: 'debuff'
              }
            );
          }
          nextState = addMessage(
            nextState,
            `${tName} becomes entangled for ${entRounds} round(s) by ${metaProfile.name}!`,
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
      const dmgCount =
        mode.abilityDamageFixed ?? Math.max(1, dndFloor(currentTierIndex / (mode.abilityDamagePerTwoTiers ?? 2)) + 1);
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
        polarity: 'debuff'
      });
      nextState = addMessage(
        nextState,
        `${tName} is afflicted with ${mode.applyConditionId} for ${totalDur} round(s) by ${mode.name}!`,
        MessageLogCategory.CombatHit
      );
      if (metaProfile?.applyConditionId && metaProfile.applyConditionId !== mode.applyConditionId) {
        const entDur = Math.max(
          MIN_ENTANGLING_DURATION_ROUNDS,
          metaProfile.durationDice ? evaluateDiceExpression(metaProfile.durationDice).total : 1
        );
        const curTDnd = getDnD35EntityData(nextState, tid);
        nextState = setDnD35EntityData(nextState, tid, {
          ...curTDnd,
          conditions: applyConditionWithEscalation(curTDnd.conditions, metaProfile.applyConditionId as DnD35ConditionId)
        });
        nextState = applyStatusEffect(nextState, tid, metaProfile.applyConditionId, entDur, actorId, undefined, {
          displayName: metaProfile.name,
          linkedConditionId: metaProfile.applyConditionId,
          polarity: 'debuff'
        });
      }
    }
  }

  return nextState;
}
