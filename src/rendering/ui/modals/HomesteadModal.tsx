import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { createToggleHomesteadAction } from '../../../actions/core.actions.ts';
import {
  COMMAND_GRANULARITY_TIER_LABELS,
  DEFAULT_GAMBIT_HP_THRESHOLD_PERCENT,
  GAMBIT_ACTION_LABELS,
  GAMBIT_CONDITION_LABELS,
  MAX_COMPANION_GAMBIT_SLOTS
} from '../../../constants/command_authority.constants.ts';
import { JobBehaviorMode } from '../../../constants/personality.constants.ts';
import { getComponent, getPlayerEntityId } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { queuePlayerIntent, setGameState } from '../../../core/game-loop.ts';
import { PresentationDomain } from '../../../core/presentation_queue.ts';
import { COMPANION_STANCE_ORDER, DEFAULT_COMPANION_STANCE } from '../../../utils/companion_profiles.ts';
import { getDebugModeEnabled } from '../../../core/settings.ts';
import {
  removeCompanionGambitRule,
  resolveActorCommandAuthorityProfile,
  setCompanionStance,
  upsertCompanionGambitRule
} from '../../../systems/companion_commands.system.ts';
import { formatCurrency, resolveCurrencyConfig } from '../../../systems/currency.system.ts';
import {
  abandonActorAmbition,
  getActorAmbitions,
  listAvailableAmbitionsForActor,
  selectActorPrimaryAmbition
} from '../../../systems/ending/ambition_state.ts';
import { triggerVoluntaryRetirement } from '../../../systems/ending/end_condition.system.ts';
import {
  collectActorLegacyItems,
  consecrateItemLegacy,
  projectLegacyItemSummary
} from '../../../systems/ending/item_legacy.system.ts';
import { listEligibleSuccessors } from '../../../systems/ending/succession.system.ts';
import { computeAreaFertilitySummary, resolveCropDefinitions } from '../../../systems/labor/farming.system.ts';
import { resolveJobTypes } from '../../../systems/labor/job_registry.ts';
import {
  assignResidentHobby,
  assignResidentOccupation,
  assignSettlementRole,
  bindResidentHomeBed,
  claimSettlementTreasury,
  collectAreaSettlementResidents,
  getSettlementAssignedRoleEntityIds,
  listAreaAvailableBeds,
  resolveActorBedQualityMultiplier,
  resolveAreaSettlement,
  resolveSettlementRoles,
  toggleSettlementPolicy,
  updateResidentJobPriority
} from '../../../systems/labor/settlement.system.ts';
import { resolveSettlementPolicies } from '../../../systems/labor/settlement_policy.system.ts';
import { getActorHousehold, setHouseholdDesignatedHeir } from '../../../systems/social/household.system.ts';
import type { CompanionGambitRule, GambitActionId, GambitConditionId } from '../../../types/command_authority.types.ts';
import {
  type CompanionStance,
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type InventoryComponent,
  type ItemComponent,
  type LaborProfileComponent,
  type ScheduleComponent
} from '../../../types/components.types.ts';
import { type EntityId, type GameState, UIMode } from '../../../types/game-state.types.ts';
import {
  formatDiegeticBedQuality,
  formatDiegeticCropStatus,
  formatDiegeticFameTier,
  formatDiegeticForageLevel,
  formatDiegeticLoyalty
} from '../../diegetic_descriptors.ts';
import { getActiveCartridgeUI } from '../cartridge_ui_registry.ts';
import { uiStore, useUiSelector } from '../core/ui_store.ts';
import { Button } from '../primitives/Button.tsx';
import { Badge } from '../primitives/DataDisplay.tsx';
import { ModalShell } from '../primitives/ModalShell.tsx';
import { type TabItem, Tabs } from '../primitives/Tabs.tsx';

type HomesteadTabId = 'residents' | 'policies' | 'agriculture' | 'leadership' | 'legacy';

const HOMESTEAD_TABS: ReadonlyArray<TabItem> = [
  { id: 'residents', label: 'Residents & Gambits' },
  { id: 'policies', label: 'Policies & Treasury' },
  { id: 'agriculture', label: 'Crops & Pastures' },
  { id: 'leadership', label: 'Leadership & Authority' },
  { id: 'legacy', label: 'Legacy & Ambitions' }
];

const STANCE_OPTIONS: ReadonlyArray<CompanionStance> = COMPANION_STANCE_ORDER;
const GAMBIT_CONDITIONS = Object.keys(GAMBIT_CONDITION_LABELS) as ReadonlyArray<GambitConditionId>;
const GAMBIT_ACTIONS = Object.keys(GAMBIT_ACTION_LABELS) as ReadonlyArray<GambitActionId>;
const GAMBIT_HP_THRESHOLD_OPTIONS: ReadonlyArray<number> = [25, 50, 75];
const GAMBIT_THRESHOLD_CONDITIONS: ReadonlySet<GambitConditionId> = new Set([
  'self_hp_below',
  'leader_hp_below',
  'enemy_hp_below'
]);
const MIN_JOB_PRIORITY_RANK = 0;
const MAX_JOB_PRIORITY_RANK = 9;
const FERTILITY_STRAINED_GROWTH_THRESHOLD = 0.7;

function commitHomesteadState(nextState: GameState): void {
  setGameState(nextState);
  uiStore.syncFromPresenter(
    nextState,
    uiStore.getSnapshot().hasSave,
    new Set([PresentationDomain.Modals, PresentationDomain.HUD, PresentationDomain.Entities])
  );
}

function renderResidentsTab(state: GameState, playerId: EntityId, debugMode: boolean): JSX.Element {
  const residents = collectAreaSettlementResidents(state, state.currentAreaId);
  const settlement = resolveAreaSettlement(state, state.currentAreaId);
  const roleDefs = Object.values(resolveSettlementRoles(state));
  const beds = listAreaAvailableBeds(state);
  const occupations = Object.values(state.campaign.occupations ?? {});
  const hobbyIdSet = new Set<string>(['stargazing', 'reading', 'whittling', 'music', 'gardening']);
  for (const job of Object.values(state.campaign.jobTypes ?? {})) {
    if (job.behaviorMode === 'leisure') hobbyIdSet.add(job.id);
  }
  for (const occ of occupations) {
    for (const hId of occ.defaultHobbyIds) hobbyIdSet.add(hId);
  }
  const hobbies = Array.from(hobbyIdSet).map((id) => ({
    id,
    label: state.campaign.jobTypes?.[id]?.label ?? id
  }));
  const workJobs = Object.values(resolveJobTypes(state.campaign)).filter(
    (job) => job.behaviorMode !== JobBehaviorMode.Leisure
  );

  if (residents.length === 0) {
    return <div className="ui-dnd-card__sub">No companions or settlement residents present in this territory.</div>;
  }

  return (
    <div className="ui-card-stack">
      {residents.map((resId) => {
        const name = resolveEntityDisplayName(state, resId, `Actor #${resId}`);
        const auth = resolveActorCommandAuthorityProfile(state, playerId, resId);
        const link = getComponent(state, resId, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
        const labor = getComponent(state, resId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
        const schedule = getComponent(state, resId, ComponentType.Schedule) as ScheduleComponent | undefined;
        const homeBedId = schedule?.boundPlaces['place:home']?.entityId;
        const bedMult = resolveActorBedQualityMultiplier(state, resId);
        const gambits = link?.gambits ?? [];
        const tricks = link?.trainedTricks ?? [];

        return (
          <div key={resId} className="ui-ledger-entry" data-resident-id={String(resId)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>{name}</strong>
              <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                <Badge tone="info">{`Overall: ${COMMAND_GRANULARITY_TIER_LABELS[auth.overallTier]}`}</Badge>
                <Badge tone="neutral">{`Battle: ${COMMAND_GRANULARITY_TIER_LABELS[auth.domains.battle]}`}</Badge>
                <Badge tone="neutral">{`Work: ${COMMAND_GRANULARITY_TIER_LABELS[auth.domains.work]}`}</Badge>
                <Badge tone="neutral">{`Schedule: ${COMMAND_GRANULARITY_TIER_LABELS[auth.domains.schedule]}`}</Badge>
              </div>
            </div>
            <div className="ui-dnd-card__sub">
              {debugMode
                ? `${auth.reason} • ${formatDiegeticLoyalty(auth.loyalty, true)} • INT ${auth.intScore} • Bedding: ${formatDiegeticBedQuality(bedMult, true)}`
                : `${auth.reason} • ${formatDiegeticLoyalty(auth.loyalty, false)} • Bedding: ${formatDiegeticBedQuality(bedMult, false)}`}
            </div>

            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '6px' }}>
              <label style={{ fontSize: '12px' }}>
                Stance:{' '}
                <select
                  aria-label={`Stance for ${name}`}
                  disabled={auth.allowedStances.length === 0}
                  value={link?.stance ?? DEFAULT_COMPANION_STANCE}
                  onChange={(e): void =>
                    commitHomesteadState(setCompanionStance(state, resId, e.currentTarget.value as CompanionStance))
                  }
                >
                  {STANCE_OPTIONS.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: '12px' }}>
                Job:{' '}
                <select
                  aria-label={`Occupation for ${name}`}
                  disabled={!auth.canAssignOccupationAndPriorities}
                  value={labor?.occupationId ?? ''}
                  onChange={(e): void =>
                    commitHomesteadState(
                      assignResidentOccupation(state, playerId, resId, e.currentTarget.value || undefined).state
                    )
                  }
                >
                  <option value="">Unassigned</option>
                  {occupations.map((occ) => (
                    <option key={occ.id} value={occ.id}>
                      {occ.label}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: '12px' }}>
                Hobby:{' '}
                <select
                  aria-label={`Hobby for ${name}`}
                  disabled={!auth.canAssignHobbyAndBed}
                  value={labor?.hobbyId ?? ''}
                  onChange={(e): void =>
                    commitHomesteadState(
                      assignResidentHobby(state, playerId, resId, e.currentTarget.value || undefined).state
                    )
                  }
                >
                  <option value="">None</option>
                  {hobbies.map((hob) => (
                    <option key={hob.id} value={hob.id}>
                      {hob.label}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ fontSize: '12px' }}>
                Home Bed:{' '}
                <select
                  aria-label={`Bed for ${name}`}
                  disabled={!auth.canAssignHobbyAndBed}
                  value={homeBedId !== undefined ? String(homeBedId) : ''}
                  onChange={(e): void => {
                    const val = e.currentTarget.value;
                    commitHomesteadState(
                      bindResidentHomeBed(state, playerId, resId, val ? (Number(val) as EntityId) : null).state
                    );
                  }}
                >
                  <option value="">Unclaimed</option>
                  {beds.map((bed) => (
                    <option key={bed.entityId} value={String(bed.entityId)}>
                      {`${bed.name} (${formatDiegeticBedQuality(bed.quality, debugMode)})`}
                    </option>
                  ))}
                </select>
              </label>

              {roleDefs.map((roleDef) => {
                const isAssigned = getSettlementAssignedRoleEntityIds(settlement, roleDef.id).includes(resId);
                const roleLabel = roleDef.dialogueOptionLabel ?? roleDef.label;
                return (
                  <Button
                    key={roleDef.id}
                    size="sm"
                    variant={isAssigned ? 'primary' : 'secondary'}
                    disabled={!auth.canAssignBroadWorkRole}
                    onClick={(): void =>
                      commitHomesteadState(
                        assignSettlementRole(state, roleDef.id, resId, !isAssigned, state.currentAreaId, playerId)
                      )
                    }
                  >
                    {isAssigned ? `✓ ${roleLabel}` : `Assign ${roleLabel}`}
                  </Button>
                );
              })}
            </div>

            {auth.canAssignOccupationAndPriorities && workJobs.length > 0 ? (
              <div style={{ marginTop: '6px', display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ fontSize: '11px', fontWeight: 600 }}>Job Priorities (0–9):</span>
                {workJobs.map((job) => {
                  const prio = labor?.priorities[job.id] ?? MIN_JOB_PRIORITY_RANK;
                  return (
                    <span
                      key={job.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px',
                        fontSize: '11px',
                        border: '1px solid var(--ui-border-subtle)',
                        padding: '1px 4px',
                        borderRadius: '3px'
                      }}
                    >
                      <span>{`${job.label}: ${prio > MIN_JOB_PRIORITY_RANK ? prio : 'Off'}`}</span>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={`Decrease ${job.label} priority for ${name}`}
                        disabled={prio <= MIN_JOB_PRIORITY_RANK}
                        onClick={(): void =>
                          commitHomesteadState(
                            updateResidentJobPriority(
                              state,
                              playerId,
                              resId,
                              job.id,
                              Math.max(MIN_JOB_PRIORITY_RANK, prio - 1)
                            ).state
                          )
                        }
                      >
                        -
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        title={`Increase ${job.label} priority for ${name}`}
                        disabled={prio >= MAX_JOB_PRIORITY_RANK}
                        onClick={(): void =>
                          commitHomesteadState(
                            updateResidentJobPriority(
                              state,
                              playerId,
                              resId,
                              job.id,
                              Math.min(MAX_JOB_PRIORITY_RANK, prio + 1)
                            ).state
                          )
                        }
                      >
                        +
                      </Button>
                    </span>
                  );
                })}
              </div>
            ) : null}

            {tricks.length > 0 || link?.generalPurpose !== undefined ? (
              <div className="ui-dnd-card__sub" style={{ marginTop: '4px' }}>
                {`Training: ${link?.generalPurpose ?? 'Custom'} • Tricks (${auth.usedTrickSlots}/${auth.maxTrickSlots}): ${tricks.join(', ') || 'None'}${auth.isWarTrainedMount ? ' • War-Trained Mount' : ''}`}
              </div>
            ) : null}

            {auth.canEditGambits ? (
              <div style={{ marginTop: '6px', borderTop: '1px solid var(--ui-border-subtle)', paddingTop: '6px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>
                    {`Custom-GX Battle Gambits (${gambits.length}/${MAX_COMPANION_GAMBIT_SLOTS})`}
                  </span>
                  {gambits.length < MAX_COMPANION_GAMBIT_SLOTS ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={(): void => {
                        const nextRule: CompanionGambitRule = {
                          id: `gambit_${gambits.length + 1}`,
                          enabled: true,
                          when: 'always',
                          then: 'focus_leader_attacker'
                        };
                        commitHomesteadState(upsertCompanionGambitRule(state, playerId, resId, nextRule).state);
                      }}
                    >
                      + Add Gambit
                    </Button>
                  ) : null}
                </div>
                {gambits.map((rule, idx) => (
                  <div
                    key={rule.id}
                    style={{ display: 'flex', gap: '6px', alignItems: 'center', marginTop: '4px', flexWrap: 'wrap' }}
                  >
                    <span style={{ fontSize: '11px' }}>{`#${idx + 1} IF`}</span>
                    <select
                      aria-label={`Gambit ${idx + 1} condition`}
                      value={rule.when}
                      onChange={(e): void =>
                        commitHomesteadState(
                          upsertCompanionGambitRule(state, playerId, resId, {
                            ...rule,
                            when: e.currentTarget.value as GambitConditionId
                          }).state
                        )
                      }
                    >
                      {GAMBIT_CONDITIONS.map((c) => (
                        <option key={c} value={c}>
                          {GAMBIT_CONDITION_LABELS[c]}
                        </option>
                      ))}
                    </select>
                    {GAMBIT_THRESHOLD_CONDITIONS.has(rule.when) ? (
                      <select
                        aria-label={`Gambit ${idx + 1} HP threshold`}
                        value={String(rule.threshold ?? DEFAULT_GAMBIT_HP_THRESHOLD_PERCENT)}
                        onChange={(e): void =>
                          commitHomesteadState(
                            upsertCompanionGambitRule(state, playerId, resId, {
                              ...rule,
                              threshold: Number(e.currentTarget.value)
                            }).state
                          )
                        }
                      >
                        {GAMBIT_HP_THRESHOLD_OPTIONS.map((pct) => (
                          <option key={pct} value={String(pct)}>
                            {`${pct}%`}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <span style={{ fontSize: '11px' }}>THEN</span>
                    <select
                      aria-label={`Gambit ${idx + 1} action`}
                      value={rule.then}
                      onChange={(e): void =>
                        commitHomesteadState(
                          upsertCompanionGambitRule(state, playerId, resId, {
                            ...rule,
                            then: e.currentTarget.value as GambitActionId
                          }).state
                        )
                      }
                    >
                      {GAMBIT_ACTIONS.map((a) => (
                        <option key={a} value={a}>
                          {GAMBIT_ACTION_LABELS[a]}
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={(): void =>
                        commitHomesteadState(removeCompanionGambitRule(state, playerId, resId, rule.id).state)
                      }
                    >
                      ✕
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function collectConsecratablePlayerItems(
  state: GameState,
  playerId: EntityId
): ReadonlyArray<{ readonly entityId: EntityId; readonly name: string; readonly itemId: string }> {
  const results: Array<{ readonly entityId: EntityId; readonly name: string; readonly itemId: string }> = [];
  const seen = new Set<EntityId>();
  const inspect = (entityId: EntityId | null | undefined): void => {
    if (entityId === null || entityId === undefined || seen.has(entityId)) return;
    seen.add(entityId);
    if (getComponent(state, entityId, ComponentType.ItemLegacy) !== undefined) return;
    const itemComp = getComponent(state, entityId, ComponentType.Item) as ItemComponent | undefined;
    if (!itemComp) return;
    const itemDef = state.campaign.items[itemComp.itemId];
    if (!itemDef?.equippable) return;
    results.push({
      entityId,
      name: itemDef.name,
      itemId: itemComp.itemId
    });
  };

  const equip = getComponent(state, playerId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equip) {
    for (const slot of equip.slots) inspect(slot.equippedItem);
  }
  const inv = getComponent(state, playerId, ComponentType.Inventory) as InventoryComponent | undefined;
  if (inv) {
    for (const itemId of inv.items) inspect(itemId);
  }
  return results;
}

function renderLegacyAndAmbitionsTab(state: GameState, playerId: EntityId, debugMode: boolean): JSX.Element {
  const actorAmb = getActorAmbitions(state, playerId);
  const availableAmbitions = listAvailableAmbitionsForActor(state, playerId);
  const activeAmbitions = actorAmb.activeAmbitionIds
    .map((id) => state.campaign.ambitions?.[id])
    .filter((a) => a !== undefined);
  const completedAmbitions = actorAmb.completedAmbitionIds
    .map((id) => state.campaign.ambitions?.[id])
    .filter((a) => a !== undefined);
  const legacyItems = collectActorLegacyItems(state, playerId)
    .map((id) => projectLegacyItemSummary(state, id))
    .filter((entry) => entry !== undefined);
  const consecratableItems = collectConsecratablePlayerItems(state, playerId);
  const household = getActorHousehold(state, playerId);
  const eligibleHeirs = listEligibleSuccessors(state, playerId);

  return (
    <div className="ui-card-stack">
      <div className="ui-ledger-entry">
        <strong>Personal Ambitions &amp; Life Objectives</strong>
        <div className="ui-dnd-card__sub">
          Adopt a guiding ambition or track objectives unlocked through your deeds and experiences:
        </div>
        {activeAmbitions.length === 0 && availableAmbitions.length === 0 && completedAmbitions.length === 0 ? (
          <div className="ui-dnd-card__sub" style={{ marginTop: '4px' }}>
            No personal ambitions registered in this campaign yet.
          </div>
        ) : null}

        {activeAmbitions.map((amb) => {
          const isPrimary = actorAmb.primaryAmbitionId === amb.id;
          return (
            <div
              key={`active_${amb.id}`}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '6px',
                gap: '8px',
                flexWrap: 'wrap'
              }}
            >
              <div>
                <strong>{isPrimary ? `★ ${amb.name}` : amb.name}</strong> <Badge tone="info">{amb.category}</Badge>
                <div className="ui-dnd-card__sub">{amb.description}</div>
              </div>
              <div style={{ display: 'flex', gap: '4px' }}>
                {!isPrimary ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={(): void => commitHomesteadState(selectActorPrimaryAmbition(state, playerId, amb.id))}
                  >
                    Make Primary
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={(): void => commitHomesteadState(abandonActorAmbition(state, playerId, amb.id))}
                >
                  Abandon
                </Button>
              </div>
            </div>
          );
        })}

        {availableAmbitions
          .filter((amb) => !actorAmb.activeAmbitionIds.includes(amb.id))
          .map((amb) => (
            <div
              key={`avail_${amb.id}`}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                marginTop: '6px',
                gap: '8px',
                flexWrap: 'wrap'
              }}
            >
              <div>
                <strong>{amb.name}</strong> <Badge tone="neutral">{amb.category}</Badge>
                <div className="ui-dnd-card__sub">{amb.description}</div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={(): void => commitHomesteadState(selectActorPrimaryAmbition(state, playerId, amb.id))}
              >
                Adopt Ambition
              </Button>
            </div>
          ))}

        {completedAmbitions.map((amb) => (
          <div key={`done_${amb.id}`} style={{ marginTop: '6px' }}>
            <strong>{`✓ ${amb.name}`}</strong> <Badge tone="success">Completed</Badge>
            <div className="ui-dnd-card__sub">{amb.epilogueText ?? amb.description}</div>
          </div>
        ))}
      </div>

      <div className="ui-ledger-entry">
        <strong>Family Heirlooms &amp; Items of Legacy</strong>
        <div className="ui-dnd-card__sub">
          Consecrated heirlooms are passed down to your dynasty heir across generations, gaining fame, deeds, and
          enduring power:
        </div>
        {legacyItems.map((item) => (
          <div key={item.itemEntityId} style={{ marginTop: '6px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
              <strong>{item.itemName}</strong>
              <div style={{ display: 'flex', gap: '4px' }}>
                <Badge tone="info">{`Gen ${item.generationCount}`}</Badge>
                <Badge tone="neutral">{formatDiegeticFameTier(item.fameScore, debugMode)}</Badge>
                <Badge tone="success">{item.activeTierLabel}</Badge>
              </div>
            </div>
            <div className="ui-dnd-card__sub">
              {`Founded by ${item.founderName}`}
              {item.notableDeeds.length > 0 ? ` • Deeds: ${item.notableDeeds.join(' · ')}` : ''}
            </div>
          </div>
        ))}
        {consecratableItems.length > 0 ? (
          <div style={{ marginTop: '8px', display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 600 }}>Consecrate Equipped/Carried Gear as Heirloom:</span>
            {consecratableItems.slice(0, 6).map((cand) => (
              <Button
                key={cand.entityId}
                size="sm"
                variant="secondary"
                onClick={(): void =>
                  commitHomesteadState(consecrateItemLegacy(state, playerId, cand.entityId, { isHeirloom: true }).state)
                }
              >
                {`+ ${cand.name}`}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      <div className="ui-ledger-entry">
        <strong>Dynasty Succession &amp; Voluntary Retirement</strong>
        <div className="ui-dnd-card__sub">
          Designate your preferred dynasty heir or retire with honor to view your campaign chronicle and pass leadership
          to the next generation:
        </div>
        {eligibleHeirs.length === 0 ? (
          <div className="ui-dnd-card__sub" style={{ marginTop: '4px' }}>
            No eligible adult successors in your household or kin yet.
          </div>
        ) : (
          eligibleHeirs.map((cand) => {
            const isDesignated = household?.designatedHeirEntityId === cand.entityId;
            return (
              <div
                key={cand.entityId}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  marginTop: '6px',
                  gap: '8px',
                  flexWrap: 'wrap'
                }}
              >
                <div>
                  <strong>{cand.displayName}</strong>
                  <div className="ui-dnd-card__sub">
                    {`${cand.relationshipLabel} • Stage: ${cand.stageId} (${cand.ageYears} yrs)`}
                  </div>
                </div>
                {household ? (
                  <Button
                    size="sm"
                    variant={isDesignated ? 'primary' : 'secondary'}
                    onClick={(): void =>
                      commitHomesteadState(
                        setHouseholdDesignatedHeir(state, household.id, isDesignated ? undefined : cand.entityId)
                      )
                    }
                  >
                    {isDesignated ? '★ Designated Heir' : 'Designate Heir'}
                  </Button>
                ) : null}
              </div>
            );
          })
        )}

        <div style={{ marginTop: '10px' }}>
          <Button
            size="sm"
            variant="primary"
            onClick={(): void => commitHomesteadState(triggerVoluntaryRetirement(state))}
          >
            Retire &amp; View Dynasty Legacy Chronicle
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * Tier 1 Console Homestead Resident, Policy, Agriculture & Command Authority Board modal (`O`).
 */
export function HomesteadModal(): JSX.Element | null {
  const state = useUiSelector((s) => s.gameState);
  const modalsVer = useUiSelector((s) => s.domainVersions[PresentationDomain.Modals]);
  const settingsVersion = useUiSelector((s) => s.settingsVersion);
  const [activeTab, setActiveTab] = useState<HomesteadTabId>('residents');
  void modalsVer;
  void settingsVersion;

  if (!state || state.uiMode !== UIMode.Homestead) return null;
  const debugMode = getDebugModeEnabled();
  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return null;

  const settlement = resolveAreaSettlement(state, state.currentAreaId);
  const fertility = computeAreaFertilitySummary(state, state.currentAreaId);
  const currencyCfg = resolveCurrencyConfig(state);
  const policies = Object.values(resolveSettlementPolicies(state.campaign));
  const plots = Object.values(state.colonyState?.cropPlots ?? {}).filter((p) => p.areaId === state.currentAreaId);
  const pastures = Object.values(state.colonyState?.pastures ?? {}).filter((p) => p.areaId === state.currentAreaId);
  const crops = resolveCropDefinitions(state.campaign);
  const leaderSummary = getActiveCartridgeUI(state)?.getLeaderAuthoritySummary?.(state, playerId);
  const handleClose = (): void => queuePlayerIntent(createToggleHomesteadAction(playerId));

  return (
    <ModalShell
      title={
        settlement ? `Homestead Board — ${settlement.name} (Rank ${settlement.rank})` : 'Homestead & Command Board'
      }
      subtitle={
        debugMode
          ? `Territory Fertility: ${fertility.totalUsed} / ${fertility.totalCap} (Growth x${fertility.growthPenaltyMultiplier})`
          : `Territory Fertility: ${fertility.totalUsed} / ${fertility.totalCap} (${fertility.growthPenaltyMultiplier >= 1 ? 'Rich Soil' : fertility.growthPenaltyMultiplier >= FERTILITY_STRAINED_GROWTH_THRESHOLD ? 'Strained Soil' : 'Overfarmed Soil'})`
      }
      size="lg"
      onClose={handleClose}
      footer={
        <Button variant="primary" size="sm" onClick={handleClose}>
          Close
        </Button>
      }
    >
      <div style={{ marginBottom: '12px' }}>
        <Tabs
          tabs={HOMESTEAD_TABS}
          activeTabId={activeTab}
          ariaLabel="Homestead Board Sections"
          onSelectTab={(tabId): void => setActiveTab(tabId as HomesteadTabId)}
        />
      </div>

      {activeTab === 'residents' ? renderResidentsTab(state, playerId, debugMode) : null}

      {activeTab === 'policies' ? (
        <div className="ui-card-stack">
          <div className="ui-ledger-entry">
            <strong>{`Treasury: ${formatCurrency(settlement?.treasuryBaseUnits ?? 0, currencyCfg)}`}</strong>
            <span className="ui-dnd-card__sub">{`Unpaid Taxes: ${formatCurrency(settlement?.unpaidTaxBaseUnits ?? 0, currencyCfg)} • Missed Tax Cycles: ${settlement?.missedTaxCycles ?? 0}`}</span>
            {(settlement?.treasuryBaseUnits ?? 0) > 0 ? (
              <Button
                size="sm"
                variant="primary"
                onClick={(): void => commitHomesteadState(claimSettlementTreasury(state, playerId).state)}
              >
                Claim Treasury
              </Button>
            ) : null}
          </div>
          {policies.map((pol) => {
            const active = settlement?.activePolicies.includes(pol.id) ?? false;
            return (
              <div
                key={pol.id}
                className="ui-ledger-entry"
                style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
              >
                <div>
                  <strong>{pol.name}</strong>
                  <div className="ui-dnd-card__sub">{`${pol.description} (Min Rank ${pol.minSettlementRank})`}</div>
                </div>
                <Button
                  size="sm"
                  variant={active ? 'primary' : 'secondary'}
                  onClick={(): void => commitHomesteadState(toggleSettlementPolicy(state, pol.id).state)}
                >
                  {active ? 'Enabled' : 'Enable'}
                </Button>
              </div>
            );
          })}
        </div>
      ) : null}

      {activeTab === 'agriculture' ? (
        <div className="ui-card-stack">
          <div className="ui-ledger-entry">
            <strong>{`Active Crop Plots (${plots.length})`}</strong>
            {plots.map((plot) => (
              <div key={plot.plotKey} className="ui-dnd-card__sub">
                {`${plot.cropId ? (crops[plot.cropId]?.name ?? plot.cropId) : 'Fallow'} • ${formatDiegeticCropStatus(plot.growthProgress, plot.moisture, plot.strainQuality, plot.isMature, debugMode)}${debugMode ? ` @ (${plot.x},${plot.y})` : ''}`}
              </div>
            ))}
          </div>
          <div className="ui-ledger-entry">
            <strong>{`Pasture Zones (${pastures.length})`}</strong>
            {pastures.map((pas) => (
              <div key={pas.id} className="ui-dnd-card__sub">
                {`${pas.name} • Livestock: ${pas.assignedEntityIds.length} / ${pas.carryingCapacity} • Forage: ${formatDiegeticForageLevel(pas.forageLevel, debugMode)}`}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {activeTab === 'leadership' ? (
        <div className="ui-card-stack">
          {leaderSummary ? (
            <div className="ui-ledger-entry">
              <strong>{`${leaderSummary.title} — ${leaderSummary.scoreLabel}: ${leaderSummary.scoreValue}`}</strong>
              <div className="ui-dnd-card__sub">{`Cohort Max ECL: ${leaderSummary.cohortMaxEcl} • Followers: ${leaderSummary.activeFollowerCount}`}</div>
              {leaderSummary.breakdownLines.map((line: string) => (
                <div key={line} className="ui-dnd-card__sub">
                  {line}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'legacy' ? renderLegacyAndAmbitionsTab(state, playerId, debugMode) : null}
    </ModalShell>
  );
}
