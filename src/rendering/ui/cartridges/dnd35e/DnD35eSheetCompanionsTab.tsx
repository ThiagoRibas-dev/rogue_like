/**
 * @file D&D 3.5e Character Sheet Tab 3:
 * Companions, Familiars, Cohorts & Summons roster table.
 */

import type { JSX } from 'preact';
import { getComponent, resolveEntityDisplayName } from '../../../../core/ecs.ts';
import { evaluateDnD35eEntityDAG } from '../../../../rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { evaluateCohortEligibilityForMaster } from '../../../../rulesets/dnd35e/companions.ts';
import { resolveActorBreathWeaponModes } from '../../../../rulesets/dnd35e/families/dragon_tier_effects.ts';
import { aggregateProgressionChassis } from '../../../../rulesets/dnd35e/progression.ts';
import { getDnD35EntityData } from '../../../../rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../../rulesets/dnd35e/types/dnd35e_system.types.ts';
import { getPlayerCompanions } from '../../../../systems/companion_commands.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FighterComponent,
  type PositionComponent
} from '../../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../../types/game-state.types.ts';
import { Badge } from '../../primitives/DataDisplay.tsx';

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
 * Tab 3 of the D&D 3.5e Character Sheet: Companions, Familiars, Cohorts & Summons.
 */
export function DnD35eSheetCompanionsTab({ state, playerId }: DnD35eSheetCompanionsTabProps): JSX.Element {
  const companions = getPlayerCompanions(state, playerId);
  const pPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent | undefined;
  const masterDnd = getDnD35EntityData(state, playerId);
  const sys = getDnD35SystemContent(state.campaign) ?? undefined;

  return (
    <div className="ui-dnd-col">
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
                <th>Stance &amp; Status</th>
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
                    </td>
                    <td>
                      <Badge tone={stanceInfo.tone}>{stanceInfo.label}</Badge>
                      <div className="ui-dnd-card__sub">{distText}</div>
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
