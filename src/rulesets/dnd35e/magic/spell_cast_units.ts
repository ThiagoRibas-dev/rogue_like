/**
 * @file Specialized D&D 3.5e spell effect unit handlers (`spatial_field`, `dispel`, `summon`,
 * `spell_strike`, `save_or_die`, `energy_drain`) called by `spell_cast_effects.ts`.
 */

import { addComponent, createEntity, getComponent, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { adjustResourcePoolCharge, transferResourcePoolCharge } from '../../../core/ecs/ecs_lifecycle.ts';
import { spawnEntity } from '../../../core/ecs/ecs_spawner.ts';
import { getTileDefAt, getTileIdAt, isInMapBounds } from '../../../map/map_accessor.ts';
import { scheduleTimedTerrainRevert, sculptTerrainVoxel } from '../../../systems/construction.system.ts';
import { applyFluidToVoxel, processDirtyFluidChunks } from '../../../systems/physics/fluid_physics.ts';
import {
  getActorInvariantTracks,
  atoneInvariantTrack,
  upsertInvariantTrack
} from '../../../systems/invariant_track.system.ts';
import { executeInformationQuery } from '../../../systems/information_query.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { applyStatusEffect, removeStatusEffect } from '../../../systems/status-effect.system.ts';
import { getEffectiveWorldClockConfig, getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type ActorComponent,
  type EquipmentComponent,
  type FactionComponent,
  type FieldComponent,
  type FieldCoverGeometry,
  type FieldCoverTier,
  type FieldHazardDamage,
  type FieldIllusionMask,
  type FighterComponent,
  type InvariantConditionRule,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  VALID_INVARIANT_CONDITION_RULES
} from '../../../types/components.types.ts';
import type { EntityId, GameState, SubTargetRef } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import { assertNever } from '../../../utils/assert.ts';
import { isHostile } from '../../../utils/faction.ts';
import { grantExtraActionToBudget } from '../action_economy.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { resolveDnD35eMeleeAttack } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { applyDnD35eAbilityLossToActor } from '../combat/ability_loss_helper.ts';
import { applyConditionWithEscalation } from '../combat/condition_registry.ts';
import { resolveTargetCritImmunity } from '../combat/crit_immunity.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { spawnSummonedRaceActor } from '../companions.ts';
import { enforceSummonControlBudget, type SummonControlLinkMeta } from '../companions/companion_spawning.ts';
import { applyCaptureAndPersistenceRewards } from './counterspell_interrupt.ts';
import { executeDnD35ePlanarTransit } from './planar_transit_resolver.ts';
import { resolveEffectiveResistanceAgainstEffect } from './resistance_resolver.ts';
import { resolveDnD35eCorpseCommuneUnit, resolveDnD35eResurrectionUnit } from './resurrection_resolver.ts';
import { applyTaintDelta } from './taint.ts';
import { detectActorTaintAura } from './taint_summary.ts';
import { dispelMagicAfflictionsOnTarget, executeDetectDiseaseScan } from '../afflictions/affliction_reactive_magic.ts';
import { purifyConsumableItems } from '../afflictions/affliction_vectors.ts';
import { DND35E_IMMUNITY_KEY, DND35E_RULE_KEY, DND35E_STATUS_TAG } from '../constants/protocol_keys.constants.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { collectActiveClassAndDomainRuleOverrides, collectActiveFeatRuleOverrides } from '../level_ledger.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { syncActorResourcePoolsComponent } from '../progression/ledger_resource_pools.ts';
import { isTargetWithinMeleeReach, syncDnD35eActorSpatialFootprint } from '../spatial/footprint_resolver.ts';
import { evaluateActorLightExposure } from '../spatial/light_exposure.ts';
import { resolveActorCombatConcealment } from '../spatial/sense_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35ConditionId, DnD35TemporaryGrantedSlaEntry } from '../types/dnd35e.types.ts';
import type { DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { StatModifier } from '../types/stats.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import { evaluateMetamagicDamage, resolveDispelCheck, type MetamagicSpellModifiers } from './metamagic_dispel.ts';
import { evaluateSpellScalingRule, projectSpellEffectTags } from './spell_effects.ts';
import {
  DEFAULT_DISPEL_FALLBACK_CL,
  EXTEND_METAMAGIC_DURATION_MULTIPLIER,
  parseSpellDurationTurns,
  POLARITY_COLORS
} from './spell_duration.ts';
import { materializeSummonedCreatureModifiers } from './spell_modifiers.ts';
import { resolveIterativeSpellStrike } from './spell_strike_resolver.ts';

function mapFieldCoverTier(raw: 'none' | 'partial' | 'standard' | 'improved' | 'total'): FieldCoverTier {
  return raw === 'partial' ? 'soft' : raw;
}

const DEFAULT_FIELD_DURATION_ROUNDS = 10;
const BASE_SPELL_SAVE_DC = 10;
const MAX_DOUBLE_ROLL_RETRIES = 16;
const DEFAULT_DECOY_FALLBACK_TURNS_PER_CL = 10;

export type QueueDamageFn = (
  state: GameState,
  targetId: EntityId,
  sourceEntityId: EntityId,
  amount: number,
  damageType: string
) => GameState;

export type BuildDiceFn = (baseDice: string, scaledDiceCount: number, scaledFlat: number) => string;

/** Applies specialized D&D 3.5e spell effect units (`spatial_field`, `dispel`, `summon`, `spell_strike`, `save_or_die`, `energy_drain`, `decoy_pool`, `grant_temporary_sla`, `random_effect_table`, etc.). */
export function applySpecialSpellUnit(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly spell: DnD35SpellDefinition;
  readonly unit: DnD35SpellEffectUnit;
  readonly saved: boolean;
  readonly casterLevel: number;
  readonly castId: string;
  readonly metamagic: MetamagicSpellModifiers;
  readonly casterAbilityMod: number;
  readonly totalBab: number;
  readonly sysContent: DnD35SystemContent | undefined;
  readonly dcBonus?: number | undefined;
  readonly effectiveSaveDc?: number | undefined;
  readonly sourcePathOverride?: string | undefined;
  readonly subTarget?: SubTargetRef | undefined;
  readonly queueDamage: QueueDamageFn;
  readonly buildDice: BuildDiceFn;
}): GameState {
  const {
    casterId,
    targetId,
    targetPos,
    spell,
    unit,
    saved,
    casterLevel,
    castId,
    metamagic,
    sysContent,
    queueDamage,
    buildDice
  } = params;
  const effectiveSaveDc =
    params.effectiveSaveDc ?? BASE_SPELL_SAVE_DC + spell.level + params.casterAbilityMod + (params.dcBonus ?? 0);
  let runningState = params.state;

  switch (unit.type) {
    case 'spatial_field': {
      const anchorPos = unit.anchorToCaster
        ? (getComponent(runningState, casterId, ComponentType.Position) as PositionComponent | undefined)
        : targetPos;
      if (!anchorPos) return runningState;
      const [sWithEnt, fieldEntityId] = createEntity(runningState);
      let lightRadiusMultiplier = 1;
      const casterDag = evaluateDnD35eEntityDAG(runningState, casterId);
      if (casterDag && sysContent) {
        const spellEffectTags = projectSpellEffectTags(spell, metamagic);
        const casterOverrides = [
          ...collectActiveFeatRuleOverrides(
            casterDag.dndData.feats ?? [],
            sysContent.feats,
            casterDag.dndData.suppressedBundleIds ?? [],
            casterDag.selfTags
          ),
          ...collectActiveClassAndDomainRuleOverrides(
            casterDag.dndData.tracks,
            casterDag.dndData.selectedAcfs ?? [],
            casterDag.dndData.domains ?? [],
            sysContent.classes,
            sysContent.domains,
            casterDag.dndData.suppressedBundleIds ?? [],
            casterDag.selfTags,
            casterDag.dndData.tradedDomainPowers ?? []
          )
        ];
        for (const ro of casterOverrides) {
          if (ro.ruleKey !== DND35E_RULE_KEY.LightIlluminationMultiplier || typeof ro.value !== 'number') continue;
          if (
            ro.condition &&
            !matchesEntityTagCondition(ro.condition, undefined, spellEffectTags, casterDag.selfTags)
          ) {
            continue;
          }
          if (ro.value > lightRadiusMultiplier) {
            lightRadiusMultiplier = ro.value;
          }
        }
      }
      const anchorEntityId = unit.anchorToCaster
        ? casterId
        : spell.aoeShape === 'emanation' &&
            (spell.range === 'personal' || spell.range === 'touch' || targetId !== casterId)
          ? targetId
          : undefined;
      const coverGeometry: FieldCoverGeometry | undefined = unit.coverGeometry
        ? {
            coverTier: mapFieldCoverTier(unit.coverGeometry.coverTier),
            ...(unit.coverGeometry.blocksLoE ? { blocksLoE: true } : {})
          }
        : undefined;
      const fieldHazardDamage: FieldHazardDamage | undefined = unit.hazardDamage
        ? {
            dice: unit.hazardDamage.dice,
            ...(unit.hazardDamage.flatBonusScaling !== undefined
              ? { flatBonus: evaluateSpellScalingRule(unit.hazardDamage.flatBonusScaling, casterLevel) }
              : {}),
            damageType: unit.hazardDamage.damageType,
            ...(unit.hazardDamage.saveType !== undefined ? { saveType: unit.hazardDamage.saveType } : {}),
            ...(unit.hazardDamage.saveEffect !== undefined ? { saveEffect: unit.hazardDamage.saveEffect } : {}),
            triggerOn: [...unit.hazardDamage.triggerOn]
          }
        : undefined;
      const fieldIllusionMask: FieldIllusionMask | undefined = unit.illusionMaskProfile
        ? {
            maskKind: unit.illusionMaskProfile.maskKind,
            ...(unit.illusionMaskProfile.maskedAuraSchool !== undefined
              ? { maskedAuraSchool: unit.illusionMaskProfile.maskedAuraSchool }
              : {}),
            willDisbeliefDc: effectiveSaveDc,
            ...(unit.illusionMaskProfile.falseSceneSummary !== undefined
              ? { falseSceneSummary: unit.illusionMaskProfile.falseSceneSummary }
              : {})
          }
        : undefined;
      const fieldComp: FieldComponent = {
        type: ComponentType.Field,
        fieldType: unit.fieldType,
        intensity: Math.max(1, casterLevel),
        duration: DEFAULT_FIELD_DURATION_ROUNDS * (metamagic.extend ? 2 : 1),
        ...(anchorEntityId !== undefined ? { anchorEntityId } : {}),
        radiusFt: unit.radiusFt * (metamagic.widen ? 2 : 1) * lightRadiusMultiplier,
        sourceEntityId: casterId,
        blocksLoS: unit.blocksLoS || (unit.coverGeometry?.blocksLoS ?? false),
        blocksLoE: unit.blocksLoE || (unit.coverGeometry?.blocksLoE ?? false),
        suppressedTags: unit.suppressedTags,
        ...(unit.movementCostMultiplier !== undefined ? { movementCostMultiplier: unit.movementCostMultiplier } : {}),
        ...(unit.slipperyBalanceDc !== undefined ? { slipperyBalanceDc: unit.slipperyBalanceDc } : {}),
        ...(unit.triggerSlipOnTurnStart ? { triggerSlipOnTurnStart: true } : {}),
        spellId: spell.id,
        castId,
        casterLevel,
        ...(unit.illuminationOverride !== undefined ? { illuminationOverride: unit.illuminationOverride } : {}),
        ...(coverGeometry !== undefined ? { coverGeometry } : {}),
        ...(unit.obscurementProfile !== undefined ? { obscurementProfile: unit.obscurementProfile } : {}),
        ...(unit.interactionWards.length > 0 ? { interactionWards: unit.interactionWards } : {}),
        ...(fieldHazardDamage !== undefined ? { hazardDamage: fieldHazardDamage } : {}),
        ...(fieldIllusionMask !== undefined ? { illusionMask: fieldIllusionMask } : {}),
        ...(unit.inboundResourceSurcharge !== undefined
          ? { inboundResourceSurcharge: unit.inboundResourceSurcharge }
          : {})
      };
      let nextState = addComponent(sWithEnt, fieldEntityId, {
        type: ComponentType.Position,
        x: anchorPos.x,
        y: anchorPos.y
      });
      nextState = addComponent(nextState, fieldEntityId, fieldComp);
      if (unit.illuminationOverride !== undefined) {
        for (const actorId of nextState.entities) {
          if (getComponent(nextState, actorId, ComponentType.Fighter)) {
            nextState = evaluateActorLightExposure(nextState, actorId, 'move_or_field');
          }
        }
      }
      return nextState;
    }

    case 'dispel': {
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const existing = targetDnd.statModifiers ?? [];
      const statusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const activeStatuses = statusComp?.activeEffects ?? [];

      const clByRoot = new Map<string, number>();
      for (const eff of activeStatuses) {
        if (!eff.sourcePath || !eff.sourcePath.startsWith(unit.revokesPathPrefix)) continue;
        const rootPath = eff.sourcePath.split('/').slice(0, 2).join('/');
        if (eff.casterLevel !== undefined && !clByRoot.has(rootPath)) {
          clByRoot.set(rootPath, eff.casterLevel);
        } else if (!clByRoot.has(rootPath)) {
          clByRoot.set(rootPath, DEFAULT_DISPEL_FALLBACK_CL);
        }
      }
      for (const tempSla of targetDnd.temporaryGrantedSlas ?? []) {
        if (!tempSla.sourcePath.startsWith(unit.revokesPathPrefix)) continue;
        const rootPath = tempSla.sourcePath.split('/').slice(0, 2).join('/');
        if (!clByRoot.has(rootPath)) {
          clByRoot.set(rootPath, Math.max(1, tempSla.casterLevel));
        }
      }

      const spellRoots = Array.from(
        new Set([
          ...existing
            .map((m) => m.sourcePath)
            .filter((p): p is string => p !== undefined && p.startsWith(unit.revokesPathPrefix))
            .map((p) => p.split('/').slice(0, 2).join('/')),
          ...clByRoot.keys()
        ])
      );

      const isRootUndispellable = (rootPath: string): boolean => {
        for (const eff of activeStatuses) {
          if (!eff.sourcePath || eff.sourcePath.split('/').slice(0, 2).join('/') !== rootPath) continue;
          const tags = eff.grantedTags ?? [];
          if (tags.includes(DND35E_STATUS_TAG.Undispellable) || tags.includes(DND35E_STATUS_TAG.CurseUndispellable)) {
            return true;
          }
          const spellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
          const backingSpell = sysContent?.spells?.[spellId];
          if (backingSpell) {
            const bundleTags = backingSpell.effectBundle?.grantedTags ?? [];
            if (
              bundleTags.includes(DND35E_STATUS_TAG.Undispellable) ||
              bundleTags.includes(DND35E_STATUS_TAG.CurseUndispellable)
            ) {
              return true;
            }
            for (const su of backingSpell.effectUnits ?? []) {
              if (su.type === 'stat_bundle') {
                const uTags = su.effectBundle?.grantedTags ?? [];
                if (
                  uTags.includes(DND35E_STATUS_TAG.Undispellable) ||
                  uTags.includes(DND35E_STATUS_TAG.CurseUndispellable)
                ) {
                  return true;
                }
              }
            }
          }
        }
        return false;
      };

      let cleaned: ReadonlyArray<StatModifier> = [...existing];
      const dispelledRoots = new Set<string>();
      const undispellableSkipped: string[] = [];
      for (const rootPath of spellRoots) {
        if (!unit.ignoresUndispellable && isRootUndispellable(rootPath)) {
          undispellableSkipped.push(rootPath);
          continue;
        }
        const targetSpellCl = clByRoot.get(rootPath) ?? DEFAULT_DISPEL_FALLBACK_CL;
        const res = resolveDispelCheck(
          Math.min(casterLevel, unit.maxCasterLevelBonus),
          targetSpellCl,
          unit.maxCasterLevelBonus > 10
        );
        if (res.dispelled) {
          cleaned = revokeModifiersByPathPrefix(cleaned, rootPath);
          dispelledRoots.add(rootPath);
        }
      }
      if (undispellableSkipped.length > 0) {
        runningState = addMessage(
          runningState,
          `${spell.name} cannot dispel ${undispellableSkipped.length} undispellable effect(s) (requires specialized magic such as Remove Curse).`,
          MessageLogCategory.System
        );
      }

      let dispelledItemOverlayCount = 0;
      const targetEquip = getComponent(runningState, targetId, ComponentType.Equipment) as
        EquipmentComponent | undefined;
      const targetInv = getComponent(runningState, targetId, ComponentType.Inventory) as InventoryComponent | undefined;
      const ownedItemIds = Array.from(
        new Set<EntityId>([
          ...(targetEquip?.slots.map((s) => s.equippedItem).filter((id): id is EntityId => id !== null) ?? []),
          ...(targetInv?.items ?? [])
        ])
      );
      for (const itemEntityId of ownedItemIds) {
        const ic = getComponent(runningState, itemEntityId, ComponentType.Item) as ItemComponent | undefined;
        if (!ic?.itemOverlays || ic.itemOverlays.length === 0) continue;
        const surviving = ic.itemOverlays.filter((ov) => {
          if (!ov.sourcePath.startsWith(unit.revokesPathPrefix)) return true;
          const res = resolveDispelCheck(
            Math.min(casterLevel, unit.maxCasterLevelBonus),
            ov.powerLevel ?? DEFAULT_DISPEL_FALLBACK_CL,
            unit.maxCasterLevelBonus > 10
          );
          if (res.dispelled) {
            dispelledItemOverlayCount++;
            return false;
          }
          return true;
        });
        if (surviving.length !== ic.itemOverlays.length) {
          if (surviving.length === 0) {
            const { itemOverlays: _cleared, ...restItem } = ic;
            runningState = addComponent(runningState, itemEntityId, restItem);
          } else {
            runningState = addComponent(runningState, itemEntityId, { ...ic, itemOverlays: surviving });
          }
        }
      }

      const affDispelRes = dispelMagicAfflictionsOnTarget(
        runningState,
        targetId,
        Math.min(casterLevel, unit.maxCasterLevelBonus),
        unit.maxCasterLevelBonus > 10
      );
      runningState = affDispelRes.state;
      const totalDispelled = dispelledRoots.size + dispelledItemOverlayCount + affDispelRes.dispelledCount;
      if (totalDispelled > 0) {
        if (dispelledRoots.size > 0) {
          const curStatusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
            StatusEffectsComponent | undefined;
          const curActiveStatuses = curStatusComp?.activeEffects ?? [];
          const remainingStatuses = curActiveStatuses.filter(
            (eff) => !eff.sourcePath || !dispelledRoots.has(eff.sourcePath.split('/').slice(0, 2).join('/'))
          );
          const removedConditions = curActiveStatuses
            .filter((eff) => eff.sourcePath && dispelledRoots.has(eff.sourcePath.split('/').slice(0, 2).join('/')))
            .map((eff) => eff.linkedConditionId)
            .filter((c): c is string => c !== undefined);

          const curTargetDnd = getDnD35EntityData(runningState, targetId);
          const nextConditions =
            removedConditions.length > 0
              ? (curTargetDnd.conditions ?? []).filter((cond) => {
                  if (!removedConditions.includes(cond)) return true;
                  return remainingStatuses.some((rem) => rem.linkedConditionId === cond);
                })
              : curTargetDnd.conditions;
          const prevTempSlas = curTargetDnd.temporaryGrantedSlas ?? [];
          const nextTempSlas = prevTempSlas.filter((entry) => {
            const entryRoot = entry.sourcePath.split('/').slice(0, 2).join('/');
            if (dispelledRoots.has(entryRoot)) return false;
            for (const dispRoot of dispelledRoots) {
              if (entry.sourcePath.startsWith(dispRoot)) return false;
            }
            return true;
          });
          const tempSlasChanged = nextTempSlas.length !== prevTempSlas.length;
          const updatedTargetDnd = {
            ...curTargetDnd,
            statModifiers: cleaned,
            conditions: nextConditions,
            ...(tempSlasChanged
              ? { temporaryGrantedSlas: nextTempSlas }
              : curTargetDnd.temporaryGrantedSlas !== undefined
                ? { temporaryGrantedSlas: curTargetDnd.temporaryGrantedSlas }
                : {})
          };

          runningState = setDnD35EntityData(runningState, targetId, updatedTargetDnd);
          if (tempSlasChanged && sysContent) {
            runningState = syncActorResourcePoolsComponent(runningState, targetId, updatedTargetDnd, sysContent);
          }

          if (curStatusComp) {
            if (remainingStatuses.length === 0) {
              runningState = removeComponent(runningState, targetId, ComponentType.StatusEffects);
            } else if (remainingStatuses.length !== curActiveStatuses.length) {
              runningState = addComponent(runningState, targetId, {
                ...curStatusComp,
                activeEffects: remainingStatuses
              });
            }
          }
        }

        runningState = syncDnD35eActorSpatialFootprint(runningState, targetId);
        const casterDagAfterDispel = evaluateDnD35eEntityDAG(runningState, casterId);
        const dispelledSpellIds = Array.from(dispelledRoots)
          .map((r) => r.split(':')[1])
          .filter((id): id is string => id !== undefined && id.length > 0);
        const maxDispelledLvl = Math.max(1, ...dispelledSpellIds.map((id) => sysContent?.spells?.[id]?.level ?? 1));
        runningState = applyCaptureAndPersistenceRewards({
          state: runningState,
          actorId: casterId,
          capturedSpellIds: dispelledSpellIds,
          maxCapturedSpellLevel: maxDispelledLvl,
          ruleOverrides: casterDagAfterDispel?.ruleOverrides
        });
        runningState = addMessage(
          runningState,
          `${spell.name} dispels ${totalDispelled} active spell effect(s)!`,
          MessageLogCategory.System
        );
      }
      return runningState;
    }

    case 'summon': {
      const casterFaction =
        (getComponent(runningState, casterId, ComponentType.Faction) as FactionComponent | undefined)?.factionId ??
        'player';
      if (unit.ephemeralFlankerOnly === true) {
        const [sWithEnt, flankerId] = createEntity(runningState);
        const flankerTags: ReadonlyArray<string> = ['summon:ephemeral_flanker', 'type:elemental'];
        const flankerExpirationTurn = runningState.globalTurn + 1;
        let nextState = addComponent(sWithEnt, flankerId, {
          type: ComponentType.Position,
          x: targetPos.x,
          y: targetPos.y,
          ...(targetPos.z !== undefined ? { z: targetPos.z } : {})
        });
        nextState = addComponent(nextState, flankerId, {
          type: ComponentType.Fighter,
          hp: 10,
          maxHp: 10,
          attack: 0,
          defense: 10,
          xp: 0,
          level: 1,
          xpGiven: 0
        });
        nextState = addComponent(nextState, flankerId, {
          type: ComponentType.Faction,
          factionId: casterFaction
        });
        nextState = addComponent(nextState, flankerId, {
          type: ComponentType.Tags,
          tags: flankerTags
        });
        nextState = addComponent(nextState, flankerId, {
          type: ComponentType.ControllerLink,
          controllerEntityId: casterId,
          tags: ['summon', 'temporary_ally', 'ephemeral_flanker'],
          stance: 'defensive',
          expirationTurn: flankerExpirationTurn,
          sourceCastId: castId
        });
        const baseBudget = hydrateEntityRoundActionBudget(nextState, flankerId);
        const flankerDnd = getDnD35EntityData(nextState, flankerId);
        nextState = setDnD35EntityData(nextState, flankerId, {
          ...flankerDnd,
          actionBudget: {
            ...baseBudget,
            aooRemaining: 0,
            aooMax: 0,
            standardRemaining: 0,
            moveRemaining: 0,
            movementRemainingFt: 0,
            swiftRemaining: 0,
            canMoveFurtherThisRound: false
          }
        });
        nextState = applyStatusEffect(
          nextState,
          flankerId,
          `spell:${spell.id}:ephemeral_flanker`,
          1,
          casterId,
          undefined,
          {
            displayName: spell.name,
            summary: 'Ephemeral flanker (cannot attack or take AoOs)',
            polarity: 'buff',
            color: POLARITY_COLORS.buff,
            sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
            casterLevel,
            grantedTags: flankerTags,
            replaceExisting: true
          }
        );
        return addMessage(
          nextState,
          `${spell.name} conjures an ephemeral flanking elemental (cannot attack or take AoOs).`,
          MessageLogCategory.System
        );
      }
      const eligible = unit.summonPool.filter((entry) => casterLevel >= entry.minCasterLevel);
      const subRaceId = params.subTarget?.kind === 'spell_choice' ? params.subTarget.spellId : undefined;
      const chosen =
        (subRaceId ? eligible.find((entry) => entry.raceId === subRaceId) : undefined) ??
        eligible[eligible.length - 1] ??
        unit.summonPool[0];
      if (!chosen || !chosen.raceId) return runningState;
      const raceKey = chosen.raceId;
      const durationRounds = unit.durationRoundsScaling
        ? evaluateSpellScalingRule(unit.durationRoundsScaling, casterLevel)
        : Math.max(1, casterLevel);
      const expirationTurn = runningState.globalTurn + durationRounds * (metamagic.extend ? 2 : 1);
      const raceDef = sysContent?.races?.[raceKey];
      const templateIds = chosen.templateIds ?? (chosen.templateId !== undefined ? [chosen.templateId] : []);
      const controlLinkMeta: SummonControlLinkMeta = unit.controlBudget
        ? {
            controlPoolKey: unit.controlBudget.poolKey,
            commandRangeFt: unit.controlBudget.commandRangeFt,
            sourceCastId: castId,
            onControlLost: unit.controlBudget.onControlLost
          }
        : { sourceCastId: castId };
      const spawnCount = Math.max(1, evaluateDiceExpression(chosen.countDice ?? '1').total);
      const casterDag = evaluateDnD35eEntityDAG(runningState, casterId);
      const casterMods = casterDag?.statModifiers ?? getDnD35EntityData(runningState, casterId).statModifiers ?? [];
      const summonMods = materializeSummonedCreatureModifiers(spell, unit, casterMods, castId, {
        casterSelfTags: casterDag?.selfTags ?? [],
        metamagic
      });

      let nextState = runningState;
      let spawnedCount = 0;
      for (let idx = 0; idx < spawnCount; idx++) {
        let minionId: EntityId;
        if (raceDef) {
          const spawned = spawnSummonedRaceActor({
            state: nextState,
            raceDef,
            x: targetPos.x,
            y: targetPos.y,
            z: targetPos.z ?? 0,
            controllerEntityId: casterId,
            factionId: casterFaction,
            expirationTurn,
            ...(templateIds.length > 0 ? { templateIds } : {}),
            controlLinkMeta,
            sysContent
          });
          nextState = spawned.state;
          minionId = spawned.entityId;
        } else {
          const [spawnedState, spawnedId] = spawnEntity(nextState, raceKey, targetPos.x, targetPos.y);
          minionId = spawnedId;
          nextState = addComponent(spawnedState, minionId, {
            type: ComponentType.Faction,
            factionId: casterFaction
          });
          nextState = addComponent(nextState, minionId, {
            type: ComponentType.ControllerLink,
            controllerEntityId: casterId,
            tags: ['summon', 'temporary_ally'],
            stance: 'aggressive',
            expirationTurn,
            sourceCastId: castId,
            ...(unit.controlBudget
              ? { controlPoolKey: unit.controlBudget.poolKey, commandRangeFt: unit.controlBudget.commandRangeFt }
              : {})
          });
        }
        if (summonMods.length > 0) {
          const minionDnd = getDnD35EntityData(nextState, minionId);
          nextState = setDnD35EntityData(nextState, minionId, {
            ...minionDnd,
            statModifiers: [...(minionDnd.statModifiers ?? []), ...summonMods]
          });
        }
        if (unit.controlBudget) {
          const maxTotalHd = Math.max(
            1,
            Math.floor((unit.controlBudget.maxHdPerCl ?? 0) * casterLevel) + (unit.controlBudget.maxFlatHd ?? 0)
          );
          const budgetRes = enforceSummonControlBudget(
            nextState,
            casterId,
            minionId,
            {
              poolKey: unit.controlBudget.poolKey,
              maxTotalHd,
              overflowPolicy: unit.controlBudget.overflowPolicy === 'block' ? 'block_new' : 'release_oldest'
            },
            casterLevel
          );
          nextState = budgetRes.state;
          if (!budgetRes.allowed) {
            continue;
          }
        }
        spawnedCount += 1;
      }

      if (spawnedCount > 0) {
        nextState = addMessage(
          nextState,
          `${spell.name} summons ${spawnedCount > 1 ? `${spawnedCount}x ` : ''}${raceDef?.name ?? raceKey.replace(/_/g, ' ')}!`,
          MessageLogCategory.System
        );
      }
      return nextState;
    }

    case 'spell_strike': {
      const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
      const casterDnd = getDnD35EntityData(runningState, casterId);
      if (!targetDag) return runningState;
      const targetDnd = targetDag.dndData;
      const deliveryTags: string[] = [unit.spellStrike.damageType ?? 'force'];
      if (spell.range === 'touch') {
        deliveryTags.push('melee', 'melee_touch', 'delivery:melee_touch');
      } else if (spell.range === 'personal') {
        deliveryTags.push('melee');
      } else if (unit.spellStrike.touchAttack) {
        deliveryTags.push('ranged', 'attack:ranged', 'delivery:ranged_touch');
      } else {
        deliveryTags.push('ranged', 'attack:ranged');
      }
      const spellStrikePerception = resolveActorCombatConcealment({
        state: runningState,
        observerId: casterId,
        targetId,
        targetEval: targetDag,
        attackEffectTags: deliveryTags
      });
      const strikeRes = resolveIterativeSpellStrike({
        descriptor: unit.spellStrike,
        totalBab: params.totalBab,
        castingAbilityModifier: params.casterAbilityMod,
        casterLevel,
        targetFullAC: targetDag.dagResult.acBreakdown.fullAC,
        targetTouchAC: targetDag.dagResult.acBreakdown.touchAC,
        targetSpellResistance: resolveEffectiveResistanceAgainstEffect(runningState, targetId, 'magic', {
          targetDndData: targetDnd,
          targetModifiers: targetDag.statModifiers,
          targetSelfTags: targetDag.selfTags
        }).effectiveResistance,
        targetImmuneToCrits: resolveTargetCritImmunity({
          attackerSelfTags: evaluateDnD35eEntityDAG(runningState, casterId)?.selfTags,
          targetSelfTags: targetDag.selfTags,
          targetImmunities: targetDnd.immunities,
          mode: 'crit'
        }).effectiveImmune,
        targetConcealmentPercent: spellStrikePerception.visualConcealmentPercent,
        ...(spellStrikePerception.nonVisualMissChancePercent > 0
          ? { targetNonVisualMissChancePercent: spellStrikePerception.nonVisualMissChancePercent }
          : {}),
        targetFortificationPercent: targetDag.dagResult.fortificationPercent,
        deityFavoredWeaponId: casterDnd.deityFavoredWeaponId,
        itemsRegistry: sysContent?.items,
        state: runningState,
        attackerId: casterId,
        defenderId: targetId,
        defenderEval: targetDag
      });
      if (strikeRes.state !== undefined) {
        runningState = strikeRes.state;
      }
      if (strikeRes.blockedBySpellResistance) {
        return addMessage(
          runningState,
          `Target's Spell Resistance resists ${spell.name}!`,
          MessageLogCategory.CombatMiss
        );
      }
      return strikeRes.totalDamage > 0
        ? queueDamage(runningState, targetId, casterId, strikeRes.totalDamage, 'force')
        : runningState;
    }

    case 'save_or_die': {
      if (saved) {
        if (unit.onSavePartialDamageDice) {
          const flat = unit.onSavePartialFlatScaling
            ? evaluateSpellScalingRule(unit.onSavePartialFlatScaling, casterLevel)
            : 0;
          const dmg = evaluateDiceExpression(buildDice(unit.onSavePartialDamageDice, 0, flat)).total;
          runningState = queueDamage(runningState, targetId, casterId, dmg, unit.onSaveDamageType ?? 'untyped');
        }
        if (unit.onSavePartialAbilityHarm) {
          const harm = unit.onSavePartialAbilityHarm;
          const amount = Math.max(1, evaluateDiceExpression(harm.dice).total);
          if (harm.harmKind === 'damage' || harm.harmKind === 'drain') {
            const lossRes = applyDnD35eAbilityLossToActor(
              runningState,
              targetId,
              [{ ability: harm.ability, kind: harm.harmKind, amount }],
              { killerId: casterId }
            );
            runningState = lossRes.state;
            const appliedAmt = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
            if (appliedAmt > 0) {
              const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
              runningState = addMessage(
                runningState,
                `${spell.name} deals ${appliedAmt} ${harm.ability.toUpperCase()} ${harm.harmKind} to ${targetName} (partial on save).`,
                MessageLogCategory.CombatHit
              );
            }
          } else {
            const curDnd = getDnD35EntityData(runningState, targetId);
            const mod: StatModifier = {
              sourceId: `${unit.unitId}:partial_harm`,
              sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
              targetStat: harm.ability,
              bonusType: 'untyped',
              value: -amount,
              origin: 'spell'
            };
            runningState = setDnD35EntityData(runningState, targetId, {
              ...curDnd,
              statModifiers: [...(curDnd.statModifiers ?? []), mod]
            });
          }
        }
        return runningState;
      }
      const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
      const imm = targetDag?.dndData.immunities ?? [];
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      if (unit.onFailOutcome === 'dead' && imm.includes(DND35E_IMMUNITY_KEY.DeathEffects)) {
        return addMessage(
          runningState,
          `${targetName} is immune to death effects (${spell.name}).`,
          MessageLogCategory.CombatMiss
        );
      }
      if (unit.onFailOutcome === 'stunned' && imm.includes(DND35E_IMMUNITY_KEY.Stunning)) {
        return addMessage(
          runningState,
          `${targetName} is immune to stunning (${spell.name}).`,
          MessageLogCategory.CombatMiss
        );
      }
      if (unit.onFailOutcome === 'dead') {
        return addComponent(runningState, targetId, { type: ComponentType.Death, killerId: casterId });
      }
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const cond = unit.onFailOutcome as DnD35ConditionId;
      const nextConds = targetDnd.conditions.includes(cond) ? targetDnd.conditions : [...targetDnd.conditions, cond];
      return setDnD35EntityData(runningState, targetId, { ...targetDnd, conditions: nextConds });
    }

    case 'energy_drain': {
      const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
      const imm = targetDag?.dndData.immunities ?? [];
      const targetTags = targetDag?.selfTags ?? [];
      if (
        hasActorImmunity(imm, targetTags, DND35E_IMMUNITY_KEY.EnergyDrain) ||
        hasActorImmunity(imm, targetTags, DND35E_IMMUNITY_KEY.Negative)
      ) {
        const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
        return addMessage(
          runningState,
          `${targetName} is immune to energy drain (${spell.name}).`,
          MessageLogCategory.CombatMiss
        );
      }
      const levels = Math.max(1, evaluateDiceExpression(unit.dice).total);
      const targetDnd = getDnD35EntityData(runningState, targetId);
      let nextState = setDnD35EntityData(runningState, targetId, {
        ...targetDnd,
        negativeLevels: (targetDnd.negativeLevels ?? 0) + levels
      });
      if (unit.tempHpPerLevelToCaster !== undefined && unit.tempHpPerLevelToCaster > 0) {
        const grantedTempHp = levels * unit.tempHpPerLevelToCaster;
        const casterDnd = getDnD35EntityData(nextState, casterId);
        nextState = setDnD35EntityData(nextState, casterId, {
          ...casterDnd,
          tempHp: Math.max(casterDnd.tempHp, grantedTempHp)
        });
      }
      return nextState;
    }

    case 'terrain_sculpt': {
      const casterPos = getComponent(runningState, casterId, ComponentType.Position) as PositionComponent | undefined;
      const targetZ = targetPos.z ?? casterPos?.z ?? 0;
      const radius = unit.radiusTiles * (metamagic.widen ? 2 : 1);
      const revertDuration = unit.durationTurnsScaling
        ? Math.max(1, evaluateSpellScalingRule(unit.durationTurnsScaling, casterLevel)) * (metamagic.extend ? 2 : 1)
        : undefined;
      let nextState = runningState;
      let sculptedCount = 0;

      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > radius * radius) continue;
          const vx = targetPos.x + dx;
          const vy = targetPos.y + dy;
          if (!isInMapBounds(nextState.map, vx, vy, targetZ)) continue;

          const curTileId = getTileIdAt(nextState.map, vx, vy, targetZ);
          const curDef = getTileDefAt(nextState, vx, vy, targetZ);
          if (!curTileId || !curDef) continue;

          if (unit.requiredSourceTags.length > 0) {
            const tileTags = new Set(curDef.tags ?? []);
            if (curDef.isSolidObstacle || !curDef.walkable) tileTags.add('solid');
            if (curDef.walkable && !curDef.isSolidObstacle) tileTags.add('walkable');
            if (!unit.requiredSourceTags.some((req) => tileTags.has(req))) continue;
          }

          let resolvedTargetTileId: string | undefined = nextState.campaign.tiles[unit.targetTileId]
            ? unit.targetTileId
            : undefined;
          if (!resolvedTargetTileId && (unit.fallbackTileTags.length > 0 || unit.sculptMode === 'fill')) {
            const tileEntries = Object.entries(nextState.campaign.tiles);
            const fallbackMatch =
              tileEntries.find(([, t]) => {
                if (unit.sculptMode === 'fill' && t.walkable) return false;
                const tags = t.tags ?? [];
                return unit.fallbackTileTags.length > 0 && unit.fallbackTileTags.every((ft) => tags.includes(ft));
              }) ??
              tileEntries.find(([, t]) => {
                if (unit.sculptMode === 'fill' && t.walkable) return false;
                const tags = t.tags ?? [];
                return unit.fallbackTileTags.some((ft) => tags.includes(ft));
              }) ??
              (unit.sculptMode === 'fill'
                ? tileEntries.find(([, t]) => !t.walkable && (t.isSolidObstacle === true || !t.transparent))
                : undefined);
            resolvedTargetTileId = fallbackMatch?.[0];
          }

          if (resolvedTargetTileId) {
            nextState = sculptTerrainVoxel(nextState, vx, vy, targetZ, resolvedTargetTileId, { dropYield: false });
            sculptedCount += 1;
            if (revertDuration !== undefined) {
              nextState = scheduleTimedTerrainRevert(nextState, {
                areaId: nextState.currentAreaId,
                x: vx,
                y: vy,
                z: targetZ,
                revertTileId: unit.revertTileId ?? curTileId,
                revertTurn: (nextState.globalTurn ?? 0) + revertDuration,
                sourceId: `spell:${spell.id}:${castId}`
              });
            }
          }
          if (unit.spawnFluidKind && unit.spawnFluidKind !== 'none' && unit.spawnFluidDepth !== undefined) {
            nextState = applyFluidToVoxel(nextState, vx, vy, targetZ, unit.spawnFluidKind, unit.spawnFluidDepth);
          }
        }
      }

      if (unit.spawnFluidKind && unit.spawnFluidKind !== 'none') {
        nextState = processDirtyFluidChunks(nextState);
      }
      if (sculptedCount > 0) {
        nextState = addMessage(
          nextState,
          `${spell.name} reshapes ${sculptedCount} terrain section(s)!`,
          MessageLogCategory.System
        );
      }
      return nextState;
    }

    case 'fluid_spawn': {
      const casterPos = getComponent(runningState, casterId, ComponentType.Position) as PositionComponent | undefined;
      const targetZ = targetPos.z ?? casterPos?.z ?? 0;
      const radius = unit.radiusTiles * (metamagic.widen ? 2 : 1);
      const rawDepth = unit.depthScaling ? evaluateSpellScalingRule(unit.depthScaling, casterLevel) : unit.depth;
      const depth = Math.max(1, Math.min(7, rawDepth));
      let nextState = runningState;

      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dy * dy > radius * radius) continue;
          const vx = targetPos.x + dx;
          const vy = targetPos.y + dy;
          if (!isInMapBounds(nextState.map, vx, vy, targetZ)) continue;
          const curDef = getTileDefAt(nextState, vx, vy, targetZ);
          if (!curDef || curDef.isSolidObstacle === true || !curDef.walkable) continue;
          nextState = applyFluidToVoxel(nextState, vx, vy, targetZ, unit.fluidKind, depth);
        }
      }

      nextState = processDirtyFluidChunks(nextState);
      return addMessage(nextState, `${spell.name} pours ${unit.fluidKind} across the area!`, MessageLogCategory.System);
    }

    case 'penance_assignment': {
      const existingTracks = getActorInvariantTracks(runningState, targetId);
      let restoredCount = 0;
      for (const track of existingTracks) {
        if (track.status !== 'violated') continue;
        if (unit.atonesAllViolatedTracks || unit.clearsViolatedTrackIds.includes(track.trackId)) {
          const atoneRes = atoneInvariantTrack(runningState, targetId, track.trackId);
          runningState = atoneRes.state;
          if (atoneRes.restored) restoredCount += 1;
        }
      }

      const targetDnd = getDnD35EntityData(runningState, targetId);
      const targetFighter = getComponent(runningState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
      const trackHd = targetDnd.tracks.reduce((sum, t) => sum + t.levels, 0);
      const acquiredAtCharacterLevel = Math.max(1, trackHd > 0 ? trackHd : (targetFighter?.level ?? 1));
      const validWatchedRules = unit.watchedRules.filter((r): r is InvariantConditionRule =>
        VALID_INVARIANT_CONDITION_RULES.has(r as InvariantConditionRule)
      );
      const lockedUntilTurn = (runningState.globalTurn ?? 0) + unit.durationDays * getTurnsPerDay(runningState);
      runningState = upsertInvariantTrack(runningState, targetId, {
        trackId: unit.trackId,
        label: unit.label,
        sourcePathPrefix: `spell:${spell.id}`,
        watchedRules: validWatchedRules,
        ...(unit.completionDeedTags.length > 0 ? { watchedDeedTags: unit.completionDeedTags } : {}),
        acquiredAtCharacterLevel,
        atoneable: true,
        lockedUntilTurn
      });
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      const restoredSuffix = restoredCount > 0 ? ` (restoring ${restoredCount} violated vow(s))` : '';
      return addMessage(
        runningState,
        `${spell.name} assigns ${unit.label} to ${targetName}${restoredSuffix}.`,
        MessageLogCategory.System
      );
    }

    case 'planar_transit': {
      return executeDnD35ePlanarTransit({
        state: runningState,
        casterId,
        targetId,
        targetPos,
        spell,
        unit,
        casterLevel,
        castId,
        metamagic
      });
    }

    case 'resurrection': {
      return resolveDnD35eResurrectionUnit({
        state: runningState,
        casterId,
        casterLevel,
        targetPos,
        ...(targetId !== casterId ? { targetEntityId: targetId } : {}),
        spell,
        unit
      });
    }

    case 'corpse_commune': {
      const saveDc = 10 + spell.level + params.casterAbilityMod + (params.dcBonus ?? 0);
      return resolveDnD35eCorpseCommuneUnit({
        state: runningState,
        casterId,
        casterLevel,
        saveDc,
        casterAbilityMod: params.casterAbilityMod,
        targetPos,
        ...(targetId !== casterId ? { targetEntityId: targetId } : {}),
        spell,
        unit
      });
    }

    case 'modify_taint': {
      if (unit.mode === 'detect') {
        const auras = detectActorTaintAura(runningState, casterId, unit.rangeFt);
        const summary =
          auras.length === 0
            ? `${spell.name}: No tainted auras detected within ${unit.rangeFt} ft.`
            : `${spell.name}: Detected ${auras.map((a) => `${a.name} (C:${a.corruption}/D:${a.depravity}, ${a.maxSeverity})`).join(', ')}.`;
        return addMessage(runningState, summary, MessageLogCategory.System);
      }
      if (unit.mode === 'inflict' && saved) {
        return addMessage(runningState, `${spell.name}: Target resisted taint.`, MessageLogCategory.System);
      }
      const delta =
        unit.mode === 'dispel'
          ? -(unit.removeDice
              ? Math.max(1, evaluateDiceExpression(unit.removeDice).total)
              : Math.max(1, Math.abs(unit.delta ?? 1)))
          : (unit.delta ?? 1);
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const res = applyTaintDelta(runningState, targetId, {
        axis: unit.axis,
        delta,
        reasonLabel: spell.name,
        explicitDndData: targetDnd
      });
      return res.state;
    }

    case 'diagnose_afflictions': {
      return executeDetectDiseaseScan(runningState, casterId, unit.rangeFt, unit.detectTaintedConsumables).state;
    }

    case 'purify_consumables': {
      return purifyConsumableItems({ state: runningState, casterId, rangeFt: unit.rangeFt }).state;
    }

    case 'apply_reactive_affliction_ward': {
      const affDef = sysContent?.poisons?.[unit.afflictionId] ?? sysContent?.diseases?.[unit.afflictionId];
      const wardName = affDef?.name ?? unit.afflictionId;
      const duration = Math.max(1, (unit.durationTurnsPerLevel ?? 10) * Math.max(1, casterLevel));
      const dcOverride = unit.dcOverride ?? 10 + spell.level + params.casterAbilityMod + (params.dcBonus ?? 0);
      const statusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
        StatusEffectsComponent | undefined;
      const effectId = `reactive_ward:${unit.afflictionId}:${castId}`;
      const existing = statusComp?.activeEffects ?? [];
      const filtered = existing.filter((e) => e.effectId !== effectId);
      const wardEffect = {
        effectId,
        duration,
        sourceEntityId: casterId,
        displayName: `${wardName} Ward`,
        summary: `Reactive ward triggering ${wardName} against matching spells or psionics.`,
        polarity: 'buff' as const,
        sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
        casterLevel,
        reactiveAfflictionId: unit.afflictionId,
        reactiveAfflictionDc: dcOverride
      };
      runningState = addComponent(runningState, targetId, {
        type: ComponentType.StatusEffects,
        activeEffects: [...filtered, wardEffect]
      });
      const targetName = resolveEntityDisplayName(runningState, targetId, 'the target');
      return addMessage(
        runningState,
        `${spell.name} wards ${targetName} with ${wardName} (DC ${dcOverride}).`,
        MessageLogCategory.System
      );
    }

    case 'information_query': {
      const qRes = executeInformationQuery(runningState, casterId, {
        sourceId: spell.id,
        queryKind: unit.queryKind,
        ...(unit.rangeFt !== undefined ? { rangeFt: unit.rangeFt } : {}),
        ...(targetId !== casterId ? { targetEntityId: targetId } : {}),
        targetPos,
        ...(unit.maxItems !== undefined ? { maxItems: unit.maxItems } : {}),
        ...(unit.revealTargetLore ? { revealTargetLore: true } : {})
      });
      return qRes.state;
    }

    case 'decoy_pool': {
      const rolledBase = evaluateDiceExpression(unit.countDice).total;
      const scaledBonus = unit.countScaling ? evaluateSpellScalingRule(unit.countScaling, casterLevel) : 0;
      const decoyCount = Math.max(1, Math.min(unit.maxCount, rolledBase + scaledBonus));
      const parsedDuration = parseSpellDurationTurns(spell.duration, casterLevel, {
        extend: metamagic.extend === true,
        persistent: metamagic.persistent === true,
        isConditionOrBuffSpell: true,
        clock: getEffectiveWorldClockConfig(runningState)
      });
      const fallbackTurns =
        Math.max(1, casterLevel * DEFAULT_DECOY_FALLBACK_TURNS_PER_CL) *
        (metamagic.extend ? EXTEND_METAMAGIC_DURATION_MULTIPLIER : 1);
      const durationTurns = parsedDuration.isPermanent
        ? 1
        : parsedDuration.durationTurns > 0
          ? parsedDuration.durationTurns
          : fallbackTurns;
      const effectId = `spell:${spell.id}:decoy_pool`;
      const sourcePath = `spell:${spell.id}:${castId}/unit:${unit.unitId}`;
      runningState = applyStatusEffect(runningState, targetId, effectId, durationTurns, casterId, undefined, {
        displayName: spell.name,
        summary: `${decoyCount} illusory decoy(s) active`,
        polarity: 'buff',
        color: POLARITY_COLORS.buff,
        sourcePath,
        casterLevel,
        ...(parsedDuration.isPermanent ? { isPermanent: true } : {}),
        decoyPool: {
          remainingDecoys: decoyCount,
          maxDecoys: decoyCount,
          piercedByVisualSight: unit.piercedByVisualSight
        },
        replaceExisting: true
      });
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      return addMessage(
        runningState,
        `${spell.name} surrounds ${targetName} with ${decoyCount} illusory decoy(s).`,
        MessageLogCategory.System
      );
    }

    case 'grant_temporary_sla': {
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const recipientHd = Math.max(1, aggregateProgressionChassis(targetDnd.tracks, 0).totalHD);
      let chosenSpellIds: ReadonlyArray<string> = unit.defaultSpellIds;
      let highestMatchedHd = -1;
      for (const tier of unit.hdTiers) {
        if (recipientHd >= tier.minHd && tier.minHd >= highestMatchedHd) {
          highestMatchedHd = tier.minHd;
          chosenSpellIds = tier.spellIds;
        }
      }
      if (chosenSpellIds.length === 0) return runningState;

      const slaCl = Math.max(
        1,
        unit.casterLevelFormula === 'fixed' ? (unit.fixedCasterLevel ?? casterLevel) : casterLevel
      );
      const sourcePath = `spell:${spell.id}:${castId}`;
      const spellPrefix = `spell:${spell.id}:`;
      const grantedSet = new Set(chosenSpellIds);
      const preserved = (targetDnd.temporaryGrantedSlas ?? []).filter(
        (entry) => !(entry.sourcePath.startsWith(spellPrefix) && grantedSet.has(entry.spellId))
      );
      const added: DnD35TemporaryGrantedSlaEntry[] = chosenSpellIds.map((grantedSpellId) => ({
        spellId: grantedSpellId,
        usesRemaining: unit.usesPerSpell,
        maxUses: unit.usesPerSpell,
        casterLevel: slaCl,
        saveDc: effectiveSaveDc,
        sourcePath
      }));
      const nextTargetDnd = {
        ...targetDnd,
        temporaryGrantedSlas: [...preserved, ...added]
      };
      runningState = setDnD35EntityData(runningState, targetId, nextTargetDnd);
      if (sysContent) {
        runningState = syncActorResourcePoolsComponent(runningState, targetId, nextTargetDnd, sysContent);
      }
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      const labels = chosenSpellIds.map((id) => sysContent?.spells?.[id]?.name ?? id.replace(/_/g, ' '));
      return addMessage(
        runningState,
        `${spell.name} imbues ${targetName} with temporary SLA(s): ${labels.join(', ')}.`,
        MessageLogCategory.System
      );
    }

    case 'random_effect_table': {
      const firstRoll = evaluateDiceExpression(unit.rollDice).total;
      let rolledValues: ReadonlyArray<number> = [firstRoll];
      if (unit.doubleRollOnValue !== undefined && firstRoll === unit.doubleRollOnValue) {
        const pickDistinctRoll = (excludeVal?: number): number => {
          let fallback = unit.entries[0]?.rollValues[0] ?? 1;
          for (let attempt = 0; attempt < MAX_DOUBLE_ROLL_RETRIES; attempt++) {
            const candidate = evaluateDiceExpression(unit.rollDice).total;
            if (candidate === unit.doubleRollOnValue) continue;
            fallback = candidate;
            if (excludeVal === undefined || candidate !== excludeVal) {
              return candidate;
            }
          }
          return fallback;
        };
        const rollA = pickDistinctRoll();
        const rollB = pickDistinctRoll(rollA);
        rolledValues = [rollA, rollB];
      }

      type RandomTableSubUnit = Extract<
        DnD35SpellEffectUnit,
        { type: 'random_effect_table' }
      >['entries'][number]['unit'];
      const applyRandomSubUnit = (subUnit: RandomTableSubUnit, entryLabel: string | undefined): void => {
        const subSave = subUnit.savingThrow;
        let subSaved = false;
        let subDamageMultiplier: 0 | 0.5 | 1 = 1;
        if (subSave && subSave.saveType !== 'none' && subSave.effect !== 'harmless') {
          const rayEffectTags =
            subUnit.type === 'damage'
              ? Array.from(new Set([...spellTags, subUnit.damageType, `descriptor:${subUnit.damageType}`]))
              : spellTags;
          const targetDag = evaluateDnD35eEntityDAG(runningState, targetId, { effectTags: rayEffectTags });
          const saveRes = resolveActorSavingThrow({
            state: runningState,
            entityId: targetId,
            saveType: subSave.saveType,
            saveModifier: (targetDag?.dagResult.saves[subSave.saveType] ?? 0) + (subSave.saveModifier ?? 0),
            dc: effectiveSaveDc,
            saveEffect: subSave.effect,
            effectId: spell.id,
            effectTags: rayEffectTags,
            sourceEntityId: casterId,
            conditionalEffectModsAlreadyApplied: true
          });
          runningState = saveRes.state;
          subSaved = saveRes.success;
          subDamageMultiplier = saveRes.damageMultiplier;
        }

        const subSaveEffect = subSave?.effect ?? 'negates';
        if (subSaved && (subSaveEffect === 'negates' || subSaveEffect === 'disbelief')) {
          return;
        }

        switch (subUnit.type) {
          case 'damage': {
            const usePartialDice =
              subSaved && subSaveEffect === 'partial' && subUnit.partialSaveDamageDice !== undefined;
            const diceCount =
              !usePartialDice && subUnit.diceCountScaling
                ? evaluateSpellScalingRule(subUnit.diceCountScaling, casterLevel)
                : 0;
            const flatBonus =
              !usePartialDice && subUnit.flatBonusScaling
                ? evaluateSpellScalingRule(subUnit.flatBonusScaling, casterLevel)
                : 0;
            const expr = usePartialDice
              ? subUnit.partialSaveDamageDice!
              : buildDice(subUnit.dice, diceCount, flatBonus);
            let dmgAmt = evaluateMetamagicDamage(expr, subUnit.metamagicScalable ? metamagic : undefined).totalDamage;
            if (subSave && subSaveEffect === 'half') {
              dmgAmt = Math.floor(dmgAmt * subDamageMultiplier);
            }
            if (dmgAmt > 0) {
              runningState = queueDamage(runningState, targetId, casterId, dmgAmt, subUnit.damageType);
            }
            break;
          }
          case 'condition': {
            const targetDnd = getDnD35EntityData(runningState, targetId);
            if (subUnit.maxTargetHitDice !== undefined) {
              const targetHd = Math.max(1, aggregateProgressionChassis(targetDnd.tracks, 0).totalHD);
              if (targetHd > subUnit.maxTargetHitDice) break;
            }
            const nextConds = applyConditionWithEscalation(
              targetDnd.conditions,
              subUnit.conditionId as DnD35ConditionId,
              sysContent?.conditionEffects
            );
            runningState = setDnD35EntityData(runningState, targetId, { ...targetDnd, conditions: nextConds });
            const parsedCond = parseSpellDurationTurns(subUnit.duration ?? spell.duration, casterLevel, {
              extend: metamagic.extend === true,
              persistent: metamagic.persistent === true,
              fallbackRoundsForCondition: true,
              clock: getEffectiveWorldClockConfig(runningState)
            });
            const condTurns = parsedCond.isPermanent
              ? 1
              : parsedCond.durationTurns > 0
                ? parsedCond.durationTurns
                : Math.max(1, subUnit.duration ? evaluateDiceExpression(subUnit.duration).total : 1);
            const condGrantedTags = sysContent?.conditionEffects?.[subUnit.conditionId]?.grantedTags ?? [];
            runningState = applyStatusEffect(
              runningState,
              targetId,
              `spell:${spell.id}:${subUnit.unitId}`,
              condTurns,
              casterId,
              undefined,
              {
                displayName: entryLabel ?? spell.name,
                polarity: 'debuff',
                color: POLARITY_COLORS.debuff,
                sourcePath: `spell:${spell.id}:${castId}/unit:${subUnit.unitId}`,
                casterLevel,
                linkedConditionId: subUnit.conditionId,
                ...(condGrantedTags.length > 0 ? { grantedTags: condGrantedTags } : {}),
                ...(parsedCond.isPermanent ? { isPermanent: true } : {}),
                replaceExisting: true
              }
            );
            break;
          }
          case 'save_or_die': {
            runningState = applySpecialSpellUnit({
              ...params,
              state: runningState,
              unit: subUnit,
              saved: subSaved,
              effectiveSaveDc
            });
            break;
          }
          case 'ability_harm': {
            const flat = subUnit.flatBonusScaling ? evaluateSpellScalingRule(subUnit.flatBonusScaling, casterLevel) : 0;
            let rawLoss = Math.max(1, evaluateDiceExpression(buildDice(subUnit.dice, 0, flat)).total);
            if (subSaved && (subSaveEffect === 'half' || subSaveEffect === 'partial')) {
              rawLoss = Math.max(1, Math.floor(rawLoss / 2));
            }
            if (subUnit.harmKind === 'damage' || subUnit.harmKind === 'drain') {
              const lossRes = applyDnD35eAbilityLossToActor(
                runningState,
                targetId,
                [
                  {
                    ability: subUnit.ability,
                    kind: subUnit.harmKind,
                    amount: rawLoss,
                    ...(subUnit.minimumScore !== undefined ? { minimumScore: subUnit.minimumScore } : {})
                  }
                ],
                { killerId: casterId }
              );
              runningState = lossRes.state;
            } else {
              const curDnd = getDnD35EntityData(runningState, targetId);
              const mod: StatModifier = {
                sourceId: subUnit.unitId,
                sourcePath: `spell:${spell.id}:${castId}/unit:${subUnit.unitId}`,
                targetStat: subUnit.ability,
                bonusType: 'untyped',
                value: -rawLoss,
                origin: 'spell'
              };
              runningState = setDnD35EntityData(runningState, targetId, {
                ...curDnd,
                statModifiers: [...(curDnd.statModifiers ?? []), mod]
              });
            }
            break;
          }
          case 'planar_transit': {
            runningState = applySpecialSpellUnit({
              ...params,
              state: runningState,
              unit: subUnit,
              saved: subSaved,
              effectiveSaveDc
            });
            break;
          }
          case 'stat_bundle': {
            const sourcePath = `spell:${spell.id}:${castId}/unit:${subUnit.unitId}`;
            const rawDuration =
              subUnit.durationRounds ??
              (subUnit.durationDice !== undefined ? evaluateDiceExpression(subUnit.durationDice).total : 1);
            const durationTurns =
              Math.max(1, rawDuration) * (metamagic.extend ? EXTEND_METAMAGIC_DURATION_MULTIPLIER : 1);
            const bundleMods: StatModifier[] = subUnit.modifiers.map((m) => ({
              sourceId: m.id,
              sourcePath: `${sourcePath}/${m.id}`,
              targetStat: m.target,
              bonusType: m.type,
              value: m.value,
              origin: 'spell',
              ...(m.condition !== undefined ? { condition: m.condition } : {}),
              ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {})
            }));
            if (bundleMods.length > 0) {
              const curDnd = getDnD35EntityData(runningState, targetId);
              const cleaned = revokeModifiersByPathPrefix(curDnd.statModifiers ?? [], sourcePath);
              runningState = setDnD35EntityData(runningState, targetId, {
                ...curDnd,
                statModifiers: [...cleaned, ...bundleMods]
              });
            }
            runningState = applyStatusEffect(
              runningState,
              targetId,
              `spell:${spell.id}:${subUnit.unitId}`,
              durationTurns,
              casterId,
              undefined,
              {
                displayName: entryLabel ?? spell.name,
                polarity: bundleMods.some((m) => m.value < 0) ? 'debuff' : 'buff',
                color: bundleMods.some((m) => m.value < 0) ? POLARITY_COLORS.debuff : POLARITY_COLORS.buff,
                sourcePath,
                casterLevel,
                ...(subUnit.grantedTags.length > 0 ? { grantedTags: subUnit.grantedTags } : {}),
                replaceExisting: true
              }
            );
            break;
          }
          default:
            assertNever(subUnit);
        }
      };

      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      const spellTags = projectSpellEffectTags(spell, metamagic);
      for (const rolledVal of rolledValues) {
        const matchedEntry = unit.entries.find((entry) => entry.rollValues.includes(rolledVal));
        if (!matchedEntry) continue;
        if (matchedEntry.label !== undefined) {
          runningState = addMessage(
            runningState,
            `${spell.name} strikes ${targetName} with ${matchedEntry.label}!`,
            MessageLogCategory.CombatHit
          );
        }

        applyRandomSubUnit(matchedEntry.unit, matchedEntry.label);
        if (matchedEntry.extraUnits && matchedEntry.extraUnits.length > 0) {
          for (const extraUnit of matchedEntry.extraUnits) {
            applyRandomSubUnit(extraUnit, matchedEntry.label);
          }
        }
      }
      return runningState;
    }

    case 'initiative_shift': {
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      const statusEffectId = `${spell.id}_${unit.unitId}`;
      const sourcePath = params.sourcePathOverride
        ? `${params.sourcePathOverride}/unit:${unit.unitId}`
        : `spell:${spell.id}:${castId}/unit:${unit.unitId}`;
      const hasBonus = unit.bonus !== undefined && unit.bonus !== 0;
      const cleanedPriorMods = (targetDnd.statModifiers ?? []).filter(
        (m) =>
          m.sourceId !== statusEffectId &&
          !(
            m.sourcePath !== undefined &&
            m.sourcePath.startsWith(`spell:${spell.id}:`) &&
            m.sourcePath.endsWith(`/unit:${unit.unitId}`)
          ) &&
          !(
            params.sourcePathOverride !== undefined &&
            m.sourcePath?.startsWith(`${params.sourcePathOverride}/unit:${unit.unitId}`)
          )
      );
      const nextMods = hasBonus
        ? [
            ...revokeModifiersByPathPrefix(cleanedPriorMods, sourcePath),
            {
              sourceId: statusEffectId,
              sourcePath,
              targetStat: 'initiative',
              bonusType: 'untyped' as const,
              value: unit.bonus!,
              origin: 'spell' as const
            }
          ]
        : (targetDnd.statModifiers ?? []);
      const nextBudget =
        unit.grantImmediateTurnRefresh || unit.setToCasterInitiativeMinusOne
          ? hydrateEntityRoundActionBudget(runningState, targetId)
          : targetDnd.actionBudget;
      runningState = setDnD35EntityData(runningState, targetId, {
        ...targetDnd,
        statModifiers: nextMods,
        ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {})
      });
      if (hasBonus) {
        const parsedDur = parseSpellDurationTurns(spell.duration, casterLevel, {
          extend: metamagic.extend === true,
          persistent: metamagic.persistent === true,
          isConditionOrBuffSpell: true,
          clock: getEffectiveWorldClockConfig(runningState)
        });
        const durationTurns = parsedDur.durationTurns > 0 ? parsedDur.durationTurns : 1;
        const polarity = (unit.bonus ?? 0) > 0 ? 'buff' : 'debuff';
        runningState = applyStatusEffect(runningState, targetId, statusEffectId, durationTurns, casterId, undefined, {
          displayName: spell.name,
          color: POLARITY_COLORS[polarity],
          sourcePath,
          polarity,
          replaceExisting: true,
          ...(parsedDur.isPermanent ? { isPermanent: true } : {})
        });
      }
      if (unit.grantImmediateTurnRefresh || unit.setToCasterInitiativeMinusOne) {
        const targetActor = getComponent(runningState, targetId, ComponentType.Actor) as ActorComponent | undefined;
        const casterActor = getComponent(runningState, casterId, ComponentType.Actor) as ActorComponent | undefined;
        if (targetActor) {
          runningState = addComponent(runningState, targetId, {
            ...targetActor,
            actedThisTurn: false,
            movementInProgress: false,
            energySpentThisTurn: 0,
            ...(unit.setToCasterInitiativeMinusOne
              ? { rtwpRoundEnergyElapsed: Math.max(0, (casterActor?.rtwpRoundEnergyElapsed ?? 0) - 1) }
              : {})
          });
        }
      }
      runningState = addMessage(
        runningState,
        `${spell.name} shifts ${targetName}'s initiative${unit.grantImmediateTurnRefresh ? ' and refreshes their turn' : ''}.`,
        MessageLogCategory.System
      );
      return runningState;
    }

    case 'grant_ally_action': {
      if (unit.excludeSelf && targetId === casterId) return runningState;
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const baseBudget = targetDnd.actionBudget ?? hydrateEntityRoundActionBudget(runningState, targetId);
      const nextBudget =
        unit.actionKind === 'five_foot_step'
          ? {
              ...baseBudget,
              fiveFootStepAvailable: true,
              canMoveFurtherThisRound: true
            }
          : grantExtraActionToBudget(baseBudget, unit.actionKind);
      runningState = setDnD35EntityData(runningState, targetId, {
        ...targetDnd,
        actionBudget: nextBudget
      });
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Ally');
      runningState = addMessage(
        runningState,
        `${spell.name} grants ${targetName} an extra ${unit.actionKind.replace(/_/g, ' ')} action.`,
        MessageLogCategory.System
      );
      return runningState;
    }

    case 'cleanse_conditions': {
      let remaining = unit.maxCount;
      const removedLabels: string[] = [];
      const revokePrefixes: string[] = [];
      if (unit.includeDebuffStatuses && remaining > 0) {
        const statusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        for (const eff of statusComp?.activeEffects ?? []) {
          if (remaining <= 0) break;
          if (eff.polarity !== 'debuff') continue;
          if (unit.excludeInstantaneousOrPermanent && eff.isPermanent === true) continue;
          runningState = removeStatusEffect(runningState, targetId, eff.effectId, 'cured');
          if (eff.sourcePath) {
            revokePrefixes.push(eff.sourcePath.split('/').slice(0, 2).join('/'));
          }
          removedLabels.push(eff.displayName ?? eff.effectId);
          remaining -= 1;
        }
      }
      const targetDnd = getDnD35EntityData(runningState, targetId);
      let nextConds = [...(targetDnd.conditions ?? [])];
      if (unit.includeConditions && remaining > 0 && nextConds.length > 0) {
        const dropCount = Math.min(remaining, nextConds.length);
        const dropped = nextConds.slice(nextConds.length - dropCount);
        nextConds = nextConds.slice(0, nextConds.length - dropCount);
        removedLabels.push(...dropped);
        remaining -= dropCount;
      }
      let nextMods = targetDnd.statModifiers ?? [];
      for (const prefix of revokePrefixes) {
        nextMods = revokeModifiersByPathPrefix(nextMods, prefix);
      }
      if (removedLabels.length > 0) {
        runningState = setDnD35EntityData(runningState, targetId, {
          ...targetDnd,
          conditions: nextConds,
          statModifiers: nextMods
        });
        const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
        runningState = addMessage(
          runningState,
          `${spell.name} cleanses ${targetName}: ${removedLabels.join(', ')}.`,
          MessageLogCategory.System
        );
      }
      return runningState;
    }

    case 'ally_immediate_attack_or_move': {
      if (unit.excludeSelf && targetId === casterId) return runningState;
      const targetName = resolveEntityDisplayName(runningState, targetId, 'Ally');
      let hostileTargetId: EntityId | undefined;
      for (const candId of runningState.entities) {
        if (candId === targetId) continue;
        if (getComponent(runningState, candId, ComponentType.Death) !== undefined) continue;
        const candFighter = getComponent(runningState, candId, ComponentType.Fighter) as FighterComponent | undefined;
        if (!candFighter || candFighter.hp <= 0) continue;
        if (!isHostile(runningState, targetId, candId)) continue;
        if (isTargetWithinMeleeReach(runningState, targetId, candId).inReach) {
          hostileTargetId = candId;
          break;
        }
      }
      if (hostileTargetId !== undefined) {
        const atkRes = resolveDnD35eMeleeAttack(
          runningState,
          { type: IntentType.MeleeAttack, entityId: targetId, defenderId: hostileTargetId },
          { forceSingleStrike: true, skipActionBudgetCheck: true, skipOffTurnReactions: true }
        );
        runningState = atkRes.state;
        const enemyName = resolveEntityDisplayName(runningState, hostileTargetId, 'enemy');
        runningState = addMessage(
          runningState,
          `${spell.name} prompts ${targetName} to make an immediate free melee attack against ${enemyName}!`,
          MessageLogCategory.System
        );
        return runningState;
      }
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const baseBudget = targetDnd.actionBudget ?? hydrateEntityRoundActionBudget(runningState, targetId);
      runningState = setDnD35EntityData(runningState, targetId, {
        ...targetDnd,
        actionBudget: grantExtraActionToBudget(baseBudget, 'move')
      });
      runningState = addMessage(
        runningState,
        `${spell.name} grants ${targetName} an extra move action (no enemy in melee reach).`,
        MessageLogCategory.System
      );
      return runningState;
    }

    case 'resource_pool_delta': {
      const saveEffect = unit.savingThrow?.effect ?? 'negates';
      if (saved && !unit.saveHalf && saveEffect === 'negates') {
        return runningState;
      }
      const rolledBase =
        unit.dice !== '0' && unit.dice.trim().length > 0 ? Math.max(0, evaluateDiceExpression(unit.dice).total) : 0;
      const scaledBonus =
        unit.flatBonusScaling !== undefined
          ? Math.max(0, evaluateSpellScalingRule(unit.flatBonusScaling, casterLevel))
          : 0;
      const rawAmount = rolledBase + scaledBonus;
      const amount = saved && unit.saveHalf ? Math.floor(rawAmount / 2) : rawAmount;
      if (amount <= 0) return runningState;

      const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
      const poolLabel = unit.poolId.replace(/_/g, ' ');
      if (unit.mode === 'drain') {
        const res = adjustResourcePoolCharge(runningState, targetId, unit.poolId, -amount);
        const drained = Math.max(0, -res.appliedDelta);
        if (drained > 0) {
          runningState = addMessage(
            res.state,
            `${spell.name} drains ${drained} ${poolLabel} from ${targetName}.`,
            MessageLogCategory.System
          );
        }
        return runningState;
      }
      if (unit.mode === 'restore') {
        const res = adjustResourcePoolCharge(runningState, targetId, unit.poolId, amount, {
          allowExceedMax: unit.allowExceedMax
        });
        const restored = Math.max(0, res.appliedDelta);
        if (restored > 0) {
          runningState = addMessage(
            res.state,
            `${spell.name} restores ${restored} ${poolLabel} to ${targetName}.`,
            MessageLogCategory.System
          );
        }
        return runningState;
      }
      if (unit.mode === 'transfer_to_caster') {
        const res = transferResourcePoolCharge(runningState, targetId, casterId, unit.poolId, amount, {
          transferRatio: unit.transferRatio,
          ...(unit.recipientPoolId !== undefined ? { recipientPoolId: unit.recipientPoolId } : {}),
          allowExceedMax: unit.allowExceedMax
        });
        if (res.drained > 0) {
          runningState = addMessage(
            res.state,
            `${spell.name} siphons ${res.drained} ${poolLabel} from ${targetName} (+${res.credited} gained).`,
            MessageLogCategory.System
          );
        }
        return runningState;
      }
      const giveRes = transferResourcePoolCharge(runningState, casterId, targetId, unit.poolId, amount, {
        transferRatio: unit.transferRatio,
        ...(unit.recipientPoolId !== undefined ? { recipientPoolId: unit.recipientPoolId } : {}),
        allowExceedMax: unit.allowExceedMax
      });
      if (giveRes.drained > 0) {
        runningState = addMessage(
          giveRes.state,
          `${spell.name} transfers ${giveRes.drained} ${poolLabel} to ${targetName} (+${giveRes.credited}).`,
          MessageLogCategory.System
        );
      }
      return runningState;
    }

    default:
      return runningState;
  }
}
