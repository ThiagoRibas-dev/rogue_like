/**
 * @file D&D 3.5e Character Sheet Tab 3:
 * Companions, Familiars, Cohorts & Summons roster table.
 */

import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { COMMAND_GRANULARITY_TIER_LABELS } from '../../../../constants/command_authority.constants.ts';
import { getComponent } from '../../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../../core/ecs/ecs_display.ts';
import { setGameState } from '../../../../core/game-loop.ts';
import { markAllDomainsDirty, PresentationDomain } from '../../../../core/presentation_queue.ts';
import { evaluateDnD35eEntityDAG } from '../../../../rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  buildDnD35eLeaderAuthoritySummary,
  clearActorMountedCover,
  executeRideMountTask,
  pushAnimalCompanionOrder,
  resolveDnD35eCommandAuthorityProfile,
  trainAnimalCompanionTrick,
  trainAnimalGeneralPurpose
} from '../../../../rulesets/dnd35e/command_authority.ts';
import { evaluateCohortEligibilityForMaster } from '../../../../rulesets/dnd35e/companions.ts';
import { DND35E_COMMAND_AUTHORITY_MATRIX } from '../../../../rulesets/dnd35e/constants/leadership.constants.ts';
import { resolveActorBreathWeaponModes } from '../../../../rulesets/dnd35e/families/dragon_tier_effects.ts';
import { aggregateProgressionChassis } from '../../../../rulesets/dnd35e/progression.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { getPlayerCompanions } from '../../../../systems/companion_commands.system.ts';
import type {
  AnimalGeneralPurposeId,
  CommandTrickId,
  MountRideTaskId
} from '../../../../types/command_authority.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FighterComponent,
  type PositionComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { uiStore } from '../../core/ui_store.ts';
import { Button } from '../../primitives/Button.tsx';
import { Badge } from '../../primitives/DataDisplay.tsx';

const QUICK_RIDE_TASKS: ReadonlyArray<{ readonly id: MountRideTaskId; readonly label: string }> = [
  { id: 'guide_with_knees', label: 'Guide w/ Knees (DC 5)' },
  { id: 'fight_with_warhorse', label: 'Fight w/ Warhorse (DC 10)' },
  { id: 'cover', label: 'Mount Cover (+4 AC, DC 15)' },
  { id: 'attack_from_cover', label: 'Attack from Cover (+2 AC, DC 60)' },
  { id: 'spur_mount', label: 'Spur Mount (+10 ft, DC 15)' },
  { id: 'fast_mount_dismount', label: 'Fast Mount/Dismount (DC 20)' }
];

function commitCompanionSheetState(nextState: GameState): void {
  setGameState(nextState);
  markAllDomainsDirty();
  uiStore.syncFromPresenter(
    nextState,
    uiStore.getSnapshot().hasSave,
    new Set([PresentationDomain.Modals, PresentationDomain.HUD, PresentationDomain.Entities])
  );
}

function formatStance(stance?: string): {
  readonly label: string;
  readonly tone: 'danger' | 'info' | 'neutral' | 'warning';
} {
  switch (stance) {
    case 'aggressive':
      return { label: 'Aggressive', tone: 'danger' };
    case 'passive':
      return { label: 'Passive', tone: 'neutral' };
    case 'hold':
      return { label: 'Hold Position', tone: 'warning' };
    case 'defensive':
    default:
      return { label: 'Defensive', tone: 'info' };
  }
}

/** Props for `<DnD35eSheetCompanionsTab />`. */
export interface DnD35eSheetCompanionsTabProps {
  readonly state: GameState;
  readonly playerId: EntityId;
}

/**
 * Tab 3 of the D&D 3.5e Character Sheet: Companions, Familiars, Cohorts, Mounts & Handle Animal / Ride Controls.
 */
export function DnD35eSheetCompanionsTab({ state, playerId }: DnD35eSheetCompanionsTabProps): JSX.Element {
  const [selectedTrickByComp, setSelectedTrickByComp] = useState<Readonly<Record<number, CommandTrickId>>>({});
  const [selectedPurposeByComp, setSelectedPurposeByComp] = useState<Readonly<Record<number, AnimalGeneralPurposeId>>>(
    {}
  );

  const companions = getPlayerCompanions(state, playerId);
  const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent | undefined;
  const masterDnd = getDnD35EntityData(state, playerId);
  const sys = getDnD35SystemContent(state.campaign) ?? undefined;
  const leaderSummary = buildDnD35eLeaderAuthoritySummary(state, playerId);
  const allTricks = Object.values(DND35E_COMMAND_AUTHORITY_MATRIX.tricks);
  const allPurposes = Object.values(DND35E_COMMAND_AUTHORITY_MATRIX.generalPurposes);

  return (
    <div className="ui-dnd-col">
      <div className="ui-dnd-subbanner">{`Leadership & Command Authority (Score ${leaderSummary.scoreValue})`}</div>
      <div className="ui-dnd-card__sub" style={{ marginBottom: '8px' }}>
        {`Cohort Max ECL: ${leaderSummary.cohortMaxEcl} • Active Followers: ${leaderSummary.activeFollowerCount} (${
          leaderSummary.followerCapsByLevel
            .filter((t) => t.maxCount > 0)
            .map((t) => `L${t.level}: ${t.maxCount}`)
            .join(', ') || 'None'
        })`}
      </div>
      <div className="ui-dnd-subbanner">{`Companions & Summons (${companions.length})`}</div>
      {companions.length === 0 ? (
        <div className="ui-dnd-card__sub">No active animal companions, familiars, cohorts, or summons.</div>
      ) : (
        <div className="ui-dnd-table-scroll ui-dnd-table-scroll--tall">
          <table className="ui-dnd-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Chassis / ECL</th>
                <th>HP</th>
                <th>Defense &amp; Combat</th>
                <th>Stance, Authority &amp; Beast/Ride Actions</th>
              </tr>
            </thead>
            <tbody>
              {companions.map((compId) => {
                const fighter = getComponent(state, compId, ComponentType.Fighter) as FighterComponent | undefined;
                const link = getComponent(state, compId, ComponentType.ControllerLink) as
                  ControllerLinkComponent | undefined;
                const cPos = getComponent(state, compId, ComponentType.Position) as PositionComponent | undefined;
                const equip = getComponent(state, compId, ComponentType.Equipment) as EquipmentComponent | undefined;
                const dndData = getDnD35EntityData(state, compId);
                const dag = evaluateDnD35eEntityDAG(state, compId);
                const conMod = dag?.dagResult.effectiveAbilityModifiers.con ?? 0;
                const chassis = aggregateProgressionChassis(dndData.tracks, conMod, dndData.levelAdjustment ?? 0);
                const cohortLink = (masterDnd.companions ?? []).find((c) => c.entityId === compId);
                const isCohort = cohortLink?.tags.includes('cohort') || cohortLink?.effectiveCohortEcl !== undefined;
                const cohortCheck =
                  isCohort && sys ? evaluateCohortEligibilityForMaster(masterDnd, dndData, sys) : undefined;
                const bwModes = resolveActorBreathWeaponModes(dndData, sys).modes;
                const authProfile = resolveDnD35eCommandAuthorityProfile(state, playerId, compId);
                const activeGambits = (link?.gambits ?? []).filter((g) => g.enabled).length;
                const tricks = link?.trainedTricks ?? [];
                const gearLabels = Array.from(
                  new Set(
                    (equip?.slots ?? [])
                      .filter((s) => s.equippedItem !== null)
                      .map((s) => resolveEntityDisplayName(state, s.equippedItem!, ''))
                      .filter((lbl) => lbl.length > 0)
                  )
                );

                const name = resolveEntityDisplayName(state, compId, 'Companion');
                const trackDesc =
                  dndData.tracks.map((t) => `${t.trackId.toUpperCase()} ${t.levels} HD`).join(', ') ||
                  (dndData.raceId ? dndData.raceId.toUpperCase() : 'Ally');

                let distText = 'Present';
                if (pPos && cPos) {
                  const dist = Math.max(Math.abs(pPos.x - cPos.x), Math.abs(pPos.y - cPos.y));
                  distText = dist <= 1 ? 'Following (Adjacent)' : `Following (${dist} tiles)`;
                }

                const stanceInfo = formatStance(link?.stance);
                const effAcl = cohortCheck?.effectiveCohortEcl ?? cohortLink?.effectiveCohortEcl;
                const eclLabel =
                  effAcl !== undefined && effAcl < chassis.ecl
                    ? `ECL ${chassis.ecl} -> Cohort ACL ${effAcl} (Dragon Cohort)`
                    : effAcl !== undefined
                      ? `Cohort ACL ${effAcl}`
                      : `ECL ${chassis.ecl} (${chassis.totalHD} HD${(dndData.levelAdjustment ?? 0) > 0 ? ` + ${dndData.levelAdjustment} LA` : ''})`;

                const acVal = dag?.dagResult.acBreakdown.fullAC ?? fighter?.defense ?? 10;
                const touchAc = dag?.dagResult.acBreakdown.touchAC ?? 10;
                const ffAc = dag?.dagResult.acBreakdown.flatFootedAC ?? acVal;
                const prVal = dag?.dndData.powerResistance ?? dndData.powerResistance ?? 0;
                const savesStr = dag
                  ? `F +${dag.dagResult.saves.fort} / R +${dag.dagResult.saves.ref} / W +${dag.dagResult.saves.will}`
                  : '';

                const isBeastOrCompanion =
                  authProfile.requiresTricks ||
                  authProfile.isClassAnimalCompanion ||
                  (link?.tags ?? []).some((t) =>
                    ['animal_companion', 'tamed_beast', 'purchased_beast', 'domestic_beast', 'mount'].includes(t)
                  );
                const isMount =
                  authProfile.domains.mount !== 'none' ||
                  (link?.tags ?? []).some((t) => t === 'mount' || t === 'special_mount') ||
                  link?.generalPurpose === 'combat_riding' ||
                  link?.generalPurpose === 'riding';

                const availableTricks = allTricks.filter((tr) => !tricks.includes(tr.id));
                const activeTrickSelection =
                  selectedTrickByComp[compId] ?? (availableTricks[0]?.id as CommandTrickId | undefined) ?? 'attack';
                const activePurposeSelection =
                  selectedPurposeByComp[compId] ??
                  (link?.generalPurpose as AnimalGeneralPurposeId | undefined) ??
                  'combat_riding';
                const canUseBonusTrick = authProfile.isClassAnimalCompanion && tricks.length < authProfile.bonusTricks;
                const activeCover = link?.activeMountCoverMode ?? 'none';

                return (
                  <tr key={compId}>
                    <td>
                      <strong>{name}</strong>
                      <div className="ui-dnd-card__sub">
                        {dndData.alignment ? `${dndData.alignment} • ` : ''}
                        {dndData.sizeCategory.toUpperCase()}
                      </div>
                    </td>
                    <td>
                      <div>{trackDesc}</div>
                      <div className="ui-dnd-card__sub">
                        {eclLabel}
                        {cohortCheck && cohortCheck.maxAllowedCohortEcl > 0
                          ? ` • Cap ${cohortCheck.maxAllowedCohortEcl}`
                          : ''}
                      </div>
                    </td>
                    <td className="ui-dnd-mono">{fighter ? `${fighter.hp} / ${fighter.maxHp}` : '—'}</td>
                    <td>
                      <div className="ui-dnd-mono">
                        {`AC ${acVal} (T ${touchAc} / FF ${ffAc}) • BAB +${chassis.totalBab}`}
                      </div>
                      <div className="ui-dnd-card__sub">
                        {savesStr}
                        {prVal > 0 ? ` • PR ${prVal}` : ''}
                      </div>
                      {bwModes.length > 0 ? (
                        <div className="ui-dnd-card__sub">
                          {`Breath: ${bwModes.map((m) => m.name).join(', ')}${(dndData.breathCooldownRemainingRounds ?? 0) > 0 ? ` (CD ${dndData.breathCooldownRemainingRounds}r)` : ' (Ready)'}`}
                        </div>
                      ) : null}
                      {gearLabels.length > 0 ? (
                        <div className="ui-dnd-card__sub">{`Gear: ${gearLabels.join(', ')}`}</div>
                      ) : null}
                      {tricks.length > 0 || link?.generalPurpose !== undefined ? (
                        <div className="ui-dnd-card__sub">
                          {`Purpose: ${link?.generalPurpose ?? 'Custom'} • Tricks (${authProfile.usedTrickSlots}/${authProfile.maxTrickSlots}): ${tricks.join(', ')}${authProfile.isWarTrainedMount ? ' • War Mount' : ''}`}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        <Badge tone={stanceInfo.tone}>{stanceInfo.label}</Badge>
                        <Badge tone="info">{COMMAND_GRANULARITY_TIER_LABELS[authProfile.overallTier]}</Badge>
                        {link?.isMountedByController ? <Badge tone="warning">Mounted</Badge> : null}
                        {activeCover !== 'none' ? <Badge tone="warning">{`Cover: ${activeCover}`}</Badge> : null}
                      </div>
                      <div className="ui-dnd-card__sub">{`${distText} • Loyalty ${authProfile.loyalty}${activeGambits > 0 ? ` • ${activeGambits} Gambits` : ''}`}</div>

                      {isBeastOrCompanion ? (
                        <div
                          style={{
                            display: 'flex',
                            gap: '4px',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            marginTop: '4px'
                          }}
                        >
                          {availableTricks.length > 0 ? (
                            <>
                              <select
                                aria-label={`Handle Animal trick for ${name}`}
                                value={activeTrickSelection}
                                onChange={(e): void =>
                                  setSelectedTrickByComp((prev) => ({
                                    ...prev,
                                    [compId]: e.currentTarget.value as CommandTrickId
                                  }))
                                }
                              >
                                {availableTricks.map((tr) => (
                                  <option key={tr.id} value={tr.id}>
                                    {`${tr.name} (DC ${tr.trainDc})`}
                                  </option>
                                ))}
                              </select>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={(): void =>
                                  commitCompanionSheetState(
                                    trainAnimalCompanionTrick(state, playerId, compId, activeTrickSelection, {
                                      isBonusTrick: canUseBonusTrick
                                    }).state
                                  )
                                }
                              >
                                {canUseBonusTrick ? 'Bonus Trick' : 'Teach Trick'}
                              </Button>
                            </>
                          ) : null}
                          <select
                            aria-label={`General Purpose for ${name}`}
                            value={activePurposeSelection}
                            onChange={(e): void =>
                              setSelectedPurposeByComp((prev) => ({
                                ...prev,
                                [compId]: e.currentTarget.value as AnimalGeneralPurposeId
                              }))
                            }
                          >
                            {allPurposes.map((gp) => (
                              <option key={gp.id} value={gp.id}>
                                {`${gp.name} (DC ${gp.trainDc})`}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={(): void =>
                              commitCompanionSheetState(
                                trainAnimalGeneralPurpose(state, playerId, compId, activePurposeSelection).state
                              )
                            }
                          >
                            Train Purpose
                          </Button>
                          {authProfile.canPushUntrainedOrder || authProfile.requiresTricks ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={(): void =>
                                commitCompanionSheetState(pushAnimalCompanionOrder(state, playerId, compId).state)
                              }
                            >
                              Push (DC 25)
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {isMount ? (
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '4px' }}>
                          {QUICK_RIDE_TASKS.map((task) => {
                            const disabled = task.id === 'fight_with_warhorse' && !authProfile.isWarTrainedMount;
                            return (
                              <Button
                                key={task.id}
                                size="sm"
                                variant="secondary"
                                disabled={disabled}
                                onClick={(): void =>
                                  commitCompanionSheetState(
                                    executeRideMountTask(state, playerId, compId, task.id).state
                                  )
                                }
                              >
                                {task.label}
                              </Button>
                            );
                          })}
                          {activeCover !== 'none' ? (
                            <Button
                              size="sm"
                              variant="primary"
                              onClick={(): void =>
                                commitCompanionSheetState(clearActorMountedCover(state, playerId, compId))
                              }
                            >
                              Emerge from Cover
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
