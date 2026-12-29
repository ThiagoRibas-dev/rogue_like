import { z } from 'zod';
import {
  DEFAULT_ACTIVE_RADIUS_CHUNKS,
  DEFAULT_ACTIVE_RADIUS_Z,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_PREFETCH_RADIUS_CHUNKS,
  DEFAULT_SPAWN_CLEARING_RADIUS,
  DEFAULT_STREAMING_WORLD_SEED,
  MAX_ACTIVE_RADIUS_CHUNKS,
  MAX_ACTIVE_RADIUS_Z,
  MAX_CHUNK_SIZE,
  MAX_EVICT_RADIUS_CHUNKS,
  MAX_PREFETCH_RADIUS_CHUNKS,
  MAX_SPAWN_CLEARING_RADIUS,
  MIN_ACTIVE_RADIUS_CHUNKS,
  MIN_ACTIVE_RADIUS_Z,
  MIN_CHUNK_SIZE,
  MIN_EVICT_RADIUS_CHUNKS,
  MIN_PREFETCH_RADIUS_CHUNKS,
  MIN_SPAWN_CLEARING_RADIUS
} from '../../constants/world_chunk.constants.ts';
import { withEditorMeta, zColor, zRef, zRefArray, zTagArray } from '../editor_metadata.types.ts';

/** Zod enum for faction stances. */
export const FactionRelationEnum = z.enum(['hostile', 'neutral', 'friendly']);
/** Inferred type representing a faction stance. */
export type FactionRelation = z.infer<typeof FactionRelationEnum>;

/** Zod enum for declarative vertical tile traversal connectors (ramps, stairs, ladders). */
export const VerticalLinkKindEnum = z.enum(['ramp', 'stairs_up', 'stairs_down', 'stairs_both', 'ladder']);
/** Inferred type representing a vertical tile link. */
export type VerticalLinkKind = z.infer<typeof VerticalLinkKindEnum>;

/** Declarative surface material layer on a tile (`M219`). */
export const SurfaceLayerConfigSchema = z.object({
  material: z.string().min(1),
  depthInches: z.number().nonnegative().default(1)
});
/** Inferred type for a tile surface layer configuration. */
export type SurfaceLayerConfig = z.infer<typeof SurfaceLayerConfigSchema>;

/** Trigger mode for declarative environmental affliction hazards on tiles, areas, and fields. */
export const EnvironmentalHazardTriggerEnum = z.enum(['periodic_tick', 'damage_exceeds_con']);
/** Inferred type for environmental hazard trigger modes. */
export type EnvironmentalHazardTrigger = z.infer<typeof EnvironmentalHazardTriggerEnum>;

/** Declarative environmental hazard configuration attachable to tiles or areas. */
export const EnvironmentalHazardConfigSchema = z.object({
  payloadId: z.string().min(1),
  vector: z.string().min(1).optional(),
  dc: z.number().int().positive().optional(),
  intervalTurns: z.number().int().positive().optional(),
  trigger: EnvironmentalHazardTriggerEnum.default('periodic_tick')
});
/** Inferred type for a declarative environmental hazard configuration. */
export type EnvironmentalHazardConfig = z.infer<typeof EnvironmentalHazardConfigSchema>;

/** Zod schema for declarative tile visual obscurement (e.g., foliage, undergrowth, smoke, magical mist). */
export const TileObscurementProfileSchema = z.object({
  kind: z.enum(['natural_physical', 'magical_visual']).default('natural_physical'),
  closeRangeFt: z.number().int().nonnegative().optional(),
  closeRangeConcealmentPercent: z.number().min(0).max(100),
  distantConcealmentPercent: z.number().min(0).max(100)
});

/** Inferred type for a tile visual obscurement profile. */
export type TileObscurementProfile = z.infer<typeof TileObscurementProfileSchema>;

/** Zod schema defining structural map tiles. */
export const TileDefinitionSchema = z.object({
  walkable: z.boolean(),
  transparent: z.boolean(),
  glyph: z.string().length(1),
  fg: zColor(),
  bg: zColor(),
  spriteId: zRef('sprite').optional(),
  movementCost: z.number().int().positive().optional(),
  bumpTransition: z.string().optional(),
  interactTransition: z.string().optional(),
  interactMessage: z.string().optional(),
  tags: zTagArray().optional(),
  traversableBy: z.array(z.enum(['fly', 'swim', 'burrow', 'climb'])).optional(),
  isSolidObstacle: z.boolean().optional(),
  hazardKind: z.string().optional(),
  blocksCharge: z.boolean().optional(),
  soundAttenuation: z.number().nonnegative().optional(),
  isOpenAir: z.boolean().optional(),
  blocksVerticalLoS: z.boolean().optional(),
  hasFloorSupport: z.boolean().optional(),
  verticalLink: VerticalLinkKindEnum.optional(),
  isClimbable: z.boolean().optional(),
  mineable: z.boolean().optional(),
  minedTileId: zRef('tile', { inlineCreateTarget: 'tile' }).optional(),
  mineYieldItemId: zRef('item', { inlineCreateTarget: 'item' }).optional(),
  mineYieldCount: z.number().int().positive().optional(),
  mineWorkCost: z.number().int().positive().optional(),
  requiredToolTag: zRef('tag').optional(),
  isLoadBearing: z.boolean().optional(),
  collapseDropItemId: zRef('item', { inlineCreateTarget: 'item' }).optional(),
  thermalConductivity: z.number().min(0).max(1).optional(),
  ignitionTempC: z.number().int().optional(),
  burnedTileId: zRef('tile', { inlineCreateTarget: 'tile' }).optional(),
  surfaceLayer: SurfaceLayerConfigSchema.optional(),
  materialId: zRef('material').optional(),
  gravityMultiplier: z.number().nonnegative().optional(),
  environmentalHazard: EnvironmentalHazardConfigSchema.optional(),
  obscurementProfile: TileObscurementProfileSchema.optional()
});
/** Inferred type for a tile definition. */
export type TileDefinition = z.infer<typeof TileDefinitionSchema>;

/** Zod schema representing relations between factions. */
export const FactionMatrixSchema = z.record(z.string(), z.record(z.string(), FactionRelationEnum));
/** Inferred type for the faction matrix registry. */
export type FactionMatrix = z.infer<typeof FactionMatrixSchema>;

/** Zod enum for physical area enclosure / setting classification. */
export const AreaEnvironmentTypeEnum = z.enum(['outdoors', 'indoors', 'underground']);
/** Inferred type for an area's physical environment classification. */
export type AreaEnvironmentType = z.infer<typeof AreaEnvironmentTypeEnum>;

/** Zod enum for baseline area ambient illumination levels. */
export const AreaIlluminationEnum = z.enum(['bright', 'shadowy', 'darkness']);
/** Inferred type for baseline area illumination level. */
export type AreaIllumination = z.infer<typeof AreaIlluminationEnum>;

/** Zod enum for generation strategies. */
export const AreaGeneratorTypeEnum = z.enum(['digger', 'cellular', 'static', 'dla', 'streaming_overworld']);
/** Inferred type representing an area generator type. */
export type AreaGeneratorType = z.infer<typeof AreaGeneratorTypeEnum>;

/** Zod schema defining biome tile mappings for declarative `streaming_overworld` areas. */
export const StreamingBiomePaletteSchema = z.object({
  water: zRef('tile').describe('Water/lake Tile ID'),
  shore: zRef('tile').optional().describe('Shoreline/sand Tile ID (falls back to plains)'),
  plains: zRef('tile').describe('Primary open ground Tile ID'),
  forest: zRef('tile').optional().describe('Forest/overgrown ground Tile ID (falls back to plains)'),
  ridge: zRef('tile').describe('Impassable mountain/cliff ridge Tile ID'),
  road: zRef('tile').optional().describe('Road/path Tile ID (falls back to plains)'),
  openAir: zRef('tile').optional().describe('Sky / empty open-air Tile ID for elevated Z-levels'),
  underground: zRef('tile').optional().describe('Subterranean solid rock/earth Tile ID below surface'),
  ramp: zRef('tile').optional().describe('Slope/ramp Tile ID linking elevation steps')
});
/** Inferred type for streaming overworld biome tile ID mappings. */
export type StreamingBiomePaletteConfig = z.infer<typeof StreamingBiomePaletteSchema>;

/** Zod schema configuring chunk dimensions, ring radii, seed, and biomes for `streaming_overworld` areas. */
export const StreamingAreaConfigSchema = z.object({
  chunkSize: z.number().int().min(MIN_CHUNK_SIZE).max(MAX_CHUNK_SIZE).default(DEFAULT_CHUNK_SIZE),
  activeRadiusChunks: z
    .number()
    .int()
    .min(MIN_ACTIVE_RADIUS_CHUNKS)
    .max(MAX_ACTIVE_RADIUS_CHUNKS)
    .default(DEFAULT_ACTIVE_RADIUS_CHUNKS),
  prefetchRadiusChunks: z
    .number()
    .int()
    .min(MIN_PREFETCH_RADIUS_CHUNKS)
    .max(MAX_PREFETCH_RADIUS_CHUNKS)
    .default(DEFAULT_PREFETCH_RADIUS_CHUNKS),
  evictRadiusChunks: z.number().int().min(MIN_EVICT_RADIUS_CHUNKS).max(MAX_EVICT_RADIUS_CHUNKS).optional(),
  minZ: z.number().int().optional(),
  maxZ: z.number().int().optional(),
  activeRadiusZ: z
    .number()
    .int()
    .min(MIN_ACTIVE_RADIUS_Z)
    .max(MAX_ACTIVE_RADIUS_Z)
    .default(DEFAULT_ACTIVE_RADIUS_Z)
    .optional(),
  worldSeed: z.number().int().default(DEFAULT_STREAMING_WORLD_SEED),
  spawnClearingRadius: z
    .number()
    .int()
    .min(MIN_SPAWN_CLEARING_RADIUS)
    .max(MAX_SPAWN_CLEARING_RADIUS)
    .default(DEFAULT_SPAWN_CLEARING_RADIUS),
  biomePalette: StreamingBiomePaletteSchema
});
/** Inferred type for streaming overworld area configuration. */
export type StreamingAreaConfig = z.infer<typeof StreamingAreaConfigSchema>;

/** Zod schema defining a Voronoi sub-biome rule. */
export const VoronoiSubBiomeRuleSchema = z.object({
  tag: z.string(),
  seedPoints: z.number().int().positive().default(1)
});
/** Inferred type representing a Voronoi sub-biome rule. */
export type VoronoiSubBiomeRule = z.infer<typeof VoronoiSubBiomeRuleSchema>;

/** Zod schema representing connections between different area maps. */
export const AreaConnectionSchema = z.object({
  targetAreaId: zRef('area', { inlineCreateTarget: 'area' }),
  targetX: z.number().int().optional(),
  targetY: z.number().int().optional(),
  targetZ: z.number().int().optional(),
  placementX: z.number().int().optional(),
  placementY: z.number().int().optional(),
  placementZ: z.number().int().optional(),
  preserveCoords: z.boolean().optional(),
  direction: z.enum(['up', 'down', 'edge', 'portal']),
  portalTemplateId: zRef('entity', { inlineCreateTarget: 'entity' }).optional(),
  placementSide: z.enum(['top', 'bottom', 'left', 'right', 'any']).optional()
});
/** Inferred type for an area connection definition. */
export type AreaConnection = z.infer<typeof AreaConnectionSchema>;

/** Zod schema outlining the layout, legend, optional multi-Z zLevels, and entities of a static map. */
export const StaticMapLayoutSchema = withEditorMeta(
  z.object({
    layout: z.array(z.string()),
    zLevels: z.record(z.string(), z.array(z.string())).optional(),
    legend: z.record(z.string(), zRef('tile')),
    entityLegend: z.record(z.string(), zRef('entity')).optional()
  }),
  { widgetHint: 'static_map_painter' }
);
/** Inferred type for a static map layout. */
export type StaticMapLayout = z.infer<typeof StaticMapLayoutSchema>;

const RestPressureFields = {
  safeRest: z.boolean(),
  ambushChancePerWatch: z.number().min(0).max(1),
  watchDurationHours: z.number().int().positive(),
  schemeTickMultiplier: z.number().min(0),
  respawnRateMultiplier: z.number().min(0),
  alarmDecayTurns: z.number().int().nonnegative()
};

/** Zod schema for campaign-default rest pressure ("Doom Clock") configuration. */
export const RestPressureConfigSchema = z.object({
  safeRest: RestPressureFields.safeRest.default(false),
  ambushChancePerWatch: RestPressureFields.ambushChancePerWatch.default(0.15),
  watchDurationHours: RestPressureFields.watchDurationHours.default(2),
  schemeTickMultiplier: RestPressureFields.schemeTickMultiplier.default(1),
  respawnRateMultiplier: RestPressureFields.respawnRateMultiplier.default(1),
  alarmDecayTurns: RestPressureFields.alarmDecayTurns.default(50)
});
/** Inferred type for per-area or campaign-level rest pressure configuration. */
export type RestPressureConfig = z.infer<typeof RestPressureConfigSchema>;

/** Zod schema for partial per-area rest pressure overrides (preserving omitted fields for campaign inheritance). */
export const RestPressureOverrideSchema = z.object(RestPressureFields).partial();
/** Inferred type for partial per-area rest pressure overrides. */
export type RestPressureOverride = z.infer<typeof RestPressureOverrideSchema>;

/** Zod schema outlining an area definition config. */
export const AreaDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  generatorType: AreaGeneratorTypeEnum,
  dangerRating: z.number().int().nonnegative(),
  tags: zTagArray().optional(),
  connections: z.array(AreaConnectionSchema).optional(),
  staticMap: StaticMapLayoutSchema.optional(),
  placedEntities: z
    .array(
      z.object({
        templateId: zRef('entity', { inlineCreateTarget: 'entity' }),
        x: z.number().int(),
        y: z.number().int(),
        z: z.number().int().optional(),
        inventory: zRefArray('item', { inlineCreateTarget: 'item' }).optional()
      })
    )
    .optional(),
  proceduralPalette: z
    .object({
      floor: zRef('tile').describe('Floor Tile ID'),
      wall: zRef('tile').describe('Wall Tile ID'),
      door: zRef('entity').describe('Door Entity ID'),
      water: zRef('tile').describe('Liquid/Water Tile ID')
    })
    .optional()
    .describe('Procedural Generator Biome Palette'),
  crBudget: z.number().int().nonnegative().optional(),
  encounterProfileId: zRef('encounterProfile', { inlineCreateTarget: 'encounterProfile' }).optional(),
  directorTags: zTagArray().optional(),
  budgetScaling: z.object({ baseBudget: z.number(), scalingFactor: z.number() }).optional(),
  subBiomes: z
    .record(z.string(), z.number().positive().max(1))
    .optional()
    .describe('Map of sub-biome tag to probability (0-1) for room assignment'),
  voronoiSubBiomes: z.array(VoronoiSubBiomeRuleSchema).optional(),
  dlaTargetFloorPercentage: z
    .number()
    .positive()
    .max(1)
    .optional()
    .describe('Percentage (0-1) of map tiles to carve as floor for DLA.'),
  respawnTimerTurns: z.number().int().positive().optional(),
  respawnEscalationPerCycle: z
    .number()
    .nonnegative()
    .optional()
    .describe('Additional CR budget added per elapsed respawnTimerTurns cycle.'),
  maxRespawnEscalation: z
    .number()
    .nonnegative()
    .optional()
    .describe('Maximum cumulative CR budget escalation added by elapsed respawn cycles.'),
  environmentType: AreaEnvironmentTypeEnum.optional().describe(
    'Physical setting (outdoors follows day/night clock; indoors defaults bright; underground defaults darkness).'
  ),
  ambientIllumination: AreaIlluminationEnum.optional().describe(
    'Explicit baseline illumination override for indoors or underground areas.'
  ),
  hotPathRadius: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Overrides the auto-calculated hot path thickness.'),
  restPressure: RestPressureOverrideSchema.optional().describe(
    'Per-area override for camp rest ambush risk, watch duration, scheme acceleration, and respawn scaling.'
  ),
  streamingConfig: StreamingAreaConfigSchema.optional().describe(
    'Declarative chunk streaming geometry, seed, ring radii, and biome palette for streaming_overworld areas.'
  ),
  macroSiteId: z.string().optional().describe('Optional linked MacroWorld site ID for Ring 2 mutation materialization'),
  settlementCategoryId: zRef('settlementCategory', {
    inlineCreateTarget: 'settlementCategory',
    workbenchGroup: 'settlement_workbench'
  })
    .min(1)
    .optional()
    .describe('Optional SettlementCategoryDefinition ID governing GP limit and shop ready cash for this area'),
  demographicProfileId: zRef('demographicProfile', {
    inlineCreateTarget: 'demographicProfile',
    workbenchGroup: 'settlement_workbench'
  })
    .min(1)
    .optional()
    .describe(
      'Optional DemographicProfileDefinition ID governing species, cohorts, and cultural defaults for this area'
    ),
  vesselContext: z
    .object({
      aboardVessel: z.boolean(),
      vesselType: z.string().min(1).optional(),
      vesselId: z.string().min(1).optional()
    })
    .optional()
    .describe('Optional vessel/vehicle context metadata for areas aboard ships, airships, or wagons (M219)'),
  gravityMultiplier: z
    .number()
    .nonnegative()
    .optional()
    .describe('Per-area gravity multiplier (0 = zero-G hover, < 1 = low-G, > 1 = high-G)'),
  environmentalHazard: EnvironmentalHazardConfigSchema.optional().describe(
    'Optional area-wide environmental affliction hazard (e.g. unsanitary sewer exposure).'
  )
});
/** Inferred type for an area definition. */
export type AreaDefinition = z.infer<typeof AreaDefinitionSchema>;

/** Declarative vessel/vehicle context metadata schema for areas aboard ships, airships, or wagons (`M219`). */
export const VesselContextConfigSchema = z.object({
  aboardVessel: z.boolean(),
  vesselType: z.string().min(1).optional(),
  vesselId: z.string().min(1).optional(),
  sightingRangeFt: z.number().int().positive().optional(),
  maritimeContext: z.boolean().optional()
});
/** Inferred type for area vessel context metadata. */
export type VesselContextConfig = z.infer<typeof VesselContextConfigSchema>;

/** Declarative per-step physical or spell-trigger hazard attached to a field definition/component. */
export const FieldStepHazardSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('puncture'),
    attackBonus: z.number().int().default(0),
    damage: z.number().int().positive().default(1),
    damageType: z.string().min(1).default('piercing'),
    statusEffectId: zRef('status', { inlineCreateTarget: 'status' }).optional(),
    statusDurationTurns: z.number().int().positive().optional(),
    allowHalfSpeedBypass: z.boolean().default(true)
  }),
  z.object({
    kind: z.literal('slippery'),
    balanceDc: z.number().int().positive().default(10),
    triggerOnTurnStart: z.boolean().optional(),
    label: z.string().min(1).optional()
  }),
  z.object({
    kind: z.literal('trigger_spell'),
    spellId: z.string().min(1),
    casterLevel: z.number().int().positive().default(1),
    consumeFieldOnTrigger: z.boolean().default(true)
  })
]);
/** Inferred type for a declarative per-step field hazard. */
export type FieldStepHazard = z.infer<typeof FieldStepHazardSchema>;

/** Declarative per-entry / per-turn hazard damage descriptor attachable to a field definition. */
export const FieldHazardDamageSchema = z.object({
  dice: z.string().min(1),
  flatBonus: z.number().int().optional(),
  damageType: z.string().min(1),
  saveType: z.enum(['fort', 'ref', 'will']).optional(),
  saveEffect: z.enum(['half', 'negates']).optional(),
  triggerOn: z.array(z.enum(['enter', 'turn_start'])).min(1)
});
/** Inferred type for a declarative field hazard damage descriptor. */
export type FieldHazardDamage = z.infer<typeof FieldHazardDamageSchema>;

/** Declarative illumination override descriptor attachable to a field definition. */
export const FieldIlluminationOverrideSchema = z.object({
  level: z.enum(['bright', 'shadowy', 'darkness']),
  spellLevel: z.number().int().nonnegative(),
  descriptors: z.array(z.string().min(1)).optional(),
  yieldsToDescriptors: z.array(z.string().min(1)).optional()
});
/** Inferred type for a declarative field illumination override descriptor. */
export type FieldIlluminationOverride = z.infer<typeof FieldIlluminationOverrideSchema>;

/** Zod schema for persistent area field definitions. */
export const FieldDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  glyph: z.string().length(1),
  fg: zColor(),
  bg: zColor(),
  spriteId: zRef('sprite').optional(),
  blocksSight: z.boolean().default(false),
  blocksLoS: z.boolean().optional(),
  blocksLoE: z.boolean().optional(),
  damagePerTurn: z.number().int().nonnegative().optional(),
  statusEffectId: zRef('status', { inlineCreateTarget: 'status' }).optional(),
  tags: zTagArray().optional(),
  gravityMultiplier: z.number().nonnegative().optional(),
  suppressedTags: zTagArray().optional(),
  movementCostMultiplier: z.number().positive().optional(),
  hazardDamage: FieldHazardDamageSchema.optional(),
  spellId: z.string().min(1).optional(),
  casterLevel: z.number().int().positive().optional(),
  obscurementProfile: TileObscurementProfileSchema.optional(),
  illuminationOverride: FieldIlluminationOverrideSchema.optional(),
  stepHazard: FieldStepHazardSchema.optional(),
  hazardPayloadId: z.string().min(1).optional(),
  hazardVector: z.string().min(1).optional(),
  hazardDc: z.number().int().positive().optional(),
  hazardIntervalTurns: z.number().int().positive().optional(),
  hazardTrigger: EnvironmentalHazardTriggerEnum.optional()
});
/** Inferred type for an area field definition. */
export type FieldDefinition = z.infer<typeof FieldDefinitionSchema>;

/** Zod enum for Tier 1 crossing surface types. */
export const CrossingKindEnum = z.enum(['bridge', 'rope_line', 'ladder_span', 'frozen_surface']);

/** Zod schema for a declarative tag-driven field chemistry / transmutation rule. */
export const FieldInteractionRuleSchema = z.object({
  id: z.string(),
  incomingTags: zTagArray().min(1),
  targetTags: zTagArray().min(1),
  spawnFieldType: zRef('field', { inlineCreateTarget: 'field' }).optional(),
  spawnFieldDuration: z.number().int().positive().optional(),
  spawnFieldIntensity: z.number().int().positive().optional(),
  spawnCrossingKind: CrossingKindEnum.optional(),
  spawnCrossingDuration: z.number().int().positive().optional(),
  extinguishTarget: z.boolean().optional(),
  chainSpreadOrthogonal: z.boolean().optional(),
  shockDamageDice: z.string().optional(),
  message: z.string().optional()
});
/** Inferred type for a declarative field interaction rule. */
export type FieldInteractionRule = z.infer<typeof FieldInteractionRuleSchema>;

/** Zod schema for global narrative world events pools. */
export const WorldEventsConfigSchema = z.object({
  areaEvents: z.array(z.string()).default([]),
  factionEvents: z.array(z.string()).default([])
});
/** Inferred type for world events configuration. */
export type WorldEventsConfig = z.infer<typeof WorldEventsConfigSchema>;
