import type { JSX } from 'preact';
import { createToggleDebugAction } from '../../../actions/core.actions.ts';
import { getComponent, getPlayerEntityId } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { queuePlayerIntent } from '../../../core/game-loop.ts';
import { computeRenderRollingStats, computeTurnRollingStats, perfTracker } from '../../../core/performance.ts';
import { PresentationDomain } from '../../../core/presentation_queue.ts';
import { BOND_ROLE_TAG_SECRET, SOCIAL_AXIS_EPSILON } from '../../../constants/social.constants.ts';
import { classifyActorWantedTier } from '../../../systems/crime.system.ts';
import { getActorInvariantTracks } from '../../../systems/invariant_track.system.ts';
import { classifyDeityFavorTier } from '../../../systems/religion.system.ts';
import { classifyFameTier, classifyInfamyTier } from '../../../systems/reputation.system.ts';
import { resolveEffectiveActorAttitude } from '../../../systems/social/opinion_calculator.ts';
import { isHookUsable } from '../../../systems/social/secrets_hooks.system.ts';
import { evaluateOpinionModifierValue } from '../../../systems/social/social_graph.system.ts';
import { getTurnsPerDay } from '../../../systems/world_clock.system.ts';
import {
  type AIComponent,
  ComponentType,
  type FieldComponent,
  type InvariantTrackEntry,
  type MemoryComponent,
  type ReligionComponent,
  type ScheduleComponent,
  type SocialGraphComponent
} from '../../../types/components.types.ts';
import {
  type DebugTriggerTraceEvent,
  type DeedWitnessedEvent,
  type GameEvent,
  GameEventType,
  type HookAcquiredEvent,
  type ReactionResolvedEvent,
  type SecretExposedEvent
} from '../../../types/events.types.ts';
import { type EntityId, UIMode } from '../../../types/game-state.types.ts';
import { useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';

const MAX_DEBUG_EVENTS = 100;
const MAX_DEBUG_DECEASED_ARCHIVE_ROWS = 12;
const MAX_DEBUG_SECRETS_ROWS = 20;
const MAX_DEBUG_HOOKS_ROWS = 20;
const MAX_DEBUG_BOUNTY_ROWS = 20;

function formatStandardEvent(event: GameEvent): string {
  switch (event.type) {
    case GameEventType.EntityMoved:
      return `[${event.type}] Entity ${event.entityId} to ${event.x},${event.y}`;
    case GameEventType.EntityDamaged:
      return `[${event.type}] Entity ${event.entityId} took ${event.amount} dmg`;
    case GameEventType.EntityDied:
      return `[${event.type}] Entity ${event.victimId} died`;
    case GameEventType.EntityHealed:
      return `[${event.type}] Entity ${event.entityId} healed ${event.amount} hp`;
    case GameEventType.ItemPickedUp:
      return `[${event.type}] Entity ${event.entityId} picked up ${event.itemId}`;
    case GameEventType.ItemDropped:
      return `[${event.type}] Entity ${event.entityId} dropped ${event.itemId}`;
    case GameEventType.TrapTriggered:
      return `[${event.type}] Entity ${event.entityId} triggered ${event.triggerId}`;
    case GameEventType.TileEntered:
      return `[${event.type}] Entity ${event.entityId} entered tile ${event.tileTag} at ${event.x},${event.y}`;
    case GameEventType.DeedWitnessed: {
      const deed = event as DeedWitnessedEvent;
      return `[${event.type}] Actor #${deed.actorId} (${deed.polarity}, sev=${deed.severity}) tags=[${deed.deedTags.join(',')}] witnesses=[${deed.witnessIds.join(',')}]${deed.secretId ? ` secret=${deed.secretId}` : ''}`;
    }
    case GameEventType.SecretExposed: {
      const exposed = event as SecretExposedEvent;
      return `[${event.type}] Secret ${exposed.secretId} on #${exposed.subjectEntityId} exposed by #${exposed.exposerEntityId}`;
    }
    case GameEventType.HookAcquired: {
      const hook = event as HookAcquiredEvent;
      return `[${event.type}] #${hook.holderEntityId} gained ${hook.strength} (${hook.origin}) hook ${hook.hookId} on #${hook.targetEntityId}`;
    }
    default: {
      const { type, ...rest } = event as unknown as Record<string, unknown>;
      return `[${String(type)}] ${JSON.stringify(rest)}`;
    }
  }
}

/**
 * Developer Debug Overlay modal presenting rolling performance telemetry,
 * trigger/reaction event trace ledger, and spatial field metrics under the cursor.
 */
export function DebugOverlay(): JSX.Element | null {
  const state = useUiSelector((s) => s.gameState);
  const debugVer = useUiSelector((s) => s.domainVersions[PresentationDomain.Debug]);
  void debugVer;

  if (!state || state.uiMode !== UIMode.Debug) {
    return null;
  }

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return null;

  const activeFields = state.entities.filter((id) => {
    const comp = state.components.get(id);
    return comp?.[ComponentType.Field] !== undefined;
  }).length;

  const turnStats = computeTurnRollingStats();
  const renderStats = computeRenderRollingStats();
  const tb = perfTracker.lastTurnBreakdown;
  const rb = perfTracker.lastRenderBreakdown;
  const recentEvents = state.events.slice(-MAX_DEBUG_EVENTS);

  const cursorX = state.inspectMode?.active
    ? state.inspectMode.x
    : state.targetingMode?.active
      ? state.targetingMode.x
      : undefined;
  const cursorY = state.inspectMode?.active
    ? state.inspectMode.y
    : state.targetingMode?.active
      ? state.targetingMode.y
      : undefined;

  const cursorZ = state.inspectMode?.active
    ? (state.inspectMode.z ?? 0)
    : state.targetingMode?.active
      ? (state.targetingMode.z ?? 0)
      : 0;

  const fieldsAtCursor: FieldComponent[] = [];
  const actorsAtCursor: Array<{
    readonly id: EntityId;
    readonly name: string;
    readonly ai?: AIComponent | undefined;
    readonly schedule?: ScheduleComponent | undefined;
    readonly socialGraph?: SocialGraphComponent | undefined;
    readonly religion?: ReligionComponent | undefined;
    readonly invariants: ReadonlyArray<InvariantTrackEntry>;
    readonly hasSocialContext: boolean;
  }> = [];
  if (cursorX !== undefined && cursorY !== undefined) {
    const entitiesAt = getEntitiesAtPosition(state, cursorX, cursorY, cursorZ);
    for (const eId of entitiesAt) {
      const field = getComponent(state, eId, ComponentType.Field) as FieldComponent | undefined;
      if (field) fieldsAtCursor.push(field);
      const ai = getComponent(state, eId, ComponentType.AI) as AIComponent | undefined;
      const schedule = getComponent(state, eId, ComponentType.Schedule) as ScheduleComponent | undefined;
      const socialGraph = getComponent(state, eId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
      const religion = getComponent(state, eId, ComponentType.Religion) as ReligionComponent | undefined;
      const invariants = getActorInvariantTracks(state, eId);
      const hasSocialContext =
        socialGraph !== undefined ||
        getComponent(state, eId, ComponentType.Memory) !== undefined ||
        getComponent(state, eId, ComponentType.Attitude) !== undefined;
      if (ai || schedule || hasSocialContext || religion || invariants.length > 0) {
        actorsAtCursor.push({
          id: eId,
          name: resolveEntityDisplayName(state, eId, `Entity #${eId}`),
          ...(ai !== undefined ? { ai } : {}),
          ...(schedule !== undefined ? { schedule } : {}),
          ...(socialGraph !== undefined ? { socialGraph } : {}),
          ...(religion !== undefined ? { religion } : {}),
          invariants,
          hasSocialContext
        });
      }
    }
  }

  const turnsPerDay = getTurnsPerDay(state);
  const currentTurn = state.globalTurn ?? 0;
  const deceasedArchiveEntries = Object.values(state.deceasedActors ?? {}).sort((a, b) => b.diedAtTurn - a.diedAtTurn);
  const playerMemory = getComponent(state, playerId, ComponentType.Memory) as MemoryComponent | undefined;
  const playerReligion = getComponent(state, playerId, ComponentType.Religion) as ReligionComponent | undefined;
  const playerInvariants = getActorInvariantTracks(state, playerId);
  const playerStandingEntries = Object.entries(playerMemory?.factionStandings ?? {});
  const playerFame = Math.max(0, playerMemory?.fame ?? 0);
  const playerInfamy = Math.max(0, playerMemory?.infamy ?? 0);
  const playerFactionFameEntries = Object.entries(playerMemory?.factionFame ?? {});
  const playerFactionInfamyEntries = Object.entries(playerMemory?.factionInfamy ?? {});
  const bountyEntries = Object.values(state.bounties ?? {}).sort((a, b) => b.lastUpdatedTurn - a.lastUpdatedTurn);
  const secretEntries = Object.values(state.socialSecrets ?? {}).sort((a, b) => b.createdTurn - a.createdTurn);
  const hookEntries = Object.values(state.socialHooks ?? {}).sort((a, b) => b.acquiredTurn - a.acquiredTurn);

  const handleClose = (): void => {
    queuePlayerIntent(createToggleDebugAction(playerId));
  };

  return (
    <ModalShell
      title="Developer Debug & Event Telemetry"
      subtitle="Rolling frame/turn timings, trigger traces, and spatial field readout"
      size="xl"
      onClose={handleClose}
      footer={
        <Button variant="primary" size="sm" onClick={handleClose}>
          Close
        </Button>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--ui-space-3)' }}>
        <div className="ui-debug-perf">
          <div style={{ fontWeight: 700, borderBottom: '1px solid var(--ui-border-subtle)', marginBottom: '4px' }}>
            ⚡ PERF TELEMETRY (Rolling / Peak)
          </div>
          <div>
            {`Turn: ${perfTracker.lastTurnTimeMs.toFixed(2)} ms (avg ${turnStats.avgTotalMs.toFixed(2)} | peak ${perfTracker.maxTurnTimeMs.toFixed(2)} | slow ${perfTracker.slowTurnCount}/${perfTracker.turnCount})`}
          </div>
          <div style={{ color: 'var(--ui-text-secondary)' }}>
            {`↳ Dispatch ${tb.dispatchActionMs.toFixed(2)} | Stab ${tb.stabilizationMs.toFixed(2)} | Cadence ${tb.cadenceAndLedgerMs.toFixed(2)} | FOV ${tb.fovAndExploreMs.toFixed(2)} ms`}
          </div>
          <div>
            {`Render: ${perfTracker.lastRenderTimeMs.toFixed(2)} ms (avg ${renderStats.avgTotalMs.toFixed(2)} | peak ${perfTracker.maxRenderTimeMs.toFixed(2)} | slow ${perfTracker.slowRenderFrameCount}/${perfTracker.renderFrameCount})`}
          </div>
          <div style={{ color: 'var(--ui-text-secondary)' }}>
            {`↳ Snap ${rb.snapshotBuildMs.toFixed(2)} | Draw ${rb.canvasDrawMs.toFixed(2)} (${rb.drawCalls} calls) | Ovl ${rb.overlaysMs.toFixed(2)} | HUD ${rb.hudDomainMs.toFixed(2)} | Mod ${rb.modalsDomainMs.toFixed(2)} ms`}
          </div>
          <div>
            {`AI: ${perfTracker.lastAITimeMs.toFixed(2)} ms (peak ${perfTracker.maxAITimeMs.toFixed(2)} | calls ${perfTracker.aiCallCount} | yields ${perfTracker.schedulerSliceYields})`}
          </div>
          <div>
            {`World: Entities ${state.entities.length} | Fields ${activeFields} | Hover Δ ${perfTracker.hoverTileChanges}`}
          </div>
        </div>

        <div className="ui-debug-events" aria-label="Recent game event trace">
          {recentEvents.map((event, idx) => {
            if (event.type === GameEventType.DebugTriggerTrace) {
              const trace = event as DebugTriggerTraceEvent;
              return (
                <div key={`evt_${idx}`} className="ui-debug-event" data-kind="trigger">
                  <div>{`🔥 TRIGGER [${trace.triggerId}] executed`}</div>
                  <div style={{ marginLeft: '8px', color: 'var(--ui-text-secondary)' }}>
                    {`↳ Caused by: ${trace.triggeringEvent.type}`}
                  </div>
                  <div style={{ marginLeft: '8px', color: 'var(--ui-status-success)' }}>
                    {`↳ Fired: [${trace.executedConsequences.join(', ')}]`}
                  </div>
                </div>
              );
            }
            if (event.type === GameEventType.ReactionResolved) {
              const trace = event as ReactionResolvedEvent;
              return (
                <div key={`evt_${idx}`} className="ui-debug-event" data-kind="reaction">
                  <div>{`⚡ REACTION [${trace.reactionId}] resolved`}</div>
                  <div style={{ marginLeft: '8px', color: 'var(--ui-text-secondary)' }}>
                    {`↳ Match: ${trace.whyMatched}`}
                  </div>
                  <div style={{ marginLeft: '8px', color: 'var(--ui-text-secondary)' }}>
                    {`↳ Source: ${trace.sourceId} | Target: ${JSON.stringify(trace.target)}`}
                  </div>
                </div>
              );
            }
            return (
              <div key={`evt_${idx}`} className="ui-debug-event">
                {formatStandardEvent(event)}
              </div>
            );
          })}
        </div>

        {cursorX !== undefined && cursorY !== undefined && fieldsAtCursor.length > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`Fields at ${cursorX},${cursorY}:`}</strong>
            {fieldsAtCursor.map((f, idx) => (
              <div key={`fld_${idx}`}>{`[${f.fieldType}] Intensity: ${f.intensity}, Duration: ${f.duration}`}</div>
            ))}
          </div>
        ) : null}

        {cursorX !== undefined && cursorY !== undefined && actorsAtCursor.length > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`AI / Schedule Inspector at ${cursorX},${cursorY},${cursorZ}:`}</strong>
            {actorsAtCursor.map((entry) => {
              const snap = entry.ai?.lastUtilitySnapshot;
              const sch = entry.schedule;
              const boundSummary = sch
                ? Object.entries(sch.boundPlaces)
                    .map(([tag, p]) => `${tag}@(${p.x},${p.y},${p.z})`)
                    .join(', ')
                : '';
              return (
                <div key={`ai_dbg_${entry.id}`} className="ui-debug-inspector-entry">
                  <div>{`${entry.name} (#${entry.id})`}</div>
                  {sch ? (
                    <div className="ui-debug-inspector-detail">
                      {`↳ Schedule[${sch.templateId ?? 'custom'}]: ${sch.currentActivityId ?? 'none'}${sch.currentBlockLabel ? ` (${sch.currentBlockLabel})` : ''}${boundSummary ? ` | Places: ${boundSummary}` : ''}`}
                    </div>
                  ) : null}
                  {entry.religion ? (
                    <div className="ui-debug-inspector-detail">
                      {`↳ Religion: ${entry.religion.deityOrPatronId} | Favor=${entry.religion.favorScore} (${classifyDeityFavorTier(entry.religion)}) | Penance=${entry.religion.penanceDebt}${entry.religion.lastPrayerInterventionTurn !== undefined ? ` | LastPrayT=${entry.religion.lastPrayerInterventionTurn}` : ''}${entry.religion.formerDeityIds && entry.religion.formerDeityIds.length > 0 ? ` | Former=[${entry.religion.formerDeityIds.join(', ')}]` : ''}${entry.religion.wrathUntilTurnByDeity && Object.keys(entry.religion.wrathUntilTurnByDeity).length > 0 ? ` | Wrath=${JSON.stringify(entry.religion.wrathUntilTurnByDeity)}` : ''}${entry.religion.taboosViolated.length > 0 ? ` | Taboos=[${entry.religion.taboosViolated.join(', ')}]` : ''}`}
                    </div>
                  ) : null}
                  {entry.invariants.map((track) => (
                    <div key={`npc_inv_${entry.id}_${track.trackId}`} className="ui-debug-inspector-detail">
                      {`↳ Invariant [${track.trackId}] (${track.label}): ${track.status.toUpperCase()}${track.lockedUntilTurn !== undefined ? ` [LOCKED->T${track.lockedUntilTurn}]` : ''}${track.requiresAtonement ? ' [ATONEMENT_REQ]' : ''}${track.violationReason ? ` — ${track.violationReason}` : ''}`}
                    </div>
                  ))}
                  {snap ? (
                    <div className="ui-debug-inspector-detail">
                      <div>
                        {`↳ Utility@T${snap.turn}: chose "${snap.chosenBehaviorId}"${snap.activeActivityId ? ` [activity: ${snap.activeActivityId}]` : ''}`}
                      </div>
                      {snap.candidates.map((cand, cIdx) => {
                        const cTrace = cand.considerations
                          .map((c) => `${c.kind}:${c.rawInput.toFixed(2)}->${c.curvedScore.toFixed(2)}*${c.weight}`)
                          .join(', ');
                        return (
                          <div key={`cand_${cIdx}`} className="ui-debug-inspector-candidate">
                            {`• ${cand.behaviorId}: ${cand.finalScore.toFixed(1)} (base ${cand.baseScore.toFixed(1)}, hyst +${cand.hysteresisApplied.toFixed(1)})${cTrace ? ` [${cTrace}]` : ''}`}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                  {entry.hasSocialContext && entry.id !== playerId
                    ? (() => {
                        const effective = resolveEffectiveActorAttitude(state, entry.id, playerId);
                        const breakdownSummary = effective.opinion.breakdown
                          .map((b) => `${b.label}: ${b.value >= 0 ? '+' : ''}${b.value}`)
                          .join(', ');
                        const edges = Object.values(entry.socialGraph?.edges ?? {});
                        return (
                          <div className="ui-debug-inspector-detail">
                            <div>
                              {`↳ Social vs Player: Attitude=${effective.attitude} (base=${effective.baseAttitude})${effective.magicFloorApplied ? ` [FLOOR:${effective.magicFloorLabel ?? effective.magicFloorApplied}]` : ''}${effective.hasGrudge ? ' [GRUDGE]' : ''} | Opinion=${effective.opinion.total} (ungrudged=${effective.opinion.ungrudgedTotal}) | Quadrant=${effective.opinion.quadrant}`}
                            </div>
                            {breakdownSummary ? (
                              <div className="ui-debug-inspector-candidate">{`• Breakdown: ${breakdownSummary}`}</div>
                            ) : null}
                            {edges.map((edge) => {
                              const targetLabel = edge.targetMemorial
                                ? `${edge.targetMemorial.displayName} [DECEASED T${edge.targetMemorial.diedAtTurn}, ${edge.targetMemorial.disposition ?? 'mortal_death'}${edge.targetMemorial.afterlifeDestinationId ? ` -> ${edge.targetMemorial.afterlifeDestinationId}` : ''}${edge.targetMemorial.killerEntityId !== undefined ? `, killer #${edge.targetMemorial.killerEntityId}` : ''}]`
                                : `${resolveEntityDisplayName(state, edge.targetEntityId)} (#${edge.targetEntityId})`;
                              const axisSummary = Object.entries(edge.axes)
                                .filter(([, v]) => Math.abs(v) > SOCIAL_AXIS_EPSILON)
                                .map(([k, v]) => `${k}=${v >= 0 ? '+' : ''}${v}`)
                                .join(', ');
                              const modSummary = edge.opinionModifiers
                                .map((m) => {
                                  const eff =
                                    Math.round(evaluateOpinionModifierValue(m, currentTurn, turnsPerDay) * 10) / 10;
                                  return `${m.label}(${eff >= 0 ? '+' : ''}${eff}, x${m.stackCount})`;
                                })
                                .join(', ');
                              const bondSummary = edge.bonds
                                .map((b) => {
                                  const secretFlag = (b.roleTags ?? []).includes(BOND_ROLE_TAG_SECRET)
                                    ? '[SECRET]'
                                    : '';
                                  return `${b.bondKind}${secretFlag}(${b.strength})`;
                                })
                                .join(', ');
                              return (
                                <div
                                  key={`soc_edge_${entry.id}_${edge.targetEntityId}`}
                                  className="ui-debug-inspector-candidate"
                                >
                                  {`• Edge -> ${targetLabel}${axisSummary ? ` | Axes: ${axisSummary}` : ''}${bondSummary ? ` | Bonds: ${bondSummary}` : ''}${modSummary ? ` | Mods: ${modSummary}` : ''}`}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })()
                    : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {deceasedArchiveEntries.length > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`Deceased / Afterlife Soul Archive (${deceasedArchiveEntries.length}):`}</strong>
            {deceasedArchiveEntries.slice(0, MAX_DEBUG_DECEASED_ARCHIVE_ROWS).map((rec) => (
              <div key={`dec_${rec.entityId}`} className="ui-debug-inspector-candidate">
                {`• ${rec.displayName} (#${rec.entityId}) — ${rec.disposition}${rec.afterlifeDestinationId ? ` @ ${rec.afterlifeDestinationId}` : ''} | ${rec.resurrectable ? 'resurrectable' : 'non-resurrectable'} | T${rec.diedAtTurn}${rec.corpseEntityId !== undefined ? ` | corpse #${rec.corpseEntityId}` : ''}`}
              </div>
            ))}
          </div>
        ) : null}

        {playerStandingEntries.length > 0 ||
        playerReligion !== undefined ||
        playerInvariants.length > 0 ||
        playerFame > 0 ||
        playerInfamy > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`Player Morality, Piety, Standing & Vows (#${playerId}):`}</strong>
            {playerFame > 0 || playerInfamy > 0 ? (
              <div className="ui-debug-inspector-candidate">
                {`• Renown: Fame=${playerFame} (${classifyFameTier(playerFame)}) | Infamy=${playerInfamy} (${classifyInfamyTier(playerInfamy)})`}
              </div>
            ) : null}
            {playerFactionFameEntries.length > 0 || playerFactionInfamyEntries.length > 0 ? (
              <div className="ui-debug-inspector-candidate">
                {`• Faction Renown:${playerFactionFameEntries.length > 0 ? ` Fame[${playerFactionFameEntries.map(([fid, v]) => `${fid}=${v}`).join(', ')}]` : ''}${playerFactionInfamyEntries.length > 0 ? ` Infamy[${playerFactionInfamyEntries.map(([fid, v]) => `${fid}=${v}`).join(', ')}]` : ''}`}
              </div>
            ) : null}
            {playerStandingEntries.length > 0 ? (
              <div className="ui-debug-inspector-candidate">
                {`• Faction Standings: ${playerStandingEntries.map(([fid, val]) => `${fid}=${val >= 0 ? '+' : ''}${val}`).join(', ')}`}
              </div>
            ) : null}
            {playerReligion ? (
              <div className="ui-debug-inspector-candidate">
                {`• Religion: ${playerReligion.deityOrPatronId} | Favor=${playerReligion.favorScore} (${classifyDeityFavorTier(playerReligion)}) | Penance=${playerReligion.penanceDebt}${playerReligion.lastPrayerInterventionTurn !== undefined ? ` | LastPrayT=${playerReligion.lastPrayerInterventionTurn}` : ''}${playerReligion.formerDeityIds && playerReligion.formerDeityIds.length > 0 ? ` | Former=[${playerReligion.formerDeityIds.join(', ')}]` : ''}${playerReligion.wrathUntilTurnByDeity && Object.keys(playerReligion.wrathUntilTurnByDeity).length > 0 ? ` | Wrath=${JSON.stringify(playerReligion.wrathUntilTurnByDeity)}` : ''}${playerReligion.taboosViolated.length > 0 ? ` | Taboos=[${playerReligion.taboosViolated.join(', ')}]` : ''}`}
              </div>
            ) : null}
            {playerInvariants.map((track) => (
              <div key={`inv_${track.trackId}`} className="ui-debug-inspector-candidate">
                {`• Invariant [${track.trackId}] (${track.label}): ${track.status.toUpperCase()}${track.lockedUntilTurn !== undefined ? ` [LOCKED->T${track.lockedUntilTurn}]` : ''}${track.requiresAtonement ? ' [ATONEMENT_REQ]' : ''}${track.violationReason ? ` — ${track.violationReason}` : ''}`}
              </div>
            ))}
          </div>
        ) : null}

        {bountyEntries.length > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`Bounties & Warrants (${bountyEntries.length}):`}</strong>
            {bountyEntries.slice(0, MAX_DEBUG_BOUNTY_ROWS).map((bounty) => {
              const subjectLabel =
                bounty.offenderEntityId !== undefined
                  ? `${resolveEntityDisplayName(state, bounty.offenderEntityId, `#${bounty.offenderEntityId}`)} (#${bounty.offenderEntityId})`
                  : `${bounty.aliasDisplayName ?? 'Masked Alias'} [${bounty.aliasId ?? 'alias'}]`;
              return (
                <div key={`bnt_${bounty.bountyId}`} className="ui-debug-inspector-candidate">
                  {`• [${bounty.jurisdictionId}] ${subjectLabel} | fine=${bounty.totalFineUnits} (${classifyActorWantedTier(bounty.totalFineUnits)}) | ${bounty.status.toUpperCase()} | offenses=[${bounty.offenses.map((o) => o.offenseId).join(', ')}]`}
                </div>
              );
            })}
          </div>
        ) : null}

        {secretEntries.length > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`Secrets Registry (${secretEntries.length}):`}</strong>
            {secretEntries.slice(0, MAX_DEBUG_SECRETS_ROWS).map((sec) => {
              const subjectName = resolveEntityDisplayName(state, sec.subjectEntityId, `#${sec.subjectEntityId}`);
              return (
                <div key={`sec_${sec.secretId}`} className="ui-debug-inspector-candidate">
                  {`• [${sec.secretId}] ${sec.category} | subject=${subjectName} (#${sec.subjectEntityId}) | sev=${sec.severity} | ${sec.exposed ? 'EXPOSED' : 'HIDDEN'} | knowers=[${sec.knowerEntityIds.join(',')}] — ${sec.summary}`}
                </div>
              );
            })}
          </div>
        ) : null}

        {hookEntries.length > 0 ? (
          <div className="ui-debug-perf">
            <strong>{`Hooks Registry (${hookEntries.length}):`}</strong>
            {hookEntries.slice(0, MAX_DEBUG_HOOKS_ROWS).map((hook) => {
              const holderName = resolveEntityDisplayName(state, hook.holderEntityId, `#${hook.holderEntityId}`);
              const targetName = resolveEntityDisplayName(state, hook.targetEntityId, `#${hook.targetEntityId}`);
              const usableLabel = hook.consumed
                ? 'CONSUMED'
                : isHookUsable(hook, currentTurn)
                  ? 'USABLE'
                  : 'COOLDOWN/EXPIRED';
              return (
                <div key={`hook_${hook.hookId}`} className="ui-debug-inspector-candidate">
                  {`• [${hook.hookId}] ${hook.strength.toUpperCase()} (${hook.origin}) ${holderName} -> ${targetName} | ${usableLabel}${hook.expiresAtTurn !== undefined ? ` | exp=T${hook.expiresAtTurn}` : ''}${hook.cooldownUntilTurn !== undefined ? ` | cd=T${hook.cooldownUntilTurn}` : ''} — ${hook.label}`}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </ModalShell>
  );
}
