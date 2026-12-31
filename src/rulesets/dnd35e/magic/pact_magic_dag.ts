/**
 * @file Pact Magic DAG projection, EBL calculation, Pact Augmentation, and vestige companion helpers (`Gap 28`).
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type FactionComponent,
  type PositionComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { handleSummonControlLostByCastId, spawnSummonedRaceActor } from '../companions/companion_spawning.ts';
import {
  DND35E_ENERGY_RESISTANCE_STAT_PREFIX,
  DND35E_PACT_KEY,
  DND35E_STAT_TARGET
} from '../constants/protocol_keys.constants.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { computeEffectiveSubsystemClassLevel } from '../progression/prestige_advancement.ts';
import type { DnD35EntityData, NaturalWeaponDescriptor, StatModifier } from '../types/dnd35e.types.ts';
import type { DnD35RuleOverrideEntry, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35PactAugmentationId, DnD35VestigeDefinition } from '../types/system/pact_magic_system.types.ts';

/** Result of `collectActorPactMagicDAGContributions` injected into `dnd35e_dag_adapter.ts`. */
export interface ActorPactMagicDAGContributions {
  readonly grantedTags: ReadonlyArray<string>;
  readonly modifiers: ReadonlyArray<StatModifier>;
  readonly ruleOverrides: ReadonlyArray<DnD35RuleOverrideEntry>;
  readonly grantedNaturalWeapons: ReadonlyArray<NaturalWeaponDescriptor>;
}

/** Checks whether an actor owns a feat or class feature granting `ruleKey: true`. */
export function actorHasFeatOrClassRuleOverride(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  ruleKey: string
): boolean {
  if (!sysContent) return false;
  for (const rawFeatId of dndData.feats ?? []) {
    const baseId = rawFeatId.split(':')[0]!;
    const fDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseId];
    if (fDef?.effectBundle?.ruleOverrides.some((r) => r.ruleKey === ruleKey && r.value === true)) return true;
  }
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes?.[track.trackId];
    if (!cls) continue;
    for (const row of cls.progression) {
      if (row.level > track.levels) continue;
      for (const fid of row.features) {
        if (cls.featureDetails?.[fid]?.ruleOverrides?.some((r) => r.ruleKey === ruleKey && r.value === true)) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Checks whether an actor holds a given tag via a feat or class feature `grantedTags`. */
export function actorHasFeatOrClassGrantedTag(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  tag: string
): boolean {
  if (!sysContent) return false;
  for (const rawFeatId of dndData.feats ?? []) {
    const baseId = rawFeatId.split(':')[0]!;
    const fDef = sysContent.feats?.[rawFeatId] ?? sysContent.feats?.[baseId];
    if (fDef?.effectBundle?.grantedTags?.includes(tag)) return true;
  }
  for (const track of dndData.tracks) {
    if (track.levels <= 0) continue;
    const cls = sysContent.classes?.[track.trackId];
    if (!cls) continue;
    for (const row of cls.progression) {
      if (row.level > track.levels) continue;
      for (const fid of row.features) {
        if (cls.featureDetails?.[fid]?.grantedTags?.includes(tag)) return true;
      }
    }
  }
  return false;
}

/** Resolves total Effective Binder Level (EBL) from tracks, `scalingPools`, and modifiers. */
export function resolveEffectiveBinderLevel(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined
): {
  readonly ebl: number;
  readonly maxVestigeLevel: number;
  readonly maxBoundVestiges: number;
  readonly canSuppressSign: boolean;
} {
  let trackEbl = 0;
  let maxVestigeLevel = 0;
  let maxBoundVestiges = 0;
  let canSuppressSign = actorHasFeatOrClassRuleOverride(dndData, sysContent, DND35E_PACT_KEY.SuppressSignRule);

  const maxVestigeLevelModBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter((m) => m.targetStat === `${DND35E_PACT_KEY.EblPoolId}:max_vestige_level`)
  );

  for (const t of dndData.tracks) {
    if (t.levels <= 0) continue;
    const clsDef = sysContent?.classes?.[t.trackId];
    const profile = clsDef?.pactBinderProfile;
    if (!clsDef || !profile || !sysContent?.classes) continue;
    const effLevels = computeEffectiveSubsystemClassLevel(
      dndData.tracks,
      clsDef,
      sysContent.classes,
      dndData.levelHistory,
      'pact_binding'
    );
    const lvlEbl = profile.eblFormula === 'half' ? Math.floor(effLevels / 2) : effLevels;
    trackEbl += lvlEbl;
    const maxLevelTableCap = Math.max(
      1,
      ...Object.keys(profile.maxVestigeLevelByClassLevel).map((k) => Number.parseInt(k, 10) || 1)
    );
    const maxBoundTableCap = Math.max(
      1,
      ...Object.keys(profile.maxBoundVestigesByClassLevel).map((k) => Number.parseInt(k, 10) || 1)
    );
    const vestigeLvlKey = String(Math.min(Math.max(1, effLevels + maxVestigeLevelModBonus), maxLevelTableCap));
    const boundCountKey = String(Math.min(Math.max(1, effLevels), maxBoundTableCap));
    maxVestigeLevel = Math.max(maxVestigeLevel, profile.maxVestigeLevelByClassLevel[vestigeLvlKey] ?? 0);
    maxBoundVestiges = Math.max(maxBoundVestiges, profile.maxBoundVestigesByClassLevel[boundCountKey] ?? 1);
    if (t.levels >= profile.canSuppressSignMinLevel) canSuppressSign = true;
  }

  const modBonus = resolveTypedModifiers(
    (dndData.statModifiers ?? []).filter((m) => m.targetStat === DND35E_PACT_KEY.EblPoolId)
  );
  const poolEbl = dndData.scalingPools?.[DND35E_PACT_KEY.EblPoolId] ?? 0;
  const ebl = Math.max(trackEbl, poolEbl) + modBonus;
  if (maxVestigeLevel === 0 && ebl > 0) maxVestigeLevel = Math.min(8, Math.ceil(ebl / 2));
  if (maxBoundVestiges === 0 && ebl > 0) maxBoundVestiges = 1;
  return { ebl, maxVestigeLevel, maxBoundVestiges, canSuppressSign };
}

/** Self-contained Pact Augmentation unit building its own modifiers (`AGENTS.md` Rule #21). */
export interface PactAugmentationUnit {
  readonly id: DnD35PactAugmentationId;
  readonly materialize: (sourceId: string, sourcePath: string) => ReadonlyArray<StatModifier>;
}

function makeAugUnit(
  id: DnD35PactAugmentationId,
  targetStat: StatModifier['targetStat'],
  value: number,
  bonusType: StatModifier['bonusType']
): PactAugmentationUnit {
  return {
    id,
    materialize: (sourceId, sourcePath) => [{ targetStat, value, bonusType, sourceId, sourcePath }]
  };
}

/** Exhaustive polymorphic registry of Pact Augmentation bonuses (*Tome of Magic* p. 10). */
export const PACT_AUGMENTATION_UNITS: Readonly<Record<DnD35PactAugmentationId, PactAugmentationUnit>> = {
  bonus_hp_5: makeAugUnit('bonus_hp_5', DND35E_STAT_TARGET.MaxHp, 5, 'untyped'),
  energy_resistance_5: makeAugUnit('energy_resistance_5', `${DND35E_ENERGY_RESISTANCE_STAT_PREFIX}fire`, 5, 'untyped'),
  insight_saves_1: makeAugUnit('insight_saves_1', DND35E_STAT_TARGET.SaveAll, 1, 'insight'),
  damage_reduction_1: makeAugUnit('damage_reduction_1', DND35E_STAT_TARGET.DrAmount, 1, 'untyped'),
  insight_ac_1: makeAugUnit('insight_ac_1', DND35E_STAT_TARGET.Ac, 1, 'insight'),
  insight_attack_1: makeAugUnit('insight_attack_1', DND35E_STAT_TARGET.Attack, 1, 'insight'),
  insight_damage_1: makeAugUnit('insight_damage_1', DND35E_STAT_TARGET.Damage, 1, 'insight'),
  insight_initiative_2: makeAugUnit('insight_initiative_2', DND35E_STAT_TARGET.Initiative, 2, 'insight')
};

function materializeAugmentationModifiers(
  augId: DnD35PactAugmentationId,
  vestigeId: string,
  index: number
): ReadonlyArray<StatModifier> {
  const sp = `${DND35E_PACT_KEY.AugmentationSourcePrefix}${vestigeId}/${augId}/${index}`;
  const sid = `${augId}_${index}`;
  return PACT_AUGMENTATION_UNITS[augId].materialize(sid, sp);
}

/** Projects active bound vestiges, Pact Augmentations, and Poor-Pact disobedience penalties into DAG. */
export function collectActorPactMagicDAGContributions(
  dndData: DnD35EntityData,
  sysContent: DnD35SystemContent | null | undefined,
  currentTurn: number
): ActorPactMagicDAGContributions {
  const active = (dndData.boundVestiges ?? []).filter((b) => b.isPermanent === true || b.expiresAtTurn > currentTurn);
  if (active.length === 0) {
    return { grantedTags: [], modifiers: [], ruleOverrides: [], grantedNaturalWeapons: [] };
  }

  const grantedTags: string[] = [DND35E_PACT_KEY.TagBoundVestige];
  const modifiers: StatModifier[] = [];
  const ruleOverrides: DnD35RuleOverrideEntry[] = [];
  const grantedNaturalWeapons: NaturalWeaponDescriptor[] = [];

  for (const bound of active) {
    if (bound.suppressedUntilTurn !== undefined && bound.suppressedUntilTurn > currentTurn) continue;
    const vestige = sysContent?.vestiges?.[bound.vestigeId];
    if (!vestige) continue;
    const prefix = `${DND35E_PACT_KEY.SourcePathPrefix}${vestige.id}`;
    grantedTags.push(...vestige.grantedTags);
    if (!bound.goodPact) {
      grantedTags.push(`${DND35E_PACT_KEY.TagPoorPactPrefix}${vestige.id}`);
      if (bound.disobedienceCount > 0) {
        const pen = -bound.disobedienceCount;
        for (const stat of [
          DND35E_STAT_TARGET.Attack,
          DND35E_STAT_TARGET.SaveAll,
          DND35E_STAT_TARGET.SkillAll
        ] as const) {
          modifiers.push({
            targetStat: stat,
            value: pen,
            bonusType: 'untyped',
            sourceId: `${vestige.id}:disobey:${stat}`,
            sourcePath: `${prefix}/disobey/${stat}`
          });
        }
      }
    }
    for (const m of vestige.modifiers) {
      modifiers.push({
        targetStat: m.target,
        value: m.value,
        ...(m.valueFormula !== undefined ? { valueFormula: m.valueFormula } : {}),
        bonusType: m.type,
        sourceId: m.id,
        sourcePath: `${prefix}/${m.id}`,
        ...(m.effectTags !== undefined ? { effectTags: m.effectTags } : {}),
        ...(m.condition !== undefined ? { condition: m.condition } : {})
      });
    }
    for (const r of vestige.ruleOverrides) ruleOverrides.push(r);
    for (const nw of vestige.grantedNaturalWeapons ?? []) {
      if (nw.requiresUnsuppressedSign && bound.signSuppressed === true) continue;
      grantedNaturalWeapons.push(nw);
    }
    for (let i = 0; i < (bound.activeAugmentations?.length ?? 0); i++) {
      const augId = bound.activeAugmentations![i]!;
      if (augId in PACT_AUGMENTATION_UNITS) {
        modifiers.push(...materializeAugmentationModifiers(augId as DnD35PactAugmentationId, vestige.id, i));
      }
    }
  }

  return { grantedTags, modifiers, ruleOverrides, grantedNaturalWeapons };
}

/** Validates Vestige special alignment and minimum skill-rank requirements. */
export function checkVestigeSpecialRequirements(
  dndData: DnD35EntityData,
  vestige: DnD35VestigeDefinition,
  sysContent: DnD35SystemContent | null | undefined
): string | undefined {
  if (actorHasFeatOrClassRuleOverride(dndData, sysContent, DND35E_PACT_KEY.IgnoreSpecialRequirementsRule)) {
    return undefined;
  }
  if (vestige.requiresAlignmentIn && vestige.requiresAlignmentIn.length > 0 && dndData.alignment) {
    if (!vestige.requiresAlignmentIn.includes(dndData.alignment)) {
      return `${vestige.name}: Requires alignment ${vestige.requiresAlignmentIn.join('/')}.`;
    }
  }
  if (vestige.requiresSkillRankMin) {
    for (const [skillId, reqRanks] of Object.entries(vestige.requiresSkillRankMin)) {
      if ((dndData.skillRanks[skillId] ?? 0) < reqRanks) {
        return `${vestige.name}: Requires ${reqRanks} ranks in ${skillId}.`;
      }
    }
  }
  return undefined;
}

/** Syncs optional `vestige.companionGrant` entity spawning for an active Soul Binding. */
export function syncVestigeGrantedCompanion(
  state: GameState,
  actorId: EntityId,
  vestige: DnD35VestigeDefinition,
  expiresAtTurn: number,
  sys: DnD35SystemContent | null | undefined
): GameState {
  const castId = `${DND35E_PACT_KEY.CompanionCastPrefix}${vestige.id}`;
  let runningState = handleSummonControlLostByCastId(state, actorId, castId);
  if (!vestige.companionGrant) return runningState;
  const compRace = sys?.races?.[vestige.companionGrant.raceId];
  const actorPos = getComponent(runningState, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!compRace || !actorPos) return runningState;

  const faction = getComponent(runningState, actorId, ComponentType.Faction) as FactionComponent | undefined;
  const spawned = spawnSummonedRaceActor({
    state: runningState,
    raceDef: compRace,
    x: actorPos.x,
    y: actorPos.y,
    z: actorPos.z ?? 0,
    factionId: faction?.factionId ?? 'player',
    controllerEntityId: actorId,
    expirationTurn: expiresAtTurn,
    controlLinkMeta: { sourceCastId: castId, onControlLost: 'dismiss' },
    ...(sys ? { sysContent: sys } : {})
  });
  runningState = spawned.state;
  if (vestige.companionGrant.name) {
    runningState = addComponent(runningState, spawned.entityId, {
      type: ComponentType.Identity,
      name: vestige.companionGrant.name,
      mannerisms: ['summoned', 'pact_companion']
    });
  }
  const grantTags = [...vestige.companionGrant.tags, ...vestige.companionGrant.grantedTags];
  if (grantTags.length > 0) {
    const prevTags = getComponent(runningState, spawned.entityId, ComponentType.Tags) as TagsComponent | undefined;
    runningState = addComponent(runningState, spawned.entityId, {
      type: ComponentType.Tags,
      tags: Array.from(new Set([...(prevTags?.tags ?? []), ...grantTags]))
    });
  }
  return runningState;
}
