/**
 * @file D&D 3.5e Resurrection, Reincarnation & Speak with Dead Resolver (`221A.2`).
 * Bridges Tier 1 `GameState.deceasedActors` + `deceased_soul_dialogue.ts` with Tier 2 D&D 3.5e
 * death-window limits, excluded creature/death types, level drain / level-1 Con drain,
 * *Reincarnate* body-table swaps, and *Speak with Dead* corpse-imprint communion.
 */

import { addComponent, getComponent, isPlayerEntity } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { rng } from '../../../core/rng.ts';
import { getDeceasedActorRecord, restoreDeceasedActorToWorld } from '../../../systems/deceased_archive.system.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  evaluateDeceasedSoulWillingness,
  startDeceasedSoulDialogue
} from '../../../systems/social/deceased_soul_dialogue.ts';
import { addOpinionModifier } from '../../../systems/social/social_graph.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type CorpseComponent,
  type FighterComponent,
  type PositionComponent,
  type RulesetDataComponent,
  type TagsComponent
} from '../../../types/components.types.ts';
import type { DeceasedActorArchiveRecord, EntityId, GameState } from '../../../types/game-state.types.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../abilities.ts';
import { resolveSavingThrow } from '../combat/damage_vitality.ts';
import {
  applyLevel1ResurrectionConDrain,
  applyPermanentLevelDrainToActor,
  rebuildActorStateFromLevelHistory
} from '../level_ledger.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { syncDnD35eActorSpatialFootprint } from '../spatial/footprint_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';

type ResurrectionUnit = Extract<DnD35SpellEffectUnit, { type: 'resurrection' }>;
type CorpseCommuneUnit = Extract<DnD35SpellEffectUnit, { type: 'corpse_commune' }>;

const DAYS_PER_YEAR = 365;

function reportCasterBlocked(
  state: GameState,
  casterId: EntityId,
  headText: string,
  logMessage: string,
  logCategory: MessageLogCategory
): GameState {
  if (isPlayerEntity(state, casterId)) {
    return reportActorActionBlocked(state, casterId, {
      headText,
      logMessage,
      logCategory
    });
  }
  return addMessage(state, logMessage, logCategory);
}
const D100_MIN = 1;
const D100_MAX = 100;
const BASE_SPELL_SAVE_DC = 10;
const RESURRECTED_BY_OPINION_ID = 'resurrected_by';
const RESURRECTED_BY_OPINION_LABEL = 'Restored to life';
const RESURRECTED_BY_OPINION_BONUS = 40;
const RESURRECTED_BY_OPINION_DECAY_PER_DAY = 1;
const CORPSE_COMMUNE_EXCLUDED_CREATURE_TYPES: ReadonlySet<string> = new Set(['undead', 'construct']);

function readArchivedDnDData(record: Readonly<DeceasedActorArchiveRecord>): DnD35EntityData | undefined {
  const rulesetData = record.archivedComponents[ComponentType.RulesetData] as RulesetDataComponent | undefined;
  return rulesetData?.payload as DnD35EntityData | undefined;
}

function findCorpseEntityAtPos(
  state: Readonly<GameState>,
  pos: { readonly x: number; readonly y: number; readonly z?: number | undefined }
): { readonly corpseEntityId: EntityId; readonly corpse: CorpseComponent } | undefined {
  const z = pos.z ?? 0;
  for (const id of getEntitiesAtPosition(state, pos.x, pos.y, z)) {
    const corpse = getComponent(state, id, ComponentType.Corpse) as CorpseComponent | undefined;
    if (corpse) {
      return { corpseEntityId: id, corpse };
    }
  }
  for (const id of state.entities) {
    const p = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
    if (!p || p.x !== pos.x || p.y !== pos.y || (p.z ?? 0) !== z) continue;
    const corpse = getComponent(state, id, ComponentType.Corpse) as CorpseComponent | undefined;
    if (corpse) {
      return { corpseEntityId: id, corpse };
    }
  }
  return undefined;
}

function findActiveCorpseForDeceased(
  state: Readonly<GameState>,
  record: Readonly<DeceasedActorArchiveRecord>
): EntityId | undefined {
  if (record.corpseEntityId !== undefined && state.entities.includes(record.corpseEntityId)) {
    return record.corpseEntityId;
  }
  for (const id of state.entities) {
    const corpse = getComponent(state, id, ComponentType.Corpse) as CorpseComponent | undefined;
    if (corpse?.sourceEntityId === record.entityId) {
      return id;
    }
  }
  return undefined;
}

function resolveTargetDeceasedId(
  state: Readonly<GameState>,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  targetEntityId: EntityId | undefined,
  allowWithoutRemains: boolean
): EntityId | undefined {
  if (targetEntityId !== undefined && getDeceasedActorRecord(state, targetEntityId) !== undefined) {
    return targetEntityId;
  }
  const atPos = findCorpseEntityAtPos(state, targetPos);
  if (atPos?.corpse.sourceEntityId !== undefined) {
    return atPos.corpse.sourceEntityId;
  }
  if (!allowWithoutRemains || !state.deceasedActors) return undefined;
  const z = targetPos.z ?? 0;
  for (const rec of Object.values(state.deceasedActors)) {
    if (
      rec.deathAreaId === state.currentAreaId &&
      rec.deathPos?.x === targetPos.x &&
      rec.deathPos?.y === targetPos.y &&
      (rec.deathPos?.z ?? 0) === z
    ) {
      return rec.entityId;
    }
  }
  return undefined;
}

function validateResurrectionEligibility(
  state: Readonly<GameState>,
  record: Readonly<DeceasedActorArchiveRecord>,
  spell: DnD35SpellDefinition,
  unit: ResurrectionUnit,
  casterLevel: number
): string | undefined {
  const archivedDnd = readArchivedDnDData(record);
  const creatureType = archivedDnd?.creatureType;

  if (creatureType && unit.excludedCreatureTypes.includes(creatureType)) {
    return `${spell.name} cannot restore a ${creatureType} creature (${record.displayName}).`;
  }
  if (!record.resurrectable && !(unit.allowNonNativeOutsiders && creatureType === 'outsider')) {
    return `${record.displayName}'s soul cannot be restored (${record.disposition}).`;
  }
  if (record.causeOfDeath && unit.excludedCausesOfDeath.includes(record.causeOfDeath)) {
    return `${spell.name} cannot revive creatures slain by ${record.causeOfDeath}.`;
  }
  if (
    (unit.requiresAnyRemains || unit.requiresIntactCorpse) &&
    findActiveCorpseForDeceased(state, record) === undefined
  ) {
    return `${spell.name} requires ${record.displayName}'s mortal remains.`;
  }

  const turnsElapsed = Math.max(0, (state.globalTurn ?? 0) - record.diedAtTurn);
  const turnsPerDay = getTurnsPerDay(state);
  const effectiveCl = Math.max(1, casterLevel);

  if (unit.maxDeadTurnsBase !== undefined && turnsElapsed > unit.maxDeadTurnsBase) {
    return `${record.displayName} died too long ago (${turnsElapsed} turns > ${unit.maxDeadTurnsBase} turn limit for ${spell.name}).`;
  }
  if (unit.maxDeadDaysFlat !== undefined && turnsElapsed > unit.maxDeadDaysFlat * turnsPerDay) {
    return `${record.displayName} died too long ago for ${spell.name}.`;
  }
  if (unit.maxDeadDaysPerCl !== undefined && turnsElapsed > unit.maxDeadDaysPerCl * effectiveCl * turnsPerDay) {
    return `${record.displayName} died too long ago for ${spell.name}.`;
  }
  if (
    unit.maxDeadYearsPerCl !== undefined &&
    turnsElapsed > unit.maxDeadYearsPerCl * effectiveCl * DAYS_PER_YEAR * turnsPerDay
  ) {
    return `${record.displayName} died too long ago for ${spell.name}.`;
  }

  return undefined;
}

function applyReincarnationBodySwap(
  state: GameState,
  entityId: EntityId,
  tableId: string,
  sysContent: DnD35SystemContent | undefined
): { readonly state: GameState; readonly newFormLabel?: string | undefined } {
  const table = sysContent?.reincarnateTables?.[tableId];
  if (!table || table.entries.length === 0) {
    return { state };
  }
  const roll = rng.getUniformInt(D100_MIN, D100_MAX);
  const chosen = table.entries.find((e) => roll >= e.minRoll && roll <= e.maxRoll) ?? table.entries[0]!;
  const currentDnd = getDnD35EntityData(state, entityId);
  const oldRace = currentDnd.raceId ? sysContent.races[currentDnd.raceId] : undefined;
  const newRace = sysContent.races[chosen.raceId];
  const oldRaceMods = oldRace?.abilityAdjustments;

  const adjustPhysicalBase = (curBase: number | null, oldRaceMod: number, newFormMod: number): number | null => {
    if (curBase === null) return null;
    return Math.max(1, curBase - oldRaceMod + newFormMod);
  };

  const nextSize = newRace?.size ?? currentDnd.sizeCategory;
  const nextMovementModes: DnD35EntityData['movementModes'] = newRace
    ? {
        ...(newRace.movementModes ?? {}),
        land: newRace.movementModes?.land ?? newRace.baseLandSpeedFt
      }
    : currentDnd.movementModes;
  const nextNaturalWeapons = newRace ? [...(newRace.naturalWeapons ?? [])] : currentDnd.naturalWeapons;
  const nextSenses: DnD35EntityData['senses'] = newRace
    ? {
        lowLightVision: Boolean(newRace.senses?.lowLightVision || newRace.lowLightVision),
        darkvisionRangeFt: newRace.senses?.darkvisionRangeFt ?? newRace.darkvisionFt ?? 0,
        blindsenseRangeFt: newRace.senses?.blindsenseRangeFt ?? 0,
        blindsightRangeFt: newRace.senses?.blindsightRangeFt ?? 0,
        tremorsenseRangeFt: newRace.senses?.tremorsenseRangeFt ?? 0,
        scentRangeFt: newRace.senses?.scentRangeFt ?? 0
      }
    : currentDnd.senses;
  const nextNaturalArmor = newRace
    ? Math.max(0, currentDnd.naturalArmorBonus - (oldRace?.naturalArmorBonus ?? 0) + (newRace.naturalArmorBonus ?? 0))
    : currentDnd.naturalArmorBonus;

  let updatedDnd: DnD35EntityData = {
    ...currentDnd,
    raceId: chosen.raceId,
    sizeCategory: nextSize,
    naturalArmorBonus: nextNaturalArmor,
    ...(nextMovementModes !== undefined ? { movementModes: nextMovementModes } : {}),
    ...(nextNaturalWeapons !== undefined ? { naturalWeapons: nextNaturalWeapons } : {}),
    ...(nextSenses !== undefined ? { senses: nextSenses } : {}),
    ...(newRace?.anatomyBodyPlan !== undefined ? { anatomyBodyPlan: newRace.anatomyBodyPlan } : {}),
    abilityScores: {
      ...currentDnd.abilityScores,
      str: {
        ...currentDnd.abilityScores.str,
        base: adjustPhysicalBase(currentDnd.abilityScores.str.base, oldRaceMods?.str ?? 0, chosen.physicalMods.str)
      },
      dex: {
        ...currentDnd.abilityScores.dex,
        base: adjustPhysicalBase(currentDnd.abilityScores.dex.base, oldRaceMods?.dex ?? 0, chosen.physicalMods.dex)
      },
      con: {
        ...currentDnd.abilityScores.con,
        base: adjustPhysicalBase(currentDnd.abilityScores.con.base, oldRaceMods?.con ?? 0, chosen.physicalMods.con)
      }
    }
  };

  if (updatedDnd.levelHistory && updatedDnd.levelHistory.length > 0) {
    updatedDnd = rebuildActorStateFromLevelHistory(updatedDnd, updatedDnd.levelHistory, sysContent, state.globalTurn);
  }

  let nextState = setDnD35EntityData(state, entityId, updatedDnd);

  const existingTags = (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const filteredTags = existingTags.filter((tag) => !tag.startsWith('race:') && !tag.startsWith('size:'));
  const nextTags = Array.from(new Set([...filteredTags, `race:${chosen.raceId}`, `size:${nextSize}`]));
  nextState = addComponent(nextState, entityId, {
    type: ComponentType.Tags,
    tags: nextTags
  });
  nextState = syncDnD35eActorSpatialFootprint(nextState, entityId);

  const fighter = getComponent(nextState, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter) {
    const conMod = computeAbilityModifier(computeEffectiveAbilityScore(updatedDnd.abilityScores.con));
    const chassis = aggregateProgressionChassis(updatedDnd.tracks, conMod, updatedDnd.levelAdjustment ?? 0);
    const nextMaxHp = Math.max(1, chassis.maxHp);
    nextState = addComponent(nextState, entityId, {
      ...fighter,
      maxHp: nextMaxHp,
      hp: Math.min(fighter.hp, nextMaxHp)
    });
  }
  return { state: nextState, newFormLabel: chosen.label };
}

function applyResurrectionMechanics(
  state: GameState,
  params: {
    readonly casterId: EntityId;
    readonly deceasedId: EntityId;
    readonly spell: DnD35SpellDefinition;
    readonly unit: ResurrectionUnit;
    readonly casterLevel: number;
    readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
    readonly sysContent: DnD35SystemContent | undefined;
  }
): GameState {
  const { casterId, deceasedId, spell, unit, casterLevel, targetPos, sysContent } = params;
  const record = getDeceasedActorRecord(state, deceasedId);
  if (!record) {
    return reportCasterBlocked(
      state,
      casterId,
      'No Soul',
      `${spell.name} fails: no deceased soul record found.`,
      MessageLogCategory.System
    );
  }

  const eligibilityErr = validateResurrectionEligibility(state, record, spell, unit, casterLevel);
  if (eligibilityErr) {
    return reportCasterBlocked(state, casterId, 'Cannot Revive', eligibilityErr, MessageLogCategory.CombatMiss);
  }

  const restoreRes = restoreDeceasedActorToWorld(state, deceasedId, targetPos, {
    bypassResurrectableCheck: unit.allowNonNativeOutsiders,
    removeCorpse: true
  });
  if (!restoreRes.restored) {
    return reportCasterBlocked(
      restoreRes.state,
      casterId,
      'Cannot Revive',
      restoreRes.reason ?? `${spell.name} fails to restore ${record.displayName}.`,
      MessageLogCategory.System
    );
  }

  let nextState = restoreRes.state;
  const beforeDrainDnd = getDnD35EntityData(nextState, deceasedId);
  const totalHdBefore = Math.max(
    1,
    beforeDrainDnd.tracks.reduce((acc, t) => acc + t.levels, 0)
  );

  if (unit.levelLoss > 0) {
    if (totalHdBefore <= 1) {
      if (unit.level1ConLoss > 0) {
        const conDrainRes = applyLevel1ResurrectionConDrain(nextState, deceasedId, unit.level1ConLoss);
        nextState = conDrainRes.state;
        if (conDrainRes.diedOfConZero) {
          return addMessage(
            nextState,
            `${record.displayName}'s Constitution dropped to 0 upon resurrection and perished immediately.`,
            MessageLogCategory.CombatMiss
          );
        }
      }
    } else {
      const drainRes = applyPermanentLevelDrainToActor(nextState, deceasedId, unit.levelLoss, {
        xpPolicy: 'midpoint'
      });
      nextState = drainRes.state;
    }
  }

  let newFormLabel: string | undefined;
  if (unit.reincarnateTableId) {
    const reincRes = applyReincarnationBodySwap(nextState, deceasedId, unit.reincarnateTableId, sysContent);
    nextState = reincRes.state;
    newFormLabel = reincRes.newFormLabel;
  }

  const postDnd = getDnD35EntityData(nextState, deceasedId);
  const postFighter = getComponent(nextState, deceasedId, ComponentType.Fighter) as FighterComponent | undefined;
  const totalHdAfter = Math.max(
    1,
    postDnd.tracks.reduce((acc, t) => acc + t.levels, 0)
  );

  nextState = setDnD35EntityData(nextState, deceasedId, {
    ...postDnd,
    isStable: true
  });

  if (postFighter) {
    const finalHp =
      unit.restoredHpPolicy === 'minus_one_stable'
        ? -1
        : unit.restoredHpPolicy === 'one_per_hd'
          ? Math.max(1, Math.min(postFighter.maxHp, totalHdAfter))
          : postFighter.maxHp;
    nextState = addComponent(nextState, deceasedId, {
      ...postFighter,
      hp: finalHp
    });
  }

  if (casterId !== deceasedId) {
    nextState = addOpinionModifier(nextState, deceasedId, casterId, {
      modifierId: RESURRECTED_BY_OPINION_ID,
      label: RESURRECTED_BY_OPINION_LABEL,
      value: RESURRECTED_BY_OPINION_BONUS,
      decayPerDay: RESURRECTED_BY_OPINION_DECAY_PER_DAY
    });
  }

  const formSuffix = newFormLabel ? ` in a newly formed ${newFormLabel} body` : '';
  return addMessage(
    nextState,
    `${spell.name} restores ${record.displayName} to life${formSuffix}!`,
    MessageLogCategory.Flavor
  );
}

/**
 * Resolves a declarative `resurrection` spell unit (*Revivify*, *Raise Dead*, *Resurrection*,
 * *True Resurrection*, *Reincarnate*), validating remains/death-window/creature eligibility and
 * opening `UIMode.Dialogue` (`resurrection_negotiation`) when a reluctant soul hesitates or refuses.
 */
export function resolveDnD35eResurrectionUnit(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly casterLevel: number;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly targetEntityId?: EntityId | undefined;
  readonly spell: DnD35SpellDefinition;
  readonly unit: ResurrectionUnit;
}): GameState {
  const { state, casterId, casterLevel, targetPos, targetEntityId, spell, unit } = params;
  const allowWithoutRemains = !unit.requiresAnyRemains && !unit.requiresIntactCorpse;
  const deceasedId = resolveTargetDeceasedId(state, targetPos, targetEntityId, allowWithoutRemains);
  if (deceasedId === undefined) {
    return reportCasterBlocked(
      state,
      casterId,
      'No Target',
      `${spell.name} finds no eligible deceased target here.`,
      MessageLogCategory.System
    );
  }

  const record = getDeceasedActorRecord(state, deceasedId);
  if (!record) {
    return reportCasterBlocked(
      state,
      casterId,
      'No Soul',
      `${spell.name} finds no archived soul for that creature.`,
      MessageLogCategory.System
    );
  }

  const eligibilityErr = validateResurrectionEligibility(state, record, spell, unit, casterLevel);
  if (eligibilityErr) {
    return reportCasterBlocked(state, casterId, 'Cannot Revive', eligibilityErr, MessageLogCategory.CombatMiss);
  }

  if (!unit.bypassWillingnessCheck) {
    const willingness = evaluateDeceasedSoulWillingness(state, casterId, deceasedId);
    if (willingness.disposition !== 'willing') {
      return startDeceasedSoulDialogue(state, deceasedId, {
        mode: 'resurrection_negotiation',
        casterEntityId: casterId,
        spellId: spell.id,
        casterLevel,
        targetPos
      }).state;
    }
  }

  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  return applyResurrectionMechanics(state, {
    casterId,
    deceasedId,
    spell,
    unit,
    casterLevel,
    targetPos,
    sysContent
  });
}

/**
 * Completes an accepted (or directly invoked) D&D 3.5e resurrection / reincarnation effect
 * for `deceasedEntityId`, invoked by `dnd35eRulesetContract.onDeceasedSoulAcceptedResurrection`.
 */
export function completeDnD35eResurrection(
  state: GameState,
  context: {
    readonly casterEntityId: EntityId;
    readonly deceasedEntityId: EntityId;
    readonly spellId: string;
    readonly casterLevel: number;
    readonly targetPos?: { readonly x: number; readonly y: number; readonly z?: number | undefined } | undefined;
  }
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const spell = sysContent?.spells?.[context.spellId];
  const unit = spell?.effectUnits.find((u): u is ResurrectionUnit => u.type === 'resurrection');
  if (!spell || !unit) {
    return addMessage(
      state,
      `Cannot complete resurrection: unknown resurrection spell "${context.spellId}".`,
      MessageLogCategory.System
    );
  }
  const record = getDeceasedActorRecord(state, context.deceasedEntityId);
  const casterPos = getComponent(state, context.casterEntityId, ComponentType.Position) as
    PositionComponent | undefined;
  const targetPos =
    context.targetPos ??
    record?.deathPos ??
    (casterPos
      ? { x: casterPos.x, y: casterPos.y, ...(casterPos.z !== undefined ? { z: casterPos.z } : {}) }
      : { x: 0, y: 0, z: 0 });

  return applyResurrectionMechanics(state, {
    casterId: context.casterEntityId,
    deceasedId: context.deceasedEntityId,
    spell,
    unit,
    casterLevel: context.casterLevel,
    targetPos,
    sysContent
  });
}

/**
 * Resolves a declarative `corpse_commune` spell unit (*Speak with Dead*), enforcing the
 * 1-week per-corpse cooldown, alignment-mismatch Will save, question budget (`1 per 2 CL`),
 * and opening Tier 1 `UIMode.Dialogue` (`corpse_commune`).
 */
export function resolveDnD35eCorpseCommuneUnit(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly casterLevel: number;
  readonly saveDc?: number | undefined;
  readonly casterAbilityMod?: number | undefined;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly targetEntityId?: EntityId | undefined;
  readonly spell: DnD35SpellDefinition;
  readonly unit: CorpseCommuneUnit;
}): GameState {
  const { state, casterId, casterLevel, targetPos, spell, unit } = params;
  const found = findCorpseEntityAtPos(state, targetPos);
  const targetRecord =
    (params.targetEntityId !== undefined ? getDeceasedActorRecord(state, params.targetEntityId) : undefined) ??
    (found?.corpse.sourceEntityId !== undefined
      ? getDeceasedActorRecord(state, found.corpse.sourceEntityId)
      : undefined);

  const corpseEntityId =
    found?.corpseEntityId ?? (targetRecord ? findActiveCorpseForDeceased(state, targetRecord) : undefined);
  const corpseComp =
    found?.corpse ??
    (corpseEntityId !== undefined
      ? (getComponent(state, corpseEntityId, ComponentType.Corpse) as CorpseComponent | undefined)
      : undefined);

  if (!corpseEntityId || !corpseComp || !targetRecord) {
    return reportCasterBlocked(
      state,
      casterId,
      'No Corpse',
      `${spell.name} finds no intact corpse to question.`,
      MessageLogCategory.System
    );
  }

  const archivedDnd = readArchivedDnDData(targetRecord);
  if (archivedDnd?.creatureType && CORPSE_COMMUNE_EXCLUDED_CREATURE_TYPES.has(archivedDnd.creatureType)) {
    return reportCasterBlocked(
      state,
      casterId,
      'No Effect',
      `${spell.name} cannot affect a ${archivedDnd.creatureType} corpse.`,
      MessageLogCategory.CombatMiss
    );
  }

  const currentTurn = state.globalTurn ?? 0;
  const cooldownTurns = unit.cooldownDays * getTurnsPerDay(state);
  if (corpseComp.lastSpokenWithTurn !== undefined && currentTurn - corpseComp.lastSpokenWithTurn < cooldownTurns) {
    return reportCasterBlocked(
      state,
      casterId,
      'On Cooldown',
      `${targetRecord.displayName}'s corpse cannot be questioned again within ${unit.cooldownDays} days.`,
      MessageLogCategory.CombatMiss
    );
  }

  const stampedState = addComponent(state, corpseEntityId, {
    ...corpseComp,
    lastSpokenWithTurn: currentTurn
  });

  const casterDnd = getDnD35EntityData(stampedState, casterId);
  if (casterDnd.alignment && archivedDnd?.alignment && casterDnd.alignment !== archivedDnd.alignment) {
    const chassis = aggregateProgressionChassis(archivedDnd.tracks, 0, archivedDnd.levelAdjustment ?? 0);
    const saveAbility = unit.saveType === 'fort' ? 'con' : unit.saveType === 'ref' ? 'dex' : 'wis';
    const abMod = computeAbilityModifier(computeEffectiveAbilityScore(archivedDnd.abilityScores[saveAbility]));
    const saveMod = chassis.baseSaves[unit.saveType] + abMod;
    const dc = params.saveDc ?? BASE_SPELL_SAVE_DC + spell.level + (params.casterAbilityMod ?? 0);
    const saveRes = resolveSavingThrow({
      saveType: unit.saveType,
      baseSave: saveMod,
      abilityModifier: 0,
      dc
    });
    if (saveRes.success) {
      return reportCasterBlocked(
        stampedState,
        casterId,
        'Resisted',
        `${targetRecord.displayName}'s corpse resists ${spell.name} (Will ${saveRes.total} vs DC ${dc}).`,
        MessageLogCategory.CombatMiss
      );
    }
  }

  const questionsRemaining = Math.max(1, Math.floor(Math.max(1, casterLevel) / 2) * unit.questionsPerTwoCl);
  return startDeceasedSoulDialogue(stampedState, targetRecord.entityId, {
    mode: 'corpse_commune',
    casterEntityId: casterId,
    spellId: spell.id,
    casterLevel,
    targetPos,
    questionsRemaining,
    askedQuestionIds: []
  }).state;
}
