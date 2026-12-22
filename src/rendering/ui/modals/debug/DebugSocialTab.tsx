import type { JSX } from 'preact';
import { DEBUG_COMMAND_REGISTRY } from '../../../../core/debug_command_registry.ts';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { classifyActorWantedTier } from '../../../../systems/crime.system.ts';
import { getActorInvariantTracks } from '../../../../systems/invariant_track.system.ts';
import { classifyDeityFavorTier } from '../../../../systems/religion.system.ts';
import { classifyFameTier, classifyInfamyTier } from '../../../../systems/reputation.system.ts';
import { isHookUsable } from '../../../../systems/social/secrets_hooks.system.ts';
import { ComponentType, type MemoryComponent, type ReligionComponent } from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { DebugCommandCard } from './DebugCommandCard.tsx';

const MAX_DEBUG_DECEASED_ARCHIVE_ROWS = 12;
const MAX_DEBUG_SECRETS_ROWS = 20;
const MAX_DEBUG_HOOKS_ROWS = 20;
const MAX_DEBUG_BOUNTY_ROWS = 20;

/** Props for `<DebugSocialTab />`. */
export interface DebugSocialTabProps {
  readonly state: Readonly<GameState>;
  readonly playerId: EntityId;
  readonly focusedCommandId?: string | undefined;
}

/** World Social, Crime, Piety & Deceased Soul Archive tab plus social debug command cards. */
export function DebugSocialTab({ state, playerId, focusedCommandId }: DebugSocialTabProps): JSX.Element {
  const currentTurn = state.globalTurn ?? 0;
  const socialCommands = DEBUG_COMMAND_REGISTRY.filter((d) => d.tab === 'social');
  const deceasedEntries = Object.values(state.deceasedActors ?? {}).sort((a, b) => b.diedAtTurn - a.diedAtTurn);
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

  return (
    <div className="ui-debug-stack">
      <div className="ui-debug-command-group">
        <div className="ui-debug-section-title">Social, Piety & Crime Commands</div>
        <div className="ui-debug-command-grid">
          {socialCommands.map((desc) => (
            <DebugCommandCard
              key={desc.id}
              descriptor={desc}
              state={state}
              playerId={playerId}
              focused={focusedCommandId === desc.id}
            />
          ))}
        </div>
      </div>

      {deceasedEntries.length > 0 ? (
        <div className="ui-debug-perf">
          <strong>{`Deceased / Afterlife Soul Archive (${deceasedEntries.length}):`}</strong>
          {deceasedEntries.slice(0, MAX_DEBUG_DECEASED_ARCHIVE_ROWS).map((rec) => (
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
  );
}
