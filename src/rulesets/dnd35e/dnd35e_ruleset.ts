import {
  DND35E_DEFAULT_FRIENDLY_FIRE_POLICY,
  type FriendlyFirePolicy
} from '../../constants/friendly_fire.constants.ts';
import {
  CONSOLE_ACTION_EFFECT_ID,
  CONSOLE_EFFECT_ID_PREFIX,
  parseItemAbilityEffectId
} from '../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent } from '../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../core/ecs/ecs_spatial.ts';
import { reportActorActionBlocked } from '../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../systems/message.system.ts';
import { ComponentType, type FighterComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import type {
  HudVitalsDTO,
  RulesetBaseFileDescriptor,
  RulesetContract,
  RulesetSystemFileDescriptor,
  ViewGroup
} from '../../types/ruleset.types.ts';
import { isHostile } from '../../utils/faction.ts';
import { processDnD35eDamage, resolveDnD35eMeleeAttack } from './cartridge/dnd35e_combat_adapter.ts';
import { onDnD35eStatusEffectExpired, projectDnD35eActiveEffects } from './cartridge/dnd35e_active_effects.ts';
import {
  computeDnD35eEffectiveStats,
  evaluateDnD35eEntityDAG,
  projectDnD35eActorSemanticTags
} from './cartridge/dnd35e_dag_adapter.ts';
import { evaluateActorGearInvariants, onActorInvariantStateChangedHandler } from './combat/invariant_enforcement.ts';
import { onDnD35eEntitySpawned } from './cartridge/dnd35e_spawn_hydrator.ts';
import {
  executeDnD35eChargeAction,
  initiateDnD35eChargeTargeting,
  validateChargeLine
} from './combat/charge_resolver.ts';
import { issueControlledSummonCommand } from './companions/companion_spawning.ts';
import { resolveBullRushImpact } from './combat/bull_rush_resolver.ts';
import { resolveSavingThrow } from './combat/damage_vitality.ts';
import { computeActorCarriedWeightLbs, computeEncumbranceState } from './combat/tactical_doctrine.ts';
import { evaluateDnD35eNpcFriendlyFireInfightingChance } from './combat/npc_infighting_matrix.ts';
import { resolveDnD35ePendingReactionPrompt } from './magic/pending_reaction_resolver.ts';
import { computeDnD35eTargetingPreviewTiles } from './magic/target_category_filter.ts';
import {
  evaluateDnD35eAltitudeAdjustment,
  evaluateDnD35eElevationCombat,
  resolveDnD35eFallLanded,
  resolveDnD35eMovementModes
} from './spatial/dnd35e_spatial_3d.ts';
import { measureDnD35Distance3DFt } from './spatial/grid_geometry.ts';
import { DND35E_DEFAULT_CURRENCY_CONFIG } from './currency.ts';
import { DND35E_DEFAULT_WORLD_CLOCK_CONFIG } from './world_clock.ts';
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
import { executeAbruptJauntTeleport } from './combat/immediate_reactions.ts';
import { executeHarrierHarryCommand, HARRIER_COMMAND_RANGE_FT } from './combat/harrier_orders.ts';
import { executeDnD35eManeuverInitiation } from './combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from './combat/pool_ability_resolver.ts';
import {
  findActorResourcePoolDescriptor,
  findSystemResourcePoolDescriptor
} from './progression/ledger_resource_pools.ts';
import {
  buildChannelSpellPickerCandidates,
  channelSpellIntoWeapon,
  findActiveChannelSpellProfile,
  findPrimaryMeleeWeaponEntityId
} from './magic/channel_spell.ts';
import { FEET_PER_GRID_SQUARE } from './spatial/grid_geometry.ts';
import { activateEquippedItemAbility } from './equipment/item_activation.ts';
import { executeDruidShapeshift, type DnD35ShapeshiftFormId } from './shapeshift.ts';
import {
  resolveActorMeleeReachBand,
  resolveDnD35eActorSpatialProfile,
  syncDnD35eActorSpatialFootprint
} from './spatial/footprint_resolver.ts';
import { toggleActorFastStealth, toggleActorStealth } from './spatial/stealth_resolver.ts';
import { evaluateActorTileHazardOccupation } from './spatial/terrain_traversal_resolver.ts';
import {
  executeActiveSpellRayAttack,
  executeDnD35eSpellCast,
  initiateActiveSpellAbilityTargeting,
  resolveDnD35eSpellItemEffect
} from './magic/spell_cast_resolver.ts';
import { voluntarilyReleaseConcentration } from './magic/concentration_lifecycle.ts';
import { toggleVoluntarySpellResistance } from './magic/resistance_resolver.ts';
import { completeDnD35eResurrection } from './magic/resurrection_resolver.ts';
import { setActorSanctumArea } from './magic/spell_cast_helpers.ts';
import {
  executeSoulmeldTeleport,
  initiateSoulmeldTeleportTargeting,
  parseReallocatePointsEffectId,
  reallocateActorEssentia
} from './magic/incarnum.ts';
import { collectDnD35eSpellSubTargetCandidates } from './magic/spell_subtarget.ts';
import { syncActorResourcePoolsComponent } from './level_ledger.ts';
import {
  hasDnD35eActiveRuleOverride,
  onDnD35eOffspringSynthesized,
  resolveDnD35eActorEffectiveTags,
  resolveDnD35eAllDemographicProfiles,
  resolveDnD35eAllSettlementCategories,
  resolveDnD35eDemographicProfile,
  resolveDnD35eLifeStageTable,
  resolveDnD35eReproductionParams,
  resolveDnD35eSettlementCategory,
  resolveDnD35eSpeciesCompatibilityRules,
  resolveDnD35eTamingCheck
} from './lifecycle_resolver.ts';
import { spawnArcaneCasterSpellbookLoot } from './magic/spellbook_loot.ts';
import { DND35E_SYSTEM_CONTENT_FILES } from './system_content_files.ts';
import { getDnD35SystemContent, parseDnD35SystemContent } from './types/dnd35e_system.types.ts';

import {
  DND35E_CREATURE_TYPE_TAG,
  DND35E_INCARNUM_KEY,
  DND35E_MANEUVER_KEY,
  DND35E_PSIONICS_KEY,
  DND35E_REACTION_KEY,
  DND35E_RULE_KEY,
  DND35E_SLA_KEY,
  DND35E_SPELL_KEY,
  DND35E_TRAIT_TAG
} from './constants/protocol_keys.constants.ts';
import { executePsionicPower, initiatePsionicAbilityUse } from './magic/psionics_resolver.ts';
import { parsePsionicEffectId } from './magic/psionics_scaling.ts';
import { executeSpellLikeAbility, initiateSpellLikeAbilityUse } from './magic/sla_resolver.ts';
import { parseSlaEffectId } from './magic/sla_scaling.ts';
import {
  canDnD35eActorPerformIntent,
  evaluateDnD35eActorIntentAffordability,
  hasDnD35eActorActedThisTurn,
  hasDnD35eActorMovementInProgress,
  onDnD35eActorMovementStep,
  onDnD35eActorTurnEnd,
  onDnD35eActorTurnStart,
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
  const totalBab = aggregateProgressionChassis(dag.dndData.tracks, 0).totalBab;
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
    if (context.verb === DND35E_SPELL_KEY.VerbSpellRayAttack && context.spellId && context.slotId) {
      return executeActiveSpellRayAttack(state, actorId, targetPos, context.spellId, context.slotId);
    }
    if (context.verb === DND35E_REACTION_KEY.VerbImmediateEvadeTeleport) {
      return executeAbruptJauntTeleport(state, actorId, targetPos.x, targetPos.y, true, {
        ...(context.spellId !== undefined ? { poolId: context.spellId } : {})
      });
    }
    if (context.verb === DND35E_SLA_KEY.VerbActivateSla && context.spellId) {
      return executeSpellLikeAbility(
        state,
        actorId,
        { x: targetPos.x, y: targetPos.y, ...(targetPos.z !== undefined ? { z: targetPos.z } : {}) },
        {
          spellId: context.spellId,
          ...(context.metamagicFeatIds !== undefined ? { metaFeatIds: context.metamagicFeatIds } : {})
        }
      );
    }
    if (
      (context.verb === DND35E_PSIONICS_KEY.VerbManifestPower ||
        context.verb === DND35E_PSIONICS_KEY.VerbActivatePla) &&
      context.spellId
    ) {
      return executePsionicPower(
        state,
        actorId,
        { x: targetPos.x, y: targetPos.y, ...(targetPos.z !== undefined ? { z: targetPos.z } : {}) },
        {
          powerId: context.spellId,
          isPsiLikeAbility: context.verb === DND35E_PSIONICS_KEY.VerbActivatePla,
          ...(context.spellLevel !== undefined ? { requestedAugmentPp: context.spellLevel } : {})
        }
      );
    }
    if (context.verb === DND35E_INCARNUM_KEY.VerbSoulmeldTeleport && context.spellId) {
      return executeSoulmeldTeleport(state, actorId, context.spellId, targetPos.x, targetPos.y);
    }
    if (context.verb === 'charge') {
      const targetZ = targetPos.z ?? 0;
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
          state: addMessage(state, '[Charge] Select a living target to Charge.', MessageLogCategory.System),
          success: false
        };
      }
      return executeDnD35eChargeAction(state, actorId, targetId);
    }
    if (context.verb === 'channel_spell' && context.subTarget?.kind === 'spell_choice') {
      const weaponId = findPrimaryMeleeWeaponEntityId(state, actorId);
      if (weaponId === undefined) {
        return {
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Melee Weapon',
            logMessage: 'Channel Spell: Equip a melee weapon first.',
            dedupeKey: `${actorId}:channel_spell:no_weapon`
          }),
          success: false
        };
      }
      return channelSpellIntoWeapon(state, actorId, weaponId, context.subTarget.classId, context.subTarget.spellId, {
        slotId: context.subTarget.slotId,
        spellLevel: context.subTarget.spellLevel
      });
    }
    if (context.verb === 'order_harry') {
      const targetZ = targetPos.z ?? 0;
      const occupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetZ);
      const targetId = occupants.find((id) => {
        if (id === actorId) return false;
        const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
        return fighter !== undefined && fighter.hp > 0 && isHostile(state, actorId, id);
      });
      if (targetId === undefined) {
        return {
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Target',
            logMessage: '[Harry] Select a living hostile target within 30 ft.',
            dedupeKey: `${actorId}:harry:no_target`
          }),
          success: false
        };
      }
      return executeHarrierHarryCommand(state, actorId, targetId);
    }
    if (context.verb === 'initiate_maneuver' && context.convertedSpellId) {
      const maneuverId = context.convertedSpellId;
      const targetZ = targetPos.z ?? 0;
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
          if (fighter !== undefined && fighter.hp > 0) return true;
          return getComponent(state, id, ComponentType.Structural) !== undefined;
        });
      if (targetId === undefined) {
        return {
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Target',
            logMessage: 'Select an adjacent target to initiate your martial strike.',
            dedupeKey: `${actorId}:maneuver:no_target`
          }),
          success: false
        };
      }
      return executeDnD35eManeuverInitiation(state, actorId, maneuverId, targetId);
    }
    if (context.verb === 'pool_ability' && context.convertedSpellId) {
      const targetZ = targetPos.z ?? 0;
      const occupants = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetZ);
      const requireEnemy = context.isOffensive === true;
      const targetId = occupants.find((id) => {
        const fighter = getComponent(state, id, ComponentType.Fighter) as FighterComponent | undefined;
        if (!fighter || fighter.hp <= 0) return false;
        if (requireEnemy) return id !== actorId && isHostile(state, actorId, id);
        return id === actorId || !isHostile(state, actorId, id);
      });
      if (targetId === undefined) {
        return {
          state: reportActorActionBlocked(state, actorId, {
            headText: 'No Target',
            logMessage: requireEnemy
              ? 'Select a living hostile target in range.'
              : 'Select a living ally (or yourself) in range.',
            dedupeKey: `${actorId}:pool_ability:no_target`
          }),
          success: false
        };
      }
      return executeDnD35eResourcePoolAbility(state, actorId, context.convertedSpellId, {
        targetEntityId: targetId,
        targetPos: { x: targetPos.x, y: targetPos.y }
      });
    }
    return { state, success: false };
  },
  resolveUseAbility(state, intent) {
    if (intent.effectId === CONSOLE_ACTION_EFFECT_ID.Charge) {
      return initiateDnD35eChargeTargeting(state, intent.entityId);
    }
    if (intent.effectId === 'channel_spell' || intent.effectId.startsWith('channel_spell:')) {
      const sys = getDnD35SystemContent(state.campaign) ?? undefined;
      const match = findActiveChannelSpellProfile(state, intent.entityId, sys);
      if (!match) {
        return {
          state: addMessage(state, 'No active Channel Spell class ability found.', MessageLogCategory.System),
          success: false
        };
      }
      const weaponId = findPrimaryMeleeWeaponEntityId(state, intent.entityId);
      if (weaponId === undefined) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'No Melee Weapon',
            logMessage: `${match.profile.name}: Equip a melee weapon first.`,
            dedupeKey: `${intent.entityId}:channel_spell:no_weapon`
          }),
          success: false
        };
      }
      if (intent.effectId.startsWith('channel_spell:')) {
        const parts = intent.effectId.split(':');
        const classId = parts[1];
        const spellId = parts[2];
        const slotId = parts[3];
        if (classId && spellId) {
          return channelSpellIntoWeapon(state, intent.entityId, weaponId, classId, spellId, {
            ...(slotId ? { slotId } : {})
          });
        }
      }
      const candidates = buildChannelSpellPickerCandidates(state, intent.entityId, match.profile, sys);
      if (candidates.length === 0) {
        return {
          state: reportActorActionBlocked(state, intent.entityId, {
            headText: 'No Spell Slots',
            logMessage: `${match.profile.name}: No eligible creature-targeting spells available to channel.`,
            dedupeKey: `${intent.entityId}:channel_spell:no_slots`
          }),
          success: false
        };
      }
      const actorPos = getComponent(state, intent.entityId, ComponentType.Position) ?? { x: 0, y: 0, z: 0 };
      return {
        state: {
          ...state,
          pendingSubTargetSelection: {
            actorId: intent.entityId,
            targetEntityId: intent.entityId,
            targetPos: { x: actorPos.x, y: actorPos.y, ...(actorPos.z !== undefined ? { z: actorPos.z } : {}) },
            promptTitle: `${match.profile.name} — Choose Spell`,
            context: { verb: 'channel_spell' },
            candidates
          }
        },
        success: true
      };
    }
    if (intent.effectId === 'harrier_harry') {
      const pos = getComponent(state, intent.entityId, ComponentType.Position);
      if (!pos) return { state, success: false };
      return {
        state: addMessage(
          {
            ...state,
            targetingMode: {
              active: true,
              x: pos.x,
              y: pos.y,
              maxRangeTiles: Math.floor(HARRIER_COMMAND_RANGE_FT / FEET_PER_GRID_SQUARE),
              context: { verb: 'order_harry' }
            }
          },
          'Select a hostile target within 30 ft for your Harrier to Harry.',
          MessageLogCategory.System
        ),
        success: true
      };
    }
    if (intent.effectId === 'skill:stealth') {
      const res = toggleActorStealth(state, intent.entityId);
      return { state: res.state, success: res.reason === undefined };
    }
    if (intent.effectId === 'skill:fast_stealth') {
      return { state: toggleActorFastStealth(state, intent.entityId), success: true };
    }
    if (intent.effectId === 'dnd35e:lower_spell_resistance') {
      const dag = evaluateDnD35eEntityDAG(state, intent.entityId);
      const res = toggleVoluntarySpellResistance(state, intent.entityId, {
        ...(dag?.ruleOverrides !== undefined ? { ruleOverrides: dag.ruleOverrides } : {})
      });
      return { state: res.state, success: res.ok };
    }
    if (intent.effectId === 'dnd35e:release_concentration') {
      const hadConcentration = getDnD35EntityData(state, intent.entityId).activeConcentration !== undefined;
      return { state: voluntarilyReleaseConcentration(state, intent.entityId), success: hadConcentration };
    }
    if (intent.effectId === 'dnd35e:designate_sanctum' || intent.effectId.startsWith('dnd35e:designate_sanctum:')) {
      const explicitArea = intent.effectId.startsWith('dnd35e:designate_sanctum:')
        ? intent.effectId.slice('dnd35e:designate_sanctum:'.length).trim()
        : '';
      const areaId = explicitArea || state.currentAreaId;
      if (!areaId) return { state, success: false };
      const nextState = setActorSanctumArea(state, intent.entityId, areaId);
      const actorName = resolveEntityDisplayName(nextState, intent.entityId, 'You');
      return {
        state: addMessage(
          nextState,
          `${actorName} designates "${areaId}" as their arcane sanctum.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    if (intent.effectId === 'dnd35e:clear_sanctum') {
      const nextState = setActorSanctumArea(state, intent.entityId, undefined);
      const actorName = resolveEntityDisplayName(nextState, intent.entityId, 'You');
      return {
        state: addMessage(
          nextState,
          `${actorName} releases their arcane sanctum designation.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    if (intent.effectId.startsWith('dnd35e:command_summon:')) {
      const parts = intent.effectId.split(':');
      const summonIdNum = Number(parts[2]);
      const stanceRaw = parts[3];
      const validStance =
        stanceRaw === 'aggressive' || stanceRaw === 'defensive' || stanceRaw === 'passive' || stanceRaw === 'hold'
          ? stanceRaw
          : undefined;
      if (!Number.isInteger(summonIdNum) || summonIdNum <= 0) {
        return { state, success: false };
      }
      const res = issueControlledSummonCommand(state, intent.entityId, summonIdNum as EntityId, {
        ...(validStance !== undefined ? { stance: validStance } : {})
      });
      return { state: res.state, success: res.ok };
    }
    if (intent.effectId.startsWith(DND35E_MANEUVER_KEY.EffectPrefixManeuver)) {
      const maneuverId = intent.effectId.slice(DND35E_MANEUVER_KEY.EffectPrefixManeuver.length);
      const sys = getDnD35SystemContent(state.campaign);
      const mDef = sys?.maneuvers?.[maneuverId];
      if (!mDef) {
        return {
          state: addMessage(state, `Unknown martial maneuver "${maneuverId}".`, MessageLogCategory.System),
          success: false
        };
      }
      if (mDef.range === 'personal' || mDef.maneuverType === 'stance') {
        return executeDnD35eManeuverInitiation(state, intent.entityId, maneuverId);
      }
      const pos = getComponent(state, intent.entityId, ComponentType.Position);
      if (!pos) return { state, success: false };
      const reachBand = resolveActorMeleeReachBand(state, intent.entityId);
      const maxRangeTiles = Math.max(1, Math.floor(reachBand.maxReachFt / FEET_PER_GRID_SQUARE));
      return {
        state: addMessage(
          {
            ...state,
            targetingMode: {
              active: true,
              x: pos.x,
              y: pos.y,
              maxRangeTiles,
              context: { verb: 'initiate_maneuver', convertedSpellId: maneuverId }
            }
          },
          `Select a melee target for ${mDef.name}.`,
          MessageLogCategory.System
        ),
        success: true
      };
    }
    const parsedRealloc = parseReallocatePointsEffectId(intent.effectId);
    if (parsedRealloc && parsedRealloc.poolId === DND35E_INCARNUM_KEY.EssentiaPoolId) {
      return reallocateActorEssentia(state, intent.entityId, parsedRealloc.allocations);
    }
    if (intent.effectId.startsWith(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld)) {
      const meldId = intent.effectId.slice(DND35E_INCARNUM_KEY.EffectPrefixSoulmeld.length);
      return initiateSoulmeldTeleportTargeting(state, intent.entityId, meldId);
    }
    if (intent.effectId.startsWith(DND35E_SPELL_KEY.EffectPrefixSpellAbility)) {
      return initiateActiveSpellAbilityTargeting(state, intent.entityId, intent.effectId);
    }
    if (parseSlaEffectId(intent.effectId)) {
      return initiateSpellLikeAbilityUse(state, intent.entityId, intent.effectId);
    }
    if (parsePsionicEffectId(intent.effectId)) {
      return initiatePsionicAbilityUse(state, intent.entityId, intent.effectId);
    }
    if (intent.effectId.startsWith(CONSOLE_EFFECT_ID_PREFIX.Pool)) {
      const poolId = intent.effectId.slice(CONSOLE_EFFECT_ID_PREFIX.Pool.length);
      const sys = getDnD35SystemContent(state.campaign) ?? undefined;
      const dndData = getDnD35EntityData(state, intent.entityId);
      const resolvedDesc =
        findActorResourcePoolDescriptor(dndData, poolId, sys) ?? findSystemResourcePoolDescriptor(poolId, sys);
      const poolAction = resolvedDesc?.poolDesc.poolAction;
      const needsAllyTarget =
        (poolAction?.kind === 'status_buff' || poolAction?.kind === 'arm_declared_roll_bonus') &&
        (poolAction.targetMode === 'chosen_ally' || poolAction.targetMode === 'self_or_chosen_ally');
      const needsEnemyTarget = poolAction?.kind === 'reserve_save_or_condition';
      if (needsAllyTarget || needsEnemyTarget) {
        const pos = getComponent(state, intent.entityId, ComponentType.Position);
        if (!pos) return { state, success: false };
        const maxRangeTiles = Math.max(1, Math.floor(poolAction.rangeFt / FEET_PER_GRID_SQUARE));
        return {
          state: addMessage(
            {
              ...state,
              targetingMode: {
                active: true,
                x: pos.x,
                y: pos.y,
                maxRangeTiles,
                context: {
                  verb: 'pool_ability',
                  convertedSpellId: poolId,
                  ...(needsEnemyTarget ? { isOffensive: true, skipAllies: true } : { isOffensive: false })
                }
              }
            },
            `Select a target within ${poolAction.rangeFt} ft for ${resolvedDesc?.label ?? poolId.replace(/_/g, ' ')}.`,
            MessageLogCategory.System
          ),
          success: true
        };
      }
      return executeDnD35eResourcePoolAbility(state, intent.entityId, poolId);
    }
    const parsedItemAbility = parseItemAbilityEffectId(intent.effectId);
    if (parsedItemAbility) {
      return activateEquippedItemAbility(
        state,
        intent.entityId,
        parsedItemAbility.itemEntityId as EntityId,
        parsedItemAbility.abilityId
      );
    }
    if (intent.effectId.startsWith('shapeshift:')) {
      const formId = intent.effectId.slice('shapeshift:'.length) as DnD35ShapeshiftFormId;
      return executeDruidShapeshift(state, intent.entityId, formId);
    }
    if (intent.effectId.startsWith('shapeshift_')) {
      const formId = intent.effectId.slice('shapeshift_'.length) as DnD35ShapeshiftFormId;
      return executeDruidShapeshift(state, intent.entityId, formId);
    }
    return null;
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
  onAmbushSurprise(state, surprisedEntityIds) {
    let nextState = state;
    for (const entityId of surprisedEntityIds) {
      const dndData = getDnD35EntityData(nextState, entityId);
      const conds = dndData.conditions ?? [];
      const nextConds = conds.includes('flat_footed') ? conds : [...conds, 'flat_footed' as const];
      const nextBudget = dndData.actionBudget ? { ...dndData.actionBudget, isFlatFooted: true } : undefined;
      nextState = setDnD35EntityData(nextState, entityId, {
        ...dndData,
        conditions: nextConds,
        ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {})
      });
    }
    return nextState;
  },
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
  resolveCommandAuthority: resolveDnD35eCommandAuthority,
  resolveCommandAuthorityProfile: resolveDnD35eCommandAuthorityProfile,
  resolveLifeStageTable: resolveDnD35eLifeStageTable,
  resolveSpeciesCompatibilityRules: resolveDnD35eSpeciesCompatibilityRules,
  resolveSettlementCategory: resolveDnD35eSettlementCategory,
  resolveAllSettlementCategories: resolveDnD35eAllSettlementCategories,
  resolveDemographicProfile: resolveDnD35eDemographicProfile,
  resolveAllDemographicProfiles: resolveDnD35eAllDemographicProfiles,
  resolveReproductionParams: resolveDnD35eReproductionParams,
  onOffspringSynthesized: onDnD35eOffspringSynthesized,
  resolveTamingCheck: resolveDnD35eTamingCheck,
  hasActiveRuleOverride: hasDnD35eActiveRuleOverride,
  resolveActorEffectiveTags: resolveDnD35eActorEffectiveTags,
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
  }
};
