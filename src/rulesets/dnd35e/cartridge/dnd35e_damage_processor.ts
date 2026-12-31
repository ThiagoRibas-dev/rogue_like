import { addComponent, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { CONSOLE_DAMAGE_TAG } from '../../../constants/protocol_keys.constants.ts';
import { absorbDamageIntoDelayedBuffer } from '../../../systems/delayed_damage.system.ts';
import { resolveInteractionOriginator } from '../../../systems/interaction_provenance.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import {
  collectSuspendedStatusSets,
  isStatusEffectSuspended
} from '../../../systems/status/status_condition_semantics.ts';
import { setFeaturePhaseState } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type InteractionChain,
  type StatusEffectsComponent,
  type StructuralComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { GameEventType } from '../../../types/events.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import {
  absorbDamageIntoTempHp,
  collectActorIncomingDamageMultipliers,
  evaluateVitalityStatus,
  mitigateIncomingDamage,
  PHYSICAL_DAMAGE_TYPES,
  resolveEffectiveDamageReductionWithSource
} from '../combat/damage_vitality.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { resolveEffectiveEnergyResistance } from '../combat/invariant_scaling.ts';
import { DND35E_DAMAGE_MODE_TAG, DND35E_IMMUNITY_KEY, DND35E_TRAIT_TAG } from '../constants/protocol_keys.constants.ts';
import { evaluateLethalDamageInterception } from '../combat/lethal_interception.ts';
import { collectActorRegenerationProfiles, shouldConvertDamageToNonlethal } from '../combat/regeneration_helper.ts';
import { triggerRitualPartnerDeathReactions } from '../magic/ritual_resolver.ts';
import { clearPsionicFocusOnZeroPpOrSleep } from '../magic/psionic_focus.ts';
import { applySrdObjectAttackDamage } from '../combat/object_durability_resolver.ts';
import {
  DND35E_MANEUVER_KEY,
  DND35E_RULE_KEY,
  DND35E_STATUS_TAG,
  DR_BYPASS_KEY,
  hasBypassTag
} from '../constants/protocol_keys.constants.ts';
import { dndFloor } from '../math/multipliers.ts';
import { onActorDamagedConcentrationCheck } from '../magic/concentration_lifecycle.ts';
import { applyDnD35eAbilityLossToActor } from '../combat/ability_loss_helper.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import {
  getDnD35EntityData,
  resolveDamageTypeFromTags,
  resolveDnD35eRulesetOptions,
  setDnD35EntityData
} from '../srd_registry.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35IncomingDamageRider } from '../types/system/effect_system.types.ts';
import { evaluateDnD35eEntityDAG } from './dnd35e_dag_adapter.ts';
import {
  resolveDnD35eNegativeHpProfile,
  shouldActorUseNegativeHpBuffer,
  syncDnD35eVitalityAfterHpChange
} from './dnd35e_downed_state.ts';
import { checkDnD35eUnsanitaryInjuryExposure } from '../afflictions/affliction_vectors.ts';

const TEMP_HP_ABSORB_TEXT_COLOR = '#38bdf8';

/**
 * Processes queued `DamageComponent` instances on entities for the `dnd35e` cartridge,
 * applying `mitigateIncomingDamage` (`DR`, Energy Resistance, Immunity/Vulnerability) and
 * `evaluateVitalityStatus` (`0 HP` Disabled, `-1..-9 HP` Dying, `-10 HP` Dead, or `0 HP`
 * immediate destruction for `CON: null` Undead/Constructs).
 *
 * @param state The current GameState.
 * @returns Updated GameState.
 */
const MAX_DAMAGE_FORWARD_PASSES = 2;

export function processDnD35eDamage(
  state: GameState,
  options?: { readonly forcedDefensiveSaveRoll?: number | undefined }
): GameState {
  let nextState = state;
  for (let pass = 0; pass < MAX_DAMAGE_FORWARD_PASSES; pass++) {
    let processedAnyInPass = false;
    for (const entityId of [...nextState.entities]) {
      const damageComp = getComponent(nextState, entityId, ComponentType.Damage) as DamageComponent | undefined;
      if (!damageComp || damageComp.instances.length === 0) continue;
      processedAnyInPass = true;

      nextState = removeComponent(nextState, entityId, ComponentType.Damage);
      const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!fighter) {
        const structural = getComponent(nextState, entityId, ComponentType.Structural) as
          StructuralComponent | undefined;
        if (structural) {
          for (const inst of damageComp.instances) {
            const dmgType = resolveDamageTypeFromTags(inst.tags);
            const isRanged = inst.tags.includes('ranged') || inst.tags.includes('throw');
            const weaponMaterialTag =
              hasBypassTag(inst.tags, DR_BYPASS_KEY.Adamantine) || hasBypassTag(inst.tags, DR_BYPASS_KEY.Hardness20)
                ? DR_BYPASS_KEY.Adamantine
                : undefined;
            const objRes = applySrdObjectAttackDamage(nextState, entityId, {
              rawDamage: Math.max(0, inst.amount),
              damageType: dmgType,
              isRangedWeapon: isRanged,
              bypassAllHardness: hasBypassTag(inst.tags, DR_BYPASS_KEY.All),
              ...(weaponMaterialTag !== undefined ? { weaponMaterialTag } : {})
            });
            nextState = objRes.state;
          }
        }
        continue;
      }

      const defenderDag = evaluateDnD35eEntityDAG(nextState, entityId);
      const defenderData = defenderDag?.dndData ?? getDnD35EntityData(nextState, entityId);
      const energyResistanceCap = resolveDnD35eRulesetOptions(nextState.campaign).energyResistanceCap;
      const initialStatusComp = getComponent(nextState, entityId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      let updatedActiveEffects = initialStatusComp ? [...initialStatusComp.activeEffects] : undefined;
      let absorptionModified = false;
      const halvesWeaponDamage =
        defenderDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.HalvesWeaponDamage && r.value === true) ??
        false;
      const sysContent = getDnD35SystemContent(nextState.campaign) ?? undefined;
      const defenderSelfTags = defenderDag?.selfTags ?? [];
      const activeIncomingMultipliers = collectActorIncomingDamageMultipliers(
        nextState,
        entityId,
        defenderData,
        defenderSelfTags,
        sysContent
      );
      const regenProfiles = collectActorRegenerationProfiles(nextState, entityId, defenderData, sysContent);
      const activeIncomingRiders: DnD35IncomingDamageRider[] = [];
      if (sysContent?.spells && initialStatusComp) {
        const suspendedStatusSets = collectSuspendedStatusSets(initialStatusComp.activeEffects);
        for (const eff of initialStatusComp.activeEffects) {
          if (eff.duration <= 0 && eff.isPermanent !== true) continue;
          const sDef = nextState.campaign.status[eff.baseStatusId ?? eff.effectId];
          if (isStatusEffectSuspended(eff, sDef, suspendedStatusSets)) continue;
          const spellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
          const spellDef = sysContent.spells[spellId];
          if (!spellDef) continue;
          if (spellDef.effectBundle?.incomingDamageRiders?.length) {
            activeIncomingRiders.push(...spellDef.effectBundle.incomingDamageRiders);
          }
          for (const unit of spellDef.effectUnits ?? []) {
            if (unit.type === 'stat_bundle' && unit.effectBundle.incomingDamageRiders?.length) {
              activeIncomingRiders.push(...unit.effectBundle.incomingDamageRiders);
            }
          }
        }
      }
      let bufferableDamage = 0;
      let nonlethalToAdd = 0;
      let unbufferableDrainDamage = 0;
      let lastAttackerId: EntityId | undefined;
      let lastInteraction: InteractionChain | undefined;

      for (const inst of damageComp.instances) {
        if (
          inst.tags.includes(DND35E_MANEUVER_KEY.DamageTagDelayedDrain) ||
          inst.tags.includes(CONSOLE_DAMAGE_TAG.DelayedBufferDrain)
        ) {
          unbufferableDrainDamage += Math.max(0, inst.amount);
          continue;
        }
        const dmgType = resolveDamageTypeFromTags(inst.tags);
        const isPhysicalAttack =
          PHYSICAL_DAMAGE_TYPES.includes(dmgType) &&
          (inst.tags.includes('melee') ||
            inst.tags.includes('ranged') ||
            inst.tags.includes('weapon') ||
            inst.tags.includes('natural'));
        const preHalvedDamage = Math.max(0, inst.amount);
        const isEnvDamage = inst.tags.includes('environmental');
        const hasEnvAdapted = defenderDag?.selfTags.includes(DND35E_TRAIT_TAG.EnvironmentalAdapted) ?? false;
        const effectiveRawDamage =
          (halvesWeaponDamage && isPhysicalAttack) || (hasEnvAdapted && isEnvDamage)
            ? dndFloor(preHalvedDamage / 2)
            : preHalvedDamage;
        const liveDefenderData = getDnD35EntityData(nextState, entityId);
        const liveTempDrs = liveDefenderData.temporaryDamageReductions ?? [];
        const liveTempBySource = new Map(
          liveTempDrs.filter((e) => e.sourcePath !== undefined).map((e) => [e.sourcePath!, e] as const)
        );
        const seenDrSources = new Set<string>();
        const mergedTempDrs = (defenderData.temporaryDamageReductions ?? []).flatMap((entry) => {
          if (entry.sourcePath === undefined) return [entry];
          seenDrSources.add(entry.sourcePath);
          const live = liveTempBySource.get(entry.sourcePath);
          if (entry.remainingAbsorb !== undefined) {
            return live && (live.remainingAbsorb ?? 0) > 0 ? [live] : [];
          }
          return [live ?? entry];
        });
        for (const live of liveTempDrs) {
          if (live.sourcePath !== undefined && !seenDrSources.has(live.sourcePath)) {
            mergedTempDrs.push(live);
          }
        }
        const effectiveDrEntry = resolveEffectiveDamageReductionWithSource({
          damageReduction: defenderData.damageReduction ?? liveDefenderData.damageReduction,
          temporaryDamageReductions: mergedTempDrs
        });
        const effectiveDefenderDr = effectiveDrEntry?.rule;
        const itemCapForElem = defenderDag?.equippedItemEnergyAbsorption?.[dmgType] ?? 0;
        const itemAbsEffectId = `item_energy_absorption:${dmgType}`;
        if (itemCapForElem > 0 && !(updatedActiveEffects ?? []).some((e) => e.effectId === itemAbsEffectId)) {
          updatedActiveEffects = [
            ...(updatedActiveEffects ?? []),
            {
              effectId: itemAbsEffectId,
              duration: 1,
              isPermanent: true,
              sourceEntityId: entityId,
              displayName: `Item ${dmgType} absorption`,
              polarity: 'buff',
              energyAbsorptionRemaining: { [dmgType]: itemCapForElem }
            }
          ];
          absorptionModified = true;
        }
        const absorptionAvailable = (updatedActiveEffects ?? []).reduce((sum, eff) => {
          if (eff.duration <= 0 && eff.isPermanent !== true) return sum;
          return sum + (eff.energyAbsorptionRemaining?.[dmgType] ?? 0);
        }, 0);
        const tagImmunities = (defenderDag?.selfTags ?? [])
          .filter((t) => t.startsWith('immune:'))
          .map((t) => t.slice('immune:'.length));
        const effectiveImmunities =
          tagImmunities.length > 0
            ? Array.from(new Set([...defenderData.immunities, ...tagImmunities]))
            : defenderData.immunities;
        const mitigated = mitigateIncomingDamage({
          rawDamage: effectiveRawDamage,
          damageType: dmgType,
          attackBypassTags: inst.tags,
          ...(effectiveDefenderDr !== undefined ? { damageReduction: effectiveDefenderDr } : {}),
          energyResistance: resolveEffectiveEnergyResistance(
            defenderData,
            defenderDag?.statModifiers,
            defenderDag?.selfTags
          ),
          ...(energyResistanceCap !== undefined ? { energyResistanceCap } : {}),
          ...(absorptionAvailable > 0 ? { energyAbsorptionAvailable: absorptionAvailable } : {}),
          immunities: effectiveImmunities,
          vulnerabilities: defenderData.vulnerabilities,
          ...(activeIncomingMultipliers.length > 0 ? { incomingDamageMultipliers: activeIncomingMultipliers } : {})
        });
        if (mitigated.drAbsorbed > 0 && effectiveDrEntry?.sourcePath !== undefined) {
          const currentTempDrs = liveDefenderData.temporaryDamageReductions ?? [];
          const matchIdx = currentTempDrs.findIndex(
            (entry) => entry.sourcePath === effectiveDrEntry.sourcePath && entry.remainingAbsorb !== undefined
          );
          if (matchIdx >= 0) {
            const matchedEntry = currentTempDrs[matchIdx]!;
            const nextRemaining = (matchedEntry.remainingAbsorb ?? 0) - mitigated.drAbsorbed;
            const nextTempDrs =
              nextRemaining <= 0
                ? currentTempDrs.filter((_, idx) => idx !== matchIdx)
                : currentTempDrs.map((entry, idx) =>
                    idx === matchIdx ? { ...entry, remainingAbsorb: nextRemaining } : entry
                  );
            nextState = setDnD35EntityData(nextState, entityId, {
              ...liveDefenderData,
              temporaryDamageReductions: nextTempDrs
            });
            if (nextRemaining <= 0 && updatedActiveEffects) {
              const depletedSourcePath = matchedEntry.sourcePath;
              const filteredEffects = updatedActiveEffects.filter((eff) => {
                if (eff.sourcePath === depletedSourcePath) return false;
                const baseEffectId = eff.effectId.startsWith('spell:')
                  ? eff.effectId.slice('spell:'.length)
                  : eff.effectId;
                return !depletedSourcePath.startsWith(`spell:${baseEffectId}:`);
              });
              if (filteredEffects.length !== updatedActiveEffects.length) {
                updatedActiveEffects = filteredEffects;
                absorptionModified = true;
              }
            }
          }
        }
        if (mitigated.absorptionAbsorbed > 0 && updatedActiveEffects) {
          let remainingToConsume = mitigated.absorptionAbsorbed;
          updatedActiveEffects = updatedActiveEffects.map((eff) => {
            if (remainingToConsume <= 0) return eff;
            if (eff.duration <= 0 && eff.isPermanent !== true) return eff;
            const avail = eff.energyAbsorptionRemaining?.[dmgType] ?? 0;
            if (avail <= 0) return eff;
            const consumed = Math.min(avail, remainingToConsume);
            remainingToConsume -= consumed;
            absorptionModified = true;
            return {
              ...eff,
              energyAbsorptionRemaining: {
                ...eff.energyAbsorptionRemaining,
                [dmgType]: avail - consumed
              }
            };
          });
        }
        const defenderDoc = getComponent(nextState, entityId, ComponentType.TacticalDoctrine) as
          TacticalDoctrineComponent | undefined;
        if (defenderDoc?.featurePhases) {
          const currentTurn = nextState.globalTurn ?? 0;
          let updatedDoc: TacticalDoctrineComponent = defenderDoc;
          let wardCharged = false;
          for (const [featureId, phaseEntry] of Object.entries(defenderDoc.featurePhases)) {
            if (phaseEntry.phase !== 'ward_active') continue;
            if (phaseEntry.expiresTurn !== undefined && currentTurn > phaseEntry.expiresTurn) continue;
            const triggerKind = phaseEntry.reactiveTriggerKind;
            const triggeredByResist =
              triggerKind === 'on_energy_resist' &&
              mitigated.resistanceAbsorbed > 0 &&
              (!phaseEntry.reactiveTriggerDamageType || phaseEntry.reactiveTriggerDamageType === dmgType);
            const triggeredByHit = triggerKind === 'on_hit_taken' && mitigated.finalDamage > 0;
            if (!triggeredByResist && !triggeredByHit) continue;
            updatedDoc = setFeaturePhaseState(updatedDoc, featureId, {
              ...phaseEntry,
              phase: 'charged',
              armedTurn: currentTurn,
              expiresTurn: currentTurn + 2
            });
            wardCharged = true;
            if (triggeredByHit && phaseEntry.reactiveWardStatusId && updatedActiveEffects) {
              const filtered = updatedActiveEffects.filter((eff) => eff.effectId !== phaseEntry.reactiveWardStatusId);
              if (filtered.length !== updatedActiveEffects.length) {
                updatedActiveEffects = filtered;
                absorptionModified = true;
              }
            }
          }
          if (wardCharged) {
            nextState = addComponent(nextState, entityId, updatedDoc);
          }
        }
        const isExplicitNonlethal =
          inst.tags.includes(DND35E_IMMUNITY_KEY.Nonlethal) || inst.tags.includes(DND35E_DAMAGE_MODE_TAG.Nonlethal);
        if (isExplicitNonlethal || shouldConvertDamageToNonlethal(regenProfiles, inst.tags, dmgType)) {
          nonlethalToAdd += mitigated.finalDamage;
        } else {
          bufferableDamage += mitigated.finalDamage;
        }
        if (inst.interaction !== undefined) lastInteraction = inst.interaction;
        const instOriginator =
          inst.interaction !== undefined ? resolveInteractionOriginator(inst.interaction) : inst.sourceEntityId;
        if (instOriginator !== undefined) lastAttackerId = instOriginator;
        if (
          mitigated.finalDamage > 0 &&
          activeIncomingRiders.length > 0 &&
          !inst.tags.includes(DND35E_STATUS_TAG.IncomingDamageRiderTag)
        ) {
          const isPhysicalType = PHYSICAL_DAMAGE_TYPES.includes(dmgType);
          for (const rider of activeIncomingRiders) {
            if (rider.requirePhysical && !isPhysicalType) continue;
            if (rider.requiredDamageTypes.length > 0 && !rider.requiredDamageTypes.includes(dmgType)) continue;
            if (
              rider.condition &&
              !matchesEntityTagCondition(rider.condition, undefined, inst.tags, defenderSelfTags)
            ) {
              continue;
            }
            if (rider.abilityDamage) {
              const rolled = Math.max(0, evaluateDiceExpression(rider.abilityDamage.dice).total);
              if (rolled > 0) {
                const lossRes = applyDnD35eAbilityLossToActor(
                  nextState,
                  entityId,
                  [
                    {
                      ability: rider.abilityDamage.ability,
                      kind: rider.abilityDamage.harmKind,
                      amount: rolled
                    }
                  ],
                  {
                    ...(lastAttackerId !== undefined ? { killerId: lastAttackerId } : {}),
                    ...(sysContent?.conditionEffects ? { conditionEffects: sysContent.conditionEffects } : {})
                  }
                );
                nextState = lossRes.state;
                const appliedTotal = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
                if (appliedTotal > 0) {
                  nextState = addMessage(
                    nextState,
                    `[Incoming Rider: ${appliedTotal} ${rider.abilityDamage.ability.toUpperCase()} ${rider.abilityDamage.harmKind}]`,
                    MessageLogCategory.System
                  );
                }
              }
            }
            if (rider.bonusDamageDice) {
              const rawBonusDmg = Math.max(0, evaluateDiceExpression(rider.bonusDamageDice).total);
              if (rawBonusDmg > 0) {
                const riderFinalDmg =
                  rider.bonusDamageType === 'untyped'
                    ? rawBonusDmg
                    : mitigateIncomingDamage({
                        rawDamage: rawBonusDmg,
                        damageType: rider.bonusDamageType,
                        attackBypassTags: [DND35E_STATUS_TAG.IncomingDamageRiderTag],
                        ...(effectiveDefenderDr !== undefined ? { damageReduction: effectiveDefenderDr } : {}),
                        energyResistance: resolveEffectiveEnergyResistance(
                          defenderData,
                          defenderDag?.statModifiers,
                          defenderDag?.selfTags
                        ),
                        ...(energyResistanceCap !== undefined ? { energyResistanceCap } : {}),
                        immunities: effectiveImmunities,
                        vulnerabilities: defenderData.vulnerabilities,
                        ...(activeIncomingMultipliers.length > 0
                          ? { incomingDamageMultipliers: activeIncomingMultipliers }
                          : {})
                      }).finalDamage;
                if (riderFinalDmg > 0) {
                  bufferableDamage += riderFinalDmg;
                  nextState = addMessage(
                    nextState,
                    `[Incoming Rider: +${riderFinalDmg} ${rider.bonusDamageType} damage]`,
                    MessageLogCategory.System
                  );
                }
              }
            }
          }
        }
      }

      if (absorptionModified && updatedActiveEffects) {
        nextState = addComponent(nextState, entityId, {
          type: ComponentType.StatusEffects,
          activeEffects: updatedActiveEffects
        });
      }

      const hasOnlySplitDamage = damageComp.instances.every((inst) =>
        inst.tags.includes(DND35E_STATUS_TAG.ShieldOtherSplitDamageTag)
      );
      let forwardedSplitDamage = 0;
      if (
        bufferableDamage > 0 &&
        !hasOnlySplitDamage &&
        !isEntityInAntimagicZone(nextState, entityId) &&
        updatedActiveEffects &&
        sysContent?.spells
      ) {
        const suspendedForSplit = collectSuspendedStatusSets(updatedActiveEffects);
        let splitCasterId: EntityId | undefined;
        let splitEffectLabel = 'Damage-sharing ward';
        for (const eff of updatedActiveEffects) {
          if (eff.duration <= 0 && eff.isPermanent !== true) continue;
          if (!eff.sourceEntityId || eff.sourceEntityId === entityId) continue;
          const sDef = nextState.campaign.status[eff.baseStatusId ?? eff.effectId];
          if (isStatusEffectSuspended(eff, sDef, suspendedForSplit)) continue;
          const spId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
          const spDef = sysContent.spells[spId];
          const hasSplitOverride =
            (spDef?.effectBundle?.ruleOverrides ?? []).some(
              (r) => r.ruleKey === DND35E_RULE_KEY.SplitDamageWithCaster && r.value === true
            ) ||
            (spDef?.effectUnits ?? []).some(
              (u) =>
                u.type === 'stat_bundle' &&
                (u.effectBundle.ruleOverrides ?? []).some(
                  (r) => r.ruleKey === DND35E_RULE_KEY.SplitDamageWithCaster && r.value === true
                )
            );
          if (!hasSplitOverride) continue;
          const casterFighter = getComponent(nextState, eff.sourceEntityId, ComponentType.Fighter) as
            FighterComponent | undefined;
          const casterDead = getComponent(nextState, eff.sourceEntityId, ComponentType.Death) !== undefined;
          if (casterFighter && !casterDead && !isEntityInAntimagicZone(nextState, eff.sourceEntityId)) {
            splitCasterId = eff.sourceEntityId;
            splitEffectLabel = eff.displayName ?? spDef?.name ?? 'Damage-sharing ward';
            break;
          }
        }
        if (splitCasterId !== undefined) {
          const splittableAmount = damageComp.instances
            .filter((inst) => !inst.tags.includes(DND35E_STATUS_TAG.ShieldOtherSplitDamageTag))
            .reduce((sum, inst) => sum + Math.max(0, inst.amount), 0);
          const capBasis = Math.min(bufferableDamage, splittableAmount > 0 ? splittableAmount : bufferableDamage);
          forwardedSplitDamage = dndFloor(capBasis / 2);
          if (forwardedSplitDamage > 0) {
            bufferableDamage -= forwardedSplitDamage;
            const casterDmg = getComponent(nextState, splitCasterId, ComponentType.Damage) as
              DamageComponent | undefined;
            nextState = addComponent(nextState, splitCasterId, {
              type: ComponentType.Damage,
              instances: [
                ...(casterDmg?.instances ?? []),
                {
                  amount: forwardedSplitDamage,
                  sourceEntityId: entityId,
                  tags: ['untyped', DND35E_STATUS_TAG.ShieldOtherSplitDamageTag]
                }
              ]
            });
            nextState = addMessage(
              nextState,
              `${splitEffectLabel} transfers ${forwardedSplitDamage} damage to the bonded caster.`,
              MessageLogCategory.System
            );
          }
        }
      }

      const bufRes = absorbDamageIntoDelayedBuffer(nextState, entityId, bufferableDamage);
      const totalDamage = bufRes.overflowDamage + unbufferableDrainDamage;
      nextState = bufRes.state;
      const latestDnd = getDnD35EntityData(nextState, entityId);
      const updatedNonlethalDamage = latestDnd.nonlethalDamage + nonlethalToAdd;
      const tempRes = absorbDamageIntoTempHp(latestDnd.tempHp ?? 0, totalDamage);
      if (tempRes.absorbed > 0 || nonlethalToAdd > 0) {
        nextState = setDnD35EntityData(nextState, entityId, {
          ...latestDnd,
          ...(tempRes.absorbed > 0 ? { tempHp: tempRes.remainingTempHp } : {}),
          ...(nonlethalToAdd > 0 ? { nonlethalDamage: updatedNonlethalDamage } : {})
        });
      }
      if (tempRes.absorbed > 0) {
        nextState = addFloatingText(nextState, entityId, `-${tempRes.absorbed} TEMP HP`, TEMP_HP_ABSORB_TEXT_COLOR);
      }
      if (nonlethalToAdd > 0) {
        nextState = addFloatingText(nextState, entityId, `${nonlethalToAdd} NONLETHAL`, '#94a3b8');
        nextState = addMessage(
          nextState,
          `[Regeneration: converted ${nonlethalToAdd} damage to nonlethal]`,
          MessageLogCategory.System
        );
      }
      const hpDamage = tempRes.overflowDamage;
      const latestFighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent;
      const previousHp = latestFighter.hp;
      const newHp = previousHp - hpDamage;
      nextState = addComponent(nextState, entityId, { ...latestFighter, hp: newHp });
      if (bufRes.absorbed > 0)
        nextState = addFloatingText(nextState, entityId, `${bufRes.absorbed} DELAYED`, '#fbbf24');
      nextState = {
        ...nextState,
        events: [
          ...nextState.events,
          {
            type: GameEventType.EntityDamaged,
            entityId,
            amount: totalDamage,
            ...(lastAttackerId !== undefined ? { sourceEntityId: lastAttackerId } : {}),
            ...(lastInteraction !== undefined ? { interaction: lastInteraction } : {})
          }
        ]
      };

      if (hpDamage > 0) nextState = addFloatingText(nextState, entityId, `-${hpDamage}`, '#ff4757');

      if (totalDamage > 0 || newHp <= 0) {
        const isContinuousOnly =
          damageComp.instances.length > 0 &&
          damageComp.instances.every(
            (inst) =>
              inst.tags.includes('ongoing') || inst.tags.includes('continuous') || inst.tags.includes('ongoing_burn')
          );
        nextState = onActorDamagedConcentrationCheck(nextState, entityId, totalDamage, {
          ...(isContinuousOnly ? { isContinuousDamage: true } : {}),
          ...(newHp <= 0 ? { actorIsLethalOrIncapacitated: true } : {})
        }).state;
      }

      const postDag = evaluateDnD35eEntityDAG(nextState, entityId) ?? defenderDag;
      const negHpProfile = resolveDnD35eNegativeHpProfile(nextState, entityId);
      const suppressDeathThreshold = negHpProfile.suppressDeathThreshold;
      const hasDiehard = negHpProfile.actWhileNegativeHp;
      const autoStabilize = negHpProfile.autoStabilizeNegativeHp;
      const usesNegativeBuffer = shouldActorUseNegativeHpBuffer(negHpProfile);

      const effectiveIsStable =
        newHp >= 0 ? true : hpDamage > 0 ? autoStabilize : defenderData.isStable || autoStabilize;
      const vitality = evaluateVitalityStatus(
        newHp,
        updatedNonlethalDamage,
        effectiveIsStable,
        negHpProfile.conIsNull,
        negHpProfile.deathHpThreshold,
        {
          suppressDeathThreshold,
          hasDiehard,
          consciousWhileStableNegativeHp: hpDamage > 0 ? false : negHpProfile.consciousWhileStableNegativeHp
        }
      );

      const isLethalOutcome =
        vitality.status === 'dead' || (!usesNegativeBuffer && newHp <= 0 && !suppressDeathThreshold);
      const mayAttemptDefensiveRoll =
        newHp <= 0 &&
        totalDamage > 0 &&
        (postDag?.ruleOverrides?.some(
          (r) => r.ruleKey === DND35E_RULE_KEY.DefensiveRollInterception && r.value === true
        ) ??
          false);
      let interceptionStabilized = false;
      if (isLethalOutcome || mayAttemptDefensiveRoll) {
        const interception = evaluateLethalDamageInterception({
          state: nextState,
          entityId,
          newHp,
          previousHp,
          incomingDamage: totalDamage,
          realHpDamageApplied: hpDamage,
          tempHpAbsorbed: tempRes.absorbed,
          ...(lastAttackerId !== undefined ? { killerId: lastAttackerId } : {}),
          ...(lastInteraction !== undefined ? { interaction: lastInteraction } : {}),
          ...(postDag !== undefined ? { defenderDag: postDag } : {}),
          ...(options?.forcedDefensiveSaveRoll !== undefined
            ? { forcedDefensiveSaveRoll: options.forcedDefensiveSaveRoll }
            : {})
        });
        nextState = interception.state;
        interceptionStabilized = interception.autoStabilized === true;
        if (isLethalOutcome && !interception.deathPrevented) {
          nextState = addComponent(nextState, entityId, {
            type: ComponentType.Death,
            ...(lastAttackerId !== undefined ? { killerId: lastAttackerId } : {}),
            ...(lastInteraction !== undefined ? { interaction: lastInteraction } : {})
          });
          nextState = triggerRitualPartnerDeathReactions(nextState, entityId);
        }
      }

      nextState = syncDnD35eVitalityAfterHpChange(nextState, entityId, {
        tookLethalDamage: hpDamage > 0 && !interceptionStabilized,
        ...(lastAttackerId !== undefined ? { killerId: lastAttackerId } : {})
      });
      if (hpDamage > 0 && getComponent(nextState, entityId, ComponentType.Death) === undefined) {
        nextState = checkDnD35eUnsanitaryInjuryExposure(nextState, entityId, hpDamage);
      }
      if (newHp < 0 || vitality.status === 'stable' || vitality.status === 'dead') {
        nextState = clearPsionicFocusOnZeroPpOrSleep(nextState, entityId, 'unconscious');
      }
    }
    if (!processedAnyInPass) break;
  }
  return nextState;
}
