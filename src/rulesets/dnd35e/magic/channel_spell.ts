/**
 * @file Declarative Weapon-Stored Spell Channeling Engine (`channel_spell.ts`).
 * Implements storing creature-targeting spells into equipped melee weapons (e.g., Ordained Champion L3,
 * Spellsword, Duskblade) and discharging them single-target on melee hit with SR & Save resolution.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { reportActorActionBlocked } from '../../../systems/feedback.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type EquipmentComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent
} from '../../../types/components.types.ts';
import type { ItemOverlayEntry } from '../../../types/components/item_components.types.ts';
import {
  EngineMode,
  type EntityId,
  type GameState,
  type SubTargetCandidateDTO
} from '../../../types/game-state.types.ts';
import { consumeActionCostFromBudget } from '../action_economy.ts';
import { evaluateIncomingMagicOrPsionicReaction } from '../combat/immediate_reactions.ts';
import { resolveEffectiveResistanceAgainstEffect } from './resistance_resolver.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../cartridge/action_budget_hydration.ts';
import { DND35E_ABILITY_TAG } from '../constants/protocol_keys.constants.ts';
import { resolveActorSavingThrow } from '../combat/saving_throw_resolver.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { aggregateProgressionChassis } from '../progression.ts';
import { getDnD35EntityData, getDnD35ItemDefinition, setDnD35EntityData } from '../srd_registry.ts';
import {
  getDnD35SystemContent,
  type DnD35ChannelSpellProfile,
  type DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import { applyResolvedSpellEffectsToTarget } from './spell_cast_effects.ts';
import { expendCasterSpellSlot, summarizeMetamagic } from './spell_cast_helpers.ts';
import { evaluateSpellEffectUnitsForTarget, projectSpellEffectTags } from './spell_effects.ts';
import { resolveSpellEffectiveCasterLevel } from './spell_modifiers.ts';
import { resolveCastPipeline } from './spellcasting.ts';

const CHANNEL_SPELL_SOURCE_PREFIX = 'spell:channel_spell';

/**
 * Finds the actor's primary equipped melee weapon entity ID eligible for weapon-stored spell channeling.
 */
export function findPrimaryMeleeWeaponEntityId(state: GameState, actorId: EntityId): EntityId | undefined {
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  for (const slot of equip?.slots ?? []) {
    if (slot.equippedItem === null || slot.suppressed === true) continue;
    const itemComp = getComponent(state, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
    const itemDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
    if (!itemComp || !itemDef || itemDef.category !== 'weapon') continue;
    const isRanged =
      itemDef.tags.includes('ranged') || itemDef.tags.includes('bow') || itemDef.tags.includes('crossbow');
    if (!isRanged) {
      return slot.equippedItem;
    }
  }
  return undefined;
}

/**
 * Collects live UI `SubTargetCandidateDTO` entries for every currently available creature-targeting spell
 * that `actorId` can channel into a melee weapon under `profile`.
 */
export function buildChannelSpellPickerCandidates(
  state: GameState,
  actorId: EntityId,
  profile: DnD35ChannelSpellProfile,
  sysContent: DnD35SystemContent | undefined
): ReadonlyArray<SubTargetCandidateDTO> {
  if (!sysContent) return [];
  const dndData = getDnD35EntityData(state, actorId);
  const candidates: SubTargetCandidateDTO[] = [];
  const seenKeys = new Set<string>();

  for (const [classId, book] of Object.entries(dndData.spellbooksByClass ?? {})) {
    const className = sysContent.classes[classId]?.name ?? classId;
    if (book.castingMode === 'prepared') {
      for (const slot of book.preparedSlots ?? []) {
        if (slot.expended || !slot.preparedSpellId) continue;
        const spell = sysContent.spells[slot.preparedSpellId];
        if (!spell) continue;
        if (!profile.allowedCastTimes.includes(spell.castingTime)) continue;
        if (profile.requiresCreatureTarget && spell.range === 'personal') continue;
        const dedup = `${classId}:${slot.slotId}`;
        if (seenKeys.has(dedup)) continue;
        seenKeys.add(dedup);
        candidates.push({
          ref: {
            kind: 'spell_choice',
            classId,
            spellId: spell.id,
            slotId: slot.slotId,
            spellLevel: slot.spellLevel
          },
          label: spell.name,
          categoryLabel: `${className} L${slot.spellLevel}`,
          detail: `${spell.castingTime} • ${spell.range}`,
          isEquippedOrNatural: true
        });
      }
    } else {
      for (const spellId of book.knownSpellIds ?? []) {
        const spell = sysContent.spells[spellId];
        if (!spell) continue;
        if (!profile.allowedCastTimes.includes(spell.castingTime)) continue;
        if (profile.requiresCreatureTarget && spell.range === 'personal') continue;
        const spellLevel = spell.levelByClass[classId] ?? spell.level;
        const hasSlot = Object.entries(book.spellsPerDay ?? {}).some(([lvlStr, maxSlots]) => {
          const lvl = Number(lvlStr);
          if (Number.isNaN(lvl) || lvl < spellLevel) return false;
          const used = book.spontaneousSlotsUsedByLevel?.[lvlStr] ?? 0;
          return maxSlots - used > 0;
        });
        if (!hasSlot) continue;
        const dedup = `${classId}:${spell.id}`;
        if (seenKeys.has(dedup)) continue;
        seenKeys.add(dedup);
        candidates.push({
          ref: {
            kind: 'spell_choice',
            classId,
            spellId: spell.id,
            spellLevel
          },
          label: spell.name,
          categoryLabel: `${className} L${spellLevel}`,
          detail: `${spell.castingTime} • ${spell.range}`,
          isEquippedOrNatural: true
        });
      }
    }
  }

  return candidates;
}

/** Result of looking up an active weapon-channeling profile on an actor. */
export interface ActiveChannelSpellProfileMatch {
  readonly profile: DnD35ChannelSpellProfile;
  readonly sourceFeatureId: string;
}

/** Finds the active declarative `channelSpellProfile` granted by an actor's class features. */
export function findActiveChannelSpellProfile(
  state: GameState,
  actorId: EntityId,
  sysContent: DnD35SystemContent | undefined,
  channelId?: string
): ActiveChannelSpellProfileMatch | undefined {
  if (!sysContent) return undefined;
  const dndData = getDnD35EntityData(state, actorId);
  const activeFeatures = new Set(dndData.activeClassFeatures ?? []);

  for (const track of dndData.tracks) {
    const cls = sysContent.classes[track.trackId];
    if (!cls) continue;
    for (const [featureId, detail] of Object.entries(cls.featureDetails ?? {})) {
      if (!detail.channelSpellProfile) continue;
      if (activeFeatures.size > 0 && !activeFeatures.has(featureId)) continue;
      if (channelId !== undefined && detail.channelSpellProfile.channelId !== channelId) continue;
      return { profile: detail.channelSpellProfile, sourceFeatureId: featureId };
    }
  }
  return undefined;
}

function isWeaponEquippedByActor(state: GameState, actorId: EntityId, weaponEntityId: EntityId): boolean {
  const equip = getComponent(state, actorId, ComponentType.Equipment) as EquipmentComponent | undefined;
  return equip?.slots.some((s) => s.equippedItem === weaponEntityId) ?? false;
}

/**
 * Channels a creature-targeting spell into an equipped melee weapon (`ItemComponent.itemOverlays`),
 * expending the actor's declared casting slot and action cost (`Move` for Ordained Champion).
 */
export function channelSpellIntoWeapon(
  state: GameState,
  actorId: EntityId,
  weaponEntityId: EntityId,
  classId: string,
  spellId: string,
  options?: {
    readonly channelId?: string | undefined;
    readonly slotId?: string | undefined;
    readonly spellLevel?: number | undefined;
  }
): { readonly state: GameState; readonly success: boolean; readonly reason?: string } {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const match = findActiveChannelSpellProfile(state, actorId, sysContent, options?.channelId);
  if (!match) {
    const msg = 'No active Channel Spell class ability found.';
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }
  const { profile } = match;

  if (!isWeaponEquippedByActor(state, actorId, weaponEntityId)) {
    const msg = `${profile.name}: Weapon must be equipped to channel a spell into it.`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'No Melee Weapon',
        logMessage: msg,
        dedupeKey: `${actorId}:channel_spell:no_weapon`
      }),
      success: false,
      reason: msg
    };
  }

  const itemComp = getComponent(state, weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
  const itemDef = itemComp ? getDnD35ItemDefinition(state.campaign, itemComp.itemId) : undefined;
  const isRangedWeapon =
    itemDef?.tags.includes('ranged') || itemDef?.tags.includes('bow') || itemDef?.tags.includes('crossbow');
  if (!itemComp || !itemDef || itemDef.category !== 'weapon' || isRangedWeapon) {
    const msg = `${profile.name}: Target item must be an equipped melee weapon.`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'No Melee Weapon',
        logMessage: msg,
        dedupeKey: `${actorId}:channel_spell:no_weapon`
      }),
      success: false,
      reason: msg
    };
  }

  const spell = sysContent?.spells?.[spellId];
  if (!spell) {
    const msg = `${profile.name}: Unknown spell "${spellId}".`;
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }

  if (!profile.allowedCastTimes.includes(spell.castingTime)) {
    const msg = `${profile.name}: Cannot channel ${spell.name} (casting time "${spell.castingTime}" disallowed).`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Invalid Spell',
        logMessage: msg,
        dedupeKey: `${actorId}:channel_spell:invalid:${spellId}`
      }),
      success: false,
      reason: msg
    };
  }

  if (profile.requiresCreatureTarget && spell.range === 'personal') {
    const msg = `${profile.name}: Only spells that target creatures (not personal range) can be channeled.`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'Invalid Spell',
        logMessage: msg,
        dedupeKey: `${actorId}:channel_spell:invalid:${spellId}`
      }),
      success: false,
      reason: msg
    };
  }

  const dndData = getDnD35EntityData(state, actorId);
  const book = (dndData.spellbooksByClass ?? {})[classId];
  if (!book) {
    const msg = `${profile.name}: Actor has no spellbook for class "${classId}".`;
    return { state: addMessage(state, msg, MessageLogCategory.System), success: false, reason: msg };
  }

  const activeBudget =
    dndData.actionBudget ??
    (state.engineMode === EngineMode.TurnBased || state.engineMode === EngineMode.RTwP
      ? hydrateEntityRoundActionBudget(state, actorId)
      : undefined);
  let nextBudget = activeBudget;
  if (activeBudget) {
    const actionRes = consumeActionCostFromBudget(activeBudget, profile.actionCost);
    if (!actionRes.allowed) {
      const msg = `${profile.name}: ${actionRes.reason ?? `No ${profile.actionCost} action remaining.`}`;
      return {
        state: reportActorActionBlocked(state, actorId, {
          headText: actionRes.shortLabel ?? 'No Action',
          logMessage: msg,
          dedupeKey: `${actorId}:channel_spell:action`
        }),
        success: false,
        reason: msg
      };
    }
    nextBudget = actionRes.budget;
  }

  const slotRes = expendCasterSpellSlot(
    book,
    spell,
    {
      classId,
      spellId,
      slotId: options?.slotId,
      spellLevel: options?.spellLevel
    },
    0,
    state,
    actorId,
    sysContent
  );
  if (!slotRes.ok) {
    const msg = slotRes.reason ?? `${profile.name}: No unexpended spell slot for ${spell.name}.`;
    return {
      state: reportActorActionBlocked(state, actorId, {
        headText: 'No Spell Slots',
        logMessage: msg,
        dedupeKey: `${actorId}:channel_spell:slots:${spellId}`
      }),
      success: false,
      reason: msg
    };
  }

  const casterDag = evaluateDnD35eEntityDAG(state, actorId);
  const govAbMod = casterDag?.dagResult.effectiveAbilityModifiers[book.saveDcAbility ?? book.governingAbility] ?? 0;
  const casterMods = casterDag?.statModifiers ?? dndData.statModifiers ?? [];
  const meta = summarizeMetamagic(undefined, sysContent);
  const chassis = aggregateProgressionChassis(dndData.tracks, 0);
  const effectiveCl = resolveSpellEffectiveCasterLevel(spell, book.effectiveCasterLevel, casterMods, {
    casterSelfTags: casterDag?.selfTags ?? [],
    metamagic: meta.flags,
    actorTotalHd: chassis.totalHD,
    castingClassId: book.classId
  });

  const existingOverlays = [...(itemComp.itemOverlays ?? [])];
  const storedIndices: number[] = [];
  existingOverlays.forEach((ov, idx) => {
    if (ov.storedSpellPayload !== undefined) storedIndices.push(idx);
  });
  let filteredOverlays = existingOverlays;
  if (storedIndices.length >= profile.maxStoredSpells) {
    const evictCount = storedIndices.length - profile.maxStoredSpells + 1;
    const evictSet = new Set(storedIndices.slice(0, evictCount));
    filteredOverlays = existingOverlays.filter((_, idx) => !evictSet.has(idx));
  }

  const dcMods = casterMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
  const dcBonus = resolveTypedModifiers(dcMods, {
    selfTags: casterDag?.selfTags,
    effectTags: projectSpellEffectTags(spell, meta.flags)
  });
  const baseSpellLevel = options?.spellLevel ?? spell.levelByClass[book.classId] ?? spell.level;
  const saveDc = 10 + baseSpellLevel + govAbMod + dcBonus;

  const overlay: ItemOverlayEntry = {
    overlayId: `${profile.channelId}_${spellId}_${state.globalTurn}`,
    sourceId: profile.channelId,
    sourcePath: `${CHANNEL_SPELL_SOURCE_PREFIX}/${profile.channelId}:${spellId}`,
    applierId: actorId,
    remainingTurns: profile.durationTurns,
    grantedTags: [DND35E_ABILITY_TAG.EffectChannelSpell],
    powerLevel: effectiveCl,
    storedSpellPayload: {
      spellId,
      casterLevel: effectiveCl,
      spellLevel: baseSpellLevel,
      classId,
      saveDc,
      singleTargetOverride: profile.singleTargetOverride,
      dischargeMode: profile.dischargeMode,
      maxCharges: 1,
      remainingCharges: 1
    }
  };

  let nextState = addComponent(state, weaponEntityId, {
    ...itemComp,
    itemOverlays: [...filteredOverlays, overlay]
  });
  const latestDnd = getDnD35EntityData(nextState, actorId);
  nextState = setDnD35EntityData(nextState, actorId, {
    ...latestDnd,
    spellbooksByClass: { ...(latestDnd.spellbooksByClass ?? {}), [classId]: slotRes.updatedBook },
    ...(nextBudget !== undefined ? { actionBudget: nextBudget } : {})
  });

  const actorName = resolveEntityDisplayName(nextState, actorId, 'Caster');
  const wpnName = itemDef.name;
  nextState = addMessage(
    nextState,
    `${actorName} channels ${spell.name} into ${wpnName} (${profile.durationTurns} turns remaining).`,
    MessageLogCategory.System
  );
  return { state: nextState, success: true };
}

/**
 * Checks whether an attacking weapon holds a stored `Channel Spell` payload and discharges
 * the stored spell single-target onto `defenderId` upon melee hit.
 */
export function dischargeChanneledSpellOnHit(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  weaponEntityId: EntityId,
  options?: {
    readonly forcedSaveRoll?: number | undefined;
    readonly forcedSrRoll?: number | undefined;
  }
): {
  readonly state: GameState;
  readonly discharged: boolean;
  readonly spellName?: string;
  readonly riderText: string;
} {
  const itemComp = getComponent(state, weaponEntityId, ComponentType.Item) as ItemComponent | undefined;
  const overlays = itemComp?.itemOverlays;
  if (!itemComp || !overlays || overlays.length === 0) {
    return { state, discharged: false, riderText: '' };
  }

  const ovIdx = overlays.findIndex(
    (ov) => ov.storedSpellPayload !== undefined && ov.storedSpellPayload.remainingCharges > 0
  );
  if (ovIdx === -1) {
    return { state, discharged: false, riderText: '' };
  }

  const targetOverlay = overlays[ovIdx]!;
  const payload = targetOverlay.storedSpellPayload!;
  const sysContent = getDnD35SystemContent(state.campaign);
  const spell = sysContent?.spells?.[payload.spellId];

  // Consume one charge (or keep active for remaining hits this round if `all_hits_this_round`).
  const isAllHitsMode = payload.dischargeMode === 'all_hits_this_round';
  const remainingCharges = isAllHitsMode ? payload.remainingCharges : payload.remainingCharges - 1;
  const nextOverlays = isAllHitsMode
    ? overlays.map((ov, i) => (i === ovIdx ? { ...ov, remainingTurns: Math.min(ov.remainingTurns, 1) } : ov))
    : remainingCharges > 0
      ? overlays.map((ov, i) => (i === ovIdx ? { ...ov, storedSpellPayload: { ...payload, remainingCharges } } : ov))
      : overlays.filter((_, i) => i !== ovIdx);

  let runningState: GameState;
  if (nextOverlays.length === 0) {
    const { itemOverlays: _omit, ...restItem } = itemComp;
    runningState = addComponent(state, weaponEntityId, restItem);
  } else {
    runningState = addComponent(state, weaponEntityId, { ...itemComp, itemOverlays: nextOverlays });
  }

  if (!spell) {
    return { state: runningState, discharged: true, riderText: '' };
  }

  const attackerDag = evaluateDnD35eEntityDAG(runningState, attackerId);
  const defenderDag = evaluateDnD35eEntityDAG(runningState, defenderId);
  const defenderPos = (getComponent(runningState, defenderId, ComponentType.Position) as
    PositionComponent | undefined) ?? { x: 0, y: 0 };
  const attackerDnd = attackerDag?.dndData ?? getDnD35EntityData(runningState, attackerId);
  const casterMods = attackerDag?.statModifiers ?? attackerDnd.statModifiers ?? [];
  const meta = summarizeMetamagic(undefined, sysContent ?? undefined);
  const spellEffectTags = projectSpellEffectTags(spell, meta.flags);
  const payloadBook = attackerDnd.spellbooksByClass?.[payload.classId];
  const govAbMod =
    attackerDag?.dagResult.effectiveAbilityModifiers[
      payloadBook?.saveDcAbility ?? payloadBook?.governingAbility ?? 'wis'
    ] ?? 0;

  // Check Spell Resistance (including conditional SR modifiers & PR <-> SR transparency)
  runningState = evaluateIncomingMagicOrPsionicReaction(runningState, defenderId, attackerId).state;
  const postReactionDefenderDag = evaluateDnD35eEntityDAG(runningState, defenderId) ?? defenderDag;
  const targetSr = resolveEffectiveResistanceAgainstEffect(runningState, defenderId, 'magic', {
    ...(postReactionDefenderDag
      ? {
          targetDndData: postReactionDefenderDag.dndData,
          targetModifiers: postReactionDefenderDag.statModifiers,
          targetSelfTags: postReactionDefenderDag.selfTags
        }
      : {}),
    casterSelfTags: attackerDag?.selfTags,
    effectTags: spellEffectTags
  }).effectiveResistance;
  if (spell.allowsSpellResistance && targetSr > 0 && defenderId !== attackerId) {
    const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');
    const srPenBonus = resolveTypedModifiers(srPenMods, {
      selfTags: attackerDag?.selfTags,
      targetTags: defenderDag?.selfTags,
      effectTags: spellEffectTags
    });
    if (options?.forcedSrRoll !== undefined) {
      if (options.forcedSrRoll + payload.casterLevel + srPenBonus < targetSr) {
        runningState = addMessage(
          runningState,
          `Target's Spell Resistance (${targetSr}) resists channeled ${spell.name}!`,
          MessageLogCategory.CombatMiss
        );
        return { state: runningState, discharged: true, spellName: spell.name, riderText: ` [${spell.name} Resisted]` };
      }
    } else {
      const srRes = resolveCastPipeline({
        classification: spell.classification,
        spellLevel: spell.level,
        casterLevel: payload.casterLevel,
        keyAbilityScore: 10 + govAbMod * 2,
        concentrationModifier: 0,
        targetSpellResistance: targetSr,
        spellPenetrationBonus: srPenBonus
      });
      if (!srRes.succeeded) {
        runningState = addMessage(
          runningState,
          `Target's Spell Resistance resists channeled ${spell.name}!`,
          MessageLogCategory.CombatMiss
        );
        return { state: runningState, discharged: true, spellName: spell.name, riderText: ` [${spell.name} Resisted]` };
      }
    }
  }

  const dcMods = casterMods.filter((m) => m.targetStat === 'spell_save_dc' || m.targetStat === 'spell_dc');
  const dcBonus = resolveTypedModifiers(dcMods, {
    selfTags: attackerDag?.selfTags,
    targetTags: defenderDag?.selfTags,
    effectTags: spellEffectTags
  });
  const saveDc = payload.saveDc + dcBonus;

  const targetFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
  const targetChassis = defenderDag ? aggregateProgressionChassis(defenderDag.dndData.tracks, 0) : undefined;
  const units = evaluateSpellEffectUnitsForTarget(spell, {
    casterSelfTags: attackerDag?.selfTags ?? [],
    targetTags: defenderDag?.selfTags ?? [],
    metamagic: meta.flags,
    casterLevel: payload.casterLevel,
    ...(targetFighter ? { targetCurrentHp: targetFighter.hp } : {}),
    ...(targetChassis ? { targetHitDice: targetChassis.totalHD } : {})
  }).filter(
    (u) =>
      u.type !== 'spatial_field' &&
      u.type !== 'summon' &&
      u.type !== 'terrain_sculpt' &&
      u.type !== 'fluid_spawn' &&
      u.targetRole !== 'caster'
  );

  const saveResultByUnitId: Record<string, boolean> = {};
  const contextualSaveDag =
    defenderDag && attackerDag
      ? (evaluateDnD35eEntityDAG(runningState, defenderId, {
          effectTags: spellEffectTags,
          targetTags: attackerDag.selfTags
        }) ?? defenderDag)
      : defenderDag;

  const topSave = spell.savingThrow;
  if (topSave && topSave.saveType !== 'none' && contextualSaveDag) {
    const bonus = contextualSaveDag.dagResult.saves[topSave.saveType] + (topSave.saveModifier ?? 0);
    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId: defenderId,
      saveType: topSave.saveType,
      saveModifier: bonus,
      dc: saveDc,
      saveEffect: topSave.effect === 'harmless' ? 'none' : topSave.effect,
      ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
    });
    runningState = saveRes.state;
    saveResultByUnitId['top_level'] = saveRes.success;
  }
  for (const u of units) {
    const uSave = u.savingThrow ?? topSave;
    if (uSave && uSave.saveType !== 'none' && contextualSaveDag) {
      const sharesTopSave =
        saveResultByUnitId['top_level'] !== undefined &&
        (u.savingThrow === undefined ||
          (topSave !== undefined &&
            u.savingThrow.saveType === topSave.saveType &&
            (u.savingThrow.saveModifier ?? 0) === (topSave.saveModifier ?? 0)));
      if (sharesTopSave) {
        saveResultByUnitId[u.unitId] = saveResultByUnitId['top_level']!;
      } else {
        const bonus = contextualSaveDag.dagResult.saves[uSave.saveType] + (uSave.saveModifier ?? 0);
        const uRes = resolveActorSavingThrow({
          state: runningState,
          entityId: defenderId,
          saveType: uSave.saveType,
          saveModifier: bonus,
          dc: saveDc,
          saveEffect: uSave.effect === 'harmless' ? 'none' : uSave.effect,
          ...(options?.forcedSaveRoll !== undefined ? { forcedNaturalRoll: options.forcedSaveRoll } : {})
        });
        runningState = uRes.state;
        saveResultByUnitId[u.unitId] = uRes.success;
      }
    }
  }

  const dmgBeforeComp = getComponent(runningState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const dmgBeforeCount = dmgBeforeComp?.instances.length ?? 0;

  const casterChassis = aggregateProgressionChassis(attackerDnd.tracks, 0);
  const effectiveBab = attackerDag?.dagResult.effectiveBab ?? casterChassis.totalBab;
  runningState = applyResolvedSpellEffectsToTarget({
    state: runningState,
    casterId: attackerId,
    targetId: defenderId,
    targetPos: { x: defenderPos.x, y: defenderPos.y },
    spell,
    units,
    casterLevel: payload.casterLevel,
    castId: `channel_${runningState.globalTurn}_${spell.id}`,
    metamagic: meta.flags,
    casterAbilityMod: govAbMod,
    totalBab: effectiveBab,
    saveResultByUnitId,
    sysContent
  });

  const dmgAfterComp = getComponent(runningState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const addedInstances = (dmgAfterComp?.instances ?? []).slice(dmgBeforeCount);
  const totalSpellDmg = addedInstances.reduce((sum, inst) => sum + inst.amount, 0);

  const riderText = totalSpellDmg > 0 ? ` + ${totalSpellDmg} (${spell.name})` : ` [${spell.name} discharged]`;
  runningState = addMessage(
    runningState,
    `Channeled ${spell.name} discharges onto target${totalSpellDmg > 0 ? ` for ${totalSpellDmg} damage` : ''}!`,
    MessageLogCategory.CombatHit
  );

  return {
    state: runningState,
    discharged: true,
    spellName: spell.name,
    riderText
  };
}

/**
 * Discharges a *Smiting Spell* (`imbuedTouchSpell`) stored via metamagic onto `defenderId`
 * on a melee weapon hit, consuming the imbued charge and applying SR, saving throw, and spell effects.
 */
export function dischargeImbuedTouchSpellOnHit(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  weaponEntityId: EntityId
): {
  readonly state: GameState;
  readonly discharged: boolean;
  readonly spellName?: string | undefined;
  readonly riderText: string;
} {
  const attackerDnd = getDnD35EntityData(state, attackerId);
  const imbued = attackerDnd.imbuedTouchSpell;
  if (!imbued) {
    return { state, discharged: false, riderText: '' };
  }
  if (imbued.itemEntityId !== undefined && imbued.itemEntityId !== weaponEntityId) {
    return { state, discharged: false, riderText: '' };
  }
  if ((state.globalTurn ?? 0) > imbued.expiresTurn) {
    const { imbuedTouchSpell: _expired, ...restDnd } = attackerDnd;
    return { state: setDnD35EntityData(state, attackerId, restDnd), discharged: false, riderText: '' };
  }

  const { imbuedTouchSpell: _consumed, ...restDnd } = attackerDnd;
  let runningState = setDnD35EntityData(state, attackerId, restDnd);

  const sysContent = getDnD35SystemContent(runningState.campaign) ?? undefined;
  const spell = sysContent?.spells?.[imbued.spellId];
  if (!spell) {
    return { state: runningState, discharged: true, riderText: '' };
  }

  const attackerDag = evaluateDnD35eEntityDAG(runningState, attackerId);
  const defenderDag = evaluateDnD35eEntityDAG(runningState, defenderId);
  const defenderPos = (getComponent(runningState, defenderId, ComponentType.Position) as
    PositionComponent | undefined) ?? { x: 0, y: 0 };
  const casterMods = attackerDag?.statModifiers ?? restDnd.statModifiers ?? [];
  const metaSummary = summarizeMetamagic(imbued.metamagicFeatIds, sysContent);
  const spellEffectTags = projectSpellEffectTags(spell, metaSummary.flags);
  const imbuedBook = restDnd.spellbooksByClass?.[imbued.classId];
  const govAbMod =
    attackerDag?.dagResult.effectiveAbilityModifiers[
      imbuedBook?.saveDcAbility ?? imbuedBook?.governingAbility ?? 'wis'
    ] ?? 0;

  runningState = evaluateIncomingMagicOrPsionicReaction(runningState, defenderId, attackerId).state;
  const postReactionDefenderDag = evaluateDnD35eEntityDAG(runningState, defenderId) ?? defenderDag;
  const targetSr = resolveEffectiveResistanceAgainstEffect(runningState, defenderId, 'magic', {
    ...(postReactionDefenderDag
      ? {
          targetDndData: postReactionDefenderDag.dndData,
          targetModifiers: postReactionDefenderDag.statModifiers,
          targetSelfTags: postReactionDefenderDag.selfTags
        }
      : {}),
    casterSelfTags: attackerDag?.selfTags,
    effectTags: spellEffectTags
  }).effectiveResistance;

  if (spell.allowsSpellResistance && targetSr > 0 && defenderId !== attackerId) {
    const srPenMods = casterMods.filter((m) => m.targetStat === 'caster_level_check_vs_sr');
    const srPenBonus = resolveTypedModifiers(srPenMods, {
      selfTags: attackerDag?.selfTags,
      targetTags: defenderDag?.selfTags,
      effectTags: spellEffectTags
    });
    const srRes = resolveCastPipeline({
      classification: spell.classification,
      spellLevel: spell.level,
      casterLevel: imbued.casterLevel,
      keyAbilityScore: 10 + govAbMod * 2,
      concentrationModifier: 0,
      targetSpellResistance: targetSr,
      spellPenetrationBonus: srPenBonus
    });
    if (!srRes.succeeded) {
      runningState = addMessage(
        runningState,
        `Target's Spell Resistance resists smited ${spell.name}!`,
        MessageLogCategory.CombatMiss
      );
      return { state: runningState, discharged: true, spellName: spell.name, riderText: ` [${spell.name} Resisted]` };
    }
  }

  const targetFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as FighterComponent | undefined;
  const targetChassis = defenderDag ? aggregateProgressionChassis(defenderDag.dndData.tracks, 0) : undefined;
  const units = evaluateSpellEffectUnitsForTarget(spell, {
    casterSelfTags: attackerDag?.selfTags ?? [],
    targetTags: defenderDag?.selfTags ?? [],
    metamagic: metaSummary.flags,
    casterLevel: imbued.casterLevel,
    ...(targetFighter ? { targetCurrentHp: targetFighter.hp } : {}),
    ...(targetChassis ? { targetHitDice: targetChassis.totalHD } : {})
  }).filter(
    (u) =>
      u.type !== 'spatial_field' &&
      u.type !== 'summon' &&
      u.type !== 'terrain_sculpt' &&
      u.type !== 'fluid_spawn' &&
      u.targetRole !== 'caster'
  );

  const saveResultByUnitId: Record<string, boolean> = {};
  const contextualSaveDag =
    defenderDag && attackerDag
      ? (evaluateDnD35eEntityDAG(runningState, defenderId, {
          effectTags: spellEffectTags,
          targetTags: attackerDag.selfTags
        }) ?? defenderDag)
      : defenderDag;
  const topSave = spell.savingThrow;
  if (topSave && topSave.saveType !== 'none' && contextualSaveDag) {
    const saveRes = resolveActorSavingThrow({
      state: runningState,
      entityId: defenderId,
      saveType: topSave.saveType,
      saveModifier: contextualSaveDag.dagResult.saves[topSave.saveType] + (topSave.saveModifier ?? 0),
      dc: imbued.saveDc,
      saveEffect: topSave.effect === 'harmless' ? 'none' : topSave.effect
    });
    runningState = saveRes.state;
    saveResultByUnitId['top_level'] = saveRes.success;
  }
  for (const u of units) {
    const uSave = u.savingThrow ?? topSave;
    if (uSave && uSave.saveType !== 'none' && contextualSaveDag) {
      const sharesTopSave =
        saveResultByUnitId['top_level'] !== undefined &&
        (u.savingThrow === undefined ||
          (topSave !== undefined &&
            u.savingThrow.saveType === topSave.saveType &&
            (u.savingThrow.saveModifier ?? 0) === (topSave.saveModifier ?? 0)));
      if (sharesTopSave) {
        saveResultByUnitId[u.unitId] = saveResultByUnitId['top_level']!;
      } else {
        const uRes = resolveActorSavingThrow({
          state: runningState,
          entityId: defenderId,
          saveType: uSave.saveType,
          saveModifier: contextualSaveDag.dagResult.saves[uSave.saveType] + (uSave.saveModifier ?? 0),
          dc: imbued.saveDc,
          saveEffect: uSave.effect === 'harmless' ? 'none' : uSave.effect
        });
        runningState = uRes.state;
        saveResultByUnitId[u.unitId] = uRes.success;
      }
    }
  }

  const dmgBeforeComp = getComponent(runningState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const dmgBeforeCount = dmgBeforeComp?.instances.length ?? 0;
  const casterChassis = aggregateProgressionChassis(restDnd.tracks, 0);
  const effectiveBab = attackerDag?.dagResult.effectiveBab ?? casterChassis.totalBab;
  runningState = applyResolvedSpellEffectsToTarget({
    state: runningState,
    casterId: attackerId,
    targetId: defenderId,
    targetPos: { x: defenderPos.x, y: defenderPos.y },
    spell,
    units,
    casterLevel: imbued.casterLevel,
    castId: `smiting_${runningState.globalTurn}_${spell.id}`,
    metamagic: metaSummary.flags,
    casterAbilityMod: govAbMod,
    totalBab: effectiveBab,
    saveResultByUnitId,
    sysContent,
    ...(metaSummary.damageConversion !== undefined ? { damageConversion: metaSummary.damageConversion } : {}),
    ...(metaSummary.alignmentDamageProfile !== undefined
      ? { alignmentDamageProfile: metaSummary.alignmentDamageProfile }
      : {})
  });

  const dmgAfterComp = getComponent(runningState, defenderId, ComponentType.Damage) as DamageComponent | undefined;
  const addedInstances = (dmgAfterComp?.instances ?? []).slice(dmgBeforeCount);
  const totalSpellDmg = addedInstances.reduce((sum, inst) => sum + inst.amount, 0);
  const riderText = totalSpellDmg > 0 ? ` + ${totalSpellDmg} (${spell.name})` : ` [${spell.name} smite discharged]`;
  runningState = addMessage(
    runningState,
    `Smited ${spell.name} discharges on weapon hit${totalSpellDmg > 0 ? ` for ${totalSpellDmg} damage` : ''}!`,
    MessageLogCategory.CombatHit
  );
  return { state: runningState, discharged: true, spellName: spell.name, riderText };
}
