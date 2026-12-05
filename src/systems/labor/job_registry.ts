import {
  CANONICAL_CRAFTING_JOB_ID,
  DEFAULT_DESIGNATION_PRIORITY,
  DesignationValidationMode,
  JobBehaviorMode,
  JobTargetMode,
  PsychologyVerb,
  TAG_MINEABLE,
  TAG_PREFIX_JOB
} from '../../constants/personality.constants.ts';
import { getComponent } from '../../core/ecs/ecs_core.ts';
import { getTileDefAt, isInMapBounds } from '../../map/map_accessor.ts';
import type {
  CampaignData,
  DesignationValidationRule,
  EntityTemplate,
  JobTypeDefinition,
  OccupationDefinition
} from '../../types/campaign.types.ts';
import type { DesignationKind } from '../../types/colony.types.ts';
import { ComponentType, type LaborProfileComponent } from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { resolveConstructionBlueprint } from '../construction.system.ts';

const HIGHEST_OCCUPATION_PRIORITY = 1;

/** Canonical seed job type definitions providing backward-compatible defaults when `job_types.json` omits entries. */
export const DEFAULT_JOB_TYPE_DEFINITIONS: Readonly<Record<string, JobTypeDefinition>> = {
  mining: {
    id: 'mining',
    label: 'Mining',
    behaviorMode: JobBehaviorMode.Designation,
    designationKinds: [PsychologyVerb.Mine, 'channel'],
    applyVerb: PsychologyVerb.Mine,
    targetMode: JobTargetMode.Tile,
    validationRule: { mode: DesignationValidationMode.MineableTile },
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}mining`]
  },
  chopping: {
    id: 'chopping',
    label: 'Woodcutting',
    behaviorMode: JobBehaviorMode.Designation,
    designationKinds: [PsychologyVerb.Chop],
    applyVerb: PsychologyVerb.Chop,
    targetMode: JobTargetMode.Tile,
    validationRule: { mode: DesignationValidationMode.TileTagsAny, requiredTileTags: ['tree', PsychologyVerb.Chop] },
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}chopping`]
  },
  hauling: {
    id: 'hauling',
    label: 'Hauling',
    behaviorMode: JobBehaviorMode.Haul,
    designationKinds: ['haul'],
    targetMode: JobTargetMode.Entity,
    validationRule: { mode: DesignationValidationMode.EntityComponent, requiredComponent: ComponentType.Item },
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}hauling`]
  },
  building: {
    id: 'building',
    label: 'Construction',
    behaviorMode: JobBehaviorMode.Designation,
    designationKinds: [PsychologyVerb.Build],
    applyVerb: PsychologyVerb.Build,
    targetMode: JobTargetMode.Tile,
    validationRule: { mode: DesignationValidationMode.BlueprintNonSolid },
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}building`]
  },
  harvesting: {
    id: 'harvesting',
    label: 'Harvesting',
    behaviorMode: JobBehaviorMode.Designation,
    designationKinds: [PsychologyVerb.Harvest],
    applyVerb: PsychologyVerb.Harvest,
    targetMode: JobTargetMode.Entity,
    validationRule: { mode: DesignationValidationMode.EntityComponent, requiredComponent: ComponentType.Corpse },
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}harvesting`]
  },
  [CANONICAL_CRAFTING_JOB_ID]: {
    id: CANONICAL_CRAFTING_JOB_ID,
    label: 'Crafting',
    behaviorMode: JobBehaviorMode.Craft,
    designationKinds: [],
    applyVerb: PsychologyVerb.Craft,
    targetMode: JobTargetMode.Workshop,
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}${CANONICAL_CRAFTING_JOB_ID}`]
  },
  farming: {
    id: 'farming',
    label: 'Farming',
    behaviorMode: JobBehaviorMode.Designation,
    designationKinds: ['till', 'sow', 'water', 'tend', 'harvest_crop', 'clear_weed'],
    applyVerb: 'tend',
    targetMode: JobTargetMode.Tile,
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}farming`]
  },
  ranching: {
    id: 'ranching',
    label: 'Animal Husbandry',
    behaviorMode: JobBehaviorMode.Designation,
    designationKinds: ['feed', 'milk', 'shear', 'collect_egg'],
    applyVerb: 'feed',
    targetMode: JobTargetMode.Entity,
    validationRule: { mode: DesignationValidationMode.EntityComponent, requiredComponent: ComponentType.Husbandry },
    defaultPriority: DEFAULT_DESIGNATION_PRIORITY,
    enabledByDefault: true,
    tags: [`${TAG_PREFIX_JOB}ranching`]
  }
};

/**
 * Resolves the merged active job-type registry (`DEFAULT_JOB_TYPE_DEFINITIONS` overlaid by `campaign.jobTypes`).
 *
 * @param campaign Loaded campaign data.
 * @returns Dictionary of open `JobTypeDefinition` entries keyed by `id`.
 */
export function resolveJobTypes(campaign: Readonly<CampaignData>): Readonly<Record<string, JobTypeDefinition>> {
  return {
    ...DEFAULT_JOB_TYPE_DEFINITIONS,
    ...campaign.jobTypes
  };
}

/**
 * Resolves a single `JobTypeDefinition` by `jobTypeId`.
 *
 * @param campaign Loaded campaign data.
 * @param jobTypeId Open job type ID.
 * @returns Matching `JobTypeDefinition`, if defined.
 */
export function resolveJobType(campaign: Readonly<CampaignData>, jobTypeId: string): JobTypeDefinition | undefined {
  return campaign.jobTypes[jobTypeId] ?? DEFAULT_JOB_TYPE_DEFINITIONS[jobTypeId];
}

/**
 * Resolves the `JobTypeDefinition` owning a spatial `designationKind` (prioritizing campaign overrides).
 *
 * @param campaign Loaded campaign data.
 * @param designationKind Open designation kind string (e.g., `'mine'`, `'build'`, `'forage'`).
 * @returns Owning `JobTypeDefinition`, if any.
 */
export function resolveJobTypeForDesignation(
  campaign: Readonly<CampaignData>,
  designationKind: DesignationKind
): JobTypeDefinition | undefined {
  for (const def of Object.values(campaign.jobTypes)) {
    if (def.designationKinds.includes(designationKind)) {
      return def;
    }
  }
  for (const def of Object.values(DEFAULT_JOB_TYPE_DEFINITIONS)) {
    if (def.designationKinds.includes(designationKind)) {
      return campaign.jobTypes[def.id] ?? def;
    }
  }
  return resolveJobType(campaign, designationKind);
}

/**
 * Resolves an `OccupationDefinition` from `campaign.occupations`.
 *
 * @param campaign Loaded campaign data.
 * @param occupationId Optional occupation identifier.
 * @returns Matching `OccupationDefinition`, if present.
 */
export function resolveOccupation(
  campaign: Readonly<CampaignData>,
  occupationId: string | undefined
): OccupationDefinition | undefined {
  if (!occupationId) return undefined;
  return campaign.occupations[occupationId];
}

function evaluateValidationRule(
  state: Readonly<GameState>,
  rule: DesignationValidationRule | undefined,
  x: number,
  y: number,
  z: number,
  blueprintId?: string,
  targetEntityId?: EntityId
): boolean {
  const tileDef = getTileDefAt(state, x, y, z);
  if (!tileDef) return false;
  if (!rule) return true;

  const modeLiteral: `${DesignationValidationMode}` = rule.mode;
  const mode: DesignationValidationMode = modeLiteral as DesignationValidationMode;
  switch (mode) {
    case DesignationValidationMode.MineableTile:
      return tileDef.mineable === true || (tileDef.tags?.includes(TAG_MINEABLE) ?? false);
    case DesignationValidationMode.BlueprintNonSolid: {
      const hasBlueprint = blueprintId !== undefined && resolveConstructionBlueprint(state, blueprintId) !== undefined;
      return hasBlueprint && !tileDef.isSolidObstacle;
    }
    case DesignationValidationMode.TileTagsAny:
      return (rule.requiredTileTags ?? []).some((tag) => tileDef.tags?.includes(tag) === true);
    case DesignationValidationMode.EntityComponent:
      return (
        targetEntityId !== undefined &&
        rule.requiredComponent !== undefined &&
        getComponent(state, targetEntityId, rule.requiredComponent as ComponentType) !== undefined
      );
    case DesignationValidationMode.AlwaysTrue:
      return true;
    default:
      return assertNever(mode);
  }
}

/**
 * Validates whether a spatial designation of `kind` is legal at `(x, y, z)` according to its
 * declarative `JobTypeDefinition.validationRule`.
 *
 * @param state Current game state.
 * @param kind Open designation kind string.
 * @param x Map X coordinate.
 * @param y Map Y coordinate.
 * @param z Map Z coordinate.
 * @param blueprintId Optional construction blueprint ID.
 * @param targetEntityId Optional target entity ID.
 * @returns `true` if the designation can be placed.
 */
export function validateDesignationWithJobType(
  state: Readonly<GameState>,
  kind: DesignationKind,
  x: number,
  y: number,
  z: number,
  blueprintId?: string,
  targetEntityId?: EntityId
): boolean {
  if (!isInMapBounds(state.map, x, y, z)) return false;
  const jobDef = resolveJobTypeForDesignation(state.campaign, kind);
  if (!jobDef) return false;
  return evaluateValidationRule(state, jobDef.validationRule, x, y, z, blueprintId, targetEntityId);
}

/**
 * Builds the initial `LaborProfileComponent` for a spawned actor by layering:
 * `enabledByDefault` job defaults -> `occupation` primary/secondary priorities -> explicit `template.laborPriorities`.
 *
 * @param campaign Loaded campaign data.
 * @param template Spawned entity template.
 * @returns Populated `LaborProfileComponent`, or `undefined` if the template has no labor/occupation config.
 */
export function buildInitialLaborProfile(
  campaign: Readonly<CampaignData>,
  template: Readonly<EntityTemplate>
): LaborProfileComponent | undefined {
  const hasExplicitLabor =
    template.laborPriorities !== undefined ||
    template.occupationId !== undefined ||
    template.primaryJobTypeId !== undefined ||
    template.hobbyId !== undefined;
  if (!hasExplicitLabor) return undefined;

  const jobTypes = resolveJobTypes(campaign);
  const occupation = resolveOccupation(campaign, template.occupationId);
  const primaryJobTypeId = template.primaryJobTypeId ?? occupation?.primaryJobTypeId;
  const hobbyId = template.hobbyId ?? occupation?.defaultHobbyIds[0];

  const priorities: Record<string, number> = {};
  for (const [id, jt] of Object.entries(jobTypes)) {
    if (jt.enabledByDefault) {
      priorities[id] = jt.defaultPriority;
    }
  }

  if (occupation) {
    priorities[occupation.primaryJobTypeId] = HIGHEST_OCCUPATION_PRIORITY;
    for (const [jobId, prio] of Object.entries(occupation.secondaryJobPriorities)) {
      priorities[jobId] = prio;
    }
  }

  if (template.primaryJobTypeId) {
    priorities[template.primaryJobTypeId] = HIGHEST_OCCUPATION_PRIORITY;
  }

  if (template.laborPriorities) {
    for (const [jobId, prio] of Object.entries(template.laborPriorities)) {
      priorities[jobId] = prio;
    }
  }

  const resolvedOccupationId = occupation?.id ?? template.occupationId;
  return {
    type: ComponentType.LaborProfile,
    priorities,
    ...(resolvedOccupationId !== undefined ? { occupationId: resolvedOccupationId } : {}),
    ...(primaryJobTypeId !== undefined ? { primaryJobTypeId } : {}),
    ...(hobbyId !== undefined ? { hobbyId } : {})
  };
}
