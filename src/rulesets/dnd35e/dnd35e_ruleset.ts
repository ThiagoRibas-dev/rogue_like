import {
  DND35E_DEFAULT_FRIENDLY_FIRE_POLICY,
  type FriendlyFirePolicy
} from '../../constants/friendly_fire.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import { applyStatusEffect } from '../../systems/status/status_apply.ts';
import { ComponentType, type FighterComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  HudVitalsDTO,
  RulesetBaseFileDescriptor,
  RulesetBlankSlateSeed,
  RulesetContract,
  RulesetEditorSchemas,
  RulesetSystemFileDescriptor,
  ViewGroup
} from '../../types/ruleset.types.ts';
import {
  findDnD35eAbilityHandler,
  findDnD35eAbilityHandlerByTargetingVerb
} from './cartridge/ability_dispatch_registry.ts';
import { tryDnD35ePurgeStatusEffect } from './afflictions/affliction_cure.ts';
import {
  onDnD35eWorkshopRecipeCompleted,
  resolveDnD35eCorpseHarvestProfiles
} from './afflictions/affliction_crafting.ts';
import { resolveDnD35eAfflictionStage } from './afflictions/affliction_progression.ts';
import { onDnD35eFieldOccupantTick, onDnD35eItemConsumed } from './afflictions/affliction_vectors.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from './cartridge/dnd35e_combat_adapter.ts';
import { resolveDnD35eProjectileImpact } from './combat/splash_weapon_resolver.ts';
import { triggerStoredSpellTrap } from './equipment/item_utility_resolvers.ts';
import { onDnD35eStatusEffectExpired, projectDnD35eActiveEffects } from './cartridge/dnd35e_active_effects.ts';
import {
  computeDnD35eEffectiveStats,
  evaluateDnD35eEntityDAG,
  isDnD35ActorImmuneToFlatFooted,
  projectDnD35eActorSemanticTags
} from './cartridge/dnd35e_dag_adapter.ts';
import {
  evaluateDnD35eActorDownedState,
  evaluateDnD35eActorStabilizationTick
} from './cartridge/dnd35e_downed_state.ts';
import {
  getDnD35eDebugActorDiagnostics,
  restoreDnD35eActorResourcesForDebug
} from './cartridge/dnd35e_debug_diagnostics.ts';
import { evaluateActorGearInvariants, onActorInvariantStateChangedHandler } from './combat/invariant_enforcement.ts';
import { onDnD35eEntitySpawned } from './cartridge/dnd35e_spawn_hydrator.ts';
import { validateChargeLine } from './combat/charge_resolver.ts';
import { resolveBullRushImpact } from './combat/bull_rush_resolver.ts';
import { collectConditionRuleOverrides } from './combat/condition_registry.ts';
import { resolveSavingThrow } from './combat/damage_vitality.ts';
import { evaluateMovementApproachWards } from './combat/interaction_ward_resolver.ts';
import { computeActorCarriedWeightLbs, computeEncumbranceState } from './combat/tactical_doctrine.ts';
import { evaluateDnD35eNpcFriendlyFireInfightingChance } from './combat/npc_infighting_matrix.ts';
import { resolveDnD35ePendingReactionPrompt } from './magic/pending_reaction_resolver.ts';
import { computeDnD35eTargetingPreviewTiles } from './magic/target_category_filter.ts';
import { collectCreatureLoreTraitDescriptors, evaluateAndRecordMonsterLore } from './skills/monster_lore_tracker.ts';
import {
  evaluateDnD35eAltitudeAdjustment,
  evaluateDnD35eElevationCombat,
  resolveDnD35eFallLanded,
  resolveDnD35eMovementModes
} from './spatial/dnd35e_spatial_3d.ts';
import { measureDnD35Distance3DFt } from './spatial/grid_geometry.ts';
import { DND35E_DEFAULT_CURRENCY_CONFIG } from './currency.ts';
import { DND35E_DEFAULT_WORLD_CLOCK_CONFIG } from './world_clock.ts';
import { DND35E_MANEUVER_KEY } from './constants/protocol_keys.constants.ts';
import { checkDnD35eRuleset } from './dnd35e_validator.ts';
import { resolveDnD35eItemHandRequirement } from './equipment_physics.ts';
import { DND35E_BASE_AC, resolveTypedModifiers, resolveTypedModifiersWithBreakdown } from './modifiers.ts';
import type { Verb } from '../../constants/verbs.constants.ts';
import {
  aggregateProgressionChassis,
  calculateMulticlassXpMultiplier,
  computeXpThresholdForLevel
} from './progression.ts';
import { resolveDnD35eKillXpReward } from './progression/cr_xp_table.ts';
import {
  getDnD35eValidVerbsForTarget,
  projectDnD35eInspectLoreLines,
  resolveDnD35eSkillVerb,
  validateDnD35eWandActivation
} from './skill_verbs.ts';
import {
  evaluateDnD35eDialogueSkillCheck,
  evaluateDnD35eTradePriceModifier,
  getDnD35eActorSkillModifier,
  getDnD35eTradeSocialActions,
  resolveDnD35eTradeSocialSkill
} from './skills/trade_social_checks.ts';
import { evaluateDnD35eLanguageComprehension } from './skills/language_comprehension.ts';
import {
  evaluateDnD35eBondExclusivityBreach,
  evaluateDnD35eDeedAgainstInvariants,
  evaluateDnD35eDeedAgainstReligion,
  evaluateDnD35eInterpersonalEligibility,
  evaluateDnD35eSocialInsightAccess,
  projectDnD35eAttitudeFromOpinion,
  resolveDnD35eActorDeathDisposition,
  resolveDnD35eGrudgePolicy,
  sanitizeDnD35eResurrectedActor
} from './skills/attitude_projection.ts';
import { getDnD35EntityData, setDnD35EntityData } from './srd_registry.ts';
import {
  resolveDnD35eActorSettlementEconomyModifiers,
  resolveDnD35eActorSocialActions,
  resolveDnD35eSocialAttitudeShift
} from './settlement_economy_resolver.ts';
import { resolveDnD35eActorSpatialProfile, syncDnD35eActorSpatialFootprint } from './spatial/footprint_resolver.ts';
import { evaluateActorTileHazardOccupation } from './spatial/terrain_traversal_resolver.ts';
import { executeDnD35eSpellCast, resolveDnD35eSpellItemEffect } from './magic/spell_cast_resolver.ts';
import { evaluateDivinationCountermeasures } from './magic/illusion_mask_resolver.ts';
import { completeDnD35eResurrection } from './magic/resurrection_resolver.ts';
import { collectDnD35eSpellSubTargetCandidates } from './magic/spell_subtarget.ts';
import { syncActorResourcePoolsComponent } from './level_ledger.ts';
import {
  hasDnD35eActiveRuleOverride,
  onDnD35eOffspringSynthesized,
  resolveDnD35eActorEffectiveTags,
  resolveDnD35eActorHusbandryProfile,
  resolveDnD35eAllDemographicProfiles,
  resolveDnD35eAllSettlementCategories,
  resolveDnD35eDemographicProfile,
  resolveDnD35eLifeStageTable,
  resolveDnD35eReproductionParams,
  resolveDnD35eRuntimeSpeciesCompatibilityRules,
  resolveDnD35eSettlementCategory,
  resolveDnD35eSpeciesCompatibilityRules,
  resolveDnD35eTamingCheck
} from './lifecycle_resolver.ts';
import { spawnArcaneCasterSpellbookLoot } from './magic/spellbook_loot.ts';
import { DND35E_SYSTEM_CONTENT_FILES } from './system_content_files.ts';
import { getDnD35SystemContent, parseDnD35SystemContent } from './types/dnd35e_system.types.ts';
import { DEFAULT_DND35E_RULESET_OPTIONS, DnD35RulesetOptionsSchema } from './types/system/base_system.types.ts';
import { DnD35EntityTemplateRulesetDataSchema } from './types/system/entity_ruleset_data.types.ts';
import { DnD35ItemDefinitionSchema } from './types/system/item_system.types.ts';
import {
  DND35E_CREATURE_TYPE_TAG,
  DND35E_GAZE_DEFENSE_KEY,
  DND35E_IMMUNITY_KEY,
  DND35E_RULE_KEY,
  DND35E_STATUS_TAG,
  DND35E_TILE_TAG,
  DND35E_TRAIT_TAG
} from './constants/protocol_keys.constants.ts';
import { hasActorImmunity } from './semantic_tags.ts';
import { DND35E_GAZE_DEFENSE_STANCE_OPTIONS } from './combat/gaze_defense.ts';
import {
  canDnD35eActorPerformIntent,
  evaluateDnD35eActorIntentAffordability,
  hasDnD35eActorActedThisTurn,
  hasDnD35eActorMovementInProgress,
  onDnD35eActorMovementStep,
  onDnD35eActorTurnEnd,
  onDnD35eActorTurnStart,
  onDnD35eCombatStart,
  onDnD35eWorldHourElapsed,
  resolveDnD35eActionEnergyCost
} from './cartridge/dnd35e_lifecycle_adapter.ts';
import { resolveDnD35eCommandAuthority, resolveDnD35eCommandAuthorityProfile } from './command_authority.ts';

export * from './cartridge/dnd35e_combat_adapter.ts';
export * from './cartridge/dnd35e_dag_adapter.ts';
export * from './cartridge/dnd35e_lifecycle_adapter.ts';

/**
 * Grants XP to an actor under the D&D 3.5e triangular XP progression table
 * ($\text{Threshold}(L+1) = \frac{L(L+1)}{2} \times 1000$).
 *
 * @param state The current GameState.
 * @param entityId The recipient entity ID.
 * @param amount The XP amount to grant.
 * @returns Updated GameState.
 */
function grantDnD35eXp(state: GameState, entityId: EntityId, amount: number): GameState {
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter || amount <= 0) return state;

  const dndData = getDnD35EntityData(state, entityId);
  const sysContent = getDnD35SystemContent(state.campaign);
  const xpMultiplier = sysContent
    ? calculateMulticlassXpMultiplier(
        dndData.tracks,
        sysContent.classes,
        dndData.favoredClass ?? 'any',
        dndData.enforceMulticlassXpPenalty ?? true
      )
    : 1.0;
  const adjustedAmount = Math.max(0, Math.floor(amount * xpMultiplier));

  const newXp = fighter.xp + adjustedAmount;
  const nextLevel = fighter.level + 1;
  const nextThreshold = computeXpThresholdForLevel(nextLevel);

  let nextState = addComponent(state, entityId, { ...fighter, xp: newXp });

  if (newXp >= nextThreshold) {
    nextState = addMessage(
      nextState,
      '[D&D 3.5e] Level Up Available! Press [U] or click the ribbon to advance your character.',
      MessageLogCategory.System
    );
  }

  return nextState;
}

/**
 * Projects HUD vitals for the `dnd35e` ruleset cartridge (displaying BAB and Full AC sockets).
 *
 * @param state The current GameState.
 * @param playerEntityId The player entity ID.
 * @returns The projected `HudVitalsDTO`, or `null` if the player lacks combat stats.
 */
function projectDnD35eHudVitals(state: GameState, playerEntityId: EntityId): HudVitalsDTO | null {
  const fighter = getComponent(state, playerEntityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return null;

  const stats = computeDnD35eEffectiveStats(state, playerEntityId);
  const hpMax = Math.max(0, stats.maxHp);
  const hpCurrent = fighter.hp;
  const rawHpPercent = hpMax > 0 ? Math.round((hpCurrent / hpMax) * 100) : 0;
  const hpPercent = Math.max(0, Math.min(100, Math.max(0, rawHpPercent)));

  const xpNext = Math.max(1, computeXpThresholdForLevel(fighter.level + 1));
  const xpPercent = Math.max(0, Math.min(100, Math.round((fighter.xp / xpNext) * 100)));

  const formattedBab = stats.attack >= 0 ? `+${stats.attack}` : `${stats.attack}`;
  const armorClass = DND35E_BASE_AC + stats.defense;

  return {
    levelLabel: `ECL ${fighter.level}`,
    hpCurrent,
    hpMax,
    hpPercent,
    xpPercent,
    xpText: `${fighter.xp} / ${xpNext}`,
    primaryStat: { label: 'BAB', value: formattedBab },
    secondaryStat: { label: 'AC', value: armorClass.toString() }
  };
}

function formatSignedBonus(value: number): string {
  return value >= 0 ? `+${value}` : `${value}`;
}

/**
 * Projects D&D 3.5e combat stats (HP, Full/Touch/Flat-Footed AC, BAB, Saves) for the HUD Inspect panel.
 */
function projectDnD35eInspectStats(
  state: GameState,
  targetEntityId: EntityId
): ReadonlyArray<{ readonly label: string; readonly value: string; readonly color?: string | undefined }> {
  const fighter = getComponent(state, targetEntityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return [];

  const stats = computeDnD35eEffectiveStats(state, targetEntityId);
  const dag = evaluateDnD35eEntityDAG(state, targetEntityId);
  if (!dag) {
    return [
      { label: 'HP', value: `${fighter.hp}/${stats.maxHp}` },
      { label: 'AC', value: `${DND35E_BASE_AC + stats.defense}` },
      { label: 'BAB', value: formatSignedBonus(stats.attack) }
    ];
  }

  const { acBreakdown, saves } = dag.dagResult;
  const totalBab = dag.dagResult.effectiveBab ?? aggregateProgressionChassis(dag.dndData.tracks, 0).totalBab;
  const formattedBab = formatSignedBonus(totalBab);
  return [
    { label: 'HP', value: `${fighter.hp}/${stats.maxHp}` },
    {
      label: 'AC',
      value: `${acBreakdown.fullAC} (T ${acBreakdown.touchAC} / FF ${acBreakdown.flatFootedAC})`
    },
    { label: 'BAB', value: formattedBab },
    {
      label: 'Saves',
      value: `F ${formatSignedBonus(saves.fort)} / R ${formatSignedBonus(saves.ref)} / W ${formatSignedBonus(saves.will)}`
    }
  ];
}

/**
 * Evaluates declarative `'interaction_reach_tiles'` StatModifiers (e.g., Mage Hand or telekinesis buffs)
 * to extend an actor's effective physical/touch interaction reach beyond baseline natural/probe reach.
 */
function resolveDnD35eInteractionReachTiles(
  state: GameState,
  actorId: EntityId,
  _verb: Verb,
  baseReachTiles: number
): number {
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  if (!dag) return baseReachTiles;
  const reachMods = (dag.statModifiers ?? []).filter((m) => m.targetStat === 'interaction_reach_tiles');
  if (reachMods.length === 0) return baseReachTiles;
  const bonusReach = resolveTypedModifiers(reachMods, { selfTags: dag.selfTags });
  return Math.max(baseReachTiles, baseReachTiles + bonusReach);
}

const DND35E_BASE_CONTENT_FILES: ReadonlyArray<RulesetBaseFileDescriptor> = [
  { key: 'status', filename: 'status.json' },
  { key: 'effects', filename: 'effects.json' }
];

/**
 * The `dnd35e` (Dungeons & Dragons 3.5e SRD) ruleset cartridge entry point.
 */
export const dnd35eRulesetContract: RulesetContract = {
  id: 'dnd35e',
  metadata: {
    id: 'dnd35e',
    name: 'Dungeons & Dragons 3.5e (SRD)',
    shortLabel: 'D&D 3.5e',
    badgeIcon: '🐉',
    version: '1.0.0',
    description:
      'Tactical d20 open-gaming ruleset featuring 6 Ability Scores, 18-type bonus stacking, 5-ft footprint/reach & cover geometry, 5-tier action economy, Attacks of Opportunity, and Vancian spellcasting.',
    features: [
      '6 Ability Scores & 18-Type Bonus Stacking Engine',
      'Full / Touch / Flat-Footed AC & Saving Throws (Fort/Ref/Will)',
      '5-Foot Grid Reach Rings, Cover & Flanking Geometry',
      '5-Tier Action Economy, Attacks of Opportunity & Vancian Magic'
    ]
  },
  getEffectiveActorStats: computeDnD35eEffectiveStats,
  resolveMeleeAttack: resolveDnD35eMeleeAttack,
  processDamage: processDnD35eDamage,
  grantActorXp: grantDnD35eXp,
  projectHudVitals: projectDnD35eHudVitals,
  projectInspectStats: projectDnD35eInspectStats,
  resolveInteractionReachTiles: resolveDnD35eInteractionReachTiles,
  resolveItemEffect: resolveDnD35eSpellItemEffect,
  getEditorViewGroups(baseGroups: ReadonlyArray<ViewGroup>): ReadonlyArray<ViewGroup> {
    return baseGroups;
  },
  getBaseContentFiles(): ReadonlyArray<RulesetBaseFileDescriptor> {
    return DND35E_BASE_CONTENT_FILES;
  },
  getSystemContentFiles(): ReadonlyArray<RulesetSystemFileDescriptor> {
    return DND35E_SYSTEM_CONTENT_FILES;
  },
  parseSystemContent(raw: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
    return parseDnD35SystemContent(raw) as unknown as Readonly<Record<string, unknown>>;
  },
  validateCampaignRuleset: checkDnD35eRuleset,
  resolveSkillVerb: resolveDnD35eSkillVerb,
  getValidRulesetVerbsForTarget: getDnD35eValidVerbsForTarget,
  validateWandActivation: validateDnD35eWandActivation,
  projectInspectLoreLines: projectDnD35eInspectLoreLines,
  onCombatStart: onDnD35eCombatStart,
  onActorTurnStart: onDnD35eActorTurnStart,
  onActorTurnEnd: onDnD35eActorTurnEnd,
  onActorMovementStep: onDnD35eActorMovementStep,
  getEntityMovementModes(state, entityId) {
    return resolveDnD35eMovementModes(state, entityId);
  },
  evaluateCombatChargeIntent(state, attackerId, defenderId) {
    return validateChargeLine(state, attackerId, defenderId).valid;
  },
  resolveActionEnergyCost: resolveDnD35eActionEnergyCost,
  evaluateActorIntentAffordability: evaluateDnD35eActorIntentAffordability,
  canActorPerformIntent: canDnD35eActorPerformIntent,
  hasActorActedThisTurn: hasDnD35eActorActedThisTurn,
  hasActorMovementInProgress: hasDnD35eActorMovementInProgress,
  collectSubTargetCandidates: collectDnD35eSpellSubTargetCandidates,
  onActorGearChanged(state, actorId) {
    const sys = getDnD35SystemContent(state.campaign);
    if (!sys) return state;
    const synced = syncActorResourcePoolsComponent(state, actorId, getDnD35EntityData(state, actorId), sys);
    return evaluateActorGearInvariants(synced, actorId, { onGearChanged: true });
  },
  onActorInvariantStateChanged: onActorInvariantStateChangedHandler,
  resolveAimedAction(state, actorId, targetPos, context) {
    if (context.verb === 'cast_spell' && context.spellId && context.classId) {
      return executeDnD35eSpellCast(state, actorId, targetPos, {
        classId: context.classId,
        spellId: context.spellId,
        slotId: context.slotId,
        spellLevel: context.spellLevel,
        convertedSpellId: context.convertedSpellId,
        metamagicFeatIds: context.metamagicFeatIds,
        ...(context.targetItemEntityId !== undefined ? { targetItemEntityId: context.targetItemEntityId } : {}),
        ...(context.subTarget !== undefined ? { subTarget: context.subTarget } : {})
      });
    }
    const targetHandler = findDnD35eAbilityHandlerByTargetingVerb(context.verb);
    if (targetHandler?.executeTargeted) {
      return targetHandler.executeTargeted(state, actorId, targetPos, context);
    }
    return { state, success: false };
  },
  resolveUseAbility(state, intent) {
    const matched = findDnD35eAbilityHandler(intent.effectId);
    return matched ? matched.handler.execute(state, intent.entityId, matched.parsed) : null;
  },
  resolveActorSpatialProfile: resolveDnD35eActorSpatialProfile,
  syncActorSpatialFootprint: syncDnD35eActorSpatialFootprint,
  onWorldHourElapsed: onDnD35eWorldHourElapsed,
  resolveItemHandRequirement: resolveDnD35eItemHandRequirement,
  getDefaultCurrencyConfig: () => DND35E_DEFAULT_CURRENCY_CONFIG,
  getDefaultWorldClockConfig: () => DND35E_DEFAULT_WORLD_CLOCK_CONFIG,
  getTradeSocialActions: getDnD35eTradeSocialActions,
  evaluateTradePriceModifier: evaluateDnD35eTradePriceModifier,
  resolveTradeSocialSkill: resolveDnD35eTradeSocialSkill,
  evaluateDialogueSkillCheck: evaluateDnD35eDialogueSkillCheck,
  getActorSkillModifier: getDnD35eActorSkillModifier,
  projectActorSemanticTags: projectDnD35eActorSemanticTags,
  onEntitySpawned: onDnD35eEntitySpawned,
  resolveKillXpReward: resolveDnD35eKillXpReward,
  interceptInformationQuery: evaluateDivinationCountermeasures,
  onAmbushSurprise(state, surprisedEntityIds) {
    let nextState = state;
    for (const entityId of surprisedEntityIds) {
      const dag = evaluateDnD35eEntityDAG(nextState, entityId);
      const isImmuneToFlatFooted = isDnD35ActorImmuneToFlatFooted(dag);
      if (isImmuneToFlatFooted) {
        const actorName = resolveEntityDisplayName(nextState, entityId, 'Actor');
        nextState = addMessage(nextState, `${actorName} cannot be caught flat-footed!`, MessageLogCategory.System);
        continue;
      }
      const dndData = getDnD35EntityData(nextState, entityId);
      const conds = dndData.conditions ?? [];
      const nextConds = conds.includes('flat_footed') ? conds : [...conds, 'flat_footed' as const];
      const nextBudget = dndData.actionBudget ? { ...dndData.actionBudget, isFlatFooted: true } : undefined;
      nextState = setDnD35EntityData(nextState, entityId, {
        ...dndData,
        conditions: nextConds,
        ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {})
      });
      nextState = applyStatusEffect(
        nextState,
        entityId,
        DND35E_MANEUVER_KEY.StatusFlatFootedUntilTurnStart,
        1,
        undefined,
        undefined,
        {
          displayName: 'Flat-Footed (Surprised)',
          summary: 'Caught flat-footed until the start of your first turn.',
          linkedConditionId: 'flat_footed',
          replaceExisting: true,
          polarity: 'debuff',
          isPermanent: false
        }
      );
    }
    return nextState;
  },
  resolveStatusProgressionStage: resolveDnD35eAfflictionStage,
  tryPurgeStatusEffect: tryDnD35ePurgeStatusEffect,
  resolveStatusSecondaryStage(state, entityId, _activeEffect, statusDef) {
    const dc = statusDef.secondarySaveDc ?? 14;
    const effectTags =
      statusDef.tags && statusDef.tags.length > 0
        ? statusDef.tags.map((t) => (t.startsWith('effect:') ? t : `effect:${t}`))
        : [`effect:${statusDef.id}`];
    const baseDag = evaluateDnD35eEntityDAG(state, entityId);
    const liveImmunities = baseDag?.dndData.immunities ?? [];
    const isImmune = effectTags.some((tag) => {
      const normalized = tag.startsWith('effect:') ? tag.slice('effect:'.length) : tag;
      return liveImmunities.includes(normalized) || liveImmunities.includes(tag);
    });
    if (isImmune) {
      const name = resolveEntityDisplayName(state, entityId, 'Someone');
      return {
        state: addMessage(
          state,
          `${name} is immune to secondary ${statusDef.name} effects.`,
          MessageLogCategory.System
        ),
        resisted: true
      };
    }
    const contextualDag = evaluateDnD35eEntityDAG(state, entityId, { effectTags });
    const totalFort = contextualDag?.dagResult.saves.fort ?? baseDag?.dagResult.saves.fort ?? 0;
    const baselineFort = baseDag?.dagResult.saves.fort ?? totalFort;
    const contextualBonus = totalFort - baselineFort;
    const contextualMod = contextualDag?.dagResult.saveBreakdowns?.fort.modifierBreakdown.activeModifiers.find(
      (m) => m.condition?.effectTagsAny !== undefined
    );
    const contextualBonusType = contextualMod?.bonusType ?? 'resistance';

    const saveRes = resolveSavingThrow({
      saveType: 'fort',
      baseSave: totalFort,
      abilityModifier: 0,
      miscBonus: 0,
      dc
    });
    const name = resolveEntityDisplayName(state, entityId, 'Someone');
    const bonusNote = contextualBonus > 0 ? ` (+${contextualBonus} ${contextualBonusType})` : '';
    const msg = saveRes.success
      ? `${name} resists secondary ${statusDef.name} damage (Fortitude ${saveRes.total}${bonusNote} vs DC ${dc})!`
      : `${name} fails to resist secondary ${statusDef.name} damage (Fortitude ${saveRes.total}${bonusNote} vs DC ${dc})!`;
    return {
      state: addMessage(state, msg, saveRes.success ? MessageLogCategory.System : MessageLogCategory.CombatHit),
      resisted: saveRes.success
    };
  },
  isActorImmuneToDrowning(state, entityId) {
    const dndData = getDnD35EntityData(state, entityId);
    if (dndData.abilityScores?.con?.base === null) return true;
    const dag = evaluateDnD35eEntityDAG(state, entityId);
    if (!dag) return false;
    if (dag.dagResult.abilityBreakdowns?.con?.effectiveScore === null) return true;
    return (
      dag.selfTags.includes(DND35E_TRAIT_TAG.WaterBreathing) ||
      dag.selfTags.includes(DND35E_TRAIT_TAG.NoBreathe) ||
      hasActorImmunity(dndData.immunities ?? [], dag.selfTags, DND35E_IMMUNITY_KEY.Suffocation) ||
      hasActorImmunity(dndData.immunities ?? [], dag.selfTags, DND35E_IMMUNITY_KEY.Drowning) ||
      dag.selfTags.includes(DND35E_CREATURE_TYPE_TAG.Undead) ||
      dag.selfTags.includes(DND35E_CREATURE_TYPE_TAG.Construct)
    );
  },
  getActorMaxBreathTurns(state, entityId) {
    const dag = evaluateDnD35eEntityDAG(state, entityId);
    const conScore =
      dag?.dagResult.abilityBreakdowns?.con?.effectiveScore ??
      getDnD35EntityData(state, entityId).abilityScores?.con?.base ??
      10;
    return Math.max(1, (conScore ?? 10) * 2);
  },
  onCrossingCollapsedForOccupant(state, occupantId, x, y) {
    return evaluateActorTileHazardOccupation(state, occupantId, x, y);
  },
  onEntityDied(state, victimId, x, y) {
    return spawnArcaneCasterSpellbookLoot(state, victimId, x, y).state;
  },
  onStatusEffectExpired: onDnD35eStatusEffectExpired,
  projectActiveEffects: projectDnD35eActiveEffects,
  measureDistance3DFt: measureDnD35Distance3DFt,
  evaluateElevationCombatModifiers: evaluateDnD35eElevationCombat,
  onEntityFallLanded: resolveDnD35eFallLanded,
  canActorAdjustAltitude: evaluateDnD35eAltitudeAdjustment,
  evaluateLanguageComprehension: evaluateDnD35eLanguageComprehension,
  resolvePendingReactionPrompt: resolveDnD35ePendingReactionPrompt,
  resolveShove(state, actorId, targetEntityId) {
    const res = resolveBullRushImpact(state, {
      attackerId: actorId,
      defenderId: targetEntityId
    });
    return {
      state: res.state,
      success: res.success,
      pushedSquares: res.pushedSquares
    };
  },
  evaluateStatModifierTotal(state, entityId, targetStat) {
    const evaluated = evaluateDnD35eEntityDAG(state, entityId);
    if (!evaluated) return 0;
    const matching = (evaluated.statModifiers ?? []).filter((m) => m.targetStat === targetStat);
    if (matching.length === 0) return 0;
    return resolveTypedModifiersWithBreakdown(matching, { selfTags: evaluated.selfTags }).total;
  },
  resolveFriendlyFirePolicy(state): FriendlyFirePolicy {
    return state.campaign.rules.combat?.friendlyFirePolicy ?? DND35E_DEFAULT_FRIENDLY_FIRE_POLICY;
  },
  evaluateNpcFriendlyFireInfightingChance: evaluateDnD35eNpcFriendlyFireInfightingChance,
  computeTargetingPreviewTiles: computeDnD35eTargetingPreviewTiles,
  projectAttitudeFromOpinion: projectDnD35eAttitudeFromOpinion,
  evaluateSocialInsightAccess: evaluateDnD35eSocialInsightAccess,
  resolveActorDeathDisposition: resolveDnD35eActorDeathDisposition,
  resolveGrudgePolicy: resolveDnD35eGrudgePolicy,
  onActorResurrected: sanitizeDnD35eResurrectedActor,
  onDeceasedSoulAcceptedResurrection: completeDnD35eResurrection,
  evaluateInterpersonalEligibility: evaluateDnD35eInterpersonalEligibility,
  evaluateBondExclusivityBreach: evaluateDnD35eBondExclusivityBreach,
  evaluateDeedAgainstReligion: evaluateDnD35eDeedAgainstReligion,
  evaluateDeedAgainstInvariants: evaluateDnD35eDeedAgainstInvariants,
  resolveDeityDefinition(state, deityId) {
    return getDnD35SystemContent(state.campaign)?.deities[deityId];
  },
  resolveAllDeities(campaign) {
    return getDnD35SystemContent(campaign)?.deities ?? {};
  },
  resolveCommandAuthority: resolveDnD35eCommandAuthority,
  resolveCommandAuthorityProfile: resolveDnD35eCommandAuthorityProfile,
  resolveLifeStageTable: resolveDnD35eLifeStageTable,
  resolveSpeciesCompatibilityRules: resolveDnD35eSpeciesCompatibilityRules,
  resolveRuntimeSpeciesCompatibilityRules: resolveDnD35eRuntimeSpeciesCompatibilityRules,
  resolveSettlementCategory: resolveDnD35eSettlementCategory,
  resolveAllSettlementCategories: resolveDnD35eAllSettlementCategories,
  resolveActorSettlementEconomyModifiers: resolveDnD35eActorSettlementEconomyModifiers,
  resolveActorSocialActions: resolveDnD35eActorSocialActions,
  resolveSocialAttitudeShift: resolveDnD35eSocialAttitudeShift,
  resolveDemographicProfile: resolveDnD35eDemographicProfile,
  resolveAllDemographicProfiles: resolveDnD35eAllDemographicProfiles,
  resolveReproductionParams: resolveDnD35eReproductionParams,
  onOffspringSynthesized: onDnD35eOffspringSynthesized,
  resolveTamingCheck: resolveDnD35eTamingCheck,
  hasActiveRuleOverride: hasDnD35eActiveRuleOverride,
  resolveActorEffectiveTags: resolveDnD35eActorEffectiveTags,
  resolveActorHusbandryProfile: resolveDnD35eActorHusbandryProfile,
  resolveActorVitalityProfile(state, actorId) {
    const evaluated = evaluateDnD35eEntityDAG(state as GameState, actorId);
    if (!evaluated) {
      return {
        naturalHealingPerRound: 0,
        healingRateMultiplier: 1,
        negateBleed: false,
        sourcePaths: []
      };
    }
    const mods = evaluated.statModifiers ?? [];
    const rateMods = mods.filter((m) => m.targetStat === 'natural_healing_per_round');
    const multMods = mods.filter((m) => m.targetStat === 'natural_healing_multiplier');
    const rateRes =
      rateMods.length > 0
        ? resolveTypedModifiersWithBreakdown(rateMods, { selfTags: evaluated.selfTags })
        : { total: 0, activeModifiers: [] };
    const multRes =
      multMods.length > 0
        ? resolveTypedModifiersWithBreakdown(multMods, { selfTags: evaluated.selfTags })
        : { total: 0, activeModifiers: [] };
    const healingRateMultiplier = multRes.total > 0 ? multRes.total : 1;
    const negateBleed = hasDnD35eActiveRuleOverride(state, actorId, DND35E_RULE_KEY.NegateBleed);
    const sourcePaths = Array.from(
      new Set([
        ...rateRes.activeModifiers.map((m) => m.sourcePath ?? m.sourceId),
        ...multRes.activeModifiers.map((m) => m.sourcePath ?? m.sourceId),
        ...(negateBleed ? [`rule:${DND35E_RULE_KEY.NegateBleed}`] : [])
      ])
    );
    return {
      naturalHealingPerRound: rateRes.total,
      healingRateMultiplier,
      negateBleed,
      sourcePaths
    };
  },
  evaluateActorDownedState: evaluateDnD35eActorDownedState,
  evaluateActorStabilizationTick: evaluateDnD35eActorStabilizationTick,
  getActorConditionFlagIds(state, entityId) {
    const conditions = getDnD35EntityData(state as GameState, entityId).conditions ?? [];
    if (conditions.length === 0) return [];
    const condEffects = getDnD35SystemContent(state.campaign)?.conditionEffects;
    const expanded = new Set<string>();
    for (const condId of conditions) {
      expanded.add(condId);
      const grantedTags = condEffects?.[condId]?.grantedTags;
      if (!grantedTags) continue;
      for (const tag of grantedTags) {
        if (tag.startsWith('condition:')) {
          expanded.add(tag.slice('condition:'.length));
        }
      }
    }
    for (const rule of collectConditionRuleOverrides(conditions, condEffects)) {
      if (rule.ruleKey === DND35E_RULE_KEY.CanAttack && rule.value === false) {
        expanded.add('calmed');
      } else if (rule.ruleKey === DND35E_RULE_KEY.CanMove && rule.value === false) {
        expanded.add('pinned');
      } else if (rule.ruleKey === DND35E_RULE_KEY.ConfusedBehavior && rule.value === true) {
        expanded.add('confused');
      }
    }
    return Array.from(expanded);
  },
  canActorPassSolidObstacle(state, entityId, tileDef, _x, _y, _z) {
    const tileTags = tileDef.tags ?? [];
    if (tileTags.some((t) => DND35E_TILE_TAG.WallPassageBlocked.includes(t))) {
      return false;
    }
    if (
      tileDef.isOpenAir === true ||
      tileDef.hazardKind !== undefined ||
      tileTags.some((t) => DND35E_TILE_TAG.WallPassageNonSolidHazards.includes(t))
    ) {
      return false;
    }
    const isPassableWall =
      tileDef.isSolidObstacle === true ||
      (tileDef.walkable === false &&
        (tileTags.some((t) => DND35E_TILE_TAG.WallSolidIndicators.includes(t)) || !tileDef.transparent));
    if (!isPassableWall) {
      return false;
    }
    const dndData = getDnD35EntityData(state as GameState, entityId);
    if (dndData.planarPhase === 'ethereal' || dndData.planarPhase === 'blinking') {
      return true;
    }
    const dag = evaluateDnD35eEntityDAG(state as GameState, entityId);
    const selfTags = dag?.selfTags ?? [];
    if (
      selfTags.includes(DND35E_STATUS_TAG.ConditionIncorporeal) ||
      selfTags.includes(DND35E_STATUS_TAG.EtherealWallPassage)
    ) {
      return true;
    }
    return dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.PhaseDoorActive && r.value === true) ?? false;
  },
  resolveActorCarryWeightLimitLbs(state, entityId) {
    const dndData = getDnD35EntityData(state as GameState, entityId);
    const dag = evaluateDnD35eEntityDAG(state as GameState, entityId);
    const strScore = dag?.dagResult.effectiveAbilities.str.base ?? dndData.abilityScores?.str?.base ?? 10;
    const size = dag?.dagResult.effectiveSize ?? dndData.sizeCategory ?? 'medium';
    const currentWeightLbs = computeActorCarriedWeightLbs(state as GameState, entityId);
    const encumbrance = computeEncumbranceState(
      strScore,
      size,
      currentWeightLbs,
      undefined,
      dndData.anatomyBodyPlan === 'quadruped'
    );
    return {
      currentWeightLbs,
      maxWeightLbs: encumbrance.heavyMaxLb
    };
  },
  resolveLegacySummaryLines(state, entityId) {
    const dndData = getDnD35EntityData(state, entityId);
    const sys = getDnD35SystemContent(state.campaign);
    const lines: string[] = [];
    const raceName = (dndData.raceId && sys?.races[dndData.raceId]?.name) ?? dndData.raceId ?? 'Adventurer';
    const trackSummary =
      dndData.tracks.length > 0
        ? dndData.tracks.map((t) => `${sys?.classes[t.trackId]?.name ?? t.trackId} ${t.levels}`).join(' / ')
        : 'Level 1';
    const chassis = aggregateProgressionChassis(dndData.tracks, 0, dndData.levelAdjustment);
    lines.push(
      `Build: ${raceName} — ${trackSummary} (ECL ${chassis.ecl}, ${chassis.totalHD} HD, BAB ${formatSignedBonus(chassis.totalBab)})`
    );
    if (dndData.alignment) {
      const deityLabel =
        dndData.deityId !== undefined ? ` • Patron: ${sys?.deities?.[dndData.deityId]?.name ?? dndData.deityId}` : '';
      lines.push(`Alignment: ${dndData.alignment}${deityLabel}`);
    }
    if (dndData.feats.length > 0) {
      const featNames = dndData.feats.map((id) => sys?.feats[id]?.name ?? id);
      lines.push(`Feats (${featNames.length}): ${featNames.slice(0, 6).join(', ')}${featNames.length > 6 ? '…' : ''}`);
    }
    return lines;
  },
  getRulesetDataSchemas(): RulesetEditorSchemas {
    return {
      entity: DnD35EntityTemplateRulesetDataSchema,
      item: DnD35ItemDefinitionSchema,
      rulesetOptions: DnD35RulesetOptionsSchema
    };
  },
  getReferenceOptions(doc, kind) {
    const sysObj = doc.systemContent as Readonly<Record<string, unknown>> | undefined;
    if (kind === 'effect') {
      const sysSpells = sysObj?.['spells'];
      if (sysSpells && typeof sysSpells === 'object' && !Array.isArray(sysSpells)) {
        return Object.keys(sysSpells as Record<string, unknown>)
          .sort()
          .map((id) => `spell:${id}`);
      }
      return null;
    }
    if (kind === 'disease') {
      const sysDiseases = sysObj?.['diseases'];
      if (sysDiseases && typeof sysDiseases === 'object' && !Array.isArray(sysDiseases)) {
        return Object.keys(sysDiseases as Record<string, unknown>).sort();
      }
      return null;
    }
    if (kind === 'poison') {
      const sysPoisons = sysObj?.['poisons'];
      if (sysPoisons && typeof sysPoisons === 'object' && !Array.isArray(sysPoisons)) {
        return Object.keys(sysPoisons as Record<string, unknown>).sort();
      }
      return null;
    }
    return null;
  },
  getDebugActorDiagnostics: getDnD35eDebugActorDiagnostics,
  restoreActorResourcesForDebug: restoreDnD35eActorResourcesForDebug,
  getXpThresholdForLevel(_state, _entityId, targetLevel) {
    return computeXpThresholdForLevel(targetLevel);
  },
  createBlankSlateSeed(): RulesetBlankSlateSeed {
    return {
      defaultCampaignId: 'custom-dnd35e-campaign',
      defaultCampaignName: 'My D&D 3.5e Adventure',
      defaultDescription: 'A custom D&D 3.5e dungeon crawl.',
      playerOverrides: {
        archetypeId: 'player',
        bodyPlanId: 'humanoid_biped',
        equipmentSlots: [
          'head',
          'neck',
          'torso',
          'waist',
          'back',
          'arm',
          'arm',
          'hand',
          'hand',
          'finger',
          'finger',
          'leg',
          'foot'
        ]
      },
      starterEntities: {
        skeleton: {
          id: 'skeleton',
          name: 'Crypt Skeleton',
          archetypeId: 'skeleton',
          glyph: 'z',
          fg: '#ecf0f1',
          bg: 'transparent',
          isActor: true,
          speed: 90,
          fighter: {
            maxHp: 12,
            attack: 3,
            defense: 1,
            xpGiven: 25
          },
          ai: {
            profileId: 'melee_aggro',
            aggroRadius: 6,
            wanders: true
          },
          faction: 'monsters'
        }
      },
      starterSpawnWeights: { skeleton: 1 },
      friendlyFirePolicy: DND35E_DEFAULT_FRIENDLY_FIRE_POLICY,
      rulesetOptions: { ...DEFAULT_DND35E_RULESET_OPTIONS }
    };
  },
  resolveCorpseHarvestProfiles: resolveDnD35eCorpseHarvestProfiles,
  onWorkshopRecipeCompleted: onDnD35eWorkshopRecipeCompleted,
  onItemConsumed: onDnD35eItemConsumed,
  onFieldOccupantTick: onDnD35eFieldOccupantTick,
  onProjectileImpact: resolveDnD35eProjectileImpact,
  onSpellTrapTriggered: triggerStoredSpellTrap,
  evaluateMovementStep(state, entityId, fromPos, toPos) {
    const wardRes = evaluateMovementApproachWards({
      state,
      movingEntityId: entityId,
      fromPos,
      toPos
    });
    if (!wardRes.blocked) {
      return { state: wardRes.state, allowed: true };
    }
    return {
      state: wardRes.state,
      allowed: false,
      ...(wardRes.reason !== undefined ? { blockedReason: wardRes.reason } : {})
    };
  },
  onInformationQuery(state, actorId, request) {
    if (request.queryKind !== 'creature_lore') {
      return { state, findings: [] };
    }
    const targetId = request.targetEntityId;
    if (targetId === undefined) {
      return { state, findings: [] };
    }
    const loreRes = evaluateAndRecordMonsterLore(state, actorId, targetId, { announceInLog: true });
    const descriptors = collectCreatureLoreTraitDescriptors(loreRes.state, targetId);
    const details =
      loreRes.revealedTraits.length > 0
        ? loreRes.revealedTraits.join(', ')
        : descriptors.map((d) => d.value).join(', ');
    if (!details) {
      return { state: loreRes.state, findings: [] };
    }
    const targetName = resolveEntityDisplayName(loreRes.state, targetId, 'creature');
    return {
      state: loreRes.state,
      findings: [
        {
          id: `creature_lore:${targetId}`,
          knowledgeType: 'weakness',
          summary: `${targetName}: ${details}`,
          targetEntityId: targetId,
          tags: loreRes.revealedTraits.length > 0 ? loreRes.revealedTraits : descriptors.map((d) => d.value)
        }
      ]
    };
  },
  builtInStanceGroups: {
    [DND35E_GAZE_DEFENSE_KEY.StanceGroup]: DND35E_GAZE_DEFENSE_STANCE_OPTIONS.map((o) => o.stanceId)
  }
};
