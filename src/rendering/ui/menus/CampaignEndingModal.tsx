import type { JSX } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { setGameState } from '../../../core/game-loop.ts';
import { inputScopeManager } from '../../../core/input/input_scope_manager.ts';
import { PresentationDomain } from '../../../core/presentation_queue.ts';
import { deleteSave, hasSaveGame, saveGame } from '../../../core/save.ts';
import { returnToMainMenu } from '../../../core/session/session_dom.ts';
import { triggerReplayDownload } from '../../../core/session/session_settings.ts';
import { getDebugModeEnabled } from '../../../core/settings.ts';
import { formatCurrency, resolveCurrencyConfig } from '../../../systems/currency.system.ts';
import { buildLegacySummaryDTO, continueAfterCampaignEnding } from '../../../systems/ending/end_condition.system.ts';
import { succeedToHeir } from '../../../systems/ending/succession.system.ts';
import { type EntityId, type GameState, UIMode } from '../../../types/game-state.types.ts';
import {
  formatDiegeticDivineFavor,
  formatDiegeticFameTier,
  formatDiegeticInfamyTier,
  formatDiegeticWantedTier
} from '../../diegetic_descriptors.ts';
import { uiStore, useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { Badge } from '../primitives/DataDisplay.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';
import { Panel } from '../primitives/Panel.tsx';

function commitEndingState(nextState: GameState, persistSave: boolean): void {
  if (persistSave) {
    saveGame(nextState);
  }
  setGameState(nextState);
  uiStore.syncFromPresenter(
    nextState,
    hasSaveGame(),
    new Set([PresentationDomain.Modals, PresentationDomain.HUD, PresentationDomain.Entities, PresentationDomain.Log])
  );
}

/**
 * Tier 1 Console Campaign Ending, Epilogue Chronicle, Legacy Summary & Heir Succession Modal (`UIMode.CampaignEnding`).
 */
export function CampaignEndingModal(): JSX.Element | null {
  const gameState = useUiSelector((s) => s.gameState);
  const settingsVersion = useUiSelector((s) => s.settingsVersion);
  void settingsVersion;
  const [selectedHeirId, setSelectedHeirId] = useState<EntityId | null>(null);

  const isEndingOpen = Boolean(gameState && gameState.uiMode === UIMode.CampaignEnding);
  const summary = isEndingOpen && gameState ? buildLegacySummaryDTO(gameState) : null;

  useEffect(() => {
    if (!isEndingOpen || !gameState || !summary) return;
    const onEscape = (): void => {
      if (summary.canContinueCurrentCharacter) {
        const nextState = continueAfterCampaignEnding(gameState);
        commitEndingState(nextState, true);
      } else {
        if (summary.kind === 'defeat') {
          deleteSave(gameState.campaignId);
        }
        returnToMainMenu();
      }
    };
    inputScopeManager.setCampaignEndingHook({ onEscape });
    return (): void => {
      inputScopeManager.setCampaignEndingHook(null);
    };
  }, [isEndingOpen, gameState, summary?.canContinueCurrentCharacter, summary?.kind]);

  if (!isEndingOpen || !gameState || !summary) {
    return null;
  }

  const debugMode = getDebugModeEnabled();
  const currencyCfg = resolveCurrencyConfig(gameState);
  const firstCandidateId = summary.eligibleSuccessors[0]?.entityId ?? null;
  const activeHeirId =
    selectedHeirId !== null && summary.eligibleSuccessors.some((c) => c.entityId === selectedHeirId)
      ? selectedHeirId
      : firstCandidateId;
  const selectedHeir = summary.eligibleSuccessors.find((c) => c.entityId === activeHeirId);
  const lastMessages = gameState.messages.slice(-5);

  const handleReturnMainMenu = (): void => {
    if (summary.kind === 'defeat') {
      deleteSave(gameState.campaignId);
    }
    returnToMainMenu();
  };

  const handleContinueCurrentCharacter = (): void => {
    const nextState = continueAfterCampaignEnding(gameState);
    commitEndingState(nextState, true);
  };

  const handleSucceedToHeir = (): void => {
    if (activeHeirId === null) return;
    const reason = summary.kind === 'defeat' ? 'death' : 'retire';
    const result = succeedToHeir(gameState, summary.playerEntityId, activeHeirId, reason);
    if (result.succeeded) {
      commitEndingState(result.state, true);
    }
  };

  return (
    <ModalShell
      title={summary.title}
      subtitle={
        summary.subtitle ??
        `Generation #${summary.generationNumber} — ${summary.playerName} (Level ${summary.playerLevel})`
      }
      size="lg"
      onClose={summary.canContinueCurrentCharacter ? handleContinueCurrentCharacter : handleReturnMainMenu}
      footer={
        <>
          <Button variant="secondary" size="md" onClick={(): void => triggerReplayDownload()}>
            Download Run Replay
          </Button>
          {summary.canContinueCurrentCharacter ? (
            <Button variant="secondary" size="md" onClick={handleContinueCurrentCharacter}>
              Keep Playing Current Character
            </Button>
          ) : null}
          {summary.canSucceedToHeir && selectedHeir ? (
            <Button variant="primary" size="md" onClick={handleSucceedToHeir}>
              {`Continue Dynasty as ${selectedHeir.displayName}`}
            </Button>
          ) : null}
          <Button
            variant={!summary.canSucceedToHeir && !summary.canContinueCurrentCharacter ? 'primary' : 'secondary'}
            size="md"
            onClick={handleReturnMainMenu}
          >
            Return to Main Menu
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div className="ui-ledger-entry">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
            <strong>{`${summary.playerName} (Level ${summary.playerLevel})`}</strong>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              <Badge
                tone={summary.bannerTone === 'bad' ? 'danger' : summary.bannerTone === 'good' ? 'success' : 'info'}
              >
                {summary.kind.toUpperCase()}
              </Badge>
              <Badge tone="neutral">{`Generation #${summary.generationNumber}`}</Badge>
              <Badge tone="neutral">{`${summary.totalDaysElapsed} Days (${summary.totalYearsElapsed} yrs)`}</Badge>
            </div>
          </div>
          <p className="ui-selection-detail-desc" style={{ marginTop: '6px' }}>
            {summary.summaryText}
          </p>
        </div>

        <Panel title="Dynasty & Protagonist Summary">
          <div className="ui-card-stack">
            <div className="ui-dnd-card__sub">
              <strong>Reputation &amp; Standing:</strong>{' '}
              {`Renown: ${formatDiegeticFameTier(summary.fame, debugMode)} · Notoriety: ${formatDiegeticInfamyTier(summary.infamy, debugMode)} · Law: ${formatDiegeticWantedTier(summary.wanted, debugMode)}`}
              {summary.deityName
                ? ` · Faith: ${summary.deityName} (${formatDiegeticDivineFavor(summary.deityFavor ?? 0, debugMode)})`
                : ''}
            </div>
            {summary.homesteadName ? (
              <div className="ui-dnd-card__sub">
                <strong>Homestead Territory:</strong> {`${summary.homesteadName} (Rank ${summary.homesteadRank ?? 1})`}
              </div>
            ) : null}
            {summary.householdName ? (
              <div className="ui-dnd-card__sub">
                <strong>Dynasty Household:</strong>{' '}
                {`${summary.householdName} · Treasury ${formatCurrency(summary.householdTreasuryCopper ?? 0, currencyCfg)}`}
              </div>
            ) : null}
            {summary.rulesetSummaryLines.map((line) => (
              <div key={line} className="ui-dnd-card__sub">
                {line}
              </div>
            ))}
          </div>
        </Panel>

        {summary.epilogueFragments.length > 0 ? (
          <Panel title="Epilogue Chronicle">
            <div className="ui-card-stack">
              {summary.epilogueFragments.map((frag) => (
                <div key={frag.id} className="ui-ledger-entry">
                  <strong>{frag.heading}</strong>
                  <div className="ui-dnd-card__sub">{frag.body}</div>
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        {summary.completedAmbitions.length > 0 || summary.activeAmbitions.length > 0 ? (
          <Panel title="Personal Ambitions & Life Objectives">
            <div className="ui-card-stack">
              {summary.completedAmbitions.map((amb) => (
                <div key={`done_${amb.id}`} className="ui-ledger-entry">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{`✓ ${amb.name}`}</strong>
                    <Badge tone="success">{amb.category}</Badge>
                  </div>
                  {amb.epilogueText ? <div className="ui-dnd-card__sub">{amb.epilogueText}</div> : null}
                </div>
              ))}
              {summary.activeAmbitions.map((amb) => (
                <div key={`active_${amb.id}`} className="ui-ledger-entry">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong>{amb.name}</strong>
                    <Badge tone="neutral">{`${amb.category} (Unfinished)`}</Badge>
                  </div>
                  {amb.epilogueText ? <div className="ui-dnd-card__sub">{amb.epilogueText}</div> : null}
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        {summary.legacyItems.length > 0 ? (
          <Panel title="Storied Family Heirlooms & Items of Legacy">
            <div className="ui-card-stack">
              {summary.legacyItems.map((item) => (
                <div key={item.itemEntityId} className="ui-ledger-entry">
                  <div
                    style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}
                  >
                    <strong>{item.itemName}</strong>
                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                      <Badge tone="info">{`Gen ${item.generationCount}`}</Badge>
                      <Badge tone="neutral">{formatDiegeticFameTier(item.fameScore, debugMode)}</Badge>
                      <Badge tone="success">{item.activeTierLabel}</Badge>
                    </div>
                  </div>
                  <div className="ui-dnd-card__sub">
                    {`Founded by ${item.founderName}`}
                    {item.omenText ? ` • Omen: "${item.omenText}"` : ''}
                  </div>
                  {item.notableDeeds.length > 0 ? (
                    <div className="ui-dnd-card__sub">{`Chronicle Deeds: ${item.notableDeeds.join(' · ')}`}</div>
                  ) : null}
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        {summary.canSucceedToHeir ? (
          <Panel title="Dynasty Succession — Choose Your Heir">
            <div className="ui-card-stack">
              <div className="ui-dnd-card__sub">
                Select an eligible adult successor from your household or kin to inherit your dynasty, homestead,
                companions, and family heirlooms:
              </div>
              {summary.eligibleSuccessors.map((cand) => {
                const isSelected = cand.entityId === activeHeirId;
                return (
                  <div
                    key={cand.entityId}
                    className="ui-ledger-entry"
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      border: isSelected ? '1px solid var(--ui-accent-primary, #f1c40f)' : undefined
                    }}
                  >
                    <div>
                      <strong>{cand.displayName}</strong>
                      <div className="ui-dnd-card__sub">
                        {`${cand.relationshipLabel} • Stage: ${cand.stageId} (${cand.ageYears} yrs) • Area: ${cand.areaId}`}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={isSelected ? 'primary' : 'secondary'}
                      onClick={(): void => setSelectedHeirId(cand.entityId)}
                    >
                      {isSelected ? '★ Selected Heir' : 'Select Heir'}
                    </Button>
                  </div>
                );
              })}
            </div>
          </Panel>
        ) : null}

        {summary.lineageHistory.length > 0 ? (
          <Panel title="Dynasty Lineage Chronicle">
            <div className="ui-card-stack">
              {summary.lineageHistory.map((gen) => (
                <div key={`gen_${gen.generationIndex}_${gen.entityId}`} className="ui-dnd-card__sub">
                  <strong>{`Gen #${gen.generationIndex}: ${gen.displayName} (Lv ${gen.level})`}</strong>
                  {` — ${gen.fate === 'retired' ? 'Retired with Honor' : 'Fell in Adventure'}${gen.causeOfDeath ? ` (${gen.causeOfDeath})` : ''} on Turn ${gen.endTurn}`}
                </div>
              ))}
            </div>
          </Panel>
        ) : null}

        <Panel title="Final Chronicle Entries">
          <div className="ui-gameover-log" role="log" aria-label="Final chronicle messages">
            {lastMessages.length === 0 ? (
              <span>No final chronicle messages recorded.</span>
            ) : (
              lastMessages.map((msg, idx) => (
                <div key={`end_msg_${idx}`} className={msg.cssClass ? `log-entry ${msg.cssClass}` : 'log-entry'}>
                  {msg.text}
                </div>
              ))
            )}
          </div>
        </Panel>
      </div>
    </ModalShell>
  );
}
