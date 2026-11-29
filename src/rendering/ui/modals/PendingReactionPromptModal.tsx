/**
 * @file Generic Tier 1 Console Pending Reaction Prompt Modal.
 * Mounted inside `<AppUiRoot />` whenever `GameState.pendingReactionPrompt` is active,
 * allowing the player to choose an offered Immediate/Free reaction or decline via UI/hotkeys (`1`–`9` / `Esc`)
 * and delegating resolution cleanly to `RulesetContract.resolvePendingReactionPrompt`.
 */

import type { JSX } from 'preact';
import { useCallback, useEffect } from 'preact/hooks';
import { getGameState, setGameState } from '../../../core/game-loop.ts';
import { markAllDomainsDirty, PresentationDomain } from '../../../core/presentation_queue.ts';
import { getRuleset } from '../../../rulesets/registry.ts';
import { type PendingReactionOption, UIMode } from '../../../types/game-state.types.ts';
import { useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { Chip } from '../primitives/DataDisplay.tsx';
import { Keycap } from '../primitives/Keycap.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';

const DECLINE_OPTION_ID = 'decline';

/**
 * Ruleset-agnostic Tier 1 modal presenting an `auto_pause_prompt` immediate reaction opportunity.
 */
export function PendingReactionPromptModal(): JSX.Element | null {
  const gameState = useUiSelector((snap) => snap.gameState);
  const modalsVersion = useUiSelector((snap) => snap.domainVersions[PresentationDomain.Modals]);
  void modalsVersion;

  const pending = gameState?.pendingReactionPrompt;

  const resolveChoice = useCallback(
    (chosenOptionId: string): void => {
      const live = getGameState() ?? gameState;
      if (!live?.pendingReactionPrompt) return;
      const ruleset = getRuleset(live.campaign?.manifest?.rulesetId);
      const nextState = ruleset?.resolvePendingReactionPrompt
        ? ruleset.resolvePendingReactionPrompt(live, chosenOptionId)
        : (() => {
            const { pendingReactionPrompt: _cleared, ...rest } = live;
            return rest;
          })();
      setGameState(nextState);
      markAllDomainsDirty();
    },
    [gameState]
  );

  const handleDecline = useCallback((): void => {
    resolveChoice(DECLINE_OPTION_ID);
  }, [resolveChoice]);

  useEffect(() => {
    if (!pending || typeof window === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
      const live = getGameState() ?? gameState;
      if (!live || live.uiMode !== UIMode.Game || !live.pendingReactionPrompt) return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        handleDecline();
        return;
      }

      if (event.key >= '1' && event.key <= '9') {
        const idx = Number(event.key) - 1;
        const chosen = live.pendingReactionPrompt.options[idx];
        if (chosen) {
          event.preventDefault();
          event.stopPropagation();
          resolveChoice(chosen.optionId);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return (): void => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pending, gameState, handleDecline, resolveChoice]);

  if (!pending) return null;

  return (
    <ModalShell title={pending.title} subtitle={pending.summary} size="md" onClose={handleDecline}>
      <div className="ui-stack-sm">
        {pending.options.map((opt: PendingReactionOption, index: number) => (
          <Button key={opt.optionId} variant="primary" onClick={() => resolveChoice(opt.optionId)}>
            <Keycap fallbackLabel={String(index + 1)} />
            <span>{opt.label}</span>
            <Chip>{opt.actionCost === 'immediate' ? 'Immediate' : 'Free'}</Chip>
            <span className="ui-text-muted">{opt.detail}</span>
          </Button>
        ))}
        <Button variant="ghost" onClick={handleDecline}>
          <Keycap fallbackLabel="Esc" />
          <span>Decline Reaction &amp; Continue</span>
        </Button>
      </div>
    </ModalShell>
  );
}
