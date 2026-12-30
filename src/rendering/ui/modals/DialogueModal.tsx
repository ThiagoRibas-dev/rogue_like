import type { JSX, TargetedKeyboardEvent } from 'preact';
import { useRef } from 'preact/hooks';
import {
  DECEASED_SOUL_DIALOGUE_ID,
  PROCEDURAL_HUB_GIFT_NODE_ID,
  PROCEDURAL_HUB_ROOT_NODE_ID,
  PROCEDURAL_HUB_SOCIAL_NODE_ID
} from '../../../constants/social.constants.ts';
import { getComponent, getPlayerEntityId } from '../../../core/ecs/ecs_core.ts';
import { queuePlayerIntent } from '../../../core/game-loop.ts';
import { PresentationDomain } from '../../../core/presentation_queue.ts';
import { resolveDialogueTree } from '../../../systems/dialogue.system.ts';
import {
  evaluateActorDialogueComprehension,
  getLanguageDisplayName,
  obfuscateDialogueText,
  obfuscateQuotedSpeechOnly
} from '../../../systems/language.system.ts';
import { isBeastOrNonVerbalCreature } from '../../../systems/social/exclusivity.ts';
import { evaluateCondition } from '../../../systems/trigger.system.ts';
import { ComponentType, type MemoryComponent } from '../../../types/components.types.ts';
import { type DialogueSelectedEvent, GameEventType } from '../../../types/events.types.ts';
import { UIMode } from '../../../types/game-state.types.ts';
import { IntentType } from '../../../types/intents/intent.enum.ts';
import type {
  AskAboutIntent,
  CloseDialogueIntent,
  GossipIntent,
  SelectDialogueOptionIntent
} from '../../../types/intents/ui.intents.ts';
import { resolveEntityDisplayName } from '../../inspect_tooltip.ts';
import { useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';
import { WikiText } from './WikiText.tsx';

interface DialogueActionRow {
  readonly key: string;
  readonly text: string;
  readonly isWiki: boolean;
  readonly nonVerbal?: boolean | undefined;
  readonly onSelect: () => void;
}

const MAX_QUICK_PICK_DIGITS = 9;

/**
 * Interactive NPC Dialogue modal supporting inline `<WikiText />` tooltips, dynamic
 * Ask About / Gossip nodes, Arrow Up/Down roving focus, and `1–9` keyboard quick-pick.
 */
export function DialogueModal(): JSX.Element | null {
  const state = useUiSelector((s) => s.gameState);
  const modalsVer = useUiSelector((s) => s.domainVersions[PresentationDomain.Modals]);
  const listRef = useRef<HTMLDivElement | null>(null);
  void modalsVer;

  if (!state || state.uiMode !== UIMode.Dialogue || !state.activeDialogue) {
    return null;
  }

  const { treeId, currentNodeId, npcEntityId } = state.activeDialogue;
  const tree = resolveDialogueTree(state, treeId, npcEntityId);
  if (!tree) return null;

  const node = tree.nodes[currentNodeId];
  if (!node) return null;

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return null;

  const npcName = resolveEntityDisplayName(state, npcEntityId);
  const npcMemory = getComponent(state, npcEntityId, ComponentType.Memory) as MemoryComponent | undefined;

  const comprehension = evaluateActorDialogueComprehension(
    state,
    playerId,
    npcEntityId,
    node.languageId,
    tree.languageId,
    treeId
  );

  const activeLanguageId = comprehension.activeLanguageId || 'common';
  const isBeastNonVerbal = isBeastOrNonVerbalCreature(state, npcEntityId) && !comprehension.understood;
  const isProceduralPreCiphered =
    node.id === PROCEDURAL_HUB_ROOT_NODE_ID ||
    node.id === PROCEDURAL_HUB_SOCIAL_NODE_ID ||
    node.id === PROCEDURAL_HUB_GIFT_NODE_ID ||
    node.id.startsWith(`${PROCEDURAL_HUB_GIFT_NODE_ID}_`);

  const rawBaseText = state.activeDialogue.textOverride ?? node.text;
  let renderedSpeech =
    comprehension.understood || isBeastNonVerbal || isProceduralPreCiphered
      ? rawBaseText
      : obfuscateQuotedSpeechOnly(rawBaseText, activeLanguageId);

  if (
    treeId !== DECEASED_SOUL_DIALOGUE_ID &&
    !state.activeDialogue.textOverride &&
    npcMemory?.rumorPool &&
    npcMemory.rumorPool.length > 0
  ) {
    const rumor = npcMemory.rumorPool[0];
    if (rumor) {
      const rumorLine =
        comprehension.understood || isBeastNonVerbal
          ? `"${rumor.text}"`
          : obfuscateQuotedSpeechOnly(`"${rumor.text}"`, activeLanguageId);
      renderedSpeech = `${rumorLine}\n\n${renderedSpeech}`;
    }
  }

  const rows: DialogueActionRow[] = [];

  if (node.dynamicType === 'ask_about') {
    const playerMemory = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
    for (const [topicId, item] of Object.entries(playerMemory?.knowledge ?? {})) {
      rows.push({
        key: `ask_${topicId}`,
        text: `Ask about: ${item.description}`,
        isWiki: false,
        onSelect: (): void => {
          const intent: AskAboutIntent = {
            type: IntentType.AskAbout,
            entityId: playerId,
            topicId,
            isImmediate: true
          };
          queuePlayerIntent(intent);
        }
      });
    }
  } else if (node.dynamicType === 'gossip') {
    if (npcMemory?.rumorPool && npcMemory.rumorPool.length > 0) {
      rows.push({
        key: 'gossip_rumor',
        text: 'Gossip',
        isWiki: false,
        onSelect: (): void => {
          const intent: GossipIntent = {
            type: IntentType.Gossip,
            entityId: playerId,
            isImmediate: true
          };
          queuePlayerIntent(intent);
        }
      });
    }
  }

  for (const option of node.options) {
    let valid = true;
    if (option.conditions) {
      const dummyEvent: DialogueSelectedEvent = {
        type: GameEventType.DialogueSelected,
        dialogueId: treeId,
        optionId: option.id
      };
      for (const cond of option.conditions) {
        const evalCond = { ...cond, _npcEntityId: npcEntityId, _playerEntityId: playerId };
        if (!evaluateCondition(state, dummyEvent, evalCond)) {
          valid = false;
          break;
        }
      }
    }
    if (!valid) continue;

    rows.push({
      key: option.id,
      text: option.text,
      isWiki: true,
      ...(option.nonVerbal !== undefined ? { nonVerbal: option.nonVerbal } : {}),
      onSelect: (): void => {
        const intent: SelectDialogueOptionIntent = {
          type: IntentType.SelectDialogueOption,
          entityId: playerId,
          optionId: option.id,
          isImmediate: true
        };
        queuePlayerIntent(intent);
      }
    });
  }

  const displayedRows: ReadonlyArray<DialogueActionRow> = rows.map((row, idx) =>
    comprehension.understood || row.nonVerbal === true
      ? row
      : {
          ...row,
          text: obfuscateDialogueText(row.text, activeLanguageId, idx + 1),
          isWiki: false
        }
  );

  const canRespond = comprehension.understood && comprehension.canSpeakBack;

  const handleClose = (): void => {
    const intent: CloseDialogueIntent = {
      type: IntentType.CloseDialogue,
      entityId: playerId,
      isImmediate: true
    };
    queuePlayerIntent(intent);
  };

  const handleOptionsKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-dialogue-option="true"]');
    if (!buttons || buttons.length === 0) return;

    if (event.key >= '1' && event.key <= String(MAX_QUICK_PICK_DIGITS)) {
      const idx = Number(event.key) - 1;
      const target = displayedRows[idx];
      if (!target || (!canRespond && target.nonVerbal !== true)) return;
      event.preventDefault();
      target.onSelect();
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const arr = Array.from(buttons);
      const curIdx = arr.findIndex((b) => b === document.activeElement);
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      const nextIdx = curIdx < 0 ? 0 : (curIdx + delta + arr.length) % arr.length;
      arr[nextIdx]?.focus();
    }
  };

  const languageLabel = comprehension.activeLanguageId
    ? getLanguageDisplayName(comprehension.activeLanguageId)
    : undefined;
  const languageSubtitle = !comprehension.understood
    ? `Unintelligible (${languageLabel ?? 'Unknown Tongue'}) — ${comprehension.comprehensionReason ?? 'Use Comprehend Languages, Tongues, or Walk Away'}`
    : comprehension.comprehendedViaMagic
      ? `Language: ${languageLabel ?? 'Translated'} [${comprehension.comprehensionReason ?? 'Magic'}${!comprehension.canSpeakBack ? ' — Listen Only' : ''}]`
      : 'Use Arrow keys + Enter or keys 1–9 to respond';

  return (
    <ModalShell
      title={npcName}
      subtitle={languageSubtitle}
      size="md"
      onClose={handleClose}
      footer={
        <Button variant="ghost" size="sm" onClick={handleClose}>
          {comprehension.understood ? 'Leave Conversation' : 'Walk Away'}
        </Button>
      }
    >
      <div onKeyDown={handleOptionsKeyDown}>
        {(!comprehension.understood || comprehension.comprehendedViaMagic) && (
          <div className="ui-dialogue-lang-notice" role="status">
            {!comprehension.understood ? (
              <span>
                <strong>Unknown Tongue ({languageLabel ?? 'Unfamiliar'}):</strong>{' '}
                {comprehension.comprehensionReason ?? 'You cannot make out what they are saying.'}
              </span>
            ) : (
              <span>
                <strong>Comprehended via {comprehension.comprehensionReason ?? 'Magic'}</strong>
                {languageLabel ? ` (${languageLabel})` : ''}
                {!comprehension.canSpeakBack ? ' — you understand their words, though you cannot speak back.' : '.'}
              </span>
            )}
          </div>
        )}

        <p className="ui-dialogue-speech">
          {comprehension.understood ? <WikiText text={renderedSpeech} /> : renderedSpeech}
        </p>

        <div ref={listRef} className="ui-dialogue-options" role="group" aria-label="Dialogue responses">
          {displayedRows.map((row, idx) => {
            const rowAllowed = canRespond || row.nonVerbal === true;
            return (
              <button
                key={row.key}
                type="button"
                className="ui-dialogue-option"
                data-dialogue-option="true"
                disabled={!rowAllowed}
                aria-disabled={!rowAllowed}
                onClick={(): void => {
                  if (!rowAllowed) return;
                  row.onSelect();
                }}
              >
                <span className="ui-dialogue-option__index">{idx < MAX_QUICK_PICK_DIGITS ? `[${idx + 1}]` : '›'}</span>
                <span>{row.isWiki ? <WikiText text={row.text} /> : row.text}</span>
              </button>
            );
          })}
        </div>
      </div>
    </ModalShell>
  );
}
