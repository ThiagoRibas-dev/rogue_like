/**
 * @file D&D 3.5e Character Sheet Data Projector (`UICharacterSheetModel`).
 * Evaluates actor DAG, chassis, skills, attack groups, saving throws, and level matrix.
 */

import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import {
  ComponentType,
  type EquipmentSlotInstance,
  type FighterComponent,
  type IdentityComponent,
  type RenderableComponent,
  type ResourcePoolComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type {
  UICharacterSheetModel,
  UILevelHistoryRowModel,
  UISkillRowModel
} from '../../../types/ui_adapter.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { getActorEverClassSkillIds } from '../builder/builder_core.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { resolveManeuverStatBonus } from '../combat/maneuvers_conditions.ts';
import { aggregateProgressionChassis, computeXpThresholdForLevel } from '../progression.ts';
import { SIZE_METRICS } from '../spatial/grid_geometry.ts';
import { getDnD35EntityData } from '../srd_registry.ts';
import { getBardicKnackFloor, resolveActorSkillsSnapshot } from '../skills.ts';
import type { AbilityScoreState, DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import { isSkillUsableActive } from './dnd35e_ui_hotbar.ts';
import { formatDnD35eClassFeatureLabel, formatDnD35eFeatLabel, formatSlugTitleCase } from './dnd35e_label_formatter.ts';
import { buildActorFeatureEntries, buildAttackGroupsFromStrikes } from './dnd35e_ui_projection.ts';

const DEFAULT_ABILITY_SCORE = 10;
const BASE_AC_SCORE = 10;

export type EvaluatedDnD35EntityResult = ReturnType<typeof evaluateDnD35eEntityDAG>;

export interface DnD35AdapterContext {
  readonly state: GameState;
  readonly entityId: EntityId;
  readonly evalResult?: EvaluatedDnD35EntityResult | undefined;
}

export interface DnD35ExtendedActorData extends Partial<DnD35EntityData> {
  readonly name?: string | undefined;
  readonly hpCurrent?: number | undefined;
  readonly goldCurrency?: number | undefined;
  readonly equipmentSlots?: ReadonlyArray<EquipmentSlotInstance> | undefined;
  readonly doctrine?: TacticalDoctrineComponent | undefined;
  readonly resourcePools?: ResourcePoolComponent | undefined;
}

export function isAdapterContext(actor: unknown): actor is DnD35AdapterContext {
  return (
    typeof actor === 'object' &&
    actor !== null &&
    'state' in actor &&
    'entityId' in actor &&
    typeof (actor as { entityId: unknown }).entityId === 'number'
  );
}

export function resolveAbilityScore(scoreState: AbilityScoreState | undefined): number {
  return scoreState ? (computeEffectiveAbilityScore(scoreState) ?? DEFAULT_ABILITY_SCORE) : DEFAULT_ABILITY_SCORE;
}

export function extractActorContext(actor: unknown): {
  readonly state?: GameState | undefined;
  readonly entityId?: EntityId | undefined;
  readonly preEvalResult?: EvaluatedDnD35EntityResult | undefined;
  readonly dndData: DnD35ExtendedActorData;
} {
  if (isAdapterContext(actor)) {
    return {
      state: actor.state,
      entityId: actor.entityId,
      preEvalResult: actor.evalResult,
      dndData: getDnD35EntityData(actor.state, actor.entityId)
    };
  }
  const raw = (actor ?? {}) as Record<string, unknown>;
  const dndData =
    typeof raw['dnd35e'] === 'object' && raw['dnd35e'] !== null
      ? (raw['dnd35e'] as DnD35ExtendedActorData)
      : (raw as DnD35ExtendedActorData);
  return { dndData };
}

export function projectCharacterSheetData(actor: unknown): UICharacterSheetModel {
  const { state, entityId, preEvalResult, dndData } = extractActorContext(actor);
  const evalResult =
    preEvalResult ?? (state && entityId !== undefined ? evaluateDnD35eEntityDAG(state, entityId) : undefined);
  const identity =
    state && entityId !== undefined
      ? (getComponent(state, entityId, ComponentType.Identity) as IdentityComponent | undefined)
      : undefined;
  const renderable =
    state && entityId !== undefined
      ? (getComponent(state, entityId, ComponentType.Renderable) as RenderableComponent | undefined)
      : undefined;
  const fighter =
    state && entityId !== undefined
      ? (getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined)
      : undefined;
  const sys = state ? getDnD35SystemContent(state.campaign) : undefined;

  const raw = evalResult?.dndData.abilityScores ?? dndData.abilityScores;
  const effAb = evalResult?.dagResult.effectiveAbilities;
  const effMod = evalResult?.dagResult.effectiveAbilityModifiers;
  const scoreOf = (k: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'): number =>
    effAb?.[k].base ?? resolveAbilityScore(raw?.[k]);

  const str = scoreOf('str');
  const dex = scoreOf('dex');
  const con = scoreOf('con');
  const int = scoreOf('int');
  const wis = scoreOf('wis');
  const cha = scoreOf('cha');
  const strMod = effMod?.str ?? computeAbilityModifier(str);
  const dexMod = effMod?.dex ?? computeAbilityModifier(dex);
  const conMod = effMod?.con ?? computeAbilityModifier(con);
  const intMod = effMod?.int ?? computeAbilityModifier(int);
  const wisMod = effMod?.wis ?? computeAbilityModifier(wis);
  const chaMod = effMod?.cha ?? computeAbilityModifier(cha);

  const tracks = dndData.tracks ?? [];
  const chassis = aggregateProgressionChassis(tracks, conMod, dndData.levelAdjustment ?? 0);
  const attackGroups = buildAttackGroupsFromStrikes(
    evalResult?.attackRoutine.strikes ?? [],
    dndData,
    chassis.totalBab,
    strMod
  );

  const primaryClassId = tracks[0]?.trackId ?? 'fighter';
  const everClassSkills = sys
    ? new Set(getActorEverClassSkillIds(dndData as DnD35EntityData, primaryClassId, dndData.domains ?? [], sys))
    : new Set<string>();
  const allRanks = dndData.skillRanks ?? {};
  const resolvedSkills =
    evalResult?.resolvedSkills ??
    resolveActorSkillsSnapshot({
      skillRanks: allRanks,
      effectiveAbilityModifiers: {
        str: strMod,
        dex: dexMod,
        con: conMod,
        int: intMod,
        wis: wisMod,
        cha: chaMod
      },
      isConNonability: raw?.con?.base === null,
      statModifiers: dndData.statModifiers ?? [],
      conditions: dndData.conditions ?? [],
      minSkillRanksFloor: getBardicKnackFloor(dndData),
      skillRegistry: sys?.skills
    });

  const skillRows: UISkillRowModel[] =
    sys && state && entityId !== undefined
      ? Object.values(sys.skills).map((skill) => {
          const res = resolvedSkills[skill.id];
          const abMod = res?.keyAbilityModifier ?? effMod?.[skill.keyAbility] ?? 0;
          const effectiveRanks = res?.effectiveRanks ?? allRanks[skill.id] ?? 0;
          const miscModifier = res?.miscModifier ?? 0;
          const totalModifier = res?.totalModifier ?? effectiveRanks + abMod;
          return {
            id: skill.id,
            name: skill.name,
            keyAbility: (res?.keyAbility ?? skill.keyAbility).toUpperCase(),
            totalModifier,
            ranks: effectiveRanks,
            abilityModifier: abMod,
            miscModifier,
            isClassSkill: everClassSkills.has(skill.id),
            isUsableActive: isSkillUsableActive(skill.id, sys?.skills)
          };
        })
      : Object.entries(allRanks).map(([id, ranks]) => {
          const res = resolvedSkills[id];
          return {
            id,
            name: id.replace(/_/g, ' ').toUpperCase(),
            keyAbility: (res?.keyAbility ?? 'dex').toUpperCase(),
            totalModifier: res?.totalModifier ?? ranks + dexMod,
            ranks: res?.effectiveRanks ?? ranks,
            abilityModifier: res?.keyAbilityModifier ?? dexMod,
            miscModifier: res?.miscModifier ?? 0,
            isClassSkill: true,
            isUsableActive: isSkillUsableActive(id)
          };
        });

  const formatClassLabel = (classId: string): string => sys?.classes?.[classId]?.name ?? formatSlugTitleCase(classId);

  const trackClassIds = tracks.map((t) => t.trackId);
  const levelHistory: UILevelHistoryRowModel[] =
    (dndData.levelHistory ?? []).length > 0
      ? (dndData.levelHistory ?? []).map((e) => {
          const clsDef = sys?.classes?.[e.classId];
          const formattedAcfs = e.selectedAcfs.map(
            (acfId) =>
              clsDef?.acfSwaps.find((a) => a.acfId === acfId)?.name ??
              formatDnD35eClassFeatureLabel(acfId, sys ?? undefined, trackClassIds).name
          );
          const formattedFeats = e.selectedFeats.map((fid) => formatDnD35eFeatLabel(fid, sys ?? undefined).name);
          return {
            level: e.characterLevel,
            classAndLevel: `${formatClassLabel(e.classId)} ${e.classLevel}`,
            hitDieRoll: e.hpRolled,
            skillPointsSpent: Object.values(e.addedSkillRanks ?? {}).reduce((a: number, b: number) => a + b, 0),
            featsAndFeatures: [...formattedFeats, ...formattedAcfs].join(', ') || '—'
          };
        })
      : tracks.map((t, idx) => ({
          level: idx + 1,
          classAndLevel: `${formatClassLabel(t.trackId)} ${t.levels}`,
          hitDieRoll: t.hitDieSides,
          skillPointsSpent: Object.values(dndData.skillRanks ?? {}).reduce((a: number, b: number) => a + b, 0),
          featsAndFeatures:
            (dndData.feats ?? []).map((fid) => formatDnD35eFeatLabel(fid, sys ?? undefined).name).join(', ') || '—'
        }));

  const ac = evalResult?.dagResult.acBreakdown;
  const saves = evalResult?.dagResult.saves;

  const resolvedName =
    state && entityId !== undefined
      ? resolveEntityDisplayName(state, entityId, dndData.name ?? 'Adventurer')
      : (identity?.name ?? dndData.name ?? 'Adventurer');

  const resolvedGlyphColor = identity?.colorOverride ?? renderable?.fg;

  return {
    name: resolvedName,
    ...(renderable?.spriteId !== undefined ? { spriteId: renderable.spriteId } : {}),
    ...(renderable?.glyph !== undefined ? { glyph: renderable.glyph } : {}),
    ...(resolvedGlyphColor !== undefined ? { glyphColor: resolvedGlyphColor } : {}),
    levelSummary:
      tracks.map((t) => `${sys?.classes?.[t.trackId]?.name ?? t.trackId} ${t.levels}`).join(' / ') || 'Level 1',
    raceName: (
      sys?.races?.[dndData.raceId ?? 'human']?.name ?? formatSlugTitleCase(dndData.raceId ?? 'human')
    ).toUpperCase(),
    alignmentName: (dndData.alignment ?? 'NG').toUpperCase().replace(/_/g, ' '),
    xpCurrent: fighter?.xp ?? 0,
    xpNextLevel: computeXpThresholdForLevel(chassis.ecl + 1),
    attributes: [
      { id: 'str', name: 'STR', score: str, modifier: strMod },
      { id: 'dex', name: 'DEX', score: dex, modifier: dexMod },
      { id: 'con', name: 'CON', score: con, modifier: conMod },
      { id: 'int', name: 'INT', score: int, modifier: intMod },
      { id: 'wis', name: 'WIS', score: wis, modifier: wisMod },
      { id: 'cha', name: 'CHA', score: cha, modifier: chaMod }
    ],
    savingThrows: [
      { id: 'fortitude', name: 'Fortitude', total: saves?.fort ?? chassis.baseSaves.fort + conMod },
      { id: 'reflex', name: 'Reflex', total: saves?.ref ?? chassis.baseSaves.ref + dexMod },
      { id: 'will', name: 'Will', total: saves?.will ?? chassis.baseSaves.will + wisMod }
    ],
    hpCurrent: fighter?.hp ?? dndData.hpCurrent ?? chassis.maxHp,
    hpMax: fighter?.maxHp ?? chassis.maxHp,
    acTotal: ac?.fullAC ?? BASE_AC_SCORE + dexMod,
    touchAc: ac?.touchAC ?? BASE_AC_SCORE + dexMod,
    flatFootedAc: ac?.flatFootedAC ?? BASE_AC_SCORE,
    babTotal: chassis.totalBab,
    initiativeBonus: evalResult?.dagResult.initiativeBonus ?? dexMod,
    grappleBonus:
      chassis.totalBab +
      strMod +
      SIZE_METRICS[evalResult?.dagResult.effectiveSize ?? dndData.sizeCategory ?? 'medium'].specialSizeModifier +
      resolveManeuverStatBonus('grapple', evalResult?.statModifiers ?? dndData.statModifiers, evalResult?.selfTags),
    combatSummary: attackGroups.map((g) => ({
      title: g.label,
      attackBonus: g.attackBonuses,
      damage: g.damageFormula,
      critRange: g.criticalProfile
    })),
    attackGroups,
    skills: skillRows.map((s) => ({
      id: s.id,
      name: s.name,
      totalModifier: s.totalModifier,
      isClassSkill: s.isClassSkill
    })),
    skillRows,
    feats: (dndData.feats ?? []).map((f) => {
      const formatted = formatDnD35eFeatLabel(f, sys ?? undefined);
      return {
        id: f,
        name: formatted.name,
        description: formatted.description ?? 'SRD 3.5e Feat'
      };
    }),
    featureEntries: buildActorFeatureEntries(dndData, sys ?? undefined, state, entityId),
    levelHistory
  };
}
