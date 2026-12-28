/**
 * @file End-to-End Runtime D&D 3.5e Spell Cast Resolver.
 * Validates range, metamagic adjustments, and 5-tier action economy; expends spell slots;
 * executes `resolveCastPipeline`, saving throws, SR, AoE geometry, and damage/buff application.
 */

import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { consumeResourcePool } from '../../../core/ecs/ecs_lifecycle.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { triggerContagiousPoisonContactTransfer } from '../afflictions/affliction_contagion.ts';
import { triggerReactiveSpellAfflictions } from '../afflictions/affliction_reactive_magic.ts';
import { evaluateIncomingMagicOrPsionicReaction } from '../combat/immediate_reactions.ts';
import { consumeStolenArcanaEntry, findStolenArcanaEntryForSpellOrPower } from '../combat/steal_arcana_state.ts';
import {
  applyMagicPsionicDamageMitigation,
  resolveEffectiveResistanceAgainstEffect,
  rollResistancePenetrationCheck
} from './resistance_resolver.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import {
  ComponentType,
  type DamageComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type ReligionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState, toEntityId } from '../../../types/game-state.types.ts';
import type { ItemEffectActivationContext } from '../../../types/ruleset.types.ts';
import { evaluateActiveSpellAuraContributions } from './spell_aura_resolver.ts';
import { findPrimaryMeleeWeaponEntityId } from './channel_spell.ts';
import { beginSpellConcentration } from './concentration_lifecycle.ts';
import { resolveActorFormCastingCapability, validateAndConsumeSpellComponents } from './spell_cast_components.ts';
import { parseSpellDurationTurns } from './spell_duration.ts';
import {
  evaluateSpellEffectUnitsForTarget,
  evaluateSpellScalingRule,
  findActiveSpellAbilityEntry,
  projectSpellEffectTags
} from './spell_effects.ts';
import { applyResolvedSpellEffectsToTarget, buildScaledDiceExpression } from './spell_cast_effects.ts';
import { resolveItemConsumeSpecialAttackGrants } from '../combat/breath_weapon_resolver.ts';
import { CONSOLE_SETTLEMENT_TAG_PREFIX } from '../../../constants/protocol_keys.constants.ts';
import { evaluateSpellTurningInterception } from './spell_turning.ts';
import { applyPermanenceToActiveEffect } from './effect_lifecycle_resolver.ts';
import { executeWishLikeEffect } from './wish_effect_resolver.ts';
import { type DeferredEnemySpellCastContext, evaluateReactiveCounterspellInterrupt } from './counterspell_interrupt.ts';
import { resolveSpellEffectiveCasterLevel } from './spell_modifiers.ts';
import { resolveAttackRoll } from '../combat/attack_roll.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveActorMagicItemActivation } from '../equipment/magic_item_activation.ts';
import { DND35E_BASE_AC, resolveTypedModifiers } from '../modifiers.ts';
import {
  buildCasterTargetRelationalTags,
  collectEquippedArcaneSpellFailure,
  commitMetamagicSubstitutions,
  computeSpellRangeTiles,
  consumeSpellActionBudget,
  type DnD35SpellCastContext,
  enumerateSpellTargets,
  expendCasterSpellSlot,
  isCasterThreatenedInMelee,
  matchesTargetCategoryFilter,
  type MetamagicSubstitutionPlan,
  planMetamagicSubstitutions,
  summarizeMetamagic,
  validateMetamagicForSpell
} from './spell_cast_helpers.ts';
import { isHarmfulDnD35SpellEffectUnit, isOffensiveDnD35Spell } from './target_category_filter.ts';
import { resolveCastPipeline } from './spellcasting.ts';
import { isHostile } from '../../../utils/faction.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import {
  buildBypassTag,
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_SPELL_KEY,
  DND35E_STAT_TARGET,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY
} from '../constants/protocol_keys.constants.ts';
import { collectActiveClassAndDomainRuleOverrides, collectActiveFeatRuleOverrides } from '../level_ledger.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { breakWardsOnHostileAction, evaluateIncomingInteractionWards } from '../combat/interaction_ward_resolver.ts';
import { consumeArmedDeclaredRollBonus, tryExecuteDeclarativeRollReroll } from '../combat/roll_intervention.ts';
import {
  isClassCastingSuppressed,
  isSpellOpposedToActorAlignmentPolicy,
  resolveActorSaveDcBonusFromModifiers
} from '../combat/invariant_scaling.ts';
import { evaluateDiceExpression, rollD20 } from '../math/dice.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { evaluateAndSpendDnD35eXp } from '../progression/xp_expenditure.ts';
import { isRiderInFullMountCover } from '../ride_mount_resolver.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { measureFootprintToTileDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE, measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import {
  getDnD35EntityData,
  getDnD35ItemDefinition,
  getDnD35ItemsRegistry,
  setDnD35EntityData
} from '../srd_registry.ts';
import type { DnD35PendingSpellEcho } from '../types/dnd35e.types.ts';
import {
  type DnD35MetamagicDescriptor,
  type DnD35SystemContent,
  getDnD35SystemContent
} from '../types/dnd35e_system.types.ts';

import { isEntityInAntimagicZone } from './antimagic_zone.ts';

export { computeSpellRangeTiles, summarizeMetamagic, type DnD35SpellCastContext } from './spell_cast_helpers.ts';

/** Canonical spell descriptor -> actor immunity token(s) checked generically before SR/save. */
const SPELL_DESCRIPTOR_IMMUNITY_MAP: Readonly<Record<string, ReadonlyArray<string>>> = {
  sleep: [DND35E_IMMUNITY_KEY.Sleep],
  mind_affecting: [DND35E_IMMUNITY_KEY.MindAffecting],
  fear: ['fear'],
  death: [DND35E_IMMUNITY_KEY.DeathEffects, 'death'],
  death_effects: [DND35E_IMMUNITY_KEY.DeathEffects, 'death']
};

/** Canonical spell school -> actor immunity token(s) checked generically before SR/save. */
const SPELL_SCHOOL_IMMUNITY_MAP: Readonly<Record<string, ReadonlyArray<string>>> = {
  divination: ['divination'],
  enchantment: ['enchantment']
};

/** Canonical spell subschool -> actor immunity token(s) checked generically before SR/save. */
const SPELL_SUBSCHOOL_IMMUNITY_MAP: Readonly<Record<string, ReadonlyArray<string>>> = {
  phantasm: [DND35E_IMMUNITY_KEY.Phantasm],
  charm: ['charm', 'charms'],
  compulsion: ['compulsion'],
  scrying: ['scrying', 'divination']
};

/**
 * Returns the first matching canonical immunity token blocking a spell based on its
 * `descriptors`, `school`, and `subschool`, or `undefined` if the target is not immune.
 */
function findBlockingSpellImmunityKey(
  descriptors: ReadonlyArray<string>,
  school: string | undefined,
  subschool: string | undefined,
  targetImmunities: ReadonlyArray<string>,
  targetSelfTags: ReadonlyArray<string>
): string | undefined {
  for (const desc of descriptors) {
    const mapped = SPELL_DESCRIPTOR_IMMUNITY_MAP[desc];
    if (!mapped) continue;
    for (const key of mapped) {
      if (hasActorImmunity(targetImmunities, targetSelfTags, key)) return key;
    }
  }
  if (school !== undefined) {
    const mappedSchool = SPELL_SCHOOL_IMMUNITY_MAP[school];
    if (mappedSchool) {
      for (const key of mappedSchool) {
        if (hasActorImmunity(targetImmunities, targetSelfTags, key)) return key;
      }
    }
  }
  if (subschool !== undefined) {
    const mappedSub = SPELL_SUBSCHOOL_IMMUNITY_MAP[subschool];
    if (mappedSub) {
      for (const key of mappedSub) {
        if (hasActorImmunity(targetImmunities, targetSelfTags, key)) return key;
      }
    }
  }
  return undefined;
}

/**
 * Executes a D&D 3.5e spell cast end-to-end against `targetPos`, returning the updated
 * `GameState` and whether an action/turn was consumed.
 */
export function executeDnD35eSpellCast(
  state: GameState,
  casterId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  castContext: DnD35SpellCastContext
): { readonly state: GameState; readonly success: boolean } {
  if (isRiderInFullMountCover(state, casterId)) {
    return {
      state: addMessage(
        state,
        'You cannot cast spells while hanging alongside your mount for Cover (Ride DC 15). Emerge from cover or use Epic Attack from Cover (Ride DC 60).',
        MessageLogCategory.System
      ),
      success: false
    };
  }
  if (isEntityInAntimagicZone(state, casterId)) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Antimagic',
        logMessage: 'Spellcasting is suppressed inside an antimagic field or cone.',
        dedupeKey: `${casterId}:spell:antimagic`
      }),
      success: false
    };
  }

  const sysContent = getDnD35SystemContent(state.campaign);
  const effectiveSpellId = castContext.convertedSpellId ?? castContext.spellId;
  const spell = sysContent?.spells?.[effectiveSpellId];
  const casterPos = getComponent(state, casterId, ComponentType.Position) as PositionComponent | undefined;
  const casterDag = evaluateDnD35eEntityDAG(state, casterId);

  if (!spell || !casterPos || !casterDag) {
    return {
      state: addMessage(state, `Unknown spell: ${effectiveSpellId}`, MessageLogCategory.System),
      success: false
    };
  }

  if (spell.minSettlementCategoryId !== undefined) {
    const minSettlementTag = `${CONSOLE_SETTLEMENT_TAG_PREFIX.MinCategory}${spell.minSettlementCategoryId}`;
    if (!casterDag.selfTags.includes(minSettlementTag)) {
      return {
        state: reportActorActionBlocked(state, casterId, {
          headText: 'Settlement Too Small',
          logMessage: `Cannot cast ${spell.name}: requires a settlement of at least "${spell.minSettlementCategoryId}" scale.`
        }),
        success: false
      };
    }
  }
  if (spell.castCondition !== undefined && !matchesEntityTagCondition(spell.castCondition, casterDag.selfTags)) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Condition Unmet',
        logMessage: `Cannot cast ${spell.name}: required casting conditions are not met.`
      }),
      success: false
    };
  }

  const isSla = castContext.isSpellLikeAbility === true;
  const book = isSla ? undefined : (casterDag.dndData.spellbooksByClass ?? {})[castContext.classId];
  const stolenSpellEntry = !isSla
    ? findStolenArcanaEntryForSpellOrPower(casterDag.dndData, spell.id, state.globalTurn, 'spell')
    : undefined;
  const useStolenSpell = !isSla && !book && stolenSpellEntry !== undefined;
  if (!isSla && !book && !useStolenSpell) {
    return {
      state: addMessage(state, 'No matching spellbook class found.', MessageLogCategory.System),
      success: false
    };
  }

  if (book && isClassCastingSuppressed(casterDag.dndData, book.classId)) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Casting Lost',
        logMessage: `Cannot cast ${spell.name}: ${book.classId} spellcasting is suppressed by a violated oath or patron code.`
      }),
      success: false
    };
  }

  const castingClassDef = book ? sysContent?.classes[book.classId] : undefined;
  if (book && castingClassDef?.forbidOpposedAlignmentSpells && spell.descriptors.length > 0) {
    const religion = getComponent(state, casterId, ComponentType.Religion) as ReligionComponent | undefined;
    const effectiveDeityId = religion?.deityOrPatronId ?? casterDag.dndData.deityId;
    const deityDef = effectiveDeityId ? sysContent?.deities?.[effectiveDeityId] : undefined;
    const policyCheck = isSpellOpposedToActorAlignmentPolicy(
      spell,
      casterDag.dndData.alignment,
      castingClassDef,
      deityDef?.deityAlignment
    );
    if (!policyCheck.allowed) {
      return {
        state: reportActorActionBlocked(state, casterId, {
          headText: 'Opposed Ethos',
          logMessage: `Cannot cast ${spell.name}: ${policyCheck.reason ?? 'opposed alignment descriptor'}.`
        }),
        success: false
      };
    }
  }

  const baseSpellLevel =
    castContext.spellLevel ??
    (book ? (spell.levelByClass[book.classId] ?? book.expandedSpellLevels?.[spell.id]) : undefined) ??
    spell.level;
  const subPlan: MetamagicSubstitutionPlan =
    isSla || !book
      ? {
          ok: true,
          effectiveMetamagicFeatIds: [],
          slotFreeFeatIds: new Set<string>(),
          poolSpends: []
        }
      : planMetamagicSubstitutions(state, casterId, castContext, baseSpellLevel, book, sysContent);
  if (!subPlan.ok) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: subPlan.shortLabel ?? 'No Uses',
        logMessage: subPlan.reason ?? 'Metamagic substitution failed.'
      }),
      success: false
    };
  }
  if (!isSla) {
    const metaValidation = validateMetamagicForSpell(spell, subPlan.effectiveMetamagicFeatIds, sysContent);
    if (!metaValidation.valid) {
      return {
        state: reportActorActionBlocked(state, casterId, {
          headText: 'Invalid Metamagic',
          logMessage: metaValidation.reason ?? 'Metamagic cannot modify this spell.'
        }),
        success: false
      };
    }
  }

  const meta = summarizeMetamagic(
    subPlan.effectiveMetamagicFeatIds,
    sysContent,
    subPlan.slotFreeFeatIds,
    subPlan.noCastingTimeIncreaseFeatIds
  );
  const casterMods = casterDag.statModifiers ?? casterDag.dndData.statModifiers ?? [];
  const castingTradition = castingClassDef?.castingTradition;
  const spellEffectTags = projectSpellEffectTags(spell, meta.flags, {
    ...(castingTradition !== undefined && castingTradition !== 'none' ? { castingTradition } : {}),
    ...(isSla ? { classificationOverride: 'sp' } : {})
  });
  const casterChassis = aggregateProgressionChassis(casterDag.dndData.tracks, 0);
  const effectiveCasterLevel =
    castContext.casterLevelOverride !== undefined
      ? Math.max(1, castContext.casterLevelOverride)
      : useStolenSpell && stolenSpellEntry !== undefined
        ? Math.max(1, stolenSpellEntry.casterOrManifesterLevel)
        : resolveSpellEffectiveCasterLevel(spell, book!.effectiveCasterLevel, casterMods, {
            casterSelfTags: casterDag.selfTags,
            metamagic: meta.flags,
            actorTotalHd: casterChassis.totalHD,
            castingClassId: book!.classId,
            ...(castingTradition !== undefined && castingTradition !== 'none' ? { castingTradition } : {})
          });
  const dcMods = casterMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
  const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');
  const sanctumLevelDelta = meta.locationCondition?.requiresSanctum
    ? casterDag.dndData.sanctumAreaId === state.currentAreaId
      ? meta.locationCondition.inSanctumEffectiveLevelDelta
      : meta.locationCondition.outOfSanctumEffectiveLevelDelta
    : 0;
  const dcBonus =
    resolveTypedModifiers(dcMods, {
      selfTags: casterDag.selfTags,
      effectTags: spellEffectTags
    }) + sanctumLevelDelta;
  const spellPenetrationBonus = resolveTypedModifiers(srPenMods, {
    selfTags: casterDag.selfTags,
    effectTags: spellEffectTags
  });

  const maxRangeTiles = computeSpellRangeTiles(
    spell.range,
    effectiveCasterLevel,
    meta.rangeMultiplier,
    meta.flags.projectTouch
  );
  const casterW = Math.max(1, casterPos.footprintWidth ?? 1);
  const casterH = Math.max(1, casterPos.footprintHeight ?? 1);
  const casterZ = casterPos.z ?? 0;
  const targetZ = targetPos.z ?? casterZ;
  let minDistanceFt = measureFootprintToTileDistanceFt(
    casterPos.x,
    casterPos.y,
    casterW,
    casterH,
    targetPos.x,
    targetPos.y
  );
  if (casterZ !== targetZ) {
    minDistanceFt = Math.max(
      minDistanceFt,
      measureDnD35Distance3DFt(casterPos.x, casterPos.y, casterZ, targetPos.x, targetPos.y, targetZ)
    );
  }
  const targetOccupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetZ);
  for (const occId of targetOccupants) {
    const occPos = getComponent(state, occId, ComponentType.Position) as PositionComponent | undefined;
    if (occPos) {
      const d = measureDnD35Distance3DFt(casterPos.x, casterPos.y, casterZ, occPos.x, occPos.y, occPos.z ?? 0);
      if (d < minDistanceFt) minDistanceFt = d;
    }
  }
  const distTiles = Math.round(minDistanceFt / FEET_PER_GRID_SQUARE);
  const hasOtherLivingTargetAtTile = targetOccupants.some(
    (id) => id !== casterId && getComponent(state, id, ComponentType.Fighter) !== undefined
  );
  const isUnlimitedDestinationTransit = spell.effectUnits.some(
    (u) =>
      u.type === 'planar_transit' &&
      (u.transitKind === 'long_range_teleport' || (u.transitKind === 'plane_shift' && !hasOtherLivingTargetAtTile))
  );
  if (spell.range !== 'personal' && !isUnlimitedDestinationTransit && distTiles > maxRangeTiles) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Out of Range',
        logMessage: `${spell.name} is out of range (${distTiles} > ${maxRangeTiles} tiles).`
      }),
      success: false
    };
  }

  const poolComp = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  let matchedMetamagicPoolId: string | undefined;
  if (sysContent && poolComp) {
    const matchesMetamagicSource = (
      entry:
        | {
            readonly ruleOverrides?: ReadonlyArray<{ readonly ruleKey: string; readonly value: unknown }> | undefined;
            readonly grantedTags?: ReadonlyArray<string> | undefined;
            readonly resourcePool?: { readonly poolId: string } | undefined;
          }
        | undefined
    ): string | undefined => {
      if (!entry) return undefined;
      const hasRule =
        (entry.ruleOverrides ?? []).some(
          (r) => r.ruleKey === DND35E_RULE_KEY.SpontaneousMetamagicNoTimeIncrease && r.value === true
        ) || (entry.grantedTags ?? []).includes(DND35E_TRAIT_TAG.MetamagicSpecialist);
      if (!hasRule || !entry.resourcePool) return undefined;
      return poolComp.pools[entry.resourcePool.poolId] !== undefined ? entry.resourcePool.poolId : undefined;
    };
    for (const track of casterDag.dndData.tracks) {
      if (track.levels <= 0) continue;
      const cls = sysContent.classes[track.trackId];
      if (!cls) continue;
      for (const fDetail of Object.values(cls.featureDetails)) {
        matchedMetamagicPoolId = matchesMetamagicSource(fDetail);
        if (matchedMetamagicPoolId) break;
      }
      if (matchedMetamagicPoolId) break;
    }
    if (!matchedMetamagicPoolId) {
      for (const fid of casterDag.dndData.feats ?? []) {
        const fDef = sysContent.feats[fid] ?? sysContent.feats[fid.split(':')[0] ?? fid];
        matchedMetamagicPoolId = matchesMetamagicSource(fDef?.effectBundle);
        if (matchedMetamagicPoolId) break;
      }
    }
  }
  const metamagicPool = matchedMetamagicPoolId ? poolComp?.pools[matchedMetamagicPoolId] : undefined;
  const hasMetamagicSpecialistTrait =
    casterDag.selfTags.includes(DND35E_TRAIT_TAG.MetamagicSpecialist) ||
    (casterDag.ruleOverrides?.some(
      (r) => r.ruleKey === DND35E_RULE_KEY.SpontaneousMetamagicNoTimeIncrease && r.value === true
    ) ??
      false);
  const shouldUseMetamagicSpecialist =
    !isSla &&
    book?.castingMode === 'spontaneous' &&
    (meta.hasTimeIncreasingNonQuickenMetamagic ?? meta.hasNonQuickenMetamagic) &&
    !meta.isQuickened &&
    hasMetamagicSpecialistTrait &&
    metamagicPool !== undefined &&
    metamagicPool.current >= 1;

  const effectiveBudget =
    casterDag.dndData.actionBudget ??
    (state.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(state, casterId) : undefined);

  let directQuickenMax = 0;
  for (const mod of casterMods) {
    if (mod.targetStat !== 'quicken_max_spell_level') continue;
    if (mod.condition && !matchesEntityTagCondition(mod.condition, undefined, spellEffectTags, casterDag.selfTags)) {
      continue;
    }
    if (mod.value > directQuickenMax) {
      directQuickenMax = mod.value;
    }
  }
  const auraQuickenMax = evaluateActiveSpellAuraContributions(state, casterId, casterDag.selfTags).quickenMaxSpellLevel;
  const grantedQuickenMax = Math.max(directQuickenMax, auraQuickenMax);
  const effectiveSpellLevel = baseSpellLevel + meta.slotBump;
  const useGrantedQuicken =
    !isSla &&
    !meta.isQuickened &&
    grantedQuickenMax > 0 &&
    effectiveSpellLevel <= grantedQuickenMax &&
    (effectiveBudget === undefined || effectiveBudget.swiftRemaining >= 1);

  const casterRules = [
    ...collectActiveFeatRuleOverrides(
      casterDag.dndData.feats ?? [],
      sysContent?.feats,
      casterDag.dndData.suppressedBundleIds ?? [],
      casterDag.selfTags
    ),
    ...collectActiveClassAndDomainRuleOverrides(
      casterDag.dndData.tracks,
      casterDag.dndData.selectedAcfs ?? [],
      casterDag.dndData.domains ?? [],
      sysContent?.classes,
      sysContent?.domains,
      casterDag.dndData.suppressedBundleIds ?? [],
      casterDag.selfTags,
      casterDag.dndData.tradedDomainPowers ?? []
    )
  ];
  if (!isSla && spell.classification !== 'sp') {
    const needsVerbal = spell.components.verbal && !meta.flags.silent;
    const needsSomatic = spell.components.somatic && !meta.flags.still;
    if (needsVerbal || needsSomatic) {
      const formCap = resolveActorFormCastingCapability(state, casterId, casterDag.selfTags, casterRules, sysContent);
      const blockedReasons: string[] = [];
      if (needsVerbal && !formCap.canSpeakVerbal) blockedReasons.push('verbal');
      if (needsSomatic && !formCap.canPerformSomatic) blockedReasons.push('somatic');
      if (blockedReasons.length > 0) {
        const formDesc = formCap.blockingFormLabel ? ` (${formCap.blockingFormLabel} form)` : '';
        return {
          state: reportActorActionBlocked(state, casterId, {
            headText: 'Form Restricted',
            logMessage: `Cannot cast ${spell.name}${formDesc}: current physical form cannot provide ${blockedReasons.join(' and ')} components.`
          }),
          success: false
        };
      }
    }
  }
  const hasRapidSpontaneousDomainCasting = casterRules.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.RapidSpontaneousDomainCasting && r.value === true
  );
  const isSpontaneousDomainConversion =
    !isSla &&
    castContext.convertedSpellId !== undefined &&
    casterDag.dndData.spontaneousDomainId !== undefined &&
    spell.levelByDomain?.[casterDag.dndData.spontaneousDomainId] !== undefined;
  let effectiveCastingTime = castContext.actionTimeOverride ?? spell.castingTime;
  if (!isSla && hasRapidSpontaneousDomainCasting && isSpontaneousDomainConversion) {
    if (effectiveCastingTime === 'full_round' || effectiveCastingTime === '1_round') {
      effectiveCastingTime = 'standard';
    } else if (effectiveCastingTime === 'standard') {
      effectiveCastingTime = 'swift';
    }
  }
  const effectiveMetaForBudget =
    useGrantedQuicken || (effectiveCastingTime === 'swift' && !meta.isQuickened)
      ? { ...meta, isQuickened: true }
      : meta;

  const actionRes: ReturnType<typeof consumeSpellActionBudget> = castContext.bypassActionCost
    ? { allowed: true, ...(effectiveBudget !== undefined ? { budget: effectiveBudget } : {}) }
    : consumeSpellActionBudget(
        effectiveBudget,
        effectiveCastingTime,
        !isSla && book?.castingMode === 'spontaneous',
        effectiveMetaForBudget,
        shouldUseMetamagicSpecialist || (hasRapidSpontaneousDomainCasting && isSpontaneousDomainConversion)
      );
  if (!actionRes.allowed) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: actionRes.shortLabel ?? 'No Action',
        logMessage: actionRes.reason ?? 'Cannot cast spell right now.'
      }),
      success: false
    };
  }

  const rawCasterDndPre = getDnD35EntityData(state, casterId);
  if (!isSla) {
    for (const cost of spell.components.casterCosts ?? []) {
      if (cost.costType === 'ability_sacrifice' && cost.timing === 'on_cast') {
        const abState = rawCasterDndPre.abilityScores[cost.ability];
        const effScore =
          abState.base === null
            ? null
            : abState.base + abState.inherentBonus - abState.damage - abState.drain - abState.tempPenalty;
        if (effScore === null || effScore <= 1) {
          return {
            state: reportActorActionBlocked(state, casterId, {
              headText: 'Low Ability Score',
              logMessage: `${spell.name} requires a ${cost.ability.toUpperCase()} sacrifice the caster cannot pay.`
            }),
            success: false
          };
        }
      }
    }
  }

  const compDryRun = validateAndConsumeSpellComponents(state, casterId, spell, casterRules, {
    dryRun: true,
    isSpellLikeAbility: isSla || spell.classification === 'sp'
  });
  if (!compDryRun.ok) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: compDryRun.shortLabel ?? 'Missing Component',
        logMessage: compDryRun.reason ?? `${spell.name} requires material or focus components.`
      }),
      success: false
    };
  }

  let totalXpCost = isSla || spell.wishDescriptor !== undefined ? 0 : (spell.components.xpCost ?? 0);
  if (!isSla) {
    for (const cost of spell.components.casterCosts ?? []) {
      if (cost.costType === 'xp') {
        totalXpCost += cost.xpAmount;
      }
    }
  }
  if (totalXpCost > 0) {
    const xpDryRun = evaluateAndSpendDnD35eXp(state, casterId, totalXpCost, spell.name, { dryRun: true });
    if (!xpDryRun.ok) {
      return {
        state: reportActorActionBlocked(state, casterId, {
          headText: 'Insufficient XP',
          logMessage: xpDryRun.reason ?? `${spell.name} requires ${totalXpCost} XP above your level floor.`
        }),
        success: false
      };
    }
  }

  let effectiveStolenEntry = useStolenSpell ? stolenSpellEntry : undefined;
  let slotRes =
    isSla || castContext.bypassSlotSpend || !book
      ? { ok: true as const, updatedBook: book }
      : expendCasterSpellSlot(book, spell, castContext, meta.slotBump, state, casterId, sysContent);
  if (!slotRes.ok && stolenSpellEntry !== undefined) {
    effectiveStolenEntry = stolenSpellEntry;
    slotRes = { ok: true as const, updatedBook: book };
  }
  if (!slotRes.ok) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'No Spell Slots',
        logMessage: slotRes.reason ?? 'No slot available.'
      }),
      success: false
    };
  }

  const rawCasterDnd = getDnD35EntityData(state, casterId);
  const nextCasterAbilities = { ...rawCasterDnd.abilityScores };
  const costMsgs: string[] = [];
  if (!isSla) {
    for (const cost of spell.components.casterCosts ?? []) {
      if (cost.costType !== 'ability_sacrifice' || cost.timing !== 'on_cast') continue;
      const abCur = nextCasterAbilities[cost.ability];
      if (abCur.base === null) continue;
      const rollAmt = Math.max(1, evaluateDiceExpression(cost.diceFormula).total);
      nextCasterAbilities[cost.ability] = {
        ...abCur,
        ...(cost.harmKind === 'damage'
          ? { damage: abCur.damage + rollAmt }
          : cost.harmKind === 'penalty'
            ? { tempPenalty: abCur.tempPenalty + rollAmt }
            : { drain: abCur.drain + rollAmt })
      };
      costMsgs.push(`${spell.name}: Caster sacrifices ${rollAmt} ${cost.ability.toUpperCase()} ${cost.harmKind}.`);
    }
  }

  let runningState = setDnD35EntityData(state, casterId, {
    ...rawCasterDnd,
    abilityScores: nextCasterAbilities,
    ...(book !== undefined && slotRes.updatedBook !== undefined
      ? {
          spellbooksByClass: {
            ...(rawCasterDnd.spellbooksByClass ?? {}),
            [castContext.classId]: slotRes.updatedBook
          }
        }
      : {}),
    ...(actionRes.budget !== undefined ? { actionBudget: actionRes.budget } : {})
  });
  runningState = validateAndConsumeSpellComponents(runningState, casterId, spell, casterRules, {
    dryRun: false,
    isSpellLikeAbility: isSla || spell.classification === 'sp'
  }).state;
  if (totalXpCost > 0) {
    runningState = evaluateAndSpendDnD35eXp(runningState, casterId, totalXpCost, spell.name, { dryRun: false }).state;
  }
  for (const cm of costMsgs) {
    runningState = addMessage(runningState, cm, MessageLogCategory.System);
  }
  runningState = commitMetamagicSubstitutions(runningState, casterId, subPlan);
  if (effectiveStolenEntry) {
    runningState = consumeStolenArcanaEntry(runningState, casterId, effectiveStolenEntry.id);
  }

  if (useGrantedQuicken) {
    runningState = addMessage(
      runningState,
      `Quickened casting grant lets ${spell.name} be cast as a Swift action.`,
      MessageLogCategory.System
    );
  }

  if (shouldUseMetamagicSpecialist && matchedMetamagicPoolId) {
    const poolRes = consumeResourcePool(runningState, casterId, matchedMetamagicPoolId, 1);
    runningState = poolRes.state;
    runningState = addMessage(
      runningState,
      `${metamagicPool?.label ?? 'Metamagic Specialist'}: Spontaneous metamagic cast as standard action.`,
      MessageLogCategory.CombatHit
    );
  }

  const govAbilityId = isSla || !book ? (castContext.slaSaveAbilityId ?? 'cha') : book.governingAbility;
  const saveDcAbilityId =
    isSla || !book ? (castContext.slaSaveAbilityId ?? 'cha') : (book.saveDcAbility ?? book.governingAbility);
  const govAbState = casterDag.dagResult.effectiveAbilities[govAbilityId];
  const govAbScore =
    govAbState.base === null
      ? 10
      : Math.max(
          0,
          govAbState.base + govAbState.inherentBonus - govAbState.damage - govAbState.drain - govAbState.tempPenalty
        );
  const govAbMod = casterDag.dagResult.effectiveAbilityModifiers[saveDcAbilityId];
  const asfPercent =
    isSla || !book
      ? 0
      : book.castingTradition === 'arcane'
        ? collectEquippedArcaneSpellFailure(runningState, casterId, casterDag.ruleOverrides)
        : 0;

  const isThreatened =
    !meta.isQuickened &&
    !effectiveMetaForBudget.isQuickened &&
    effectiveCastingTime !== 'swift' &&
    effectiveCastingTime !== 'immediate' &&
    isCasterThreatenedInMelee(runningState, casterId, casterPos);
  const defensiveEffectTags = ['cast_defensively'];
  if (casterDag.selfTags.includes('condition:grappled')) defensiveEffectTags.push('condition:grappled');
  if (casterDag.selfTags.includes('condition:pinned')) defensiveEffectTags.push('condition:pinned');
  const defensiveDag =
    isThreatened || defensiveEffectTags.length > 1
      ? (evaluateDnD35eEntityDAG(runningState, casterId, { effectTags: defensiveEffectTags }) ?? casterDag)
      : casterDag;
  const concRes = defensiveDag.resolvedSkills['concentration'];
  const concMod = concRes
    ? concRes.totalModifier
    : (defensiveDag.dndData.skillRanks['concentration'] ?? 0) + defensiveDag.dagResult.effectiveAbilityModifiers.con;

  const basePipe = resolveCastPipeline({
    classification: isSla ? 'sp' : spell.classification,
    spellLevel: spell.level,
    casterLevel: effectiveCasterLevel,
    keyAbilityScore: govAbScore,
    concentrationModifier: concMod,
    hasVerbalComponent: !isSla && spell.components.verbal && !meta.flags.silent,
    hasSomaticComponent: !isSla && spell.components.somatic && !meta.flags.still,
    arcaneSpellFailurePercent: asfPercent,
    isCasterDeafened: casterDag.dndData.conditions.includes('deafened'),
    castDefensively: isThreatened,
    dcBonus,
    saveDcAbilityModifier: govAbMod,
    spellPenetrationBonus
  });

  if (!basePipe.succeeded) {
    return {
      state: addMessage(
        runningState,
        `${spell.name} failed to cast (${basePipe.failureReason?.replace(/_/g, ' ')})!`,
        MessageLogCategory.CombatMiss
      ),
      success: true
    };
  }

  const castMsgCount = runningState.messages.length;
  const lastCastCount = castMsgCount > 0 ? (runningState.messages[castMsgCount - 1]?.count ?? 1) : 0;
  const castId = `cast_${runningState.globalTurn}_${castMsgCount}_${lastCastCount}_${spell.id}`;
  const chassis = aggregateProgressionChassis(casterDag.dndData.tracks, 0);

  const counterRes = evaluateReactiveCounterspellInterrupt(
    runningState,
    casterId,
    casterPos,
    spell,
    sysContent,
    undefined,
    {
      kind: 'enemy_spell',
      casterId,
      spellId: effectiveSpellId,
      targetX: targetPos.x,
      targetY: targetPos.y,
      targetZ,
      effectiveCasterLevel,
      govAbScore,
      govAbMod,
      concMod,
      dcBonus,
      spellPenetrationBonus,
      totalBab: casterDag.dagResult.effectiveBab ?? chassis.totalBab,
      castId
    }
  );
  if (counterRes.countered || counterRes.deferred) {
    return { state: counterRes.state, success: true };
  }

  return resolveSpellDeliveryAfterCounterspell({
    state: counterRes.state,
    casterId,
    casterPos,
    targetPos: { x: targetPos.x, y: targetPos.y, z: targetZ },
    spell,
    castId,
    effectiveCasterLevel,
    govAbScore,
    govAbMod,
    concMod,
    spellPenetrationBonus,
    totalBab: casterDag.dagResult.effectiveBab ?? chassis.totalBab,
    meta,
    castSpellLevel: Math.max(1, effectiveSpellLevel + sanctumLevelDelta),
    classId: book?.classId ?? castContext.classId,
    metamagicFeatIds: subPlan.effectiveMetamagicFeatIds,
    sanctumLevelDelta,
    ...(isSla ? { isSla: true } : {}),
    ...(castContext.fixedSaveDcOverride !== undefined ? { fixedSaveDcOverride: castContext.fixedSaveDcOverride } : {}),
    ...(castContext.metaDamageMultiplier !== undefined
      ? { metaDamageMultiplier: castContext.metaDamageMultiplier }
      : {}),
    ...(castContext.metaAlignmentDamageProfile !== undefined
      ? { metaAlignmentDamageProfile: castContext.metaAlignmentDamageProfile }
      : {}),
    ...(castContext.targetItemEntityId !== undefined ? { targetItemEntityId: castContext.targetItemEntityId } : {}),
    ...(castContext.subTarget !== undefined ? { subTarget: castContext.subTarget } : {}),
    ...(castContext.wishRequest !== undefined ? { wishRequest: castContext.wishRequest } : {}),
    ...(castContext.allowSelfTarget !== undefined ? { allowSelfTarget: castContext.allowSelfTarget } : {}),
    sysContent: sysContent ?? undefined
  });
}

/** Resumes a spell cast that paused at `evaluateReactiveCounterspellInterrupt` once the player declines to counterspell. */
export function resumeDeferredSpellCast(
  state: GameState,
  ctx: DeferredEnemySpellCastContext
): { readonly state: GameState; readonly success: boolean } {
  const sysContent = getDnD35SystemContent(state.campaign);
  const spell = sysContent?.spells?.[ctx.spellId];
  const casterPos = getComponent(state, ctx.casterId, ComponentType.Position) as PositionComponent | undefined;
  if (!spell || !casterPos) return { state, success: false };

  const meta = summarizeMetamagic(undefined, sysContent);
  return resolveSpellDeliveryAfterCounterspell({
    state,
    casterId: ctx.casterId,
    casterPos,
    targetPos: { x: ctx.targetX, y: ctx.targetY, z: ctx.targetZ },
    spell,
    castId: ctx.castId,
    effectiveCasterLevel: ctx.effectiveCasterLevel,
    govAbScore: ctx.govAbScore,
    govAbMod: ctx.govAbMod,
    concMod: ctx.concMod,
    spellPenetrationBonus: ctx.spellPenetrationBonus,
    totalBab: ctx.totalBab,
    meta,
    sysContent: sysContent ?? undefined
  });
}

function isPlacementOrFieldUnit(u: NonNullable<DnD35SystemContent>['spells'][string]['effectUnits'][number]): boolean {
  return (
    u.type === 'spatial_field' ||
    u.type === 'summon' ||
    u.type === 'terrain_sculpt' ||
    u.type === 'fluid_spawn' ||
    u.type === 'resurrection' ||
    u.type === 'corpse_commune' ||
    (u.type === 'planar_transit' && u.targetRole === 'caster')
  );
}

function resolveSpellDeliveryAfterCounterspell(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly casterPos: PositionComponent;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z: number };
  readonly spell: NonNullable<DnD35SystemContent>['spells'][string];
  readonly castId: string;
  readonly effectiveCasterLevel: number;
  readonly govAbScore: number;
  readonly govAbMod: number;
  readonly concMod: number;
  readonly spellPenetrationBonus: number;
  readonly totalBab: number;
  readonly meta: ReturnType<typeof summarizeMetamagic>;
  readonly castSpellLevel?: number | undefined;
  readonly classId?: string | undefined;
  readonly metamagicFeatIds?: ReadonlyArray<string> | undefined;
  readonly sanctumLevelDelta?: number | undefined;
  readonly isDelayedEcho?: boolean | undefined;
  readonly isSla?: boolean | undefined;
  readonly fixedSaveDcOverride?: number | undefined;
  readonly metaDamageMultiplier?: number | undefined;
  readonly metaAlignmentDamageProfile?: DnD35MetamagicDescriptor['alignmentDamageProfile'] | undefined;
  readonly targetItemEntityId?: EntityId | undefined;
  readonly subTarget?: DnD35SpellCastContext['subTarget'] | undefined;
  readonly wishRequest?: DnD35SpellCastContext['wishRequest'] | undefined;
  readonly allowSelfTarget?: boolean | undefined;
  readonly sysContent: DnD35SystemContent | undefined;
}): { readonly state: GameState; readonly success: boolean } {
  const {
    casterId,
    casterPos,
    targetPos,
    spell,
    castId,
    effectiveCasterLevel,
    govAbScore,
    govAbMod,
    concMod,
    totalBab,
    meta,
    sysContent
  } = params;
  const casterDag = evaluateDnD35eEntityDAG(params.state, casterId);
  if (!casterDag) return { state: params.state, success: false };

  let runningState = params.state;

  // Smiting Spell: imbue melee weapon with touch spell instead of discharging immediately.
  if (meta.imbueTouchIntoWeapon && spell.range === 'touch' && !params.isDelayedEcho) {
    const casterModsForDc = casterDag.statModifiers ?? casterDag.dndData.statModifiers ?? [];
    const dcModsForImbue = casterModsForDc.filter(
      (m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc'
    );
    const imbueTags = projectSpellEffectTags(spell, meta.flags, {
      ...(params.isSla === true ? { classificationOverride: 'sp' } : {})
    });
    const imbueDcBonus =
      resolveTypedModifiers(dcModsForImbue, { selfTags: casterDag.selfTags, effectTags: imbueTags }) +
      resolveActorSaveDcBonusFromModifiers(casterDag.dndData, sysContent, casterDag.selfTags, undefined, imbueTags) +
      (params.sanctumLevelDelta ?? 0);
    const saveDc = params.fixedSaveDcOverride ?? 10 + spell.level + govAbMod + imbueDcBonus;
    const weaponId = params.targetItemEntityId ?? findPrimaryMeleeWeaponEntityId(runningState, casterId);
    const latestCasterDnd = getDnD35EntityData(runningState, casterId);
    runningState = setDnD35EntityData(runningState, casterId, {
      ...latestCasterDnd,
      imbuedTouchSpell: {
        spellId: spell.id,
        classId: params.classId ?? '',
        casterLevel: effectiveCasterLevel,
        expiresTurn: (runningState.globalTurn ?? 0) + meta.imbueTouchIntoWeapon.maxHoldRounds,
        saveDc,
        ...(weaponId !== undefined ? { itemEntityId: weaponId } : {}),
        ...(params.metamagicFeatIds && params.metamagicFeatIds.length > 0
          ? { metamagicFeatIds: params.metamagicFeatIds }
          : {})
      }
    });
    runningState = addMessage(
      runningState,
      `Smiting Spell imbues your weapon with ${spell.name} (held ${meta.imbueTouchIntoWeapon.maxHoldRounds} rounds).`,
      MessageLogCategory.System
    );
    return { state: runningState, success: true };
  }

  const casterMods = casterDag.statModifiers ?? casterDag.dndData.statModifiers ?? [];
  const spellEffectTags = projectSpellEffectTags(spell, meta.flags, {
    ...(params.isSla === true ? { classificationOverride: 'sp' } : {})
  });
  const dcMods = casterMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
  const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');

  let sculptAoeOverride:
    | {
        readonly shape?: DnD35SystemContent['spells'][string]['aoeShape'] | undefined;
        readonly radiusFt?: number | undefined;
      }
    | undefined;
  if (meta.aoeShapeRemapOptions && meta.aoeShapeRemapOptions.length > 0) {
    const requestedShape = params.subTarget?.kind === 'spell_choice' ? params.subTarget.spellId : undefined;
    const chosen =
      (requestedShape ? meta.aoeShapeRemapOptions.find((o) => o.shape === requestedShape) : undefined) ??
      meta.aoeShapeRemapOptions[0];
    if (chosen) {
      sculptAoeOverride = { shape: chosen.shape, radiusFt: chosen.radiusFt };
    }
  }

  const targets = enumerateSpellTargets(
    runningState,
    casterId,
    casterPos,
    targetPos,
    spell,
    meta.areaMultiplier,
    meta.flags.judicious,
    sculptAoeOverride,
    effectiveCasterLevel,
    params.allowSelfTarget === true
  );
  runningState = addMessage(
    runningState,
    params.isDelayedEcho ? `Repeat Spell echoes ${spell.name}!` : `You cast ${spell.name}!`,
    MessageLogCategory.CombatHit
  );

  if (spell.wishDescriptor !== undefined) {
    const wishRes = executeWishLikeEffect({
      state: runningState,
      casterId,
      targetPos,
      effectId: spell.id,
      effectName: spell.name,
      descriptor: spell.wishDescriptor,
      casterOrManifesterLevel: effectiveCasterLevel,
      sourcePath: `spell:${spell.id}:${castId}`,
      request: params.wishRequest,
      duplicateSpell: (s, dupSpellId, dupClassId) => {
        const prevDnd = getDnD35EntityData(s, casterId);
        const dupRes = executeDnD35eSpellCast(
          prevDnd.actionBudget ? setDnD35EntityData(s, casterId, { ...prevDnd, actionBudget: undefined }) : s,
          casterId,
          targetPos,
          { classId: dupClassId, spellId: dupSpellId, bypassSlotSpend: true, casterLevelOverride: effectiveCasterLevel }
        );
        const afterDnd = getDnD35EntityData(dupRes.state, casterId);
        const restored = prevDnd.actionBudget
          ? setDnD35EntityData(dupRes.state, casterId, { ...afterDnd, actionBudget: prevDnd.actionBudget })
          : dupRes.state;
        return { state: restored, success: dupRes.success };
      }
    });
    return { state: wishRes.state, success: wishRes.success };
  }
  if (spell.effectLifecycle !== undefined) {
    const lifeTargetId = targets[0] ?? casterId;
    runningState = applyPermanenceToActiveEffect(
      runningState,
      casterId,
      lifeTargetId,
      spell.effectLifecycle,
      `spell:${spell.id}:${castId}`,
      { casterLevel: effectiveCasterLevel }
    ).state;
  }

  const placementUnits = spell.effectUnits.filter((u) => isPlacementOrFieldUnit(u));
  const casterSelfUnits = evaluateSpellEffectUnitsForTarget(spell, {
    casterSelfTags: casterDag.selfTags,
    targetTags: casterDag.selfTags,
    extraEffectTags: buildCasterTargetRelationalTags(runningState, casterId, casterId),
    metamagic: meta.flags,
    casterLevel: effectiveCasterLevel
  }).filter((u) => !isPlacementOrFieldUnit(u) && u.targetRole === 'caster');
  const immediateCasterUnits = casterSelfUnits.filter((u) => !u.requiresPrimaryTargetFail);
  const conditionalCasterUnits = casterSelfUnits.filter((u) => u.requiresPrimaryTargetFail === true);

  const effAlignmentProfile = params.metaAlignmentDamageProfile ?? meta.alignmentDamageProfile;

  if (placementUnits.length > 0) {
    const placementDcBonus =
      resolveTypedModifiers(dcMods, {
        selfTags: casterDag.selfTags,
        effectTags: spellEffectTags
      }) +
      resolveActorSaveDcBonusFromModifiers(
        casterDag.dndData,
        sysContent,
        casterDag.selfTags,
        undefined,
        spellEffectTags
      ) +
      (params.sanctumLevelDelta ?? 0);
    runningState = applyResolvedSpellEffectsToTarget({
      state: runningState,
      casterId,
      targetId: casterId,
      targetPos: { x: targetPos.x, y: targetPos.y, z: targetPos.z },
      spell,
      units: placementUnits,
      casterLevel: effectiveCasterLevel,
      castId,
      metamagic: meta.flags,
      casterAbilityMod: govAbMod,
      totalBab,
      saveResultByUnitId: {},
      sysContent,
      dcBonus: placementDcBonus,
      casterStatModifiers: casterDag.statModifiers,
      casterSelfTags: casterDag.selfTags,
      ...(params.metaDamageMultiplier !== undefined ? { damageMultiplier: params.metaDamageMultiplier } : {}),
      ...(effAlignmentProfile !== undefined ? { alignmentDamageProfile: effAlignmentProfile } : {}),
      ...(params.subTarget !== undefined ? { subTarget: params.subTarget } : {})
    });
  }

  const applyCasterUnits = (unitsToApply: ReadonlyArray<(typeof immediateCasterUnits)[number]>): void => {
    const casterSelfDcBonus =
      resolveTypedModifiers(dcMods, {
        selfTags: casterDag.selfTags,
        targetTags: casterDag.selfTags,
        effectTags: spellEffectTags
      }) +
      resolveActorSaveDcBonusFromModifiers(
        casterDag.dndData,
        sysContent,
        casterDag.selfTags,
        casterDag.selfTags,
        spellEffectTags
      );
    runningState = applyResolvedSpellEffectsToTarget({
      state: runningState,
      casterId,
      targetId: casterId,
      targetPos: { x: casterPos.x, y: casterPos.y },
      spell,
      units: unitsToApply,
      casterLevel: effectiveCasterLevel,
      castId,
      metamagic: meta.flags,
      casterAbilityMod: govAbMod,
      totalBab,
      saveResultByUnitId: {},
      sysContent,
      dcBonus: casterSelfDcBonus,
      casterStatModifiers: casterDag.statModifiers,
      casterSelfTags: casterDag.selfTags,
      ...(params.metaDamageMultiplier !== undefined ? { damageMultiplier: params.metaDamageMultiplier } : {}),
      ...(effAlignmentProfile !== undefined ? { alignmentDamageProfile: effAlignmentProfile } : {}),
      ...(params.subTarget !== undefined ? { subTarget: params.subTarget } : {})
    });
  };

  if (immediateCasterUnits.length > 0) {
    applyCasterUnits(immediateCasterUnits);
  }

  if (targets.length === 0 && placementUnits.length === 0 && casterSelfUnits.length === 0) {
    return {
      state: addMessage(runningState, `${spell.name} affects no creatures.`, MessageLogCategory.System),
      success: true
    };
  }

  let anyPrimaryTargetFailedSave = false;

  const reactiveCasterPos = getComponent(runningState, casterId, ComponentType.Position) as
    PositionComponent | undefined;
  runningState = triggerReactiveSpellAfflictions(runningState, {
    casterId,
    targetIds: [],
    spell,
    casterPos: reactiveCasterPos,
    targetPos
  }).state;

  for (const rawTargetId of targets) {
    if (rawTargetId !== casterId) {
      runningState = evaluateIncomingMagicOrPsionicReaction(runningState, rawTargetId, casterId).state;
    }

    let targetResolutionList: ReadonlyArray<{ readonly targetId: EntityId; readonly isReflected: boolean }> = [
      { targetId: rawTargetId, isReflected: false }
    ];
    if (rawTargetId !== casterId) {
      const turningRes = evaluateSpellTurningInterception({
        state: runningState,
        casterId,
        targetId: rawTargetId,
        spell,
        effectiveSpellLevel: params.castSpellLevel ?? Math.max(1, spell.level + meta.slotBump)
      });
      runningState = turningRes.state;
      if (
        turningRes.outcome === 'resonance_field' &&
        (turningRes.resonanceResult === 'drained' || turningRes.resonanceResult === 'rift_negated')
      ) {
        continue;
      }
      if (turningRes.outcome === 'resonance_field' && turningRes.resonanceResult === 'affects_both') {
        targetResolutionList = [
          { targetId: rawTargetId, isReflected: false },
          { targetId: casterId, isReflected: true }
        ];
      } else if (turningRes.outcome === 'reflected_full' || turningRes.outcome === 'partial_turn') {
        targetResolutionList = [{ targetId: turningRes.newTargetId, isReflected: true }];
      } else {
        targetResolutionList = [{ targetId: turningRes.newTargetId, isReflected: false }];
      }
    }

    for (const { targetId, isReflected } of targetResolutionList) {
      const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
      const hasExplicitCategories = (spell.targeting?.validTargetCategories?.length ?? 0) > 0;
      if (!targetDag && !hasExplicitCategories) continue;
      if (
        spell.aoeShape === 'single' &&
        spell.aoeRadiusFt <= 0 &&
        targetId !== casterId &&
        targetDag?.ruleOverrides?.some(
          (ov) => ov.ruleKey === DND35E_RULE_KEY.ImmuneToSingleTargetSpells && ov.value === true
        ) === true
      ) {
        runningState = addMessage(
          runningState,
          `Target is immune to single-target spells (${spell.name})!`,
          MessageLogCategory.CombatMiss
        );
        continue;
      }
      if (targetDag && targetId !== casterId && spell.savingThrow?.effect !== 'harmless') {
        const matchedImmunity = findBlockingSpellImmunityKey(
          spell.descriptors,
          spell.school,
          spell.subschool,
          targetDag.dndData.immunities,
          targetDag.selfTags
        );
        if (matchedImmunity !== undefined) {
          const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
          runningState = addMessage(
            runningState,
            `${targetName} is immune to ${spell.name} (${matchedImmunity})!`,
            MessageLogCategory.CombatMiss
          );
          continue;
        }
      }
      const isHostileSpell = isOffensiveDnD35Spell(spell, runningState.campaign.status);
      const spellHostilityTag = isHostileSpell ? DND35E_SPELL_KEY.TagSpellHostile : DND35E_SPELL_KEY.TagSpellHarmless;
      const relationalTags = buildCasterTargetRelationalTags(runningState, casterId, targetId);
      const targetEffectTags = Array.from(new Set([...spellEffectTags, ...relationalTags, spellHostilityTag]));
      if (targetDag && targetId !== casterId && spell.school === 'divination') {
        const divWardMods = (targetDag.statModifiers ?? []).filter(
          (m) => m.targetStat === DND35E_STAT_TARGET.DivinationWardDc
        );
        if (divWardMods.length > 0) {
          const wardDc = resolveTypedModifiers(divWardMods, {
            selfTags: targetDag.selfTags,
            targetTags: casterDag.selfTags,
            effectTags: targetEffectTags
          });
          if (wardDc > 0) {
            const clRoll = rollD20('caster_level_check', effectiveCasterLevel);
            if (clRoll.total < wardDc) {
              const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
              runningState = addMessage(
                runningState,
                `${targetName}'s ward foils ${spell.name} (CL check ${clRoll.total} vs DC ${wardDc})!`,
                MessageLogCategory.CombatMiss
              );
              continue;
            }
          }
        }
      }
      if (targetId !== casterId && !isReflected) {
        if (isHostileSpell) {
          runningState = breakWardsOnHostileAction(runningState, casterId, targetId);
        }
        const isTargetedSpell =
          spell.aoeShape === 'single' && (spell.aoeRadiusFt ?? 0) <= 0 && spell.targeting?.mode !== 'area';
        const isHostileTouchSpell =
          spell.range === 'touch' && spell.savingThrow?.effect !== 'harmless' && isHostileSpell;
        const spellWardKinds: Array<'targeted_spell' | 'melee_contact'> = [];
        if (isTargetedSpell) {
          spellWardKinds.push('targeted_spell');
        }
        if (isHostileTouchSpell) {
          spellWardKinds.push('melee_contact');
        }
        let wardBlockedSpell = false;
        for (const actionKind of spellWardKinds) {
          const wardRes = evaluateIncomingInteractionWards({
            state: runningState,
            actingEntityId: casterId,
            wardedEntityId: targetId,
            actionKind,
            effectTags: targetEffectTags
          });
          runningState = wardRes.state;
          if (wardRes.blocked) {
            wardBlockedSpell = true;
            break;
          }
        }
        if (wardBlockedSpell) continue;
      }
      const targetSr = targetDag
        ? resolveEffectiveResistanceAgainstEffect(runningState, targetId, 'magic', {
            targetDndData: targetDag.dndData,
            targetModifiers: targetDag.statModifiers,
            targetSelfTags: targetDag.selfTags,
            casterSelfTags: casterDag.selfTags,
            effectTags: targetEffectTags
          }).effectiveResistance
        : 0;
      if (spell.range === 'touch' && targetId !== casterId && !isReflected && !meta.imbueTouchIntoWeapon) {
        runningState = triggerContagiousPoisonContactTransfer({
          state: runningState,
          carrierId: casterId,
          recipientId: targetId,
          contactKind: 'touch_spell',
          bidirectional: true
        }).state;
      }
      if (!isReflected && targetId !== casterId) {
        runningState = triggerReactiveSpellAfflictions(runningState, {
          casterId,
          targetIds: [targetId],
          spell
        }).state;
      }
      if (
        spell.allowsSpellResistance &&
        targetSr > 0 &&
        (targetId !== casterId || isReflected || params.allowSelfTarget === true)
      ) {
        const targetSrPenBonus = resolveTypedModifiers(srPenMods, {
          selfTags: casterDag.selfTags,
          targetTags: targetDag?.selfTags,
          effectTags: targetEffectTags
        });
        const srCheck = resolveCastPipeline({
          classification: spell.classification,
          spellLevel: spell.level,
          casterLevel: effectiveCasterLevel,
          keyAbilityScore: govAbScore,
          concentrationModifier: concMod,
          targetSpellResistance: targetSr,
          spellPenetrationBonus: targetSrPenBonus
        });
        if (!srCheck.succeeded) {
          runningState = addMessage(
            runningState,
            `Target's Spell Resistance resists ${spell.name}!`,
            MessageLogCategory.CombatMiss
          );
          continue;
        }
      }

      const targetFighter = getComponent(runningState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
      const targetChassis = targetDag ? aggregateProgressionChassis(targetDag.dndData.tracks, 0) : undefined;
      const units = evaluateSpellEffectUnitsForTarget(spell, {
        casterSelfTags: casterDag.selfTags,
        targetTags: targetDag?.selfTags ?? [],
        extraEffectTags: relationalTags,
        metamagic: meta.flags,
        casterLevel: effectiveCasterLevel,
        ...(targetFighter ? { targetCurrentHp: targetFighter.hp } : {}),
        ...(targetChassis ? { targetHitDice: targetChassis.totalHD } : {})
      }).filter((u) => {
        if (isPlacementOrFieldUnit(u) || u.targetRole === 'caster') {
          return false;
        }
        if (u.validTargetCategories && u.validTargetCategories.length > 0) {
          if (!matchesTargetCategoryFilter(runningState, casterId, targetId, u.validTargetCategories)) return false;
        }
        if (isHarmfulDnD35SpellEffectUnit(u, spell.savingThrow, runningState.campaign.status)) {
          const unitDeliveryKind =
            spell.aoeRadiusFt > 0 ? AttackDeliveryKind.AreaEffect : AttackDeliveryKind.SingleTarget;
          const allowsSelfTarget =
            u.validTargetCategories?.includes('self') ??
            spell.targeting?.validTargetCategories?.includes('self') ??
            false;
          if (
            !canAttackHarmTarget(runningState, casterId, targetId, unitDeliveryKind, {
              isOffensive: true,
              skipAllies: meta.flags.judicious,
              isExplicitTarget: unitDeliveryKind === AttackDeliveryKind.SingleTarget,
              allowSelfHit:
                allowsSelfTarget || (unitDeliveryKind === AttackDeliveryKind.AreaEffect && spell.aoeShape !== 'cone')
            })
          ) {
            return false;
          }
        }
        return true;
      });

      const saveResultByUnitId: Record<string, boolean> = {};
      const topSave = spell.savingThrow;
      let contextualSaveTargetDag = undefined as typeof targetDag;
      const resolveSaveTargetDag = (): typeof targetDag => {
        if (!targetDag) return undefined;
        if (contextualSaveTargetDag !== undefined) return contextualSaveTargetDag;
        contextualSaveTargetDag =
          evaluateDnD35eEntityDAG(runningState, targetId, {
            effectTags: targetEffectTags,
            targetTags: casterDag.selfTags
          }) ?? targetDag;
        return contextualSaveTargetDag;
      };
      const targetDcBonus = resolveTypedModifiers(dcMods, {
        selfTags: casterDag.selfTags,
        targetTags: targetDag?.selfTags,
        effectTags: targetEffectTags
      });
      const nonlethalFeatDcBonus = resolveActorSaveDcBonusFromModifiers(
        casterDag.dndData,
        sysContent,
        casterDag.selfTags,
        targetDag?.selfTags,
        targetEffectTags
      );
      const effectiveSaveDC =
        params.fixedSaveDcOverride !== undefined
          ? params.fixedSaveDcOverride + targetDcBonus + nonlethalFeatDcBonus
          : 10 + spell.level + govAbMod + targetDcBonus + nonlethalFeatDcBonus + (params.sanctumLevelDelta ?? 0);

      const rollSaveWithOptionalReroll = (
        saveType: 'fort' | 'ref' | 'will',
        saveBonus: number,
        saveEffect?: 'negates' | 'half' | 'partial' | 'disbelief' | 'none' | 'harmless'
      ): boolean => {
        const saveRes = resolveActorSavingThrow({
          state: runningState,
          entityId: targetId,
          saveType,
          saveModifier: saveBonus,
          dc: effectiveSaveDC,
          saveEffect: saveEffect === 'harmless' ? 'none' : saveEffect,
          effectId: spell.id,
          effectTags: targetEffectTags,
          sourceEntityId: casterId
        });
        runningState = saveRes.state;
        return saveRes.success;
      };

      const canTargetRollSave = targetId !== casterId || isReflected;
      const skipsFriendlyHarmless = (eff: string | undefined): boolean =>
        eff === 'harmless' && !isHostile(runningState, casterId, targetId);
      if (
        topSave &&
        topSave.saveType !== 'none' &&
        canTargetRollSave &&
        targetDag &&
        !skipsFriendlyHarmless(topSave.effect)
      ) {
        const saveDag = resolveSaveTargetDag();
        saveResultByUnitId['top_level'] = rollSaveWithOptionalReroll(
          topSave.saveType,
          saveDag!.dagResult.saves[topSave.saveType] + (topSave.saveModifier ?? 0),
          topSave.effect
        );
      }
      for (const u of units) {
        const uSave = u.savingThrow ?? topSave;
        if (
          uSave &&
          uSave.saveType !== 'none' &&
          canTargetRollSave &&
          targetDag &&
          !skipsFriendlyHarmless(uSave.effect)
        ) {
          const sharesTopSave =
            saveResultByUnitId['top_level'] !== undefined &&
            (u.savingThrow === undefined ||
              (topSave !== undefined &&
                u.savingThrow.saveType === topSave.saveType &&
                (u.savingThrow.saveModifier ?? 0) === (topSave.saveModifier ?? 0)));
          if (sharesTopSave) {
            saveResultByUnitId[u.unitId] = saveResultByUnitId['top_level']!;
          } else {
            const saveDag = resolveSaveTargetDag();
            saveResultByUnitId[u.unitId] = rollSaveWithOptionalReroll(
              uSave.saveType,
              saveDag!.dagResult.saves[uSave.saveType] + (uSave.saveModifier ?? 0),
              uSave.effect
            );
          }
        }
      }

      runningState = applyResolvedSpellEffectsToTarget({
        state: runningState,
        casterId,
        targetId,
        targetPos,
        spell,
        units,
        casterLevel: effectiveCasterLevel,
        castId,
        metamagic: meta.flags,
        casterAbilityMod: govAbMod,
        totalBab,
        saveResultByUnitId,
        sysContent,
        dcBonus: targetDcBonus + nonlethalFeatDcBonus + (params.sanctumLevelDelta ?? 0),
        effectiveSaveDc: effectiveSaveDC,
        casterStatModifiers: casterDag.statModifiers,
        casterSelfTags: casterDag.selfTags,
        ...(meta.damageConversion !== undefined ? { damageConversion: meta.damageConversion } : {}),
        ...(effAlignmentProfile !== undefined ? { alignmentDamageProfile: effAlignmentProfile } : {}),
        ...(params.metaDamageMultiplier !== undefined ? { damageMultiplier: params.metaDamageMultiplier } : {}),
        ...(params.targetItemEntityId !== undefined ? { targetItemEntityId: params.targetItemEntityId } : {}),
        ...(params.subTarget !== undefined ? { subTarget: params.subTarget } : {})
      });
      if (targetId !== casterId && units.some((u) => saveResultByUnitId[u.unitId] !== true)) {
        anyPrimaryTargetFailedSave = true;
      }
    }
  }

  if (anyPrimaryTargetFailedSave && conditionalCasterUnits.length > 0) {
    applyCasterUnits(conditionalCasterUnits);
  }

  runningState = processDnD35eDamage(runningState);

  if (spell.duration.toLowerCase().includes('concentration') && !params.isDelayedEcho) {
    const parsedConc = parseSpellDurationTurns(spell.duration, effectiveCasterLevel, {
      extend: meta.flags.extend === true,
      persistent: meta.flags.persistent === true
    });
    runningState = beginSpellConcentration(runningState, casterId, {
      castId,
      spellId: spell.id,
      spellLevel: params.castSpellLevel ?? spell.level,
      spellName: spell.name,
      sourcePath: `spell:${spell.id}:${castId}`,
      casterLevel: effectiveCasterLevel,
      ...(parsedConc.durationTurns > 0 ? { maxDurationTurns: parsedConc.durationTurns } : {})
    });
  }

  if (meta.delayedEcho && !params.isDelayedEcho) {
    const casterDndAfter = getDnD35EntityData(runningState, casterId);
    const firstAliveTarget = targets.find((id) => id !== casterId);
    const nextEcho: DnD35PendingSpellEcho = {
      castId,
      spellId: spell.id,
      classId: params.classId ?? '',
      casterLevel: Math.max(1, effectiveCasterLevel + meta.delayedEcho.echoCasterLevelDelta),
      targetPos,
      ...(firstAliveTarget !== undefined ? { targetEntityId: firstAliveTarget } : {}),
      triggerTurn: (runningState.globalTurn ?? 0) + meta.delayedEcho.delayRounds,
      remainingTriggers: 1,
      ...(params.metamagicFeatIds && params.metamagicFeatIds.length > 0
        ? { metamagicFeatIds: params.metamagicFeatIds }
        : {})
    };
    runningState = setDnD35EntityData(runningState, casterId, {
      ...casterDndAfter,
      pendingSpellEchoes: [...(casterDndAfter.pendingSpellEchoes ?? []), nextEcho]
    });
  }

  if (!params.isDelayedEcho && !params.isSla) {
    const casterDndAfter = getDnD35EntityData(runningState, casterId);
    runningState = setDnD35EntityData(runningState, casterId, {
      ...casterDndAfter,
      lastCastSpellId: spell.id,
      lastCastSpellCl: effectiveCasterLevel,
      lastCastSpellTurn: runningState.globalTurn ?? 0
    });
  }

  return { state: runningState, success: true };
}

/**
 * Fires any due *Repeat Spell* (`pendingSpellEchoes`) scheduled for `casterId` at turn start (`B3.4`).
 * Pops due echoes before invocation to ensure idempotency across recursive or re-entrant turn ticks.
 *
 * @param state Current immutable GameState.
 * @param casterId Actor whose turn is starting.
 * @returns Updated GameState.
 */
export function processPendingSpellEchoesOnTurnStart(state: GameState, casterId: EntityId): GameState {
  if (!state.entities.includes(casterId)) return state;
  const casterDnd = getDnD35EntityData(state, casterId);
  const echoes = casterDnd.pendingSpellEchoes ?? [];
  if (echoes.length === 0) return state;

  const currentTurn = state.globalTurn ?? 0;
  const dueEchoes = echoes.filter((e) => e.triggerTurn <= currentTurn);
  if (dueEchoes.length === 0) return state;

  const remainingEchoes = echoes.filter((e) => e.triggerTurn > currentTurn);
  let runningState = setDnD35EntityData(state, casterId, {
    ...casterDnd,
    pendingSpellEchoes: remainingEchoes
  });

  const sysContent = getDnD35SystemContent(runningState.campaign) ?? undefined;
  for (const echo of dueEchoes) {
    const spell = sysContent?.spells?.[echo.spellId];
    const casterPos = getComponent(runningState, casterId, ComponentType.Position) as PositionComponent | undefined;
    const casterDag = evaluateDnD35eEntityDAG(runningState, casterId);
    if (!spell || !casterPos || !casterDag) continue;

    const liveTargetPos =
      echo.targetEntityId !== undefined
        ? (getComponent(runningState, toEntityId(echo.targetEntityId), ComponentType.Position) as
            PositionComponent | undefined)
        : undefined;
    const resolvedTargetPos = liveTargetPos
      ? { x: liveTargetPos.x, y: liveTargetPos.y, z: liveTargetPos.z ?? echo.targetPos.z ?? casterPos.z ?? 0 }
      : { x: echo.targetPos.x, y: echo.targetPos.y, z: echo.targetPos.z ?? casterPos.z ?? 0 };

    const meta = summarizeMetamagic(echo.metamagicFeatIds, sysContent);
    const echoBook = echo.classId ? casterDag.dndData.spellbooksByClass?.[echo.classId] : undefined;
    const govAb = echoBook?.governingAbility ?? 'wis';
    const saveDcAb = echoBook?.saveDcAbility ?? govAb;
    const govAbState = casterDag.dagResult.effectiveAbilities[govAb];
    const govAbScore =
      govAbState.base === null
        ? 10
        : Math.max(
            0,
            govAbState.base + govAbState.inherentBonus - govAbState.damage - govAbState.drain - govAbState.tempPenalty
          );
    const govAbMod = casterDag.dagResult.effectiveAbilityModifiers[saveDcAb];
    const concMod =
      casterDag.resolvedSkills['concentration']?.totalModifier ??
      (casterDag.dndData.skillRanks['concentration'] ?? 0) + casterDag.dagResult.effectiveAbilityModifiers.con;
    const chassis = aggregateProgressionChassis(casterDag.dndData.tracks, 0);

    runningState = resolveSpellDeliveryAfterCounterspell({
      state: runningState,
      casterId,
      casterPos,
      targetPos: resolvedTargetPos,
      spell,
      castId: `${echo.castId}:echo_${currentTurn}`,
      effectiveCasterLevel: echo.casterLevel,
      govAbScore,
      govAbMod,
      concMod,
      spellPenetrationBonus: 0,
      totalBab: chassis.totalBab,
      meta,
      classId: echo.classId,
      isDelayedEcho: true,
      sysContent
    }).state;
  }

  return runningState;
}

const SPELL_EFFECT_ID_PREFIX = 'spell:';
const BASE_MAGIC_ITEM_SAVE_DC = 10;
const MIN_MAGIC_ITEM_CASTER_LEVEL = 1;
const MAGIC_ITEM_CL_PER_SPELL_LEVEL = 2;
const MAGIC_ITEM_CL_OFFSET = 1;
const MAGIC_ITEM_ABILITY_MOD_DIVISOR = 2;
const RESIDUAL_MAGIC_MAX_TURN_GAP = 2;

/**
 * Resolves a declarative `spell:<spellId>` consumable or wand/staff effect onto `explicitTargetId ?? userId`
 * (or AoE victims when the spell defines a non-single area template) using the D&D 3.5e spell effect pipeline,
 * honoring item `casterLevel`, staff caster-level substitution, *Reckless Wand Wielder*, and *Residual Magic* (`B3.10`).
 */
export function resolveDnD35eSpellItemEffect(
  state: GameState,
  userId: EntityId,
  effectId: string,
  _itemName: string,
  explicitTargetId?: EntityId,
  activationContext?: ItemEffectActivationContext
): GameState | null {
  if (activationContext?.itemEntityId !== undefined) {
    const ic = getComponent(state, activationContext.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    const rawDef = ic ? getDnD35ItemDefinition(state.campaign, ic.itemId) : undefined;
    const effDef = rawDef
      ? resolveEffectiveItemDefinition(rawDef, getDnD35ItemsRegistry(state.campaign), ic)
      : undefined;
    if (effDef?.specialAttacks?.some((u) => u.trigger === 'on_consume_grant')) {
      return resolveItemConsumeSpecialAttackGrants(state, userId, effDef);
    }
  }
  if (!effectId.startsWith(SPELL_EFFECT_ID_PREFIX)) return null;
  const spellId = effectId.slice(SPELL_EFFECT_ID_PREFIX.length);
  const sysContent = getDnD35SystemContent(state.campaign);
  const spell = sysContent?.spells?.[spellId];
  if (!spell) return null;

  const targetId = explicitTargetId ?? userId;
  const targetPosComp = getComponent(state, targetId, ComponentType.Position) as PositionComponent | undefined;
  const userPosComp = getComponent(state, userId, ComponentType.Position) as PositionComponent | undefined;
  const targetPos = targetPosComp
    ? { x: targetPosComp.x, y: targetPosComp.y }
    : userPosComp
      ? { x: userPosComp.x, y: userPosComp.y }
      : { x: 0, y: 0 };

  const itemComp =
    activationContext?.itemEntityId !== undefined
      ? (getComponent(state, activationContext.itemEntityId, ComponentType.Item) as ItemComponent | undefined)
      : undefined;
  const rawItemDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
  const effItemDef = rawItemDef
    ? resolveEffectiveItemDefinition(rawItemDef, getDnD35ItemsRegistry(state.campaign), itemComp)
    : undefined;

  const noMetamagic = summarizeMetamagic(undefined, sysContent).flags;
  const userDag = evaluateDnD35eEntityDAG(state, userId);
  const spellEffectTags = projectSpellEffectTags(spell, noMetamagic);
  const userTotalBab = userDag ? aggregateProgressionChassis(userDag.dndData.tracks, 0).totalBab : 0;

  const defaultMinItemCl = Math.max(
    MIN_MAGIC_ITEM_CASTER_LEVEL,
    spell.level * MAGIC_ITEM_CL_PER_SPELL_LEVEL - MAGIC_ITEM_CL_OFFSET
  );
  const itemActivationType =
    activationContext?.activationType ??
    (activationContext?.itemCategory === 'scroll' || (effItemDef?.tags ?? []).includes('scroll')
      ? 'spell_completion'
      : activationContext?.itemCategory === 'wand' ||
          activationContext?.itemCategory === 'staff' ||
          (effItemDef?.tags ?? []).includes('wand') ||
          (effItemDef?.tags ?? []).includes('staff')
        ? 'spell_trigger'
        : 'use_activated');
  const magicItemAct = resolveActorMagicItemActivation(state, userId, spellId, itemActivationType, {
    scrollCasterLevel: activationContext?.casterLevelOverride ?? itemComp?.casterLevel ?? defaultMinItemCl,
    ...(activationContext?.forcedUmdRoll !== undefined ? { forcedUmdRoll: activationContext.forcedUmdRoll } : {})
  });
  if (
    (activationContext?.activationType !== undefined || activationContext?.enforceActivationCheck === true) &&
    !magicItemAct.activated
  ) {
    const actorName = resolveEntityDisplayName(state, userId, 'Actor');
    return addMessage(
      state,
      `${actorName} fails to activate ${_itemName} (${magicItemAct.failureReason ?? 'activation_failed'}${magicItemAct.dc !== undefined ? `, DC ${magicItemAct.dc}` : ''}).`,
      MessageLogCategory.System
    );
  }

  let maxActorBookCl = magicItemAct.effectiveCasterLevel ?? 0;
  for (const book of Object.values(userDag?.dndData.spellbooksByClass ?? {})) {
    if (book.effectiveCasterLevel > maxActorBookCl) {
      maxActorBookCl = book.effectiveCasterLevel;
    }
  }
  const useActorCasterLevel =
    activationContext?.useActorCasterLevel === true ||
    activationContext?.itemCategory === 'staff' ||
    (effItemDef?.tags ?? []).includes('staff');

  let itemCasterLevel =
    activationContext?.casterLevelOverride ??
    itemComp?.casterLevel ??
    (useActorCasterLevel && maxActorBookCl > 0 ? Math.max(maxActorBookCl, defaultMinItemCl) : defaultMinItemCl);

  let runningState = state;

  if (spell.wishDescriptor !== undefined) {
    const wishRes = executeWishLikeEffect({
      state: runningState,
      casterId: userId,
      targetPos,
      effectId: spell.id,
      effectName: spell.name,
      descriptor: spell.wishDescriptor,
      casterOrManifesterLevel: itemCasterLevel,
      sourcePath: `item:${itemComp?.itemId ?? spell.id}`,
      request: { targetEntityId: targetId, isFreeXpSource: true },
      duplicateSpell: (s, dupSpellId, dupClassId) =>
        executeDnD35eSpellCast(s, userId, targetPos, {
          classId: dupClassId,
          spellId: dupSpellId,
          bypassSlotSpend: true,
          casterLevelOverride: itemCasterLevel
        })
    });
    return wishRes.state;
  }

  // Residual Magic carryover (`B3.10`): matching spell cast within the previous turn inherits caster's CL.
  const hasResidualMagic =
    userDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.ResidualMagicClCarry && r.value === true) ??
    false;
  if (
    hasResidualMagic &&
    userDag?.dndData.lastCastSpellId === spell.id &&
    userDag.dndData.lastCastSpellCl !== undefined &&
    userDag.dndData.lastCastSpellTurn !== undefined &&
    (runningState.globalTurn ?? 0) - userDag.dndData.lastCastSpellTurn <= RESIDUAL_MAGIC_MAX_TURN_GAP
  ) {
    itemCasterLevel = Math.max(itemCasterLevel, userDag.dndData.lastCastSpellCl);
  }

  // Reckless Wand Wielder (`B3.10`): spend extra wand charge(s) for +CL bonus.
  const isWand = activationContext?.itemCategory === 'wand' || (effItemDef?.tags ?? []).includes('wand');
  const extraCharges = Math.max(
    0,
    activationContext?.extraChargesExpended ?? activationContext?.extraChargesSpent ?? 0
  );
  if (isWand && extraCharges > 0 && userDag) {
    const wandBonusRule = (userDag.ruleOverrides ?? []).find(
      (r) => r.ruleKey === DND35E_RULE_KEY.WandExtraChargeClBonus && typeof r.value === 'number'
    );
    const hasEnoughCharges =
      itemComp === undefined || itemComp.charges === undefined || itemComp.charges >= 1 + extraCharges;
    if (wandBonusRule && typeof wandBonusRule.value === 'number' && hasEnoughCharges) {
      itemCasterLevel += wandBonusRule.value;
      if (itemComp && activationContext?.itemEntityId !== undefined && itemComp.charges !== undefined) {
        runningState = addComponent(runningState, activationContext.itemEntityId, {
          ...itemComp,
          charges: Math.max(0, itemComp.charges - extraCharges)
        });
      }
    }
  }

  const itemSaveDc = BASE_MAGIC_ITEM_SAVE_DC + spell.level + Math.floor(spell.level / MAGIC_ITEM_ABILITY_MOD_DIVISOR);
  const itemAbilityMod = Math.floor(spell.level / MAGIC_ITEM_ABILITY_MOD_DIVISOR);
  const castId = `item_${runningState.globalTurn}_${spell.id}`;

  const isAreaSpell = spell.aoeShape !== 'single' && spell.aoeRadiusFt > 0;
  const enumeratedTargets =
    isAreaSpell && userPosComp
      ? enumerateSpellTargets(runningState, userId, userPosComp, targetPos, spell, 1, false)
      : [];
  const offensiveItemSpell = isOffensiveDnD35Spell(spell, runningState.campaign.status);
  const targetIds: ReadonlyArray<EntityId> =
    isAreaSpell && userPosComp
      ? enumeratedTargets
      : canAttackHarmTarget(runningState, userId, targetId, AttackDeliveryKind.SingleTarget, {
            isOffensive: offensiveItemSpell,
            isExplicitTarget: true,
            allowSelfHit: targetId === userId
          })
        ? [targetId]
        : [];

  let emittedBundleMsg = spell.effectBundle !== undefined;

  for (const currentTargetId of targetIds) {
    const targetDag = evaluateDnD35eEntityDAG(runningState, currentTargetId);
    const targetFighter = getComponent(runningState, currentTargetId, ComponentType.Fighter) as
      FighterComponent | undefined;
    const targetChassis = targetDag ? aggregateProgressionChassis(targetDag.dndData.tracks, 0) : undefined;
    const units = evaluateSpellEffectUnitsForTarget(spell, {
      casterSelfTags: userDag?.selfTags ?? [],
      targetTags: targetDag?.selfTags ?? [],
      metamagic: noMetamagic,
      casterLevel: itemCasterLevel,
      ...(targetFighter ? { targetCurrentHp: targetFighter.hp } : {}),
      ...(targetChassis ? { targetHitDice: targetChassis.totalHD } : {})
    });

    if (units.some((u) => u.type === 'stat_bundle')) {
      emittedBundleMsg = true;
    }

    const isUndeadTarget =
      targetDag?.dndData.creatureType === 'undead' ||
      (targetDag?.selfTags.includes('type:undead') ?? false) ||
      (targetDag?.selfTags.includes('undead') ?? false);
    const isLivingNonHostile =
      !isUndeadTarget && (currentTargetId === userId || !isHostile(runningState, userId, currentTargetId));
    const isPureHealingForLiving = units.length > 0 && units.every((u) => u.type === 'healing') && isLivingNonHostile;

    const saveResultByUnitId: Record<string, boolean> = {};
    if (currentTargetId !== userId && targetDag) {
      const contextualSaveDag =
        evaluateDnD35eEntityDAG(runningState, currentTargetId, {
          effectTags: spellEffectTags,
          targetTags: userDag?.selfTags ?? []
        }) ?? targetDag;
      const topSave = spell.savingThrow;
      if (topSave && topSave.saveType !== 'none' && topSave.effect !== 'harmless' && !isPureHealingForLiving) {
        const saveRes = resolveActorSavingThrow({
          state: runningState,
          entityId: currentTargetId,
          saveType: topSave.saveType,
          saveModifier: contextualSaveDag.dagResult.saves[topSave.saveType] + (topSave.saveModifier ?? 0),
          dc: itemSaveDc,
          saveEffect: topSave.effect
        });
        runningState = saveRes.state;
        saveResultByUnitId['top_level'] = saveRes.success;
      }
      for (const u of units) {
        if (u.type === 'healing' && isLivingNonHostile) continue;
        const uSave = u.savingThrow ?? topSave;
        if (uSave && uSave.saveType !== 'none' && uSave.effect !== 'harmless') {
          const sharesTopSave =
            saveResultByUnitId['top_level'] !== undefined &&
            (u.savingThrow === undefined ||
              (topSave !== undefined &&
                u.savingThrow.saveType === topSave.saveType &&
                (u.savingThrow.saveModifier ?? 0) === (topSave.saveModifier ?? 0)));
          if (sharesTopSave) {
            saveResultByUnitId[u.unitId] = saveResultByUnitId['top_level']!;
          } else {
            const uSaveRes = resolveActorSavingThrow({
              state: runningState,
              entityId: currentTargetId,
              saveType: uSave.saveType,
              saveModifier: contextualSaveDag.dagResult.saves[uSave.saveType] + (uSave.saveModifier ?? 0),
              dc: itemSaveDc,
              saveEffect: uSave.effect
            });
            runningState = uSaveRes.state;
            saveResultByUnitId[u.unitId] = uSaveRes.success;
          }
        }
      }
    }

    runningState = applyResolvedSpellEffectsToTarget({
      state: runningState,
      casterId: userId,
      targetId: currentTargetId,
      targetPos,
      spell,
      units,
      casterLevel: itemCasterLevel,
      castId,
      metamagic: noMetamagic,
      casterAbilityMod: itemAbilityMod,
      totalBab: userTotalBab,
      saveResultByUnitId,
      sysContent
    });
  }

  if (emittedBundleMsg) {
    runningState = addMessage(runningState, `${spell.name} takes effect.`, MessageLogCategory.System);
  }

  return processDnD35eDamage(runningState);
}

const DEFAULT_RANGED_TOUCH_CRIT_THREAT = 20;
const DEFAULT_RANGED_TOUCH_CRIT_MULTIPLIER = 2;

function parseActiveSpellAbilityEffectId(
  effectId: string
): { readonly spellId: string; readonly abilityId: string } | undefined {
  if (!effectId.startsWith(DND35E_SPELL_KEY.EffectPrefixSpellAbility)) return undefined;
  const rest = effectId.slice(DND35E_SPELL_KEY.EffectPrefixSpellAbility.length);
  const sep = rest.indexOf(':');
  if (sep <= 0 || sep >= rest.length - 1) return undefined;
  return { spellId: rest.slice(0, sep), abilityId: rest.slice(sep + 1) };
}

/**
 * Initiates targeting mode for an active spell-granted `rangedTouchRay` ability (e.g., *Holy Star* Mode 3 *Fire Bolt*).
 *
 * @param state Current GameState.
 * @param actorId Caster entity ID.
 * @param effectId Hotbar ability effect ID (`spell_ability:<spellId>:<abilityId>`).
 * @returns Updated GameState and whether targeting was entered.
 */
export function initiateActiveSpellAbilityTargeting(
  state: GameState,
  actorId: EntityId,
  effectId: string
): { readonly state: GameState; readonly success: boolean } {
  const parsed = parseActiveSpellAbilityEffectId(effectId);
  if (!parsed) return { state, success: false };

  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const entry = findActiveSpellAbilityEntry(statusComp, sysContent, parsed.spellId, parsed.abilityId);
  const ray = entry?.ability.rangedTouchRay;
  if (!entry || !ray) {
    return {
      state: addMessage(state, `Active spell ability "${effectId}" is not available.`, MessageLogCategory.System),
      success: false
    };
  }

  const dag = evaluateDnD35eEntityDAG(state, actorId);
  if (ray.requiresStanceTag && !(dag?.selfTags.includes(ray.requiresStanceTag) ?? false)) {
    return {
      state: addMessage(
        state,
        `${entry.ability.name} requires switching ${entry.spellName} to the matching mode first.`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (!canUseTriggeredReactionThisRound(doctrine, effectId, ray.maxUsesPerRound)) {
    return {
      state: addMessage(state, `${entry.ability.name} has already been used this round.`, MessageLogCategory.System),
      success: false
    };
  }

  const pos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!pos) return { state, success: false };

  return {
    state: addMessage(
      {
        ...state,
        targetingMode: {
          active: true,
          x: pos.x,
          y: pos.y,
          ...(pos.z !== undefined ? { z: pos.z } : {}),
          maxRangeTiles: Math.max(1, Math.floor(ray.rangeFt / FEET_PER_GRID_SQUARE)),
          context: {
            verb: DND35E_SPELL_KEY.VerbSpellRayAttack,
            spellId: parsed.spellId,
            slotId: parsed.abilityId
          }
        }
      },
      `Select a target within ${ray.rangeFt} ft for ${entry.ability.name}.`,
      MessageLogCategory.System
    ),
    success: true
  };
}

/**
 * Resolves a targeted ranged touch ray attack granted by an active timed spell
 * (e.g., *Holy Star* Mode 3 *Fire Bolt* dealing `1d6 / 2 CL` max `10d6` fire damage).
 *
 * @param state Current GameState.
 * @param actorId Caster entity ID.
 * @param targetPos Targeted grid coordinate.
 * @param spellId Parent active spell ID.
 * @param abilityId Activated ability ID inside the parent spell.
 * @param forcedAttackRoll Optional deterministic d20 roll for unit/regression testing.
 * @returns Updated GameState and whether the action resolved.
 */
export function executeActiveSpellRayAttack(
  state: GameState,
  actorId: EntityId,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  spellId: string,
  abilityId: string,
  forcedAttackRoll?: number
): { readonly state: GameState; readonly success: boolean } {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  const entry = findActiveSpellAbilityEntry(statusComp, sysContent, spellId, abilityId);
  const ray = entry?.ability.rangedTouchRay;
  const casterDag = evaluateDnD35eEntityDAG(state, actorId);
  const casterPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!entry || !ray || !casterDag || !casterPos) {
    return { state, success: false };
  }

  if (ray.requiresStanceTag && !casterDag.selfTags.includes(ray.requiresStanceTag)) {
    return {
      state: addMessage(
        state,
        `${entry.ability.name} requires the matching active ${entry.spellName} mode.`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  const triggerKey = `${DND35E_SPELL_KEY.EffectPrefixSpellAbility}${spellId}:${abilityId}`;
  const doctrine = getComponent(state, actorId, ComponentType.TacticalDoctrine) as
    TacticalDoctrineComponent | undefined;
  if (!canUseTriggeredReactionThisRound(doctrine, triggerKey, ray.maxUsesPerRound)) {
    return {
      state: addMessage(state, `${entry.ability.name} has already been used this round.`, MessageLogCategory.System),
      success: false
    };
  }

  const targetZ = targetPos.z ?? casterPos.z ?? 0;
  const distFt = measureDnD35Distance3DFt(
    casterPos.x,
    casterPos.y,
    casterPos.z ?? 0,
    targetPos.x,
    targetPos.y,
    targetZ
  );
  if (distFt > ray.rangeFt) {
    return {
      state: addMessage(
        state,
        `${entry.ability.name} is out of range (${Math.round(distFt)} ft > ${ray.rangeFt} ft).`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  const occupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetZ);
  const targetId =
    occupants.find((id) => {
      if (id === actorId) return false;
      const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return fighter !== undefined && fighter.hp > 0 && isHostile(state, actorId, id);
    }) ??
    occupants.find((id) => {
      if (id === actorId) return false;
      const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
      return fighter !== undefined && fighter.hp > 0;
    });

  if (targetId === undefined) {
    return {
      state: addMessage(
        state,
        `No valid target at (${targetPos.x}, ${targetPos.y}) for ${entry.ability.name}.`,
        MessageLogCategory.System
      ),
      success: false
    };
  }

  let runningState = state;
  const rawCasterDnd = getDnD35EntityData(runningState, actorId);
  const effectiveBudget =
    rawCasterDnd.actionBudget ??
    (runningState.engineMode === EngineMode.RTwP ? hydrateEntityRoundActionBudget(runningState, actorId) : undefined);
  if (effectiveBudget !== undefined && entry.ability.actionCost !== 'free' && entry.ability.actionCost !== 'none') {
    const budgetRes = consumeActionCostFromBudget(effectiveBudget, entry.ability.actionCost);
    if (!budgetRes.allowed) {
      return {
        state: addMessage(
          runningState,
          budgetRes.reason ?? `Cannot use ${entry.ability.name} right now.`,
          MessageLogCategory.System
        ),
        success: false
      };
    }
    runningState = setDnD35EntityData(runningState, actorId, {
      ...rawCasterDnd,
      actionBudget: budgetRes.budget
    });
  }

  runningState = addComponent(runningState, actorId, incrementTriggeredReactionUse(doctrine, triggerKey));

  const casterName = resolveEntityDisplayName(runningState, actorId, 'Caster');
  const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
  const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
  const parentSpell = sysContent?.spells?.[spellId];
  const spellEffectTags = parentSpell ? projectSpellEffectTags(parentSpell) : [CONSOLE_EFFECT_TAG.Spell];

  if (ray.allowsSpellResistance && targetDag) {
    const targetSr = resolveEffectiveResistanceAgainstEffect(runningState, targetId, 'magic', {
      targetDndData: targetDag.dndData,
      targetModifiers: targetDag.statModifiers,
      targetSelfTags: targetDag.selfTags,
      casterSelfTags: casterDag.selfTags,
      effectTags: spellEffectTags
    }).effectiveResistance;
    if (targetSr > 0) {
      const casterMods = casterDag.statModifiers ?? casterDag.dndData.statModifiers ?? [];
      const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');
      const armedClBonus = consumeArmedDeclaredRollBonus(runningState, actorId, 'caster_level_check');
      runningState = armedClBonus.state;
      const penBonus =
        resolveTypedModifiers(srPenMods, {
          selfTags: casterDag.selfTags,
          targetTags: targetDag.selfTags,
          effectTags: spellEffectTags
        }) + armedClBonus.bonusValue;
      let penRes = rollResistancePenetrationCheck({
        casterOrManifesterLevel: entry.casterLevel,
        penetrationBonus: penBonus,
        targetResistance: targetSr
      });
      const clReroll = tryExecuteDeclarativeRollReroll({
        state: runningState,
        entityId: actorId,
        rollKind: 'caster_level_check',
        initialNaturalRoll: penRes.naturalRoll,
        initialTotal: penRes.total,
        succeeded: penRes.penetrated,
        effectTags: spellEffectTags,
        rollLabel: `${entry.ability.name} caster level check vs SR ${targetSr}`,
        rerollFn: (bonusDelta) => {
          const retry = rollResistancePenetrationCheck({
            casterOrManifesterLevel: entry.casterLevel,
            penetrationBonus: penBonus + bonusDelta,
            targetResistance: targetSr
          });
          return {
            naturalRoll: retry.naturalRoll,
            total: retry.total,
            succeeded: retry.penetrated
          };
        }
      });
      runningState = clReroll.state;
      if (clReroll.rerolled) {
        penRes = {
          naturalRoll: clReroll.naturalRoll,
          total: clReroll.total,
          penetrated: clReroll.succeeded
        };
      }
      if (!penRes.penetrated) {
        runningState = addMessage(
          runningState,
          `${targetName}'s Spell Resistance (${targetSr}) resists ${entry.ability.name}!`,
          MessageLogCategory.CombatMiss
        );
        return { state: runningState, success: true };
      }
    }
  }

  const strMod = casterDag.dagResult.effectiveAbilityModifiers.str;
  const dexMod = casterDag.dagResult.effectiveAbilityModifiers.dex;
  const rangedTouchBonus = casterDag.dagResult.attackBonus - strMod + dexMod;
  const touchAc = targetDag?.dagResult.acBreakdown.touchAC ?? DND35E_BASE_AC;
  const scaledDiceCount = ray.diceCountScaling ? evaluateSpellScalingRule(ray.diceCountScaling, entry.casterLevel) : 0;
  const weaponDice = buildScaledDiceExpression(ray.damageDice, scaledDiceCount, 0);
  const targetImmuneToCrits = (targetDag?.dndData.immunities ?? []).includes(DND35E_IMMUNITY_KEY.CriticalHits);

  const rollRes = resolveAttackRoll({
    attackBonus: rangedTouchBonus,
    targetAC: touchAc,
    weaponDice,
    strModifier: 0,
    handedness: 'one_handed',
    flatDamageBonus: 0,
    critThreatMin: DEFAULT_RANGED_TOUCH_CRIT_THREAT,
    critMultiplier: DEFAULT_RANGED_TOUCH_CRIT_MULTIPLIER,
    targetImmuneToCrits,
    ...(forcedAttackRoll !== undefined ? { forcedAttackRoll } : {})
  });

  if (!rollRes.hit) {
    runningState = addMessage(
      runningState,
      `${casterName}'s ${entry.ability.name} misses ${targetName} (${rollRes.totalAttackRoll} vs Touch AC ${touchAc}).`,
      MessageLogCategory.CombatMiss
    );
    return { state: runningState, success: true };
  }

  const mitigated = applyMagicPsionicDamageMitigation(runningState, targetId, rollRes.totalDamage);
  if (mitigated > 0) {
    const existingDmg = getComponent(runningState, targetId, ComponentType.Damage) as DamageComponent | undefined;
    runningState = addComponent(runningState, targetId, {
      type: ComponentType.Damage,
      instances: [
        ...(existingDmg?.instances ?? []),
        {
          amount: mitigated,
          sourceEntityId: actorId,
          tags: [CONSOLE_EFFECT_TAG.Spell, ray.damageType, 'ray', 'ranged_touch', buildBypassTag(DR_BYPASS_KEY.All)]
        }
      ]
    });
    runningState = processDnD35eDamage(runningState);
  }

  runningState = addMessage(
    runningState,
    `${casterName}'s ${entry.ability.name} hits ${targetName} (${rollRes.totalAttackRoll} vs Touch AC ${touchAc}) for ${mitigated} ${ray.damageType} damage!`,
    MessageLogCategory.CombatHit
  );
  return { state: runningState, success: true };
}
