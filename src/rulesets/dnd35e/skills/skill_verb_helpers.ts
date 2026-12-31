import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { ComponentType, type PositionComponent, type RulesetDataComponent } from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { ApplyIntentTarget } from '../../../types/intents/interaction.intents.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { tryDischargeActiveStatusReaction } from '../combat/immediate_reactions.ts';
import { summarizeConditionEffects } from '../combat/maneuvers_conditions.ts';
import {
  consumeArmedDeclaredRollBonus,
  tryApplyPostRollSubstitution,
  tryConsumePreRollSubstitution,
  tryExecuteDeclarativeRollReroll
} from '../combat/roll_intervention.ts';
import { DND35E_POOL_TAG, DND35E_RULE_KEY } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import { evaluateDnD35ActorStatDAG } from '../modifiers.ts';
import { projectDnD35ActorSemanticTags, resolveEntitySituationalTagContext } from '../semantic_tags.ts';
import {
  getBardicKnackFloor,
  resolveActorSkillsSnapshot,
  resolveSkillCheck,
  type SkillCheckDefinition,
  type SkillCheckResult
} from '../skills.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import type { AbilityId, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';

/** Default Search DC (`20`) for hidden dungeon traps when not overridden on the entity. */
export const DEFAULT_TRAP_SEARCH_DC = 20;

/** Default Disable Device DC (`20`) for dungeon traps when not overridden on the entity. */
export const DEFAULT_TRAP_DISABLE_DC = 20;

/** Tile radius (`1` square = 5 ft) scanned around the target point during an active `search` verb. */
export const SEARCH_SCAN_RADIUS_TILES = 1;

/** Penalty (`-2`) applied to skill checks while suffering from the `shaken` or `frightened` condition. */
export const FEAR_SKILL_CHECK_PENALTY = -2;

/** Merchant session price markup modifier (`-0.2`) granted on a favorable social skill outcome. */
export const FAVORABLE_SOCIAL_MARKUP_MODIFIER = -0.2;

/** Merchant session price markup modifier (`+0.2`) applied on an unfavorable social skill outcome. */
export const UNFAVORABLE_SOCIAL_MARKUP_MODIFIER = 0.2;

/** Maximum Intelligence score (`2`) classified as Animal Intelligence for Feint penalties (PHB p. 68). */
export const ANIMAL_INTELLIGENCE_MAX_SCORE = 2;

/** Base Demoralize DC (`10`) before adding target HD and Wisdom modifier. */
export const DEMORALIZE_BASE_DC = 10;

/** Canonical mapping from D&D 3.5e Creature Type IDs to their Monster Lore Knowledge skill ID (PHB p. 78). */
export const CREATURE_TYPE_TO_KNOWLEDGE_SKILL: Readonly<Record<string, string>> = {
  aberration: 'knowledge_dungeoneering',
  animal: 'knowledge_nature',
  construct: 'knowledge_arcana',
  dragon: 'knowledge_arcana',
  elemental: 'knowledge_planes',
  fey: 'knowledge_nature',
  giant: 'knowledge_nature',
  humanoid: 'knowledge_local',
  magical_beast: 'knowledge_arcana',
  monstrous_humanoid: 'knowledge_nature',
  ooze: 'knowledge_dungeoneering',
  outsider: 'knowledge_planes',
  plant: 'knowledge_nature',
  undead: 'knowledge_religion',
  vermin: 'knowledge_nature'
};

/** Fallback core skill definitions when campaign `systemContent` is not loaded in minimal test fixtures. */
const FALLBACK_SKILL_DEFINITIONS: Readonly<Record<string, SkillCheckDefinition>> = {
  balance: {
    skillId: 'balance',
    keyAbility: 'dex',
    trainedOnly: false,
    acpMultiplier: 1,
    synergyFromSkills: ['tumble']
  },
  search: {
    skillId: 'search',
    keyAbility: 'int',
    trainedOnly: false,
    acpMultiplier: 0,
    synergyFromSkills: ['knowledge_architecture']
  },
  open_lock: {
    skillId: 'open_lock',
    keyAbility: 'dex',
    trainedOnly: true,
    acpMultiplier: 0,
    synergyFromSkills: []
  },
  disable_device: {
    skillId: 'disable_device',
    keyAbility: 'int',
    trainedOnly: true,
    acpMultiplier: 0,
    synergyFromSkills: []
  },
  heal: {
    skillId: 'heal',
    keyAbility: 'wis',
    trainedOnly: false,
    acpMultiplier: 0,
    synergyFromSkills: []
  },
  diplomacy: {
    skillId: 'diplomacy',
    keyAbility: 'cha',
    trainedOnly: false,
    acpMultiplier: 0,
    synergyFromSkills: ['bluff', 'knowledge_nobility', 'sense_motive']
  },
  intimidate: {
    skillId: 'intimidate',
    keyAbility: 'cha',
    trainedOnly: false,
    acpMultiplier: 0,
    synergyFromSkills: ['bluff']
  },
  bluff: {
    skillId: 'bluff',
    keyAbility: 'cha',
    trainedOnly: false,
    acpMultiplier: 0,
    synergyFromSkills: []
  },
  sense_motive: {
    skillId: 'sense_motive',
    keyAbility: 'wis',
    trainedOnly: false,
    acpMultiplier: 0,
    synergyFromSkills: []
  },
  use_magic_device: {
    skillId: 'use_magic_device',
    keyAbility: 'cha',
    trainedOnly: true,
    acpMultiplier: 0,
    synergyFromSkills: ['decipher_script', 'spellcraft'],
    take10Allowed: false,
    take20Allowed: false
  }
};

/**
 * Resolves `DnD35EntityData` for an entity, supporting both canonical `RulesetDataComponent.payload`
 * and legacy `rulesetState` test fixtures before falling back to `getDnD35EntityData`.
 */
export function resolveEntityDnD35Data(state: GameState, entityId: EntityId): DnD35EntityData {
  const base = getDnD35EntityData(state, entityId);
  const rulesetComp = getComponent(state, entityId, ComponentType.RulesetData) as
    (RulesetDataComponent & { readonly rulesetState?: Readonly<Record<string, unknown>> }) | undefined;
  const legacyState = rulesetComp?.rulesetState;
  if (!legacyState) {
    return base;
  }
  return {
    ...base,
    ...(legacyState as Partial<DnD35EntityData>),
    abilityScores: {
      ...base.abilityScores,
      ...((legacyState['abilityScores'] as Partial<DnD35EntityData['abilityScores']> | undefined) ?? {})
    },
    skillRanks: {
      ...base.skillRanks,
      ...((legacyState['skillRanks'] as Readonly<Record<string, number>> | undefined) ?? {})
    }
  };
}

/**
 * Evaluates a D&D 3.5e skill check for an actor in `GameState` using the full 4-Stage Stat DAG.
 */
export function evaluateActorSkillCheck(
  state: GameState,
  actorId: EntityId,
  skillId: string,
  dc: number,
  takeMode: 'roll' | 'take10' | 'take20' = 'roll',
  effectTags?: ReadonlyArray<string>,
  forcedD20?: number,
  extraModifiers?: ReadonlyArray<StatModifier>
): {
  readonly check: SkillCheckResult;
  readonly dndData: DnD35EntityData;
  readonly triggeredSkillTrickIds?: ReadonlyArray<string> | undefined;
} {
  return evaluateActorSkillCheckInternal(
    state,
    actorId,
    skillId,
    dc,
    takeMode,
    effectTags,
    forcedD20,
    extraModifiers,
    new Set<string>()
  );
}

function evaluateActorSkillCheckInternal(
  state: GameState,
  actorId: EntityId,
  skillId: string,
  dc: number,
  takeMode: 'roll' | 'take10' | 'take20',
  effectTags: ReadonlyArray<string> | undefined,
  forcedD20: number | undefined,
  extraModifiers: ReadonlyArray<StatModifier> | undefined,
  visitedSkills: ReadonlySet<string>
): {
  readonly check: SkillCheckResult;
  readonly dndData: DnD35EntityData;
  readonly triggeredSkillTrickIds?: ReadonlyArray<string> | undefined;
} {
  const dndData = resolveEntityDnD35Data(state, actorId);
  const sys = getDnD35SystemContent(state.campaign);
  const sysSkillDef = sys?.skills[skillId];

  const definition: SkillCheckDefinition = sysSkillDef
    ? {
        skillId: sysSkillDef.id,
        keyAbility: sysSkillDef.keyAbility,
        trainedOnly: sysSkillDef.trainedOnly,
        acpMultiplier: sysSkillDef.acpMultiplier,
        synergyFromSkills: sysSkillDef.synergyFromSkills,
        take10Allowed: sysSkillDef.take10Allowed,
        take20Allowed: sysSkillDef.take20Allowed
      }
    : (FALLBACK_SKILL_DEFINITIONS[skillId] ?? {
        skillId,
        keyAbility: 'int',
        trainedOnly: skillId.startsWith('knowledge_'),
        acpMultiplier: 0,
        synergyFromSkills: []
      });

  const condSummary = summarizeConditionEffects(dndData.conditions, sys?.conditionEffects);
  const situationalContext = resolveEntitySituationalTagContext(state, actorId, dndData);
  const selfTags = projectDnD35ActorSemanticTags(
    dndData,
    [],
    situationalContext,
    sys?.classes,
    sys?.skills,
    sys?.domains,
    sys?.feats,
    sys?.conditionEffects
  );

  const contextOverride = effectTags && effectTags.length > 0 ? { effectTags } : undefined;
  const entityDag = evaluateDnD35eEntityDAG(state, actorId, contextOverride, { dndData, selfTags });
  const dagResult =
    entityDag?.dagResult ??
    evaluateDnD35ActorStatDAG({
      baseSize: dndData.sizeCategory,
      rawAbilities: {
        str: {
          ...dndData.abilityScores.str,
          tempPenalty: (dndData.abilityScores.str?.tempPenalty ?? 0) + condSummary.strPenalty
        },
        dex: {
          ...dndData.abilityScores.dex,
          tempPenalty: (dndData.abilityScores.dex?.tempPenalty ?? 0) + condSummary.dexPenalty
        },
        con: dndData.abilityScores.con,
        int: dndData.abilityScores.int,
        wis: dndData.abilityScores.wis,
        cha: dndData.abilityScores.cha
      },
      tracks: dndData.tracks,
      baseNaturalArmor: dndData.naturalArmorBonus,
      armorBonus: dndData.armorBonus,
      shieldBonus: dndData.shieldBonus,
      statModifiers: dndData.statModifiers ?? [],
      context: { selfTags, ...(effectTags ? { effectTags } : {}) }
    });

  const knackFloor = getBardicKnackFloor(dndData);
  const resolvedSkills =
    entityDag?.resolvedSkills ??
    resolveActorSkillsSnapshot({
      skillRanks: dndData.skillRanks,
      effectiveAbilityModifiers: dagResult.effectiveAbilityModifiers,
      isConNonability: dndData.abilityScores.con?.base === null,
      statModifiers: entityDag?.statModifiers ?? dndData.statModifiers ?? [],
      conditions: dndData.conditions,
      armorCheckPenalty: entityDag?.armorCheckPenalty ?? 0,
      minSkillRanksFloor: knackFloor,
      skillRegistry: sys?.skills,
      conditionRegistry: sys?.conditionEffects,
      context: { selfTags, ...(effectTags ? { effectTags } : {}) }
    });

  const resolvedSkill = resolvedSkills[skillId];
  const keyAbility: AbilityId = resolvedSkill?.keyAbility ?? definition.keyAbility;
  const keyAbilityModifier = resolvedSkill?.keyAbilityModifier ?? dagResult.effectiveAbilityModifiers[keyAbility];

  const activeModifiers = resolvedSkill?.modifierBreakdown.activeModifiers ?? [];
  const take10Mods = (entityDag?.statModifiers ?? dndData.statModifiers ?? []).filter(
    (m) => m.targetStat === 'take10_base_value'
  );
  const combinedModifiers = [...activeModifiers, ...take10Mods, ...(extraModifiers ?? [])];
  const allowTake10UnderStress =
    entityDag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.AllowTake10UnderStress && r.value === true) ??
    false;
  const triggeredSkillTrickIds = Array.from(
    new Set(
      combinedModifiers
        .map((m) => m.sourcePath)
        .filter((sp): sp is string => sp !== undefined && sp.startsWith('skill_trick:'))
        .map((sp) => sp.split('/')[0]!.slice('skill_trick:'.length))
    )
  );

  const check = resolveSkillCheck({
    definition: { ...definition, keyAbility },
    rawRanks: dndData.skillRanks[skillId] ?? 0,
    allSkillRanks: dndData.skillRanks,
    keyAbilityModifier,
    armorCheckPenalty: entityDag?.armorCheckPenalty ?? 0,
    modifiers: combinedModifiers,
    dc,
    takeMode,
    context: {
      selfTags: entityDag?.selfTags ?? selfTags,
      ...(effectTags && effectTags.length > 0 ? { effectTags } : {})
    },
    ...(forcedD20 !== undefined ? { forcedNaturalRoll: forcedD20 } : {}),
    ...(allowTake10UnderStress ? { allowTake10UnderStress: true } : {}),
    ...(knackFloor !== undefined ? { minSkillRanksFloor: knackFloor } : {})
  });

  let bestResult: {
    readonly check: SkillCheckResult;
    readonly triggeredSkillTrickIds?: ReadonlyArray<string> | undefined;
  } = {
    check,
    ...(triggeredSkillTrickIds.length > 0 ? { triggeredSkillTrickIds } : {})
  };

  const suppressedIds = dndData.suppressedBundleIds ?? [];
  if (sys?.feats && (dndData.feats?.length ?? 0) > 0) {
    const effectiveSelfTags = entityDag?.selfTags ?? selfTags;
    for (const rawFeatId of dndData.feats ?? []) {
      const { baseFeatId } = parseParameterizedFeatId(rawFeatId);
      if (suppressedIds.includes(rawFeatId) || suppressedIds.includes(baseFeatId)) continue;
      const featDef = sys.feats[rawFeatId] ?? sys.feats[baseFeatId];
      if (!featDef) continue;
      if (featDef.invariantProfile && suppressedIds.includes(featDef.invariantProfile.trackId)) continue;
      const substitutions = [
        ...(featDef.skillSubstitutions ?? []),
        ...(featDef.effectBundle?.skillSubstitutions ?? [])
      ];
      for (const sub of substitutions) {
        if (sub.targetSkillId !== skillId) continue;
        if (visitedSkills.has(sub.substituteSkillId)) continue;
        if (
          sub.condition !== undefined &&
          !matchesEntityTagCondition(sub.condition, undefined, effectTags, effectiveSelfTags)
        ) {
          continue;
        }
        const subRes = evaluateActorSkillCheckInternal(
          state,
          actorId,
          sub.substituteSkillId,
          dc,
          takeMode,
          effectTags,
          forcedD20,
          extraModifiers,
          new Set([...visitedSkills, skillId])
        );
        if (!subRes.check.allowed) continue;
        if (sub.allowOnlyIfHigher && subRes.check.totalModifier <= bestResult.check.totalModifier) {
          continue;
        }
        bestResult = {
          check: subRes.check,
          ...(subRes.triggeredSkillTrickIds !== undefined
            ? { triggeredSkillTrickIds: subRes.triggeredSkillTrickIds }
            : {})
        };
      }
    }
  }

  return {
    ...bestResult,
    dndData
  };
}

/** Outcome returned by the SPOC `resolveActorSkillCheckWithReactions` skill resolver. */
export interface SkillCheckWithReactionsResult {
  readonly state: GameState;
  readonly check: SkillCheckResult;
  readonly dndData: DnD35EntityData;
  readonly triggeredSkillTrickIds?: ReadonlyArray<string> | undefined;
  readonly dischargedEffectIds: ReadonlyArray<string>;
  readonly deferred?: boolean | undefined;
}

/**
 * Canonical SPOC for active D&D 3.5e skill checks: checks and discharges any armed `on_skill_check`
 * status wards (e.g. *Divine Insight*) when rolling actively, merges any granted insight bonuses into
 * the skill check DAG calculation, and returns the updated immutable `GameState`.
 */
export function resolveActorSkillCheckWithReactions(
  state: GameState,
  actorId: EntityId,
  skillId: string,
  dc: number,
  takeMode: 'roll' | 'take10' | 'take20' = 'roll',
  effectTags?: ReadonlyArray<string>,
  forcedD20?: number,
  callerExtraModifiers?: ReadonlyArray<StatModifier>
): SkillCheckWithReactionsResult {
  const dischargeRes = tryDischargeActiveStatusReaction(state, actorId, 'on_skill_check', {
    skillId,
    dc,
    takeMode,
    ...(effectTags !== undefined ? { effectTags } : {}),
    ...(forcedD20 !== undefined ? { forcedD20 } : {}),
    autoApplyModifiers: false
  });
  let nextState = dischargeRes.state;
  if (dischargeRes.promptedForReaction) {
    const dndData = getDnD35EntityData(nextState, actorId);
    return {
      state: nextState,
      check: {
        allowed: true,
        naturalRoll: 0,
        wholeRanks: 0,
        synergyBonus: 0,
        acpApplied: 0,
        totalModifier: 0,
        totalRoll: 0,
        dc,
        success: false,
        durationMultiplier: 1
      },
      dndData,
      dischargedEffectIds: [],
      deferred: true
    };
  }
  const armedBonus = takeMode === 'roll' ? consumeArmedDeclaredRollBonus(nextState, actorId, 'skill') : undefined;
  if (armedBonus) {
    nextState = armedBonus.state;
  }
  const armedModifier: ReadonlyArray<StatModifier> =
    armedBonus && armedBonus.bonusValue !== 0
      ? [
          {
            targetStat: skillId as StatModifier['targetStat'],
            value: armedBonus.bonusValue,
            bonusType: armedBonus.bonusType ?? 'luck',
            sourceId: 'declared:roll_bonus',
            sourcePath: 'status:declared_roll_bonus/skill',
            origin: 'su'
          }
        ]
      : [];
  const extraModifiers: ReadonlyArray<StatModifier> = [
    ...dischargeRes.grantedModifiers,
    ...armedModifier,
    ...(callerExtraModifiers ?? [])
  ];
  const dischargedEffectIds: ReadonlyArray<string> = dischargeRes.dischargedEffectIds;

  let effectiveForcedD20 = forcedD20;
  let preSubSkillTotal: number | undefined;
  if (takeMode === 'roll' && effectiveForcedD20 === undefined) {
    const preSub = tryConsumePreRollSubstitution({
      state: nextState,
      entityId: actorId,
      rollKind: 'skill',
      skillId,
      ...(effectTags !== undefined ? { effectTags } : {})
    });
    nextState = preSub.state;
    if (preSub.substituted && preSub.substitutedTotal !== undefined) {
      preSubSkillTotal = preSub.substitutedTotal;
      effectiveForcedD20 = preSub.substitutedValue;
    } else if (preSub.substituted && preSub.substitutedValue !== undefined) {
      effectiveForcedD20 = preSub.substitutedValue;
    }
  }

  let evalRes = evaluateActorSkillCheck(
    nextState,
    actorId,
    skillId,
    dc,
    takeMode,
    effectTags,
    effectiveForcedD20,
    extraModifiers
  );
  if (preSubSkillTotal !== undefined) {
    evalRes = {
      ...evalRes,
      check: {
        ...evalRes.check,
        totalRoll: preSubSkillTotal,
        success: dc !== undefined ? preSubSkillTotal >= dc : evalRes.check.success
      }
    };
  }

  if (takeMode === 'roll' && evalRes.check.allowed && effectiveForcedD20 === undefined) {
    const postSub = tryApplyPostRollSubstitution({
      state: nextState,
      entityId: actorId,
      rollKind: 'skill',
      skillId,
      ...(effectTags !== undefined ? { effectTags } : {}),
      initialNaturalRoll: evalRes.check.naturalRoll
    });
    nextState = postSub.state;
    if (postSub.substituted) {
      evalRes = evaluateActorSkillCheck(
        nextState,
        actorId,
        skillId,
        dc,
        takeMode,
        effectTags,
        postSub.naturalRoll,
        extraModifiers
      );
    }
  }

  if (takeMode === 'roll' && evalRes.check.allowed) {
    let rerolledEval: ReturnType<typeof evaluateActorSkillCheck> | undefined;
    const rerollRes = tryExecuteDeclarativeRollReroll({
      state: nextState,
      entityId: actorId,
      rollKind: 'skill',
      initialNaturalRoll: evalRes.check.naturalRoll,
      initialTotal: evalRes.check.totalRoll,
      succeeded: evalRes.check.success,
      ...(effectTags !== undefined ? { effectTags } : {}),
      rollLabel: `${skillId.replace(/_/g, ' ')} check vs DC ${dc}`,
      rerollFn: (bonusDelta) => {
        const deltaMods: ReadonlyArray<StatModifier> =
          bonusDelta !== 0
            ? [
                ...extraModifiers,
                {
                  targetStat: skillId as StatModifier['targetStat'],
                  value: bonusDelta,
                  bonusType: 'luck',
                  sourceId: 'reroll:bonus',
                  sourcePath: `${DND35E_POOL_TAG.LuckReroll}/bonus`,
                  origin: 'su'
                }
              ]
            : extraModifiers;
        const retry = evaluateActorSkillCheck(
          nextState,
          actorId,
          skillId,
          dc,
          'roll',
          effectTags,
          undefined,
          deltaMods
        );
        rerolledEval = retry;
        return {
          naturalRoll: retry.check.naturalRoll,
          total: retry.check.totalRoll,
          succeeded: retry.check.success
        };
      }
    });
    nextState = rerollRes.state;
    if (
      rerollRes.rerolled &&
      rerolledEval &&
      (rerollRes.total !== evalRes.check.totalRoll || rerollRes.naturalRoll !== evalRes.check.naturalRoll)
    ) {
      evalRes = rerolledEval;
    }
  }

  return {
    state: nextState,
    check: evalRes.check,
    dndData: evalRes.dndData,
    ...(evalRes.triggeredSkillTrickIds !== undefined ? { triggeredSkillTrickIds: evalRes.triggeredSkillTrickIds } : {}),
    dischargedEffectIds
  };
}

/**
 * Resolves an actor's effective Wisdom modifier from the D&D 3.5e Stat DAG,
 * falling back to base Wisdom score calculation if DAG evaluation is unavailable.
 */
export function resolveActorWisModFromDAG(state: Readonly<GameState>, entityId: EntityId): number {
  const entityDag = evaluateDnD35eEntityDAG(state as GameState, entityId);
  if (entityDag) {
    return entityDag.dagResult.effectiveAbilityModifiers.wis;
  }
  const dndData = getDnD35EntityData(state, entityId);
  if (!dndData) {
    return 0;
  }
  return computeAbilityModifier(computeEffectiveAbilityScore(dndData.abilityScores.wis));
}

/**
 * Persists an updated `DnD35EntityData` snapshot onto an entity's `RulesetDataComponent`.
 */
export function saveEntityDnD35Data(state: GameState, entityId: EntityId, updatedData: DnD35EntityData): GameState {
  return addComponent(state, entityId, {
    type: ComponentType.RulesetData,
    rulesetId: 'dnd35e',
    payload: updatedData as unknown as Readonly<Record<string, unknown>>
  });
}

/**
 * Finds the first entity at a target coordinate or entity reference that possesses a given component type.
 */
export function findTargetEntityWithComponent(
  state: GameState,
  target: ApplyIntentTarget,
  compType: ComponentType
): EntityId | undefined {
  if (target.type === 'entity') {
    if (getComponent(state, target.entityId, compType) !== undefined) {
      return target.entityId;
    }
    const pos = getComponent(state, target.entityId, ComponentType.Position) as PositionComponent | undefined;
    if (pos) {
      const entitiesAt = getEntitiesAtPosition(state, pos.x, pos.y, pos.z ?? 0);
      return entitiesAt.find((id) => getComponent(state, id, compType) !== undefined);
    }
    return undefined;
  }
  if (target.type === 'tile') {
    const entitiesAt = getEntitiesAtPosition(state, target.x, target.y, target.z ?? 0);
    return entitiesAt.find((id) => getComponent(state, id, compType) !== undefined);
  }
  return undefined;
}
