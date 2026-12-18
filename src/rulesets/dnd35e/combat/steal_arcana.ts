/**
 * @file Spellthief & Psithief Steal Arcana on-hit execution (`steal_arcana.ts` — Gap 13).
 * Executes zero-remainder-dice Sneak Attack trade-offs to strip prepared/spontaneous spell slots,
 * psionic powers/PP, active spell effects, or energy resistances into a 1-hour `stolenArcana` ledger.
 */

import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { applyStatusEffect, removeStatusEffect } from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ResourcePoolComponent,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { DND35E_ENERGY_RESISTANCE_STAT_PREFIX, DND35E_PSIONICS_KEY } from '../constants/protocol_keys.constants.ts';
import type { DnD35ClassSpellbookState, DnD35StolenArcanaEntry } from '../types/dnd35e.types.ts';
import type { DnD35SneakAttackRider, DnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  appendStolenArcanaWithCap,
  readStealArcanaEntityData,
  resolveActorStealArcanaCapabilities,
  writeStealArcanaEntityData
} from './steal_arcana_state.ts';

/**
 * Strips one spell slot, psionic power + PP, spell status effect, or energy resistance on Sneak Attack hit.
 */
export function executeStealArcanaOnHit(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  rider: DnD35SneakAttackRider,
  sysContent: DnD35SystemContent | null
): { readonly state: GameState; readonly stolen: DnD35StolenArcanaEntry | undefined } {
  const kind = rider.stealArcanaKind;
  if (!kind || !sysContent) return { state, stolen: undefined };
  const attackerDnd = readStealArcanaEntityData(state, attackerId);
  const defenderDnd = readStealArcanaEntityData(state, defenderId);
  if (!attackerDnd || !defenderDnd) return { state, stolen: undefined };

  const caps = resolveActorStealArcanaCapabilities(attackerDnd, sysContent);
  if (!caps.domains.has(kind) || caps.maxStealableLevel <= 0) return { state, stolen: undefined };
  const expiresAtTurn = state.globalTurn + caps.storageDurationTurns;
  const entryId = `stolen_${kind}_${attackerId}_${state.globalTurn}_${(attackerDnd.stolenArcana ?? []).length}`;

  if (kind === 'spell') {
    const nextBooks: Record<string, DnD35ClassSpellbookState> = { ...(defenderDnd.spellbooksByClass ?? {}) };
    let entry: DnD35StolenArcanaEntry | undefined;
    for (const [cid, book] of Object.entries(nextBooks)) {
      if (book.castingMode === 'prepared' && book.preparedSlots && book.preparedSlots.length > 0) {
        const idx = book.preparedSlots.findIndex(
          (s) => !s.expended && s.preparedSpellId && s.spellLevel <= caps.maxStealableLevel
        );
        if (idx !== -1) {
          const slot = book.preparedSlots[idx]!;
          const updatedSlots = book.preparedSlots.map((s, i) => (i === idx ? { ...s, expended: true } : s));
          nextBooks[cid] = { ...book, preparedSlots: updatedSlots };
          entry = {
            id: entryId,
            kind: 'spell',
            spellOrPowerId: slot.preparedSpellId!,
            level: Math.max(0, slot.spellLevel),
            casterOrManifesterLevel: Math.max(1, book.effectiveCasterLevel),
            sourceEntityId: defenderId,
            expiresAtTurn
          };
          break;
        }
      } else if (book.castingMode === 'spontaneous') {
        const known = book.knownSpellIds.find((spId) => {
          const sp = sysContent.spells?.[spId];
          const lvl = sp?.levelByClass[cid] ?? sp?.level ?? 99;
          const avail = (book.spellsPerDay[String(lvl)] ?? 0) - (book.spontaneousSlotsUsedByLevel?.[String(lvl)] ?? 0);
          return sp !== undefined && lvl <= caps.maxStealableLevel && avail > 0;
        });
        if (known) {
          const sp = sysContent.spells[known]!;
          const lvl = sp.levelByClass[cid] ?? sp.level;
          const used = (book.spontaneousSlotsUsedByLevel?.[String(lvl)] ?? 0) + 1;
          nextBooks[cid] = {
            ...book,
            spontaneousSlotsUsedByLevel: { ...(book.spontaneousSlotsUsedByLevel ?? {}), [String(lvl)]: used }
          };
          entry = {
            id: entryId,
            kind: 'spell',
            spellOrPowerId: known,
            level: Math.max(0, lvl),
            casterOrManifesterLevel: Math.max(1, book.effectiveCasterLevel),
            sourceEntityId: defenderId,
            expiresAtTurn
          };
          break;
        }
      }
    }
    if (!entry) return { state, stolen: undefined };
    let nextState = writeStealArcanaEntityData(state, defenderId, { ...defenderDnd, spellbooksByClass: nextBooks });
    nextState = writeStealArcanaEntityData(nextState, attackerId, {
      ...attackerDnd,
      stolenArcana: appendStolenArcanaWithCap(
        attackerDnd.stolenArcana ?? [],
        entry,
        caps.storageCapacity,
        state.globalTurn
      )
    });
    return {
      state: addMessage(
        nextState,
        `Stole spell "${entry.spellOrPowerId}" (L${entry.level}).`,
        MessageLogCategory.System
      ),
      stolen: entry
    };
  }

  if (kind === 'power') {
    const defPools = getComponent(state, defenderId, ComponentType.ResourcePool) as ResourcePoolComponent | undefined;
    const defPp = defPools?.pools[DND35E_PSIONICS_KEY.PowerPointsPoolId];
    const knownDefPowers = Object.values(defenderDnd.knownPsionicPowersByClass ?? {}).flat();
    const powerId = knownDefPowers.find((pid) => {
      const pDef = sysContent.psionicPowers?.[pid];
      return pDef !== undefined && pDef.level <= caps.maxStealableLevel && (defPp?.current ?? 0) >= pDef.basePpCost;
    });
    const powerDef = powerId ? sysContent.psionicPowers?.[powerId] : undefined;
    if (!defPools || !defPp || !powerId || !powerDef) return { state, stolen: undefined };
    let nextState = addComponent(state, defenderId, {
      ...defPools,
      pools: {
        ...defPools.pools,
        [DND35E_PSIONICS_KEY.PowerPointsPoolId]: { ...defPp, current: Math.max(0, defPp.current - powerDef.basePpCost) }
      }
    });
    const entry: DnD35StolenArcanaEntry = {
      id: entryId,
      kind: 'power',
      spellOrPowerId: powerId,
      level: powerDef.level,
      casterOrManifesterLevel: Math.max(1, caps.classLevel),
      sourceEntityId: defenderId,
      expiresAtTurn,
      stolenPowerPoints: powerDef.basePpCost
    };
    nextState = writeStealArcanaEntityData(nextState, attackerId, {
      ...attackerDnd,
      stolenArcana: appendStolenArcanaWithCap(
        attackerDnd.stolenArcana ?? [],
        entry,
        caps.storageCapacity,
        state.globalTurn
      )
    });
    return {
      state: addMessage(
        nextState,
        `Stole psionic power "${powerDef.name}" (${powerDef.basePpCost} PP).`,
        MessageLogCategory.System
      ),
      stolen: entry
    };
  }

  if (kind === 'spell_effect') {
    const statusComp = getComponent(state, defenderId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    const targetEff = statusComp?.activeEffects.find((e) => e.polarity === 'buff' && e.duration > 0);
    if (!targetEff) return { state, stolen: undefined };
    const stolenRounds = Math.min(targetEff.duration, caps.stolenEffectMaxRounds);
    let nextState = removeStatusEffect(state, defenderId, targetEff.effectId);
    nextState = applyStatusEffect(nextState, attackerId, targetEff.effectId, stolenRounds, attackerId, undefined, {
      displayName: targetEff.displayName ?? targetEff.effectId,
      polarity: 'buff',
      replaceExisting: true
    });
    const entry: DnD35StolenArcanaEntry = {
      id: entryId,
      kind: 'spell_effect',
      level: 1,
      casterOrManifesterLevel: Math.max(1, caps.classLevel),
      sourceEntityId: defenderId,
      expiresAtTurn: state.globalTurn + stolenRounds,
      statusId: targetEff.effectId
    };
    return {
      state: addMessage(
        nextState,
        `Stole active spell effect "${targetEff.effectId}" (${stolenRounds} rd).`,
        MessageLogCategory.System
      ),
      stolen: entry
    };
  }

  const resEntries = Object.entries(defenderDnd.energyResistance ?? {}).filter(([, v]) => v > 0);
  if (resEntries.length === 0) return { state, stolen: undefined };
  const [elem, val] = resEntries[0]!;
  const amount = Math.min(val, caps.classLevel >= 18 ? 30 : caps.classLevel >= 9 ? 20 : 10);
  const stolenRounds = 10;
  const modPath = `stolen_resistance:${elem}`;
  let nextState = writeStealArcanaEntityData(state, attackerId, {
    ...attackerDnd,
    statModifiers: [
      ...(attackerDnd.statModifiers ?? []),
      {
        targetStat: `${DND35E_ENERGY_RESISTANCE_STAT_PREFIX}${elem}`,
        value: amount,
        bonusType: 'untyped',
        sourceId: modPath,
        sourcePath: modPath,
        origin: 'su'
      }
    ]
  });
  nextState = applyStatusEffect(nextState, attackerId, `stolen_res_${elem}`, stolenRounds, attackerId, undefined, {
    sourcePath: modPath,
    polarity: 'buff',
    replaceExisting: true
  });
  const entry: DnD35StolenArcanaEntry = {
    id: entryId,
    kind: 'energy_resistance',
    level: 1,
    casterOrManifesterLevel: Math.max(1, caps.classLevel),
    sourceEntityId: defenderId,
    expiresAtTurn: state.globalTurn + stolenRounds,
    energyElement: elem,
    energyResistanceValue: amount
  };
  return {
    state: addMessage(nextState, `Stole ${elem} resistance ${amount}.`, MessageLogCategory.System),
    stolen: entry
  };
}
