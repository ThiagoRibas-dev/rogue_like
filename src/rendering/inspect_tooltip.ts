import { getComponent, getPlayerEntityId } from '../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../core/ecs/ecs_display.ts';
import { getEntitiesAtPosition } from '../core/ecs/ecs_spatial.ts';
import { getHoverState } from '../core/hover_state.ts';
import { getDebugModeEnabled } from '../core/settings.ts';
import {
  AttackDeliveryKind,
  FF_WARNING_COLOR_AMBER,
  FF_WARNING_COLOR_CRIMSON,
  FF_WARNING_CRITICAL_ALLY_COUNT
} from '../constants/friendly_fire.constants.ts';
import { getActiveRuleset } from '../rulesets/registry.ts';
import { evaluateTargetingModeFriendlyFire } from '../systems/combat/friendly_fire.ts';
import { getEffectiveWorldClockConfig } from '../systems/world_clock.system.ts';
import {
  ComponentType,
  type AttitudeTier,
  type ChronicleComponent,
  type ControllerLinkComponent,
  type FieldComponent,
  type FighterComponent,
  type ItemComponent,
  type LaborProfileComponent,
  type LockComponent,
  type MemoryComponent,
  type NeedsComponent,
  type NemesisComponent,
  type PortalComponent,
  type ShopComponent,
  type SocialGraphComponent,
  type StatusEffectsComponent,
  type StatusEffectPolarity
} from '../types/components.types.ts';
import type { ActiveEffectDisplayDTO } from '../types/ruleset.types.ts';
import type { EntityId, GameState } from '../types/game-state.types.ts';
import { formatTurnDurationCompact } from '../utils/duration.ts';
import { getFluidByteAt, getTemperatureAt, getTileAt, isMultiZMap } from '../map/map_accessor.ts';
import { unpackFluidCell } from '../systems/physics/fluid_codec.ts';
import { formatDesignationKey } from '../systems/labor/designation.system.ts';
import { findStockpileAtCoord } from '../systems/labor/stockpile.system.ts';
import { DEFAULT_AMBIENT_TEMP_C } from '../constants/world_chunk.constants.ts';
import {
  FACET_DOMINANT_HIGH_THRESHOLD,
  FACET_DOMINANT_LOW_THRESHOLD,
  NEED_LOW_THRESHOLD
} from '../constants/personality.constants.ts';
import {
  BOND_ROLE_TAG_SECRET,
  InterpersonalQuadrant,
  MAX_TOOLTIP_KEY_MOTIVES,
  MAX_TOOLTIP_THIRD_PARTY_BONDS
} from '../constants/social.constants.ts';
import { evaluateActorSocialInsight, resolveEffectiveActorAttitude } from '../systems/social/opinion_calculator.ts';
import { getDirectedSocialEdge } from '../systems/social/social_graph.system.ts';
import { resolveInspirationKinds, resolveMentalBreakKinds } from '../systems/psychology/thoughts.system.ts';
import { resolveCompanionStanceProfile } from '../utils/companion_profiles.ts';
import { getEffectiveStats } from '../utils/stats.ts';
import { resolveActiveViewZ, resolveRenderedCellZAt } from './camera.ts';
import {
  formatDiegeticDurationState,
  formatDiegeticFacetTrait,
  formatDiegeticLowNeed,
  formatDiegeticMood,
  formatDiegeticPatience,
  formatDiegeticStress,
  formatDiegeticTask
} from './diegetic_descriptors.ts';
import type { InspectSectionDTO, InspectTooltipDTO } from './viewport_snapshot.types.ts';

export { resolveEntityDisplayName };

const INSPECT_POLARITY_COLORS: Readonly<Record<StatusEffectPolarity, string>> = {
  buff: '#2ed573',
  debuff: '#ff4757',
  mixed: '#a855f7',
  neutral: '#f1c40f'
};

function collectInspectActiveEffects(state: GameState, entityId: EntityId): ReadonlyArray<ActiveEffectDisplayDTO> {
  const activeRuleset = getActiveRuleset(state);
  if (activeRuleset.projectActiveEffects) {
    return activeRuleset.projectActiveEffects(state, entityId);
  }
  const statuses = getComponent(state, entityId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  return (statuses?.activeEffects ?? []).map((eff) => {
    const def = state.campaign.status[eff.effectId];
    const polarity: StatusEffectPolarity = eff.polarity ?? (def?.detrimental ? 'debuff' : 'neutral');
    const summary = eff.summary ?? def?.description;
    return {
      id: eff.effectId,
      label: eff.displayName ?? def?.name ?? eff.effectId,
      polarity,
      durationTurns: eff.duration,
      ...(eff.isPermanent === true ? { isPermanent: true } : {}),
      ...(summary ? { summary } : {})
    };
  });
}

/** Default patience threshold when none is explicitly set on a MemoryComponent. */
const DEFAULT_PATIENCE_THRESHOLD = 5;

const ATTITUDE_TOOLTIP_COLORS: Readonly<Record<AttitudeTier, string>> = {
  hostile: '#ff4757',
  unfriendly: '#fb923c',
  indifferent: '#cbd5e1',
  neutral: '#cbd5e1',
  friendly: '#2ed573',
  helpful: '#38bdf8'
};

function formatSocialTitleLabel(raw: string): string {
  return raw
    .split('_')
    .filter((seg) => seg.length > 0)
    .map((seg) => seg.charAt(0).toUpperCase() + seg.slice(1))
    .join(' ');
}

/**
 * Appends strictly diegetic, Cartridge-gated social inspection rows for a non-player actor:
 * Disposition (effective Attitude), optional Quadrant Impression (Sense Motive / discovered),
 * direct Bonds, optional Key Motives (labels only, zero numbers), and visible third-party Kin / Ties.
 */
function appendActorSocialInspectSections(state: GameState, entityId: EntityId, sections: InspectSectionDTO[]): void {
  const playerId = getPlayerEntityId(state);
  if (playerId === undefined || playerId === entityId) return;

  const isSocialActor =
    getComponent(state, entityId, ComponentType.Actor) !== undefined ||
    getComponent(state, entityId, ComponentType.Fighter) !== undefined ||
    getComponent(state, entityId, ComponentType.Attitude) !== undefined ||
    getComponent(state, entityId, ComponentType.SocialGraph) !== undefined;
  if (!isSocialActor) return;

  const effective = resolveEffectiveActorAttitude(state, entityId, playerId);
  const insight = evaluateActorSocialInsight(state, playerId, entityId);

  if (insight.canSeeDisposition) {
    const attitudeTitle = formatSocialTitleLabel(effective.attitude === 'neutral' ? 'indifferent' : effective.attitude);
    const floorSuffix =
      effective.magicFloorApplied !== undefined && effective.magicFloorLabel ? ` (${effective.magicFloorLabel})` : '';
    sections.push({
      type: 'stat',
      label: 'Disposition',
      value: `${attitudeTitle}${floorSuffix}`,
      color: ATTITUDE_TOOLTIP_COLORS[effective.attitude]
    });
  }

  if (insight.canSeeQuadrantImpression && effective.opinion.quadrant !== InterpersonalQuadrant.Neutral) {
    sections.push({
      type: 'stat',
      label: 'Impression',
      value: effective.opinion.diegeticImpression,
      color: '#a78bfa'
    });
  }

  const directEdge = getDirectedSocialEdge(state, entityId, playerId);
  if (directEdge && directEdge.bonds.length > 0) {
    const bondNames = directEdge.bonds.map((b) => formatSocialTitleLabel(b.bondKind)).join(', ');
    sections.push({
      type: 'stat',
      label: 'Bonds',
      value: bondNames,
      color: '#38bdf8'
    });
  }

  if (insight.canSeeKeyMotives && effective.opinion.breakdown.length > 0) {
    const topMotiveLabels = [...effective.opinion.breakdown]
      .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
      .slice(0, MAX_TOOLTIP_KEY_MOTIVES)
      .map((item) => item.label);
    if (topMotiveLabels.length > 0) {
      sections.push({
        type: 'desc',
        value: `Key Motives: ${topMotiveLabels.join(', ')}`,
        color: '#93c5fd'
      });
    }
  }

  const socialGraph = getComponent(state, entityId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  if (socialGraph) {
    const visibleTies: string[] = [];
    for (const edge of Object.values(socialGraph.edges)) {
      if (edge.targetEntityId === playerId || edge.bonds.length === 0) continue;
      const isDiscoveredTarget = insight.discoveredThirdPartyTargetIds.includes(edge.targetEntityId);
      const visibleBonds = edge.bonds.filter((bond) => {
        const isSecret = (bond.roleTags ?? []).includes(BOND_ROLE_TAG_SECRET);
        if (isSecret) return isDiscoveredTarget;
        return insight.canSeePublicThirdPartyBonds || isDiscoveredTarget;
      });
      if (visibleBonds.length === 0) continue;

      const targetLabel = edge.targetMemorial
        ? `${edge.targetMemorial.displayName} (Deceased)`
        : resolveEntityDisplayName(state, edge.targetEntityId);
      const bondLabel = visibleBonds.map((b) => formatSocialTitleLabel(b.bondKind)).join('/');
      visibleTies.push(`${bondLabel}: ${targetLabel}`);
      if (visibleTies.length >= MAX_TOOLTIP_THIRD_PARTY_BONDS) break;
    }

    if (visibleTies.length > 0) {
      sections.push({
        type: 'desc',
        value: `Kin / Ties: ${visibleTies.join('; ')}`,
        color: '#94a3b8'
      });
    }
  }
}

/**
 * Appends component-reactive inspection sections for a single entity onto `sections`.
 *
 * @param state The current GameState.
 * @param entityId The inspected entity ID.
 * @param sections Mutable array of InspectSectionDTOs being constructed.
 */
function appendEntityComponentSections(state: GameState, entityId: EntityId, sections: InspectSectionDTO[]): void {
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  if (fighter) {
    const activeRuleset = getActiveRuleset(state);
    const customStats = activeRuleset.projectInspectStats?.(state, entityId);
    if (customStats && customStats.length > 0) {
      for (const stat of customStats) {
        sections.push({
          type: 'stat',
          label: stat.label,
          value: stat.value,
          ...(stat.color !== undefined ? { color: stat.color } : {})
        });
      }
    } else {
      const stats = getEffectiveStats(state, entityId);
      sections.push({ type: 'stat', label: 'HP', value: `${fighter.hp}/${stats.maxHp}` });
      sections.push({ type: 'stat', label: 'ATK', value: `${stats.attack}` });
      sections.push({ type: 'stat', label: 'DEF', value: `${stats.defense}` });
    }
  }

  const item = getComponent(state, entityId, ComponentType.Item) as ItemComponent | undefined;
  if (item) {
    const itemDef = state.campaign.items[item.itemId];
    if (itemDef?.description && state.identifiedItems.has(item.itemId)) {
      sections.push({ type: 'desc', value: itemDef.description });
    }
  }

  const field = getComponent(state, entityId, ComponentType.Field) as FieldComponent | undefined;
  if (field) {
    const fieldDef = state.campaign.fields[field.fieldType];
    if (fieldDef?.damagePerTurn) {
      sections.push({ type: 'stat', label: 'Damage/Turn', value: `${fieldDef.damagePerTurn}`, color: '#ff4444' });
    }
  }

  const portal = getComponent(state, entityId, ComponentType.Portal) as PortalComponent | undefined;
  if (portal) {
    const targetAreaName = state.campaign.areas[portal.targetAreaId]?.name ?? portal.targetAreaId;
    sections.push({ type: 'stat', label: 'Destination', value: targetAreaName });
  }

  const lock = getComponent(state, entityId, ComponentType.Lock) as LockComponent | undefined;
  if (lock) {
    const lockStateLabel = lock.jammed ? 'Jammed' : lock.locked ? 'Locked' : 'Unlocked';
    sections.push({
      type: 'stat',
      label: 'Status',
      value: lockStateLabel,
      color: lock.locked || lock.jammed ? '#e6a23c' : '#2ed573'
    });
  }

  const shop = getComponent(state, entityId, ComponentType.Shop) as ShopComponent | undefined;
  if (shop) {
    sections.push({ type: 'stat', label: 'Merchant Stock', value: `${shop.inventory.length} items` });
  }

  const debugMode = getDebugModeEnabled();
  const memory = getComponent(state, entityId, ComponentType.Memory) as MemoryComponent | undefined;
  if (memory) {
    if (memory.stress !== undefined && memory.stress > 0) {
      const stressDisplay = formatDiegeticStress(memory.stress, debugMode);
      sections.push({ type: 'stat', label: 'Stress', value: stressDisplay.label, color: stressDisplay.color });
    }
    if (memory.facets) {
      const dominant = Object.entries(memory.facets).filter(
        ([_, v]) => v >= FACET_DOMINANT_HIGH_THRESHOLD || v <= FACET_DOMINANT_LOW_THRESHOLD
      );
      if (dominant.length > 0) {
        sections.push({
          type: 'desc',
          value: 'Traits: ' + dominant.map(([k, v]) => formatDiegeticFacetTrait(k, v, debugMode)).join(', '),
          color: '#ff6666'
        });
      }
    }

    if (debugMode) {
      sections.push({
        type: 'stat',
        label: 'Talk/Trd/Intm/Hlp/Btr',
        value: `${memory.timesTalked ?? 0}/${memory.timesTraded ?? 0}/${memory.timesIntimidated ?? 0}/${memory.timesHelped ?? 0}/${memory.timesBetrayed ?? 0}`,
        color: '#8888ff'
      });
    }

    const threshold = memory.patienceThreshold ?? DEFAULT_PATIENCE_THRESHOLD;
    const remainingPatience = threshold - (memory.timesTalked ?? 0);
    sections.push({
      type: 'stat',
      label: 'Patience',
      value: formatDiegeticPatience(remainingPatience, threshold, debugMode)
    });

    if ((memory.annoyedDuration ?? 0) > 0) {
      sections.push({
        type: 'desc',
        value: formatDiegeticDurationState('annoyed', memory.annoyedDuration ?? 0, debugMode),
        color: '#ffaa00'
      });
    }
    if ((memory.gratefulDuration ?? 0) > 0) {
      sections.push({
        type: 'desc',
        value: formatDiegeticDurationState('grateful', memory.gratefulDuration ?? 0, debugMode),
        color: '#00ffaa'
      });
    }

    const knowledgeKeys = Object.keys(memory.knowledge ?? {});
    if (debugMode && knowledgeKeys.length > 0) {
      sections.push({ type: 'desc', value: 'Knowledge: ' + knowledgeKeys.join(', '), color: '#55ff55' });
    }
    if (memory.mood !== undefined && memory.moodTier !== undefined) {
      const moodDisplay = formatDiegeticMood(memory.moodTier, memory.mood, debugMode);
      sections.push({ type: 'stat', label: 'Mood', value: moodDisplay.label, color: moodDisplay.color });
    }
    if (memory.activeInspiration) {
      const inspLabel =
        resolveInspirationKinds(state.campaign)[memory.activeInspiration.kind]?.label ??
        memory.activeInspiration.kind.replace(/_/g, ' ');
      sections.push({
        type: 'desc',
        value: `Inspired: ${inspLabel}`,
        color: '#38bdf8'
      });
    }
    if (memory.activeMentalBreak) {
      const breakLabel =
        resolveMentalBreakKinds(state.campaign)[memory.activeMentalBreak.kind]?.label ??
        memory.activeMentalBreak.kind.replace(/_/g, ' ');
      sections.push({
        type: 'desc',
        value: `Mental Break: ${breakLabel}`,
        color: '#ff4757'
      });
    }
  }

  const needs = getComponent(state, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  if (needs) {
    const lowNeeds = Object.entries(needs.needs)
      .filter(([, m]) => m.current <= NEED_LOW_THRESHOLD)
      .map(([k, m]) => formatDiegeticLowNeed(k, m.current, debugMode));
    if (lowNeeds.length > 0) {
      sections.push({ type: 'stat', label: 'Low Needs', value: lowNeeds.join(', '), color: '#fb923c' });
    }
  }

  const laborProfile = getComponent(state, entityId, ComponentType.LaborProfile) as LaborProfileComponent | undefined;
  if (laborProfile) {
    if (laborProfile.occupationId) {
      const occLabel = state.campaign.occupations[laborProfile.occupationId]?.label ?? laborProfile.occupationId;
      const hobbyPart = laborProfile.hobbyId ? ` (${laborProfile.hobbyId})` : '';
      sections.push({
        type: 'stat',
        label: 'Role',
        value: `${occLabel}${hobbyPart}`,
        color: '#93c5fd'
      });
    }
    if (laborProfile.activeJob) {
      sections.push({
        type: 'stat',
        label: 'Task',
        value: formatDiegeticTask(
          laborProfile.activeJob.kind,
          laborProfile.activeJob.targetCoord.x,
          laborProfile.activeJob.targetCoord.y,
          debugMode
        ),
        color: '#a3e635'
      });
    }
  }

  const nemesis = getComponent(state, entityId, ComponentType.Nemesis) as NemesisComponent | undefined;
  if (nemesis) {
    const rankDef = state.campaign.nemesisHierarchies[nemesis.hierarchyId]?.ranks.find(
      (r) => r.rankId === nemesis.rankId
    );
    if (rankDef) {
      sections.push({ type: 'desc', value: `${rankDef.displayName} (Tier ${nemesis.tier})`, color: '#f1c40f' });
    }
  }

  const isActor = getComponent(state, entityId, ComponentType.Actor) !== undefined;
  if (fighter || isActor) {
    const activeRuleset = getActiveRuleset(state);
    if (activeRuleset.projectInspectLoreLines) {
      for (const loreLine of activeRuleset.projectInspectLoreLines(state, entityId)) {
        sections.push({ type: 'desc', value: loreLine.value, color: loreLine.color });
      }
    }
    const clock = getEffectiveWorldClockConfig(state);
    const activeEffects = collectInspectActiveEffects(state, entityId);
    for (const eff of activeEffects) {
      const stageParts = [eff.stageLabel, eff.lockLabel].filter(
        (part): part is string => part !== undefined && part.length > 0
      );
      const stageText = stageParts.length > 0 ? ` [${stageParts.join(' • ')}]` : '';
      const durText =
        stageParts.length === 0 && (eff.durationTurns !== undefined || eff.isPermanent === true)
          ? ` (${formatTurnDurationCompact(eff.durationTurns ?? 0, eff.isPermanent, clock)})`
          : '';
      const summaryText = eff.summary ? `: ${eff.summary}` : '';
      sections.push({
        type: 'desc',
        value: `${eff.label}${stageText}${durText}${summaryText}`,
        color: eff.color ?? INSPECT_POLARITY_COLORS[eff.polarity]
      });
    }
  }

  appendActorSocialInspectSections(state, entityId, sections);

  const controllerLink = getComponent(state, entityId, ComponentType.ControllerLink) as
    ControllerLinkComponent | undefined;
  if (controllerLink) {
    const stanceProfile = resolveCompanionStanceProfile(controllerLink.stance);
    sections.push({
      type: 'stat',
      label: 'Stance',
      value: stanceProfile.shortLabel,
      color: '#88ccff'
    });
    if (controllerLink.commandTargetId !== undefined) {
      sections.push({
        type: 'stat',
        label: 'Target',
        value: resolveEntityDisplayName(state, controllerLink.commandTargetId),
        color: '#ffaa44'
      });
    }
  }

  const chronicle = getComponent(state, entityId, ComponentType.Chronicle) as ChronicleComponent | undefined;
  if (chronicle && chronicle.scars.length > 0) {
    sections.push({ type: 'desc', value: `Scars: ${chronicle.scars.join(', ')}`, color: '#e74c3c' });
  }
  if (chronicle && chronicle.eventExcerpts.length > 0) {
    const latestEventId = chronicle.eventExcerpts[chronicle.eventExcerpts.length - 1];
    const latestEvent = state.historicalLedger.find((e) => e.id === latestEventId);
    if (latestEvent && latestEvent.summary) {
      sections.push({ type: 'desc', value: `Latest: ${latestEvent.summary}`, color: '#bdc3c7' });
    }
  }
}

/**
 * Builds the presentational inspect tooltip DTO from inspectMode or transient pointer hover state.
 */
export function buildInspectTooltip(
  state: GameState,
  cameraX: number,
  cameraY: number,
  viewportW: number,
  viewportH: number
): InspectTooltipDTO {
  const hovered = getHoverState().hoveredTile;
  const isKeyboardInspect = Boolean(state.inspectMode?.active);
  const ix = isKeyboardInspect ? state.inspectMode!.x : hovered?.x;
  const iy = isKeyboardInspect ? state.inspectMode!.y : hovered?.y;

  if (ix === undefined || iy === undefined) {
    return { active: false, vx: 0, vy: 0, sections: [] };
  }

  const vx = ix - cameraX;
  const vy = iy - cameraY;

  if (vx < 0 || vx >= viewportW || vy < 0 || vy >= viewportH) {
    return { active: false, vx, vy, sections: [] };
  }

  const baseZ = isKeyboardInspect ? (state.inspectMode?.z ?? 0) : resolveActiveViewZ(state);
  const viewZ = isKeyboardInspect ? baseZ : resolveRenderedCellZAt(state, ix, iy, baseZ).z;
  const tile = getTileAt(state.map, ix, iy, viewZ);
  if (!tile || (!tile.explored && !state.map.isFullyExplored)) {
    return { active: false, vx, vy, sections: [] };
  }

  const sections: InspectSectionDTO[] = [];
  if (state.targetingMode?.active) {
    const exposure = evaluateTargetingModeFriendlyFire(state);
    if (exposure && (exposure.allyIds.length > 0 || exposure.neutralIds.length > 0 || exposure.hitsSelf)) {
      const allyCount = exposure.allyIds.length;
      const neutralCount = exposure.neutralIds.length;
      const critical = exposure.hitsSelf || allyCount >= FF_WARNING_CRITICAL_ALLY_COUNT;
      const contextLabel = exposure.deliveryKind === AttackDeliveryKind.LineOfFire ? 'in line of fire' : 'in blast';
      const parts: string[] = [];
      if (allyCount > 0) parts.push(`${allyCount} ${allyCount === 1 ? 'ally' : 'allies'}`);
      if (neutralCount > 0) parts.push(`${neutralCount} ${neutralCount === 1 ? 'neutral' : 'neutrals'}`);
      if (exposure.hitsSelf) parts.push('yourself');
      sections.push({
        type: 'desc',
        value: `⚠ Friendly Fire: ${parts.join(' + ')} ${contextLabel}`,
        color: critical ? FF_WARNING_COLOR_CRIMSON : FF_WARNING_COLOR_AMBER
      });
    }
  }
  const entitiesAt = getEntitiesAtPosition(state, ix, iy, viewZ);

  const sortedEntities = [...entitiesAt].sort((a, b) => {
    const aActor = getComponent(state, a, ComponentType.Actor) ? 1 : 0;
    const bActor = getComponent(state, b, ComponentType.Actor) ? 1 : 0;
    return bActor - aActor;
  });

  let primaryEntityTemplateId: string | undefined;
  for (const entityId of sortedEntities) {
    const renderable = getComponent(state, entityId, ComponentType.Renderable);
    if (!renderable) continue;

    if (primaryEntityTemplateId === undefined) {
      const tplComp = getComponent(state, entityId, ComponentType.Template);
      if (tplComp && typeof tplComp.templateId === 'string' && state.campaign.entities[tplComp.templateId]) {
        primaryEntityTemplateId = tplComp.templateId;
      }
    }

    const displayName = resolveEntityDisplayName(state, entityId);
    sections.push({
      type: 'header',
      value: `${renderable.glyph} ${displayName}`
    });

    appendEntityComponentSections(state, entityId, sections);
  }

  if (sections.length === 0) {
    const tileDef = state.campaign.tiles[tile.tileId];
    if (tileDef) {
      const formattedName = tile.tileId
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
      sections.push({
        type: 'header',
        value: isMultiZMap(state.map)
          ? `${tileDef.glyph} ${formattedName} (Z:${viewZ})`
          : `${tileDef.glyph} ${formattedName}`
      });
    }
  }

  const fluid = unpackFluidCell(getFluidByteAt(state.map, ix, iy, viewZ));
  if (fluid.depth > 0 && fluid.kind !== 'none') {
    sections.push({
      type: 'stat',
      label: 'Fluid',
      value: `${fluid.depth}/7 ${fluid.kind}`,
      color: fluid.kind === 'magma' ? '#fb923c' : '#38bdf8'
    });
  }
  const cellTemp = getTemperatureAt(state.map, ix, iy, viewZ);
  if (cellTemp !== DEFAULT_AMBIENT_TEMP_C) {
    sections.push({
      type: 'stat',
      label: 'Temp',
      value: `${cellTemp}°C`,
      color: cellTemp > 40 ? '#fb923c' : cellTemp <= 0 ? '#7dd3fc' : '#cbd5e1'
    });
  }
  const desig = state.colonyState?.designations[formatDesignationKey(state.currentAreaId, ix, iy, viewZ)];
  if (desig) {
    sections.push({ type: 'stat', label: 'Designation', value: desig.kind, color: '#facc15' });
  }
  const zone = findStockpileAtCoord(state, ix, iy, viewZ);
  if (zone) {
    sections.push({ type: 'stat', label: 'Stockpile', value: zone.name, color: '#94a3b8' });
  }

  if (sections.length === 0) {
    sections.push({
      type: 'desc',
      value: 'Nothing inspected.'
    });
  }

  return {
    active: true,
    showFloatingBox: isKeyboardInspect,
    vx,
    vy,
    sections,
    ...(primaryEntityTemplateId ? { entityTemplateId: primaryEntityTemplateId } : {}),
    ...(state.currentAreaId ? { areaId: state.currentAreaId } : {})
  };
}
