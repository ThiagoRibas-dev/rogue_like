/**
 * @file Generic Tier 1 Console Sub-Target Picker Modal.
 * Mounted inside `<AppUiRoot />` whenever `GameState.pendingSubTargetSelection` is active,
 * letting players pick a specific item (across any N hands/slots or backpack), natural weapon limb
 * (e.g. Bite, Claw #1, Claw #2, Wing, Tail), or class-wide bulk option (`all_matching`).
 */

import type { JSX } from 'preact';
import { useCallback, useEffect } from 'preact/hooks';
import { createFireAimedAction } from '../../../actions/targeting.actions.ts';
import { getGameState, queuePlayerIntent, setGameState } from '../../../core/game-loop.ts';
import { markAllDomainsDirty, PresentationDomain } from '../../../core/presentation_queue.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { type GameState, type SubTargetCandidateDTO, UIMode } from '../../../types/game-state.types.ts';
import { useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { Chip } from '../primitives/DataDisplay.tsx';
import { Keycap } from '../primitives/Keycap.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';

const ALPHABET_KEYS = 'abcdefghijklmnopqrstuvwxyz';

/** Cancels `pendingSubTargetSelection` cleanly without spending a turn or resource slot. */
export function cancelPendingSubTargetSelection(state: GameState): GameState {
  if (state.pendingSubTargetSelection === undefined) return state;
  const { pendingSubTargetSelection: _cleared, ...rest } = state;
  return addMessage(rest as GameState, 'Target selection cancelled.', MessageLogCategory.System);
}

/** Commits a chosen `SubTargetCandidateDTO` back into the unified `FireAimedIntent` pipeline. */
export function confirmPendingSubTargetSelection(state: GameState, candidate: SubTargetCandidateDTO): GameState {
  const pending = state.pendingSubTargetSelection;
  if (!pending) return state;
  const { pendingSubTargetSelection: _cleared, ...rest } = state;
  const nextContext = {
    ...pending.context,
    subTarget: candidate.ref,
    ...(candidate.ref.kind === 'item' ? { targetItemEntityId: candidate.ref.itemEntityId } : {})
  };
  return {
    ...(rest as GameState),
    targetingMode: {
      active: true,
      x: pending.targetPos.x,
      y: pending.targetPos.y,
      ...(pending.targetPos.z !== undefined && pending.targetPos.z !== 0 ? { z: pending.targetPos.z } : {}),
      context: nextContext
    }
  };
}

/**
 * Ruleset-agnostic Tier 1 picker modal for effects/abilities targeting a specific item,
 * anatomical limb, or class-wide sub-target on an entity.
 */
export function SubTargetPickerModal(): JSX.Element | null {
  const gameState = useUiSelector((snap) => snap.gameState);
  const modalsVersion = useUiSelector((snap) => snap.domainVersions[PresentationDomain.Modals]);
  void modalsVersion;

  const pending = gameState?.pendingSubTargetSelection;

  const handleCancel = useCallback((): void => {
    const live = getGameState() ?? gameState;
    if (!live) return;
    setGameState(cancelPendingSubTargetSelection(live));
    markAllDomainsDirty();
  }, [gameState]);

  const handleSelect = useCallback(
    (candidate: SubTargetCandidateDTO): void => {
      const live = getGameState() ?? gameState;
      if (!live?.pendingSubTargetSelection) return;
      const actorId = live.pendingSubTargetSelection.actorId;
      const armed = confirmPendingSubTargetSelection(live, candidate);
      setGameState(armed);
      queuePlayerIntent(createFireAimedAction(actorId));
      markAllDomainsDirty();
    },
    [gameState]
  );

  useEffect(() => {
    if (!pending || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const live = getGameState() ?? gameState;
      if (!live || live.uiMode !== UIMode.Game || !live.pendingSubTargetSelection) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        handleCancel();
        return;
      }
      const lower = event.key.toLowerCase();
      let idx = -1;
      if (lower >= '1' && lower <= '9') {
        idx = Number(lower) - 1;
      } else if (lower.length === 1 && ALPHABET_KEYS.includes(lower)) {
        idx = ALPHABET_KEYS.indexOf(lower);
      }
      const chosen = idx >= 0 ? pending.candidates[idx] : undefined;
      if (chosen) {
        event.preventDefault();
        event.stopPropagation();
        handleSelect(chosen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pending, handleCancel, handleSelect]);

  if (!pending) return null;

  return (
    <ModalShell
      title={pending.promptTitle}
      subtitle="Select a valid option (Esc to cancel — no action spent)"
      size="md"
      onClose={handleCancel}
    >
      <div className="ui-stack-sm">
        {pending.candidates.map((cand, index) => {
          const hotkey = index < ALPHABET_KEYS.length ? ALPHABET_KEYS[index]! : String(index + 1);
          const key =
            cand.ref.kind === 'entity'
              ? `entity:${cand.ref.entityId}`
              : cand.ref.kind === 'item'
                ? `item:${cand.ref.itemEntityId}`
                : cand.ref.kind === 'natural_limb'
                  ? `limb:${cand.ref.limbId}:${cand.ref.limbIndex ?? 0}`
                  : cand.ref.kind === 'all_matching'
                    ? `all:${cand.ref.filterKey}:${index}`
                    : cand.ref.kind === 'spell_choice'
                      ? `spell:${cand.ref.classId}:${cand.ref.spellId}:${cand.ref.slotId ?? index}`
                      : cand.ref.kind === 'energy_type'
                        ? `energy:${cand.ref.energyType}`
                        : cand.ref.kind === 'breath_mode'
                          ? `breath:${cand.ref.modeId}`
                          : `batch:${index}`;
          return (
            <Button key={key} variant="ghost" onClick={() => handleSelect(cand)}>
              <Keycap fallbackLabel={hotkey} />
              <span>{cand.label}</span>
              <Chip>{cand.categoryLabel}</Chip>
              {cand.detail && <span className="ui-text-muted">{cand.detail}</span>}
            </Button>
          );
        })}
      </div>
    </ModalShell>
  );
}
