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
import { evaluateIncomingMagicOrPsionicReaction } from '../combat/immediate_reactions.ts';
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
  type PositionComponent,
  type ReligionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../../types/game-state.types.ts';
import { evaluateActiveSpellAuraContributions } from './spell_aura_resolver.ts';
import {
  evaluateSpellEffectUnitsForTarget,
  evaluateSpellScalingRule,
  findActiveSpellAbilityEntry,
  projectSpellEffectTags
} from './spell_effects.ts';
import { applyResolvedSpellEffectsToTarget, buildScaledDiceExpression } from './spell_cast_effects.ts';
import { evaluateSpellTurningInterception } from './spell_turning.ts';
import { type DeferredEnemySpellCastContext, evaluateReactiveCounterspellInterrupt } from './counterspell_interrupt.ts';
import { resolveSpellEffectiveCasterLevel } from './spell_modifiers.ts';
import { resolveAttackRoll } from '../combat/attack_roll.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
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
  planMetamagicSubstitutions,
  summarizeMetamagic,
  validateMetamagicForSpell
} from './spell_cast_helpers.ts';
import { isHarmfulDnD35SpellEffectUnit, isOffensiveDnD35Spell } from './target_category_filter.ts';
import { resolveCastPipeline } from './spellcasting.ts';
import { isHostile } from '../../../utils/faction.ts';
import { processDnD35eDamage } from '../cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/dnd35e_turn_budget.ts';
import {
  buildBypassTag,
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_SPELL_KEY,
  DND35E_TRAIT_TAG,
  DR_BYPASS_KEY
} from '../constants/protocol_keys.constants.ts';
import { collectActiveClassAndDomainRuleOverrides, collectActiveFeatRuleOverrides } from '../level_ledger.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import {
  collectActorInvariantProfiles,
  getOpposedAlignmentDescriptors,
  isClassCastingSuppressed,
  resolveActorSaveDcBonusFromModifiers
} from '../combat/invariant_scaling.ts';
import { computeAbilityModifier } from '../abilities.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { isRiderInFullMountCover } from '../ride_mount_resolver.ts';
import { measureFootprintToTileDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE, measureDnD35Distance3DFt } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import { type DnD35SystemContent, getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

export { computeSpellRangeTiles, summarizeMetamagic, type DnD35SpellCastContext } from './spell_cast_helpers.ts';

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

  const book = (casterDag.dndData.spellbooksByClass ?? {})[castContext.classId];
  if (!book) {
    return {
      state: addMessage(state, 'No matching spellbook class found.', MessageLogCategory.System),
      success: false
    };
  }

  if (isClassCastingSuppressed(casterDag.dndData, book.classId)) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Casting Lost',
        logMessage: `Cannot cast ${spell.name}: ${book.classId} spellcasting is suppressed by a violated oath or patron code.`
      }),
      success: false
    };
  }

  const castingClassDef = sysContent?.classes[book.classId];
  if (castingClassDef?.castingTradition === 'divine' && spell.descriptors.length > 0) {
    const classInvariant = collectActorInvariantProfiles(casterDag.dndData, sysContent ?? undefined).find(
      (p) =>
        p.profile.suppressCastingClassId === book.classId &&
        p.profile.watchedRules.includes('deity_alignment_within_one_step')
    );
    if (classInvariant || book.classId === 'cleric') {
      const religion = getComponent(state, casterId, ComponentType.Religion) as ReligionComponent | undefined;
      const effectiveDeityId = religion?.deityOrPatronId ?? casterDag.dndData.deityId;
      const deityDef = effectiveDeityId ? sysContent?.deities?.[effectiveDeityId] : undefined;
      const opposed = new Set<string>([
        ...getOpposedAlignmentDescriptors(casterDag.dndData.alignment),
        ...getOpposedAlignmentDescriptors(deityDef?.deityAlignment)
      ]);
      const matchedOpposed = spell.descriptors.find((d) => opposed.has(d.toLowerCase()));
      if (matchedOpposed) {
        return {
          state: reportActorActionBlocked(state, casterId, {
            headText: 'Opposed Ethos',
            logMessage: `Cannot cast ${spell.name}: [${matchedOpposed}] descriptor is opposed to your or your patron deity's alignment.`
          }),
          success: false
        };
      }
    }
  }

  const baseSpellLevel = castContext.spellLevel ?? spell.levelByClass[book.classId] ?? spell.level;
  const subPlan = planMetamagicSubstitutions(state, casterId, castContext, baseSpellLevel, book, sysContent);
  if (!subPlan.ok) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: subPlan.shortLabel ?? 'No Uses',
        logMessage: subPlan.reason ?? 'Metamagic substitution failed.'
      }),
      success: false
    };
  }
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

  const meta = summarizeMetamagic(subPlan.effectiveMetamagicFeatIds, sysContent, subPlan.slotFreeFeatIds);
  const casterMods = casterDag.statModifiers ?? casterDag.dndData.statModifiers ?? [];
  const spellEffectTags = projectSpellEffectTags(spell, meta.flags);
  const casterChassis = aggregateProgressionChassis(casterDag.dndData.tracks, 0);
  const effectiveCasterLevel = resolveSpellEffectiveCasterLevel(spell, book.effectiveCasterLevel, casterMods, {
    casterSelfTags: casterDag.selfTags,
    metamagic: meta.flags,
    actorTotalHd: casterChassis.totalHD,
    castingClassId: book.classId
  });
  const dcMods = casterMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
  const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');
  const dcBonus = resolveTypedModifiers(dcMods, {
    selfTags: casterDag.selfTags,
    effectTags: spellEffectTags
  });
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
  if (spell.range !== 'personal' && distTiles > maxRangeTiles) {
    return {
      state: reportActorActionBlocked(state, casterId, {
        headText: 'Out of Range',
        logMessage: `${spell.name} is out of range (${distTiles} > ${maxRangeTiles} tiles).`
      }),
      success: false
    };
  }

  const poolComp = getComponent(state, casterId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
  const metamagicPool = poolComp?.pools['metamagic_specialist'];
  const hasMetamagicSpecialistTrait =
    casterDag.selfTags.includes(DND35E_TRAIT_TAG.MetamagicSpecialist) ||
    (casterDag.dndData.activeClassFeatures ?? []).includes('metamagic_specialist') ||
    (casterDag.dndData.feats ?? []).includes('metamagic_specialist');
  const shouldUseMetamagicSpecialist =
    book.castingMode === 'spontaneous' &&
    meta.hasNonQuickenMetamagic &&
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
    !meta.isQuickened &&
    grantedQuickenMax > 0 &&
    effectiveSpellLevel <= grantedQuickenMax &&
    (effectiveBudget === undefined || effectiveBudget.swiftRemaining >= 1);
  const effectiveMetaForBudget = useGrantedQuicken ? { ...meta, isQuickened: true } : meta;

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
  const hasRapidSpontaneousDomainCasting = casterRules.some(
    (r) => r.ruleKey === DND35E_RULE_KEY.RapidSpontaneousDomainCasting && r.value === true
  );
  const isSpontaneousDomainConversion =
    castContext.convertedSpellId !== undefined &&
    casterDag.dndData.spontaneousDomainId !== undefined &&
    spell.levelByDomain?.[casterDag.dndData.spontaneousDomainId] !== undefined;
  let effectiveCastingTime = spell.castingTime;
  if (hasRapidSpontaneousDomainCasting && isSpontaneousDomainConversion) {
    if (effectiveCastingTime === 'full_round' || effectiveCastingTime === '1_round') {
      effectiveCastingTime = 'standard';
    } else if (effectiveCastingTime === 'standard') {
      effectiveCastingTime = 'swift';
    }
  }

  const actionRes = consumeSpellActionBudget(
    effectiveBudget,
    effectiveCastingTime,
    book.castingMode === 'spontaneous',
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

  const slotRes = expendCasterSpellSlot(book, spell, castContext, meta.slotBump, state, casterId, sysContent);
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

  let runningState = setDnD35EntityData(state, casterId, {
    ...rawCasterDnd,
    abilityScores: nextCasterAbilities,
    spellbooksByClass: { ...(rawCasterDnd.spellbooksByClass ?? {}), [castContext.classId]: slotRes.updatedBook },
    ...(actionRes.budget !== undefined ? { actionBudget: actionRes.budget } : {})
  });
  for (const cm of costMsgs) {
    runningState = addMessage(runningState, cm, MessageLogCategory.System);
  }
  runningState = commitMetamagicSubstitutions(runningState, casterId, subPlan);

  if (useGrantedQuicken) {
    runningState = addMessage(
      runningState,
      `Quickened casting grant lets ${spell.name} be cast as a Swift action.`,
      MessageLogCategory.System
    );
  }

  if (shouldUseMetamagicSpecialist) {
    const poolRes = consumeResourcePool(runningState, casterId, 'metamagic_specialist', 1);
    runningState = poolRes.state;
    runningState = addMessage(
      runningState,
      'Metamagic Specialist: Spontaneous metamagic cast as standard action.',
      MessageLogCategory.CombatHit
    );
  }

  const govAbState = casterDag.dagResult.effectiveAbilities[book.governingAbility];
  const govAbScore =
    govAbState.base === null
      ? 10
      : Math.max(
          0,
          govAbState.base + govAbState.inherentBonus - govAbState.damage - govAbState.drain - govAbState.tempPenalty
        );
  const govAbMod = casterDag.dagResult.effectiveAbilityModifiers[book.governingAbility];
  const asfPercent = book.castingTradition === 'arcane' ? collectEquippedArcaneSpellFailure(runningState, casterId) : 0;

  const isThreatened =
    !meta.isQuickened &&
    spell.castingTime !== 'swift' &&
    spell.castingTime !== 'immediate' &&
    isCasterThreatenedInMelee(runningState, casterId, casterPos);
  const combatCastingBonus = isThreatened && (casterDag.dndData.feats ?? []).includes('combat_casting') ? 4 : 0;
  const concRes = casterDag.resolvedSkills['concentration'];
  const concMod =
    (concRes
      ? concRes.totalModifier
      : (casterDag.dndData.skillRanks['concentration'] ?? 0) + casterDag.dagResult.effectiveAbilityModifiers.con) +
    combatCastingBonus;

  const basePipe = resolveCastPipeline({
    classification: spell.classification,
    spellLevel: spell.level,
    casterLevel: effectiveCasterLevel,
    keyAbilityScore: govAbScore,
    concentrationModifier: concMod,
    hasVerbalComponent: spell.components.verbal && !meta.flags.silent,
    hasSomaticComponent: spell.components.somatic && !meta.flags.still,
    arcaneSpellFailurePercent: asfPercent,
    isCasterDeafened: casterDag.dndData.conditions.includes('deafened'),
    castDefensively: isThreatened,
    dcBonus,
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
      totalBab: chassis.totalBab,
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
    totalBab: chassis.totalBab,
    meta,
    castSpellLevel: Math.max(1, effectiveSpellLevel),
    ...(castContext.targetItemEntityId !== undefined ? { targetItemEntityId: castContext.targetItemEntityId } : {}),
    ...(castContext.subTarget !== undefined ? { subTarget: castContext.subTarget } : {}),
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
  readonly targetItemEntityId?: EntityId | undefined;
  readonly subTarget?: DnD35SpellCastContext['subTarget'] | undefined;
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

  const casterMods = casterDag.statModifiers ?? casterDag.dndData.statModifiers ?? [];
  const spellEffectTags = projectSpellEffectTags(spell, meta.flags);
  const dcMods = casterMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
  const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');

  let runningState = params.state;
  const targets = enumerateSpellTargets(
    runningState,
    casterId,
    casterPos,
    targetPos,
    spell,
    meta.areaMultiplier,
    meta.flags.judicious
  );
  runningState = addMessage(runningState, `You cast ${spell.name}!`, MessageLogCategory.CombatHit);

  const placementUnits = spell.effectUnits.filter(
    (u) => u.type === 'spatial_field' || u.type === 'summon' || u.type === 'terrain_sculpt' || u.type === 'fluid_spawn'
  );
  const casterSelfUnits = evaluateSpellEffectUnitsForTarget(spell, {
    casterSelfTags: casterDag.selfTags,
    targetTags: casterDag.selfTags,
    extraEffectTags: buildCasterTargetRelationalTags(runningState, casterId, casterId),
    metamagic: meta.flags,
    casterLevel: effectiveCasterLevel
  }).filter(
    (u) =>
      u.type !== 'spatial_field' &&
      u.type !== 'summon' &&
      u.type !== 'terrain_sculpt' &&
      u.type !== 'fluid_spawn' &&
      u.targetRole === 'caster'
  );

  if (placementUnits.length > 0) {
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
      ...(params.subTarget !== undefined ? { subTarget: params.subTarget } : {})
    });
  }

  if (casterSelfUnits.length > 0) {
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
      units: casterSelfUnits,
      casterLevel: effectiveCasterLevel,
      castId,
      metamagic: meta.flags,
      casterAbilityMod: govAbMod,
      totalBab,
      saveResultByUnitId: {},
      sysContent,
      dcBonus: casterSelfDcBonus,
      ...(params.subTarget !== undefined ? { subTarget: params.subTarget } : {})
    });
  }

  if (targets.length === 0 && placementUnits.length === 0 && casterSelfUnits.length === 0) {
    return {
      state: addMessage(runningState, `${spell.name} affects no creatures.`, MessageLogCategory.System),
      success: true
    };
  }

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
      const relationalTags = buildCasterTargetRelationalTags(runningState, casterId, targetId);
      const targetEffectTags =
        relationalTags.length > 0 ? Array.from(new Set([...spellEffectTags, ...relationalTags])) : spellEffectTags;
      const targetSr = targetDag
        ? resolveEffectiveResistanceAgainstEffect(runningState, targetId, 'magic', {
            targetDndData: targetDag.dndData,
            targetModifiers: targetDag.statModifiers,
            targetSelfTags: targetDag.selfTags,
            casterSelfTags: casterDag.selfTags,
            effectTags: targetEffectTags
          }).effectiveResistance
        : 0;
      if (spell.allowsSpellResistance && targetSr > 0 && (targetId !== casterId || isReflected)) {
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
        if (
          u.type === 'spatial_field' ||
          u.type === 'summon' ||
          u.type === 'terrain_sculpt' ||
          u.type === 'fluid_spawn' ||
          u.targetRole === 'caster'
        ) {
          return false;
        }
        if (u.validTargetCategories && u.validTargetCategories.length > 0) {
          if (!matchesTargetCategoryFilter(runningState, casterId, targetId, u.validTargetCategories)) return false;
        }
        if (isHarmfulDnD35SpellEffectUnit(u, spell.savingThrow, runningState.campaign.status)) {
          const unitDeliveryKind =
            spell.aoeRadiusFt > 0 ? AttackDeliveryKind.AreaEffect : AttackDeliveryKind.SingleTarget;
          if (
            !canAttackHarmTarget(runningState, casterId, targetId, unitDeliveryKind, {
              isOffensive: true,
              skipAllies: meta.flags.judicious,
              isExplicitTarget: unitDeliveryKind === AttackDeliveryKind.SingleTarget,
              allowSelfHit: unitDeliveryKind === AttackDeliveryKind.AreaEffect && spell.aoeShape !== 'cone'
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
        10 + spell.level + computeAbilityModifier(govAbScore) + targetDcBonus + nonlethalFeatDcBonus;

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
        dcBonus: targetDcBonus + nonlethalFeatDcBonus,
        ...(params.targetItemEntityId !== undefined ? { targetItemEntityId: params.targetItemEntityId } : {}),
        ...(params.subTarget !== undefined ? { subTarget: params.subTarget } : {})
      });
    }
  }

  runningState = processDnD35eDamage(runningState);
  return { state: runningState, success: true };
}

const SPELL_EFFECT_ID_PREFIX = 'spell:';
const BASE_MAGIC_ITEM_SAVE_DC = 10;
const MIN_MAGIC_ITEM_CASTER_LEVEL = 1;
const MAGIC_ITEM_CL_PER_SPELL_LEVEL = 2;
const MAGIC_ITEM_CL_OFFSET = 1;
const MAGIC_ITEM_ABILITY_MOD_DIVISOR = 2;

/**
 * Resolves a declarative `spell:<spellId>` consumable or wand/staff effect onto `explicitTargetId ?? userId`
 * (or AoE victims when the spell defines a non-single area template) using the D&D 3.5e spell effect pipeline
 * and standard DMG minimum item caster level (`max(1, level * 2 - 1)`).
 */
export function resolveDnD35eSpellItemEffect(
  state: GameState,
  userId: EntityId,
  effectId: string,
  _itemName: string,
  explicitTargetId?: EntityId
): GameState | null {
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

  const itemCasterLevel = Math.max(
    MIN_MAGIC_ITEM_CASTER_LEVEL,
    spell.level * MAGIC_ITEM_CL_PER_SPELL_LEVEL - MAGIC_ITEM_CL_OFFSET
  );
  const itemSaveDc = BASE_MAGIC_ITEM_SAVE_DC + spell.level + Math.floor(spell.level / MAGIC_ITEM_ABILITY_MOD_DIVISOR);
  const noMetamagic = summarizeMetamagic(undefined, sysContent).flags;
  const userDag = evaluateDnD35eEntityDAG(state, userId);
  const spellEffectTags = projectSpellEffectTags(spell, noMetamagic);
  const userTotalBab = userDag ? aggregateProgressionChassis(userDag.dndData.tracks, 0).totalBab : 0;
  const itemAbilityMod = Math.floor(spell.level / MAGIC_ITEM_ABILITY_MOD_DIVISOR);
  const castId = `item_${state.globalTurn}_${spell.id}`;

  const isAreaSpell = spell.aoeShape !== 'single' && spell.aoeRadiusFt > 0;
  const enumeratedTargets =
    isAreaSpell && userPosComp ? enumerateSpellTargets(state, userId, userPosComp, targetPos, spell, 1, false) : [];
  const offensiveItemSpell = isOffensiveDnD35Spell(spell, state.campaign.status);
  const targetIds: ReadonlyArray<EntityId> =
    isAreaSpell && userPosComp
      ? enumeratedTargets
      : canAttackHarmTarget(state, userId, targetId, AttackDeliveryKind.SingleTarget, {
            isOffensive: offensiveItemSpell,
            isExplicitTarget: true,
            allowSelfHit: targetId === userId
          })
        ? [targetId]
        : [];

  let runningState = state;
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
      const penBonus = resolveTypedModifiers(srPenMods, {
        selfTags: casterDag.selfTags,
        targetTags: targetDag.selfTags,
        effectTags: spellEffectTags
      });
      const penRes = rollResistancePenetrationCheck({
        casterOrManifesterLevel: entry.casterLevel,
        penetrationBonus: penBonus,
        targetResistance: targetSr
      });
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
