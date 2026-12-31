import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { appendInteractionFrame } from '../../../systems/interaction_provenance.system.ts';
import { applyStatusEffect } from '../../../systems/status-effect.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { removeStatusEffect } from '../../../systems/status/status_mutation_helpers.ts';
import {
  ComponentType,
  type InteractionChain,
  type ItemComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_MANEUVER_KEY } from '../constants/protocol_keys.constants.ts';
import { triggerContagiousPoisonContactTransfer } from '../afflictions/affliction_contagion.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { dischargeChanneledSpellOnHit, dischargeImbuedTouchSpellOnHit } from '../magic/channel_spell.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { buildAlignmentRelationalTags } from '../semantic_tags_context.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  setDnD35EntityData
} from '../srd_registry.ts';
import type {
  DnD35ManeuverDefinition,
  DnD35ManeuverStrikeProfile,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { DnD35ReactiveCombatTrigger, DnD35WeaponStrikeRider } from '../types/system/effect_system.types.ts';
import type { DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import type { DnD35ResolvedStrikeProfile } from './attack_routine.ts';
import { activateItemSpecialAttacks } from './breath_weapon_resolver.ts';
import { applyAndConsumeWeaponCoatingOnHit } from './floor_hazard_resolver.ts';
import { resolveItemOverlayContactTriggers } from './item_overlay_triggers.ts';
import {
  applyDnD35eHealingToActor,
  resolveActiveMartialStanceOnHitHeal,
  selectAllHealingRecipients,
  selectBestHealingRecipient
} from './maneuver_healing.ts';

/** Optional Martial Strike maneuver overlay injected when resolving a Tome of Battle strike. */
export interface StrikeManeuverOverlay {
  readonly maneuverId: string;
  readonly maneuverName: string;
  readonly initiatorLevel: number;
  readonly disciplineId?: string | undefined;
  readonly extraDamageDice?: string | undefined;
  readonly extraFlatDamage?: number | undefined;
  readonly saveDcBonus?: number | undefined;
  readonly extraBypassTags?: ReadonlyArray<string> | undefined;
  readonly onHitTargetStatus?: DnD35ManeuverStrikeProfile['onHitTargetStatus'] | undefined;
  readonly onHitHeal?: DnD35ManeuverStrikeProfile['onHitHeal'] | undefined;
  readonly preferredHealRecipientId?: EntityId | undefined;
  readonly touchAttackOnly?: boolean | undefined;
  readonly dealsNoHpDamage?: boolean | undefined;
  readonly weaponStrikeRiders?: ReadonlyArray<DnD35WeaponStrikeRider> | undefined;
  readonly targetFlatFootedForStrike?: boolean | undefined;
  readonly attackBonusOffset?: number | undefined;
  readonly damageMultiplier?: number | undefined;
  readonly convertsAllWeaponDamageType?: string | undefined;
  readonly noStrengthBonus?: boolean | undefined;
  readonly bypassDamageReductionTypes?: ReadonlyArray<string> | undefined;
  readonly dualD20ChoiceBonus?: { readonly bonusDice: string; readonly damageType: string } | undefined;
  readonly skillReplacesDamage?: DnD35ManeuverStrikeProfile['skillReplacesDamage'] | undefined;
  readonly woundedTargetBonusDice?: DnD35ManeuverStrikeProfile['woundedTargetBonusDice'] | undefined;
  readonly postHitAoe?: DnD35ManeuverStrikeProfile['postHitAoe'] | undefined;
  readonly effectUnits?: ReadonlyArray<DnD35SpellEffectUnit> | undefined;
  readonly saveType?: DnD35ManeuverDefinition['saveType'] | undefined;
  readonly saveEffect?: DnD35ManeuverDefinition['saveEffect'] | undefined;
  readonly saveDcAbility?: DnD35ManeuverDefinition['saveDcAbility'] | undefined;
  readonly level?: number | undefined;
  readonly classification?: 'ex' | 'su' | undefined;
  readonly forcedSaveRoll?: number | undefined;
  readonly forcedDamageRolls?: ReadonlyArray<number> | undefined;
  readonly reactiveTriggers?: ReadonlyArray<DnD35ReactiveCombatTrigger> | undefined;
  readonly preAttackSkillRollTotal?: number | undefined;
  readonly preAttackSkillSucceeded?: boolean | undefined;
  readonly critConfirmBonusOffset?: number | undefined;
}

/**
 * Applies weapon coating consumption, channeled spell discharge, overlay contact triggers,
 * martial stance on-hit healing, maneuver target status effects, and maneuver on-hit healing.
 */
export function applyStrikeWeaponAndManeuverOnHitEffects(params: {
  readonly state: GameState;
  readonly attackerId: EntityId;
  readonly defenderId: EntityId;
  readonly strike: DnD35ResolvedStrikeProfile;
  readonly attackerSelfTags: ReadonlyArray<string>;
  readonly defenderSelfTags: ReadonlyArray<string>;
  readonly hitChain: InteractionChain;
  readonly sysContent: DnD35SystemContent | null;
  readonly strikeOverlay: StrikeManeuverOverlay | undefined;
  readonly forcedRiderSaveRoll?: number | undefined;
}): { readonly state: GameState; readonly bonusDamage: number; readonly riderText: string } {
  const {
    attackerId,
    defenderId,
    strike,
    attackerSelfTags,
    defenderSelfTags,
    hitChain,
    sysContent,
    strikeOverlay,
    forcedRiderSaveRoll
  } = params;
  let runningState = params.state;
  let bonusDamage = 0;
  let riderText = '';

  if (!strike.isNaturalOrUnarmed && strike.weaponEntityId !== undefined) {
    const coatingOutcome = applyAndConsumeWeaponCoatingOnHit(
      runningState,
      attackerId,
      defenderId,
      defenderSelfTags,
      strike.weaponEntityId,
      hitChain,
      forcedRiderSaveRoll
    );
    runningState = coatingOutcome.state;
    bonusDamage += coatingOutcome.bonusDamage;
    riderText += coatingOutcome.riderText;

    const channeledOutcome = dischargeChanneledSpellOnHit(runningState, attackerId, defenderId, strike.weaponEntityId);
    runningState = channeledOutcome.state;
    riderText += channeledOutcome.riderText;

    const imbuedOutcome = dischargeImbuedTouchSpellOnHit(runningState, attackerId, defenderId, strike.weaponEntityId);
    runningState = imbuedOutcome.state;
    riderText += imbuedOutcome.riderText;

    const overlayContactOutcome = resolveItemOverlayContactTriggers(
      runningState,
      strike.weaponEntityId,
      attackerId,
      defenderId,
      defenderSelfTags,
      attackerSelfTags,
      hitChain
    );
    runningState = overlayContactOutcome.state;
    bonusDamage += overlayContactOutcome.bonusDamage;
    riderText += overlayContactOutcome.riderText;

    const wpnItem = getComponent(runningState, strike.weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
    const rawWpnDef = wpnItem ? getDnD35ItemDefinition(runningState.campaign, wpnItem.itemId) : undefined;
    if (wpnItem && rawWpnDef) {
      const effWpnDef = resolveEffectiveItemDefinition(
        rawWpnDef,
        getDnD35ItemsRegistry(runningState.campaign),
        wpnItem
      );
      if (effWpnDef.specialAttacks?.some((u) => u.trigger === 'on_hit')) {
        runningState = activateItemSpecialAttacks(
          runningState,
          attackerId,
          strike.weaponEntityId,
          effWpnDef,
          'on_hit',
          {
            targetEntityId: defenderId
          }
        );
      }
    }
  } else if (strike.isNaturalOrUnarmed) {
    runningState = triggerContagiousPoisonContactTransfer({
      state: runningState,
      carrierId: attackerId,
      recipientId: defenderId,
      contactKind: 'unarmed_or_natural',
      bidirectional: true
    }).state;
  }

  const stanceHealOutcome = resolveActiveMartialStanceOnHitHeal(
    runningState,
    attackerId,
    sysContent ?? undefined,
    strikeOverlay?.preferredHealRecipientId,
    { defenderId, defenderSelfTags, attackerSelfTags }
  );
  runningState = stanceHealOutcome.state;
  riderText += stanceHealOutcome.riderText;

  const onHitStatus = strikeOverlay?.onHitTargetStatus;
  if (onHitStatus?.kind === 'suppress_aoo') {
    const defDndNow = getDnD35EntityData(runningState, defenderId);
    if (defDndNow.actionBudget) {
      runningState = setDnD35EntityData(runningState, defenderId, {
        ...defDndNow,
        actionBudget: { ...defDndNow.actionBudget, aooRemaining: 0, unlimitedAoO: false }
      });
    }
    runningState = applyStatusEffect(
      runningState,
      defenderId,
      DND35E_MANEUVER_KEY.StatusSuppressAoO,
      onHitStatus.durationRounds,
      attackerId,
      undefined,
      {
        displayName: `${strikeOverlay!.maneuverName} (No AoO)`,
        sourcePath: `maneuver:${strikeOverlay!.maneuverId}/no_aoo`,
        replaceExisting: true,
        polarity: 'debuff'
      }
    );
    riderText += ' [No AoOs 1 rd]';
  } else if (onHitStatus?.kind === 'apply_condition_until_target_turn_start') {
    const defDndNow = getDnD35EntityData(runningState, defenderId);
    const conds = defDndNow.conditions ?? [];
    const condId = onHitStatus.conditionId;
    if (!conds.includes(condId)) {
      runningState = setDnD35EntityData(runningState, defenderId, {
        ...defDndNow,
        conditions: [...conds, condId]
      });
    }
    runningState = applyStatusEffect(
      runningState,
      defenderId,
      DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart,
      2,
      attackerId,
      undefined,
      {
        displayName: `${strikeOverlay!.maneuverName} (${condId.replace(/_/g, ' ')})`,
        sourcePath: `maneuver:${strikeOverlay!.maneuverId}/${condId}`,
        linkedConditionId: condId,
        replaceExisting: true,
        polarity: 'debuff'
      }
    );
    riderText += ` [${condId.toUpperCase()}]`;
  }

  const onHitHeal = strikeOverlay?.onHitHeal;
  if (onHitHeal) {
    const isInanimate =
      getComponent(runningState, defenderId, ComponentType.Structural) !== undefined &&
      getComponent(runningState, defenderId, ComponentType.Fighter) === undefined;
    const attackerDnd = getDnD35EntityData(runningState, attackerId);
    const defenderDnd = getDnD35EntityData(runningState, defenderId);
    const alignmentRelTags = buildAlignmentRelationalTags(attackerDnd, defenderDnd);
    const condOk =
      onHitHeal.targetCondition === undefined ||
      matchesEntityTagCondition(
        onHitHeal.targetCondition,
        [...defenderSelfTags, ...alignmentRelTags],
        alignmentRelTags,
        attackerSelfTags
      );
    if (condOk && (!onHitHeal.blockInanimateTargets || !isInanimate)) {
      const charLevel = Math.max(
        1,
        (attackerDnd.tracks ?? []).reduce((sum, t) => sum + t.levels, 0)
      );
      const restore = onHitHeal.fullHealSpellRestoration;
      const baseHeal = restore
        ? Math.min(restore.maxHealCap, charLevel * restore.hpPerCharacterLevel)
        : (onHitHeal.dice ? Math.max(0, evaluateDiceExpression(onHitHeal.dice).total) : 0) +
          onHitHeal.flatBonus +
          (onHitHeal.initiatorLevelBonusCap !== undefined
            ? Math.min(onHitHeal.initiatorLevelBonusCap, strikeOverlay!.initiatorLevel)
            : 0);
      const totalHeal = Math.max(0, baseHeal);
      if (totalHeal > 0) {
        const recipients: ReadonlyArray<EntityId> =
          onHitHeal.targetScope === 'all_allies'
            ? selectAllHealingRecipients(runningState, attackerId, onHitHeal.rangeFt)
            : (() => {
                const best = selectBestHealingRecipient(
                  runningState,
                  attackerId,
                  onHitHeal.rangeFt,
                  onHitHeal.targetScope,
                  strikeOverlay?.preferredHealRecipientId
                );
                return best !== undefined ? [best] : [];
              })();
        for (const recId of recipients) {
          const healRes = applyDnD35eHealingToActor(runningState, recId, totalHeal);
          runningState = healRes.state;
          if (restore) {
            const recDnd = getDnD35EntityData(runningState, recId);
            const clearSet = new Set(restore.cureConditionIds);
            const nextConds = (recDnd.conditions ?? []).filter((c) => !clearSet.has(c));
            const condsChanged = nextConds.length !== (recDnd.conditions ?? []).length;
            let abilityScoresChanged = false;
            const nextAbilityScores = { ...recDnd.abilityScores };
            if (restore.cureAbilityDamage === true) {
              for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
                const entry = nextAbilityScores[ab];
                if (entry && entry.damage > 0) {
                  nextAbilityScores[ab] = { ...entry, damage: 0 };
                  abilityScoresChanged = true;
                }
              }
            }
            if (condsChanged || abilityScoresChanged) {
              runningState = setDnD35EntityData(runningState, recId, {
                ...recDnd,
                ...(condsChanged ? { conditions: nextConds } : {}),
                ...(abilityScoresChanged ? { abilityScores: nextAbilityScores } : {})
              });
            }
            const statuses = getComponent(runningState, recId, ComponentType.StatusEffects) as
              StatusEffectsComponent | undefined;
            const statusIdsToClear = (statuses?.activeEffects ?? [])
              .filter(
                (eff) =>
                  clearSet.has(eff.effectId) ||
                  (eff.linkedConditionId !== undefined && clearSet.has(eff.linkedConditionId))
              )
              .map((eff) => eff.effectId);
            for (const sId of statusIdsToClear) {
              runningState = removeStatusEffect(runningState, recId, sId);
            }
          }
          const recName = resolveEntityDisplayName(runningState, recId, 'ally');
          riderText += ` [${strikeOverlay!.maneuverName}: heals ${recName} ${totalHeal} HP]`;
        }
      }
    }
  }

  return { state: runningState, bonusDamage, riderText };
}

/**
 * Helper to append an empty or updated DamageComponent safely when queueing delayed effects.
 */
export function buildQueuedWeaponRiderFrame(
  hitChain: InteractionChain,
  effectId: string,
  weaponEntityId: EntityId | undefined
): InteractionChain {
  return appendInteractionFrame(hitChain, {
    kind: 'effect',
    effectId,
    effectKind: 'rider',
    ...(weaponEntityId !== undefined ? { sourcePath: `item:${weaponEntityId}` } : {})
  });
}

export { addComponent };
