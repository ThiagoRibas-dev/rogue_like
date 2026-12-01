import {
  DEFAULT_NEED_VALUE,
  MAX_NEED_VALUE,
  MIN_NEED_VALUE,
  NEED_ADJACENT_PROXIMITY_RADIUS,
  NEED_COMFORT_EXTREME_TEMP_DRAIN,
  NEED_COMFORT_FURNITURE_RECOVERY,
  NEED_COMFORT_IDEAL_FURNITURE_RECOVERY,
  NEED_CRITICAL_THRESHOLD,
  NEED_FAST_DECAY_PER_INTERVAL,
  NEED_HIGH_THRESHOLD,
  NEED_INJURED_HP_RATIO,
  NEED_LOW_THRESHOLD,
  NEED_REST_BED_RECOVERY,
  NEED_SAFETY_SAFE_RECOVERY,
  NEED_SAFETY_THREAT_DRAIN,
  NEED_SHELTER_INDOOR_RECOVERY,
  NEED_SOCIAL_ALLY_RECOVERY,
  NEED_STANDARD_DECAY_PER_INTERVAL,
  NEEDS_NEIGHBORHOOD_RADIUS,
  NeedRecoveryDriver,
  NeedTriggerComparison,
  ThoughtSlot
} from '../../constants/personality.constants.ts';
import { CHUNK_FLAG_OUTDOOR, DEFAULT_AMBIENT_TEMP_C } from '../../constants/world_chunk.constants.ts';
import { addComponent, getComponent, getEntitiesAtPosition } from '../../core/ecs.ts';
import { getMapZBounds, getTemperatureAt, getTileDefAt, isInMapBounds, isMultiZMap } from '../../map/map_accessor.ts';
import { assertNever } from '../../utils/assert.ts';
import { isHostile } from '../../utils/faction.ts';
import { packWorldCoord3D, worldToChunkCoord, worldToLocalIndex } from '../../utils/grid.ts';
import type { CampaignData, NeedDefinition } from '../../types/campaign.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type HungerComponent,
  type NeedMeterState,
  type NeedsComponent,
  type PositionComponent,
  type TagsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { addTimedThought, evaluateEntityPsychologyMood, resolveConfiguredThought } from './thoughts.system.ts';

const COMFORTABLE_TEMP_MIN_C = 12;
const COMFORTABLE_TEMP_MAX_C = 28;
const FREEZING_TEMP_C = 0;
const SCORCHING_TEMP_C = 40;
const DEFAULT_FALLBACK_DECAY_PER_INTERVAL = 1;

/** Seed canonical `NeedDefinition` registry providing baseline 6 needs and tag exemptions when campaign JSON omits overrides. */
export const DEFAULT_NEED_DEFINITIONS: Readonly<Record<string, NeedDefinition>> = {
  rest: {
    id: 'rest',
    label: 'Rest',
    defaultInitialValue: DEFAULT_NEED_VALUE,
    defaultDecayPerInterval: NEED_FAST_DECAY_PER_INTERVAL,
    enabledByDefault: true,
    exemptTagsAny: ['type:undead', 'type:construct'],
    optInTagsAny: [],
    recoveryDriver: NeedRecoveryDriver.NearbyTagRecovery,
    driverParams: {
      requiredTag: 'furniture:bed',
      proximityRadius: NEED_ADJACENT_PROXIMITY_RADIUS,
      recoveryRate: NEED_REST_BED_RECOVERY
    },
    thoughtTriggers: [
      {
        comparison: NeedTriggerComparison.Lte,
        threshold: NEED_CRITICAL_THRESHOLD,
        thoughtSlot: ThoughtSlot.Exhausted,
        fallbackSummary: 'Desperately exhausted'
      },
      {
        comparison: NeedTriggerComparison.Gte,
        threshold: NEED_HIGH_THRESHOLD,
        thoughtSlot: ThoughtSlot.WellRested,
        fallbackSummary: 'Feeling well rested'
      }
    ]
  },
  nourishment: {
    id: 'nourishment',
    label: 'Nourishment',
    defaultInitialValue: DEFAULT_NEED_VALUE,
    defaultDecayPerInterval: NEED_FAST_DECAY_PER_INTERVAL,
    enabledByDefault: true,
    exemptTagsAny: ['type:undead', 'type:construct'],
    optInTagsAny: [],
    recoveryDriver: NeedRecoveryDriver.HungerSync,
    thoughtTriggers: []
  },
  shelter: {
    id: 'shelter',
    label: 'Shelter',
    defaultInitialValue: DEFAULT_NEED_VALUE,
    defaultDecayPerInterval: NEED_STANDARD_DECAY_PER_INTERVAL,
    enabledByDefault: true,
    exemptTagsAny: [],
    optInTagsAny: [],
    recoveryDriver: NeedRecoveryDriver.OverheadShelter,
    driverParams: {
      recoveryRate: NEED_SHELTER_INDOOR_RECOVERY
    },
    thoughtTriggers: []
  },
  comfort: {
    id: 'comfort',
    label: 'Comfort',
    defaultInitialValue: DEFAULT_NEED_VALUE,
    defaultDecayPerInterval: NEED_STANDARD_DECAY_PER_INTERVAL,
    enabledByDefault: true,
    exemptTagsAny: ['type:undead', 'type:construct'],
    optInTagsAny: [],
    recoveryDriver: NeedRecoveryDriver.TemperatureBandFurniture,
    driverParams: {
      requiredTag: 'furniture:',
      proximityRadius: NEEDS_NEIGHBORHOOD_RADIUS,
      idealTempMinC: COMFORTABLE_TEMP_MIN_C,
      idealTempMaxC: COMFORTABLE_TEMP_MAX_C,
      extremeTempLowC: FREEZING_TEMP_C,
      extremeTempHighC: SCORCHING_TEMP_C,
      extremeTempDrain: NEED_COMFORT_EXTREME_TEMP_DRAIN,
      idealRecoveryRate: NEED_COMFORT_IDEAL_FURNITURE_RECOVERY,
      recoveryRate: NEED_COMFORT_FURNITURE_RECOVERY
    },
    thoughtTriggers: [
      {
        comparison: NeedTriggerComparison.Lte,
        threshold: NEED_LOW_THRESHOLD,
        thoughtSlot: ThoughtSlot.Uncomfortable,
        fallbackSummary: 'Uncomfortable surroundings'
      }
    ]
  },
  social: {
    id: 'social',
    label: 'Social',
    defaultInitialValue: DEFAULT_NEED_VALUE,
    defaultDecayPerInterval: NEED_STANDARD_DECAY_PER_INTERVAL,
    enabledByDefault: true,
    exemptTagsAny: ['type:construct'],
    optInTagsAny: [],
    recoveryDriver: NeedRecoveryDriver.NearbyAlly,
    driverParams: {
      recoveryRate: NEED_SOCIAL_ALLY_RECOVERY
    },
    thoughtTriggers: []
  },
  safety: {
    id: 'safety',
    label: 'Safety',
    defaultInitialValue: DEFAULT_NEED_VALUE,
    defaultDecayPerInterval: NEED_STANDARD_DECAY_PER_INTERVAL,
    enabledByDefault: true,
    exemptTagsAny: [],
    optInTagsAny: [],
    recoveryDriver: NeedRecoveryDriver.SafetyThreatOrHp,
    driverParams: {
      decayRate: NEED_SAFETY_THREAT_DRAIN,
      recoveryRate: NEED_SAFETY_SAFE_RECOVERY,
      injuredHpRatio: NEED_INJURED_HP_RATIO
    },
    thoughtTriggers: []
  }
};

/**
 * Resolves the active open `NeedDefinition` dictionary for `campaign` by merging:
 * `DEFAULT_NEED_DEFINITIONS` <- `campaign.needDefinitions` <- `campaign.rules.psychology.needDefinitions`.
 *
 * @param campaign Loaded campaign data.
 * @returns Merged dictionary of active `NeedDefinition` entries.
 */
export function resolveNeedDefinitions(campaign: Readonly<CampaignData>): Readonly<Record<string, NeedDefinition>> {
  return {
    ...DEFAULT_NEED_DEFINITIONS,
    ...campaign.needDefinitions,
    ...(campaign.rules.psychology?.needDefinitions ?? {})
  };
}

/**
 * Determines whether a `NeedDefinition` applies to an actor carrying `actorTags` based on
 * `exemptTagsAny`, `enabledByDefault`, and `optInTagsAny`.
 *
 * @param def Open need definition.
 * @param actorTags Semantic tags present on the actor (including `type:*` tags).
 * @returns `true` if the actor should track this need.
 */
export function isNeedEnabledForActor(def: Readonly<NeedDefinition>, actorTags: ReadonlyArray<string>): boolean {
  if (def.exemptTagsAny.some((tag) => actorTags.includes(tag))) {
    return false;
  }
  if (def.enabledByDefault) {
    return true;
  }
  return def.optInTagsAny.some((tag) => actorTags.includes(tag));
}

/**
 * Creates a `NeedsComponent` dynamically filtered by `resolveNeedDefinitions(campaign)` and `actorTags`
 * (e.g., skipping `nourishment`/`rest` for `type:undead`/`type:construct` and opting into custom needs).
 *
 * @param campaign Loaded campaign data.
 * @param actorTags Actor semantic tags (e.g. `template.tags`, `type:undead`).
 * @param initialOverrides Optional per-need initial value overrides.
 * @returns Initialized `NeedsComponent`.
 */
export function createNeedsComponentForActor(
  campaign: Readonly<CampaignData>,
  actorTags: ReadonlyArray<string>,
  initialOverrides?: Readonly<Record<string, number>>
): NeedsComponent {
  const defs = resolveNeedDefinitions(campaign);
  const decayMultipliers = campaign.rules.psychology?.needDecayMultipliers;
  const needs: Record<string, NeedMeterState> = {};

  for (const [id, def] of Object.entries(defs)) {
    const explicitlyOverridden = initialOverrides?.[id] !== undefined;
    if (!explicitlyOverridden && !isNeedEnabledForActor(def, actorTags)) continue;
    const rawVal = initialOverrides?.[id] ?? def.defaultInitialValue;
    needs[id] = {
      current: Math.max(MIN_NEED_VALUE, Math.min(MAX_NEED_VALUE, rawVal)),
      max: MAX_NEED_VALUE,
      decayPerInterval: def.defaultDecayPerInterval * (decayMultipliers?.[id] ?? 1)
    };
  }

  if (initialOverrides) {
    for (const [customId, customVal] of Object.entries(initialOverrides)) {
      if (needs[customId]) continue;
      needs[customId] = {
        current: Math.max(MIN_NEED_VALUE, Math.min(MAX_NEED_VALUE, customVal)),
        max: MAX_NEED_VALUE,
        decayPerInterval: DEFAULT_FALLBACK_DECAY_PER_INTERVAL * (decayMultipliers?.[customId] ?? 1)
      };
    }
  }

  return {
    type: ComponentType.Needs,
    needs
  };
}

/**
 * Creates a universal `NeedsComponent` initialized across `DEFAULT_NEED_DEFINITIONS`
 * (retained for backwards-compatible callers/fixtures without a `CampaignData` reference).
 */
export function createDefaultNeedsComponent(
  initialOverrides?: Readonly<Record<string, number>>,
  decayMultipliers?: Readonly<Record<string, number>>
): NeedsComponent {
  const needs: Record<string, NeedMeterState> = {};
  for (const [id, def] of Object.entries(DEFAULT_NEED_DEFINITIONS)) {
    const val = Math.max(MIN_NEED_VALUE, Math.min(MAX_NEED_VALUE, initialOverrides?.[id] ?? def.defaultInitialValue));
    needs[id] = {
      current: val,
      max: MAX_NEED_VALUE,
      decayPerInterval: def.defaultDecayPerInterval * (decayMultipliers?.[id] ?? 1)
    };
  }

  if (initialOverrides) {
    for (const [customId, customVal] of Object.entries(initialOverrides)) {
      if (needs[customId]) continue;
      needs[customId] = {
        current: Math.max(MIN_NEED_VALUE, Math.min(MAX_NEED_VALUE, customVal)),
        max: MAX_NEED_VALUE,
        decayPerInterval: DEFAULT_FALLBACK_DECAY_PER_INTERVAL * (decayMultipliers?.[customId] ?? 1)
      };
    }
  }

  return {
    type: ComponentType.Needs,
    needs
  };
}

/** Adjusts a single need meter on `entityId` clamped within `[0, max]`. */
export function satisfyActorNeed(state: GameState, entityId: EntityId, needId: string, delta: number): GameState {
  const comp = getComponent(state, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  if (!comp) return state;
  const meter = comp.needs[needId];
  if (!meter) return state;
  const nextVal = Math.max(MIN_NEED_VALUE, Math.min(meter.max, meter.current + delta));
  if (nextVal === meter.current) return state;
  return addComponent(state, entityId, {
    ...comp,
    needs: {
      ...comp.needs,
      [needId]: { ...meter, current: nextVal }
    }
  });
}

function hasOverheadShelter(state: Readonly<GameState>, x: number, y: number, z: number): boolean {
  const area = state.campaign.areas[state.currentAreaId];
  if (area && area.environmentType && area.environmentType !== 'outdoors') {
    return true;
  }
  if (isMultiZMap(state.map)) {
    const { maxZ } = getMapZBounds(state.map);
    if (z + 1 <= maxZ && isInMapBounds(state.map, x, y, z + 1)) {
      const aboveDef = getTileDefAt(state, x, y, z + 1);
      if (aboveDef && aboveDef.isOpenAir !== true) return true;
    }
  }
  const grid = state.map.chunkGrid;
  if (grid !== undefined) {
    const chunk = grid.chunks.get(
      packWorldCoord3D(worldToChunkCoord(x, grid.chunkSize), worldToChunkCoord(y, grid.chunkSize), z)
    );
    if (chunk) {
      const flag = chunk.flags[worldToLocalIndex(x, y, grid.chunkSize)] ?? 0;
      return (flag & CHUNK_FLAG_OUTDOOR) === 0;
    }
  }
  return false;
}

interface NearbyNeighborSnapshot {
  readonly chebDist: number;
  readonly tags: ReadonlyArray<string>;
}

function matchesTagRequirement(tags: ReadonlyArray<string>, requiredTag: string): boolean {
  if (requiredTag.endsWith(':')) {
    return tags.some((t) => t.startsWith(requiredTag));
  }
  return tags.includes(requiredTag);
}

function hasNearbyTaggedEntity(
  neighbors: ReadonlyArray<NearbyNeighborSnapshot>,
  requiredTag: string | undefined,
  maxDist: number
): boolean {
  if (!requiredTag) return false;
  return neighbors.some((n) => n.chebDist <= maxDist && matchesTagRequirement(n.tags, requiredTag));
}

function computeNeedDelta(
  def: NeedDefinition | undefined,
  meter: NeedMeterState,
  elapsedIntervals: number,
  ctx: {
    readonly state: Readonly<GameState>;
    readonly entityId: EntityId;
    readonly neighbors: ReadonlyArray<NearbyNeighborSnapshot>;
    readonly cellTemp: number;
    readonly sheltered: boolean;
    readonly nearAlly: boolean;
    readonly nearHostile: boolean;
    readonly hunger: HungerComponent | undefined;
    readonly fighter: FighterComponent | undefined;
  }
): { readonly nextCurrent: number } {
  const driverLiteral: `${NeedRecoveryDriver}` = def?.recoveryDriver ?? NeedRecoveryDriver.FlatDecay;
  const driver: NeedRecoveryDriver = driverLiteral as NeedRecoveryDriver;
  const params = def?.driverParams;
  let delta = -meter.decayPerInterval * elapsedIntervals;

  switch (driver) {
    case NeedRecoveryDriver.HungerSync: {
      if (ctx.hunger) {
        const maxSat = Math.max(1, ctx.state.campaign.rules.hunger.maxSatiation || 1000);
        const synced = Math.max(
          MIN_NEED_VALUE,
          Math.min(meter.max, Math.round((ctx.hunger.satiation / maxSat) * meter.max))
        );
        return { nextCurrent: synced };
      }
      break;
    }
    case NeedRecoveryDriver.NearbyTagRecovery: {
      const radius = params?.proximityRadius ?? NEED_ADJACENT_PROXIMITY_RADIUS;
      const recRate = params?.recoveryRate ?? NEED_REST_BED_RECOVERY;
      if (hasNearbyTaggedEntity(ctx.neighbors, params?.requiredTag, radius)) {
        delta = recRate * elapsedIntervals;
      }
      break;
    }
    case NeedRecoveryDriver.OverheadShelter: {
      if (ctx.sheltered) {
        delta = (params?.recoveryRate ?? NEED_SHELTER_INDOOR_RECOVERY) * elapsedIntervals;
      }
      break;
    }
    case NeedRecoveryDriver.TemperatureBandFurniture: {
      const extremeLow = params?.extremeTempLowC ?? FREEZING_TEMP_C;
      const extremeHigh = params?.extremeTempHighC ?? SCORCHING_TEMP_C;
      const idealLow = params?.idealTempMinC ?? COMFORTABLE_TEMP_MIN_C;
      const idealHigh = params?.idealTempMaxC ?? COMFORTABLE_TEMP_MAX_C;
      const radius = params?.proximityRadius ?? NEEDS_NEIGHBORHOOD_RADIUS;
      const nearFurniture = hasNearbyTaggedEntity(ctx.neighbors, params?.requiredTag ?? 'furniture:', radius);

      if (ctx.cellTemp < extremeLow || ctx.cellTemp > extremeHigh) {
        delta = -(params?.extremeTempDrain ?? NEED_COMFORT_EXTREME_TEMP_DRAIN) * elapsedIntervals;
      } else if (ctx.cellTemp >= idealLow && ctx.cellTemp <= idealHigh && nearFurniture) {
        delta = (params?.idealRecoveryRate ?? NEED_COMFORT_IDEAL_FURNITURE_RECOVERY) * elapsedIntervals;
      } else if (nearFurniture) {
        delta = (params?.recoveryRate ?? NEED_COMFORT_FURNITURE_RECOVERY) * elapsedIntervals;
      }
      break;
    }
    case NeedRecoveryDriver.NearbyAlly: {
      if (ctx.nearAlly) {
        delta = (params?.recoveryRate ?? NEED_SOCIAL_ALLY_RECOVERY) * elapsedIntervals;
      }
      break;
    }
    case NeedRecoveryDriver.SafetyThreatOrHp: {
      const hpRatio = params?.injuredHpRatio ?? NEED_INJURED_HP_RATIO;
      const injured = ctx.fighter !== undefined && ctx.fighter.hp < ctx.fighter.maxHp * hpRatio;
      if (ctx.nearHostile || injured) {
        delta = -(params?.decayRate ?? NEED_SAFETY_THREAT_DRAIN) * elapsedIntervals;
      } else {
        delta = (params?.recoveryRate ?? NEED_SAFETY_SAFE_RECOVERY) * elapsedIntervals;
      }
      break;
    }
    case NeedRecoveryDriver.FlatDecay:
      break;
    default:
      return assertNever(driver);
  }

  return {
    nextCurrent: Math.max(MIN_NEED_VALUE, Math.min(meter.max, Math.round(meter.current + delta)))
  };
}

/**
 * Evaluates all active actor needs using declarative `NeedDefinition` drivers (`resolveNeedDefinitions`),
 * neighborhood scanning, thermal bands, and threshold thought triggers.
 */
export function processActorNeedsTick(state: GameState, entityId: EntityId, elapsedIntervals = 1): GameState {
  const needsComp = getComponent(state, entityId, ComponentType.Needs) as NeedsComponent | undefined;
  const pos = getComponent(state, entityId, ComponentType.Position) as PositionComponent | undefined;
  if (!needsComp || !pos) return state;

  const z = pos.z ?? 0;
  const defs = resolveNeedDefinitions(state.campaign);
  const hunger = getComponent(state, entityId, ComponentType.Hunger) as HungerComponent | undefined;
  const fighter = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent | undefined;
  const cellTemp = getTemperatureAt(state.map, pos.x, pos.y, z) ?? DEFAULT_AMBIENT_TEMP_C;
  const sheltered = hasOverheadShelter(state, pos.x, pos.y, z);

  const neighbors: NearbyNeighborSnapshot[] = [];
  let nearAlly = false;
  let nearHostile = false;
  for (let dy = -NEEDS_NEIGHBORHOOD_RADIUS; dy <= NEEDS_NEIGHBORHOOD_RADIUS; dy++) {
    for (let dx = -NEEDS_NEIGHBORHOOD_RADIUS; dx <= NEEDS_NEIGHBORHOOD_RADIUS; dx++) {
      const ents = getEntitiesAtPosition(state, pos.x + dx, pos.y + dy, z);
      const chebDist = Math.max(Math.abs(dx), Math.abs(dy));
      for (const otherId of ents) {
        if (otherId === entityId) continue;
        const tags = (getComponent(state, otherId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
        neighbors.push({ chebDist, tags });
        if (getComponent(state, otherId, ComponentType.Actor) !== undefined) {
          if (isHostile(state, entityId, otherId)) nearHostile = true;
          else nearAlly = true;
        }
      }
    }
  }

  const nextNeeds: Record<string, NeedMeterState> = {};
  for (const [needId, meter] of Object.entries(needsComp.needs)) {
    const { nextCurrent } = computeNeedDelta(defs[needId], meter, elapsedIntervals, {
      state,
      entityId,
      neighbors,
      cellTemp,
      sheltered,
      nearAlly,
      nearHostile,
      hunger,
      fighter
    });
    nextNeeds[needId] = { ...meter, current: nextCurrent };
  }

  let nextState = addComponent(state, entityId, { ...needsComp, needs: nextNeeds });

  // Evaluate ambient thermal thoughts declaratively via any TemperatureBandFurniture need active/applicable to the actor
  const actorTags = (getComponent(nextState, entityId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
  const thermalNeedDef = Object.values(defs).find(
    (def) =>
      def.recoveryDriver === NeedRecoveryDriver.TemperatureBandFurniture &&
      (nextNeeds[def.id] !== undefined || isNeedEnabledForActor(def, actorTags))
  );
  if (thermalNeedDef) {
    const thermalParams = thermalNeedDef.driverParams;
    const freezeThresh = thermalParams?.extremeTempLowC ?? FREEZING_TEMP_C;
    const scorchThresh = thermalParams?.extremeTempHighC ?? SCORCHING_TEMP_C;
    if (cellTemp < freezeThresh) {
      nextState = addTimedThought(
        nextState,
        entityId,
        resolveConfiguredThought(nextState.campaign, ThoughtSlot.FreezingCold, 'Chilled to the bone')
      );
    } else if (cellTemp > scorchThresh) {
      nextState = addTimedThought(
        nextState,
        entityId,
        resolveConfiguredThought(nextState.campaign, ThoughtSlot.SwelteringHeat, 'Suffering in scorching heat')
      );
    }
  }

  // Evaluate declarative threshold-based thought triggers across all active needs
  for (const [needId, meter] of Object.entries(nextNeeds)) {
    const def = defs[needId];
    if (!def || def.thoughtTriggers.length === 0) continue;
    for (const trig of def.thoughtTriggers) {
      const triggered =
        trig.comparison === NeedTriggerComparison.Lte
          ? meter.current <= trig.threshold
          : meter.current >= trig.threshold;
      if (triggered) {
        nextState = addTimedThought(
          nextState,
          entityId,
          resolveConfiguredThought(nextState.campaign, trig.thoughtSlot, trig.fallbackSummary)
        );
      }
    }
  }

  return nextState;
}

/**
 * Runs one universal psychology evaluation tick (needs + thought decay + mood aggregation)
 * across all actors carrying `NeedsComponent` or `MemoryComponent`.
 */
export function processActorPsychologyTick(state: GameState, elapsedIntervals = 1): GameState {
  let nextState = state;
  for (const entityId of [...state.entities]) {
    if (getComponent(nextState, entityId, ComponentType.Needs) !== undefined) {
      nextState = processActorNeedsTick(nextState, entityId, elapsedIntervals);
    }
    if (getComponent(nextState, entityId, ComponentType.Memory) !== undefined) {
      nextState = evaluateEntityPsychologyMood(nextState, entityId);
    }
  }
  return nextState;
}
