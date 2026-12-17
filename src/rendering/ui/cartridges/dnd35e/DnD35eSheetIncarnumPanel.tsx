/**
 * @file D&D 3.5e Character Sheet Incarnum & Meldshaping Panel (Milestone 197.2).
 * Renders live Essentia capacity/pool readout, interactive soulmeld shaping/unshaping,
 * Chakra Bind controls (distinguishing virtual non-locking Totem bind vs physical slot-locking chakras),
 * and Swift-action Essentia reinvestment controls.
 */

import type { JSX } from 'preact';
import { CONSOLE_EFFECT_ID_PREFIX } from '../../../../constants/protocol_keys.constants.ts';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../../../../core/game-loop.ts';
import { markAllDomainsDirty } from '../../../../core/presentation_queue.ts';
import { canAffordActionCost } from '../../../../rulesets/dnd35e/action_economy.ts';
import { DND35E_INCARNUM_KEY } from '../../../../rulesets/dnd35e/constants/protocol_keys.constants.ts';
import {
  bindActorSoulmeldToChakra,
  CHAKRA_SLOT_DEFINITIONS,
  computeActorMeldshapingSummary,
  resolveSoulmeldEssentiaCapacity,
  shapeActorSoulmeld,
  unbindActorChakra,
  unshapeActorSoulmeld
} from '../../../../rulesets/dnd35e/magic/incarnum.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { type DnD35ChakraId, getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { getUnallocatedPoints } from '../../../../systems/point_allocation.system.ts';
import { ComponentType, type PointAllocationComponent } from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { IntentType } from '../../../../types/intents/intent.enum.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge, Chip } from '../../primitives/DataDisplay.tsx';

/** Props for `<DnD35eSheetIncarnumPanel />`. */
export interface DnD35eSheetIncarnumPanelProps {
  readonly state: GameState;
  readonly playerId: EntityId;
}

/**
 * Interactive Character Sheet panel for Magic of Incarnum meldshaping, Chakra Binds, and Essentia allocation.
 */
export function DnD35eSheetIncarnumPanel({ state, playerId }: DnD35eSheetIncarnumPanelProps): JSX.Element | null {
  const sys = getDnD35SystemContent(state.campaign);
  if (!sys?.soulmelds) return null;

  const dndData = getDnD35EntityData(state, playerId);
  const summary = computeActorMeldshapingSummary(dndData, sys);
  const shapedIds = dndData.shapedSoulmelds ?? [];
  if (summary.maxShapedSoulmelds === 0 && summary.totalEssentia === 0 && shapedIds.length === 0) {
    return null;
  }

  const pointComp = getComponent(state, playerId, ComponentType.PointAllocation) as
    PointAllocationComponent | undefined;
  const pool = pointComp?.pools[DND35E_INCARNUM_KEY.EssentiaPoolId];
  const totalEssentia = pool?.totalPoints ?? summary.totalEssentia;
  const freeEssentia = pool ? getUnallocatedPoints(pool) : totalEssentia;
  const canReallocate = pool?.reallocatedThisRound !== true && canAffordActionCost(dndData.actionBudget, 'swift');

  const boundByMeld = new Map<string, DnD35ChakraId>();
  for (const [ch, mId] of Object.entries(dndData.boundSoulmelds ?? {})) {
    boundByMeld.set(mId, ch as DnD35ChakraId);
  }
  const activeBindCount = Object.keys(dndData.boundSoulmelds ?? {}).length;

  const eligibleUnshaped = Object.values(sys.soulmelds)
    .filter(
      (m) =>
        !shapedIds.includes(m.id) &&
        (summary.featGrantedSoulmelds.includes(m.id) ||
          m.classLists.some((c) => summary.eligibleClassLists.includes(c)))
    )
    .sort((a, b) => a.name.localeCompare(b.name));

  const handleShape = (meldId: string): void => {
    const live = getGameState() ?? state;
    const res = shapeActorSoulmeld(live, playerId, meldId);
    if (res.success) {
      setGameState(res.state);
      markAllDomainsDirty();
    }
  };

  const handleUnshape = (meldId: string): void => {
    const live = getGameState() ?? state;
    const res = unshapeActorSoulmeld(live, playerId, meldId);
    if (res.success) {
      setGameState(res.state);
      markAllDomainsDirty();
    }
  };

  const handleToggleBind = (meldId: string, chakraId: DnD35ChakraId, currentlyBoundHere: boolean): void => {
    const live = getGameState() ?? state;
    const res = currentlyBoundHere
      ? unbindActorChakra(live, playerId, chakraId)
      : bindActorSoulmeldToChakra(live, playerId, meldId, chakraId);
    if (res.success) {
      setGameState(res.state);
      markAllDomainsDirty();
    }
  };

  const handleStepEssentia = (meldId: string, delta: number, cap: number): void => {
    const curAllocs: Record<string, number> = { ...(pool?.allocations ?? {}) };
    const curVal = curAllocs[meldId] ?? 0;
    const nextVal = Math.max(0, Math.min(cap, curVal + delta));
    if (nextVal === curVal) return;
    curAllocs[meldId] = nextVal;
    const effectId = `${CONSOLE_EFFECT_ID_PREFIX.ReallocatePoints}${DND35E_INCARNUM_KEY.EssentiaPoolId}=${JSON.stringify(curAllocs)}`;
    queuePlayerIntent({
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId,
      abilityName: 'Reinvest Essentia'
    });
    markAllDomainsDirty();
  };

  return (
    <>
      <div className="ui-dnd-subbanner">Incarnum &amp; Meldshaping</div>
      <div className="ui-dnd-card-list">
        <div className="ui-dnd-card">
          <div className="ui-dnd-card__row">
            <span className="ui-dnd-card__title">{`Essentia ${freeEssentia}/${totalEssentia} Free`}</span>
            <Badge tone="info">{`Cap ${summary.baseEssentiaCapacity} • Shaped ${shapedIds.length}/${summary.maxShapedSoulmelds} • Binds ${activeBindCount}/${summary.maxChakraBinds}`}</Badge>
          </div>
          {summary.unlockedChakras.length > 0 ? (
            <div className="ui-dnd-card__sub">
              {`Unlocked Chakras: ${summary.unlockedChakras
                .map((c) => {
                  const d = CHAKRA_SLOT_DEFINITIONS[c];
                  return d.locksEquipmentSlot ? d.label : `${d.label} (Virtual)`;
                })
                .join(', ')}`}
            </div>
          ) : null}
        </div>

        {shapedIds.map((meldId) => {
          const meld = sys.soulmelds?.[meldId];
          if (!meld) return null;
          const boundChakra = boundByMeld.get(meldId);
          const allocated = pool?.allocations[meldId] ?? 0;
          const cap = resolveSoulmeldEssentiaCapacity(meldId, summary, dndData.boundSoulmelds);
          const isFeatGranted = summary.featGrantedSoulmelds.includes(meldId);
          const eligibleChakras = meld.chakras.filter((c) => summary.unlockedChakras.includes(c));

          return (
            <div key={meldId} className="ui-dnd-card">
              <div className="ui-dnd-card__row">
                <span className="ui-dnd-card__title">
                  {meld.name}
                  {isFeatGranted ? ' (Feat)' : ''}
                </span>
                <div className="ui-dnd-list-row__actions">
                  {totalEssentia > 0 ? (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canReallocate || allocated <= 0}
                        onClick={() => handleStepEssentia(meldId, -1, cap)}
                      >
                        −
                      </Button>
                      <Badge tone="neutral">{`${allocated}/${cap}`}</Badge>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canReallocate || allocated >= cap || freeEssentia <= 0}
                        onClick={() => handleStepEssentia(meldId, 1, cap)}
                      >
                        +
                      </Button>
                    </>
                  ) : null}
                  {!isFeatGranted ? (
                    <Button variant="secondary" size="sm" onClick={() => handleUnshape(meldId)}>
                      Unshape
                    </Button>
                  ) : null}
                </div>
              </div>
              <div className="ui-dnd-card__sub">{meld.description}</div>
              {eligibleChakras.length > 0 ? (
                <div className="ui-dnd-chip-row">
                  {eligibleChakras.map((chId) => {
                    const chDef = CHAKRA_SLOT_DEFINITIONS[chId];
                    const isBoundHere = boundChakra === chId;
                    const isRapidShaped = (dndData.rapidShapedSoulmeldIds ?? []).includes(meldId);
                    const bindDisabled =
                      isRapidShaped ||
                      (!isBoundHere && boundChakra === undefined && activeBindCount >= summary.maxChakraBinds);
                    const lockHint = isRapidShaped
                      ? 'Reshaped mid-day (cannot bind until 8h rest)'
                      : chDef.locksEquipmentSlot
                        ? `Locks ${chDef.equipmentSlotType} slot`
                        : 'Virtual (no gear lock)';
                    return (
                      <Chip
                        key={chId}
                        active={isBoundHere}
                        disabled={bindDisabled}
                        title={`${isBoundHere ? 'Unbind' : 'Bind'} ${meld.name} to ${chDef.label} Chakra (${lockHint})`}
                        onClick={() => handleToggleBind(meldId, chId, isBoundHere)}
                      >
                        {`${isBoundHere ? '✓ ' : ''}${chDef.label}${chDef.locksEquipmentSlot ? ' 🔒' : ' ✦'}`}
                      </Chip>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}

        {summary.extraReceptacles.map((rec) => {
          const allocated = pool?.allocations[rec.receptacleId] ?? 0;
          const cap = pool?.capacityByReceptacle[rec.receptacleId] ?? summary.baseEssentiaCapacity + rec.capacityBonus;
          const isLocked = (pool?.lockedReceptacleIds ?? []).includes(rec.receptacleId);
          return (
            <div key={rec.receptacleId} className="ui-dnd-card">
              <div className="ui-dnd-card__row">
                <span className="ui-dnd-card__title">
                  {rec.label}
                  {isLocked ? ' 🔒 (Locked until rest)' : ''}
                </span>
                <div className="ui-dnd-list-row__actions">
                  {totalEssentia > 0 ? (
                    <>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canReallocate || isLocked || allocated <= 0}
                        onClick={() => handleStepEssentia(rec.receptacleId, -1, cap)}
                      >
                        −
                      </Button>
                      <Badge tone="neutral">{`${allocated}/${cap}`}</Badge>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={!canReallocate || allocated >= cap || freeEssentia <= 0}
                        onClick={() => handleStepEssentia(rec.receptacleId, 1, cap)}
                      >
                        +
                      </Button>
                    </>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}

        {shapedIds.length < summary.maxShapedSoulmelds && eligibleUnshaped.length > 0 ? (
          <div className="ui-dnd-card">
            <div className="ui-dnd-card__title">Shape Soulmeld</div>
            <div className="ui-dnd-chip-row">
              {eligibleUnshaped.map((meld) => (
                <Button key={meld.id} variant="secondary" size="sm" onClick={() => handleShape(meld.id)}>
                  {`+ ${meld.name}`}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
