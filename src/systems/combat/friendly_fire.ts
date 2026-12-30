import {
  AttackDeliveryKind,
  DEFAULT_AI_FRIENDLY_FIRE_DISPOSITION,
  DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY,
  FF_DEFAULT_AOE_RADIUS_TILES,
  FriendlyFireDisposition,
  FriendlyFirePolicy,
  PRAGMATIC_MIN_ENEMIES_PER_ALLY,
  RECKLESS_OVERRIDE_STATUS_IDS
} from '../../constants/friendly_fire.constants.ts';
import { resolveMentalBreakExecutionProfile } from '../psychology/thoughts.system.ts';
import { getComponent, getPlayerEntityId } from '../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition, getSpatialIndexEpoch } from '../../core/ecs/ecs_spatial.ts';
import { registerDerivedWorldCacheClearer } from '../../core/cache_invalidation.ts';
import { getTileDefAt, isInMapBounds } from '../../map/map_accessor.ts';
import { registerMapInvalidationListener } from '../../map/map_invalidation.ts';
import { getActiveRuleset } from '../../rulesets/registry.ts';
import type { ItemEffectDefinition } from '../../types/campaign.types.ts';
import {
  ComponentType,
  type AIComponent,
  type ControllerLinkComponent,
  type FighterComponent,
  type ItemComponent,
  type MemoryComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { assertNever } from '../../utils/assert.ts';
import { getFactionRelation, isHostile } from '../../utils/faction.ts';
import { getPositionFootprintCells } from '../../utils/footprint_geometry.ts';
import { getBresenhamLine, getBresenhamLine3D } from '../../utils/grid.ts';
import { resolveActorConditionSemantics } from '../status/status_condition_semantics.ts';

/**
 * Optional behavioral overrides supplied to {@link canAttackHarmTarget}.
 */
export interface CanAttackHarmTargetOptions {
  /** True for harmful/offensive attacks (default `true`); `false` for beneficial buffs/heals. */
  readonly isOffensive?: boolean | undefined;
  /** Declarative ally-exemption flag (e.g. Judicious Spell metamagic, ally-exempt bursts). */
  readonly skipAllies?: boolean | undefined;
  /** True when the attacker explicitly selected this specific entity as a direct single target. */
  readonly isExplicitTarget?: boolean | undefined;
  /** True when the delivery geometry can include the attacker's own tile (e.g. self-centered blast). */
  readonly allowSelfHit?: boolean | undefined;
  /** Optional explicit policy override (defaults to {@link resolveEffectiveFriendlyFirePolicy}). */
  readonly policyOverride?: FriendlyFirePolicy | undefined;
}

/**
 * Spatial query descriptor supplied to {@link predictFriendlyFireExposure}.
 */
export interface FriendlyFireExposureQuery {
  readonly deliveryKind: AttackDeliveryKind;
  readonly originPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  /** Explicit precomputed affected tiles (cones, lines, spell AoE squares). */
  readonly affectedTiles?:
    ReadonlyArray<{ readonly x: number; readonly y: number; readonly z?: number | undefined }> | undefined;
  /** Circular radius in grid tiles around `targetPos` when `affectedTiles` is omitted. */
  readonly radiusTiles?: number | undefined;
  /** True to trace a 3D Bresenham line-of-fire from `originPos` to `targetPos`. */
  readonly traceLineOfFire?: boolean | undefined;
  /** Optional maximum range in tiles when tracing a line of fire. */
  readonly maxRangeTiles?: number | undefined;
  /** True for harmful/offensive attacks (default `true`). */
  readonly isOffensive?: boolean | undefined;
  /** Declarative ally-exemption flag (e.g. Judicious Spell metamagic). */
  readonly skipAllies?: boolean | undefined;
  /** True if self-harm is geometrically possible (default `true` for area effects, `false` for lines). */
  readonly allowSelfHit?: boolean | undefined;
  /** Optional wall/line-of-effect predicate for AoE occlusion checks. */
  readonly isWallAt?: ((x: number, y: number, z: number) => boolean) | undefined;
  /** Optional policy override for simulation or testing. */
  readonly policyOverride?: FriendlyFirePolicy | undefined;
}

/**
 * Partitioned entity exposure summary produced by {@link predictFriendlyFireExposure}.
 */
export interface FriendlyFireExposureResult {
  readonly hostileIds: ReadonlyArray<EntityId>;
  readonly allyIds: ReadonlyArray<EntityId>;
  readonly neutralIds: ReadonlyArray<EntityId>;
  readonly hitsSelf: boolean;
  readonly policy: FriendlyFirePolicy;
  readonly deliveryKind: AttackDeliveryKind;
  /** Optional exact grid tiles covered by the predicted template (cones, lines, bursts, spreads). */
  readonly previewTiles?: ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number }> | undefined;
}

/** Half-angle spread (radians) used by Console cone projections (~45 deg total spread). */
const CONE_HALF_SPREAD_RADIANS = Math.PI / 8;

/** Non-offensive Console item effect types that never trigger friendly-fire blocking or warnings. */
const NON_OFFENSIVE_ITEM_EFFECT_TYPES: ReadonlySet<ItemEffectDefinition['type']> = new Set([
  'heal',
  'satiate',
  'identify'
]);

/**
 * Evaluates whether a Console `ItemEffectDefinition` (e.g. wand zap or scroll effect) is offensive.
 * Beneficial heals, satiation, identification, and non-detrimental status buffs return `false`.
 *
 * @param state Current GameState.
 * @param effectDef Item effect definition (undefined defaults to offensive for safety).
 * @returns True if the effect is harmful/offensive.
 */
export function isOffensiveItemEffect(
  state: Readonly<GameState>,
  effectDef: ItemEffectDefinition | undefined
): boolean {
  if (!effectDef) return true;
  if (NON_OFFENSIVE_ITEM_EFFECT_TYPES.has(effectDef.type)) {
    return false;
  }
  if (effectDef.type === 'apply_status' && effectDef.statusId !== undefined) {
    const statusDef = state.campaign.status[effectDef.statusId];
    if (statusDef?.detrimental === false) {
      return false;
    }
  }
  return true;
}

/**
 * Returns true if `actorId` currently has a confused status effect or berserk mental break active,
 * escalating both friendly-fire policy (`Always`) and AI disposition (`Reckless`).
 *
 * @param state Current GameState.
 * @param actorId Actor EntityId to inspect.
 * @returns True when reckless mental-break/confusion override is active.
 */
export function isActorRecklessOverrideActive(state: Readonly<GameState>, actorId: EntityId): boolean {
  if (resolveActorConditionSemantics(state, actorId).causesConfusion) {
    return true;
  }
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (statusComp?.activeEffects.some((eff) => RECKLESS_OVERRIDE_STATUS_IDS.has(eff.effectId))) {
    return true;
  }
  const memoryComp = getComponent(state, actorId, ComponentType.Memory) as MemoryComponent | undefined;
  const activeBreak = memoryComp?.activeMentalBreak;
  if (activeBreak && (activeBreak.expiresAtTurn === undefined || activeBreak.expiresAtTurn > (state.globalTurn ?? 0))) {
    return resolveMentalBreakExecutionProfile(state.campaign, activeBreak.kind).causesRecklessFriendlyFire;
  }
  return false;
}

/**
 * Resolves the active campaign/ruleset {@link FriendlyFirePolicy}.
 * Precedence:
 * 1. Campaign `rules.combat.friendlyFirePolicy`
 * 2. Active `RulesetContract.resolveFriendlyFirePolicy?.(state)`
 * 3. {@link DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY} (`'aoe_only'`)
 *
 * @param state The current GameState.
 * @returns The effective FriendlyFirePolicy.
 */
export function resolveEffectiveFriendlyFirePolicy(state: GameState): FriendlyFirePolicy {
  const campaignOverride = state.campaign.rules.combat?.friendlyFirePolicy;
  if (campaignOverride !== undefined) {
    return campaignOverride;
  }
  const rulesetPolicy = getActiveRuleset(state).resolveFriendlyFirePolicy?.(state);
  if (rulesetPolicy !== undefined) {
    return rulesetPolicy;
  }
  return DEFAULT_CONSOLE_FRIENDLY_FIRE_POLICY;
}

/**
 * Checks whether two actors share a direct controller/companion relationship in either direction.
 */
function hasControllerBond(state: GameState, a: EntityId, b: EntityId): boolean {
  const linkA = getComponent(state, a, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (linkA?.controllerEntityId === b) return true;
  const linkB = getComponent(state, b, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
  if (linkB?.controllerEntityId === a) return true;
  if (linkA && linkB && linkA.controllerEntityId === linkB.controllerEntityId) return true;
  return false;
}

/**
 * Canonical Single-Point-of-Contact gate deciding whether an attack from `attackerId`
 * delivered via `deliveryKind` is permitted to harm `targetId` under the active
 * {@link FriendlyFirePolicy} and declarative overrides.
 *
 * @param state The current GameState.
 * @param attackerId Initiating actor EntityId.
 * @param targetId Candidate victim EntityId.
 * @param deliveryKind Mechanical delivery category.
 * @param opts Optional overrides (`isOffensive`, `skipAllies`, `isExplicitTarget`, `allowSelfHit`, `policyOverride`).
 * @returns True if the attack can affect/harm `targetId`.
 */
export function canAttackHarmTarget(
  state: GameState,
  attackerId: EntityId,
  targetId: EntityId,
  deliveryKind: AttackDeliveryKind,
  opts?: CanAttackHarmTargetOptions
): boolean {
  if (opts?.isOffensive === false) {
    return true;
  }

  // Precedence: actor mental break / confusion ('always') -> spell/ability override -> ruleset/campaign policy.
  const recklessOverride = isActorRecklessOverrideActive(state, attackerId);
  const policy = recklessOverride
    ? FriendlyFirePolicy.Always
    : (opts?.policyOverride ?? resolveEffectiveFriendlyFirePolicy(state));

  if (attackerId === targetId) {
    if (!opts?.allowSelfHit) return false;
    if (opts.skipAllies && !recklessOverride) return false;
    return policy !== FriendlyFirePolicy.Never;
  }

  if (isHostile(state, attackerId, targetId)) {
    return true;
  }

  if (opts?.skipAllies && !recklessOverride) {
    return false;
  }

  // "Off is off": FriendlyFirePolicy.Never strictly prevents harming allies even on explicit targets,
  // and blocks all collateral non-hostile hits (LineOfFire / AoE / Breath / Cleave / Aura).
  if (policy === FriendlyFirePolicy.Never) {
    const isAlly =
      getFactionRelation(state, attackerId, targetId) === 'friendly' || hasControllerBond(state, attackerId, targetId);
    if (isAlly) return false;
    return deliveryKind === AttackDeliveryKind.SingleTarget && Boolean(opts?.isExplicitTarget);
  }

  if (deliveryKind === AttackDeliveryKind.SingleTarget) {
    return Boolean(opts?.isExplicitTarget);
  }

  if (deliveryKind === AttackDeliveryKind.LineOfFire && opts?.isExplicitTarget) {
    return true;
  }

  switch (policy) {
    case FriendlyFirePolicy.AoEOnly:
      return deliveryKind === AttackDeliveryKind.AreaEffect || deliveryKind === AttackDeliveryKind.Breath;
    case FriendlyFirePolicy.LineOfFire:
      return (
        deliveryKind === AttackDeliveryKind.AreaEffect ||
        deliveryKind === AttackDeliveryKind.Breath ||
        deliveryKind === AttackDeliveryKind.LineOfFire
      );
    case FriendlyFirePolicy.Always:
      return true;
    default:
      return assertNever(policy);
  }
}

/**
 * Default map wall occlusion predicate for AoE line-of-effect checks.
 */
function defaultIsWallAt(state: GameState, x: number, y: number, z: number): boolean {
  if (!isInMapBounds(state.map, x, y)) return true;
  const tileDef = getTileDefAt(state, x, y, z);
  if (!tileDef) return true;
  return !tileDef.walkable && tileDef.isOpenAir !== true && tileDef.verticalLink === undefined;
}

/**
 * Simple Bresenham line-of-effect check between two 2D points on layer `z`.
 */
function hasLineOfEffect2D(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  z: number,
  isWallAt: (x: number, y: number, z: number) => boolean
): boolean {
  const line = getBresenhamLine(x0, y0, x1, y1);
  for (let i = 1; i < line.length - 1; i++) {
    const pt = line[i];
    if (pt && isWallAt(pt.x, pt.y, z)) {
      return false;
    }
  }
  return true;
}

/**
 * Computes candidate affected coordinates for {@link predictFriendlyFireExposure}.
 */
function collectQueryAffectedTiles(
  state: GameState,
  query: FriendlyFireExposureQuery
): ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number }> {
  const defaultZ = query.targetPos.z ?? query.originPos.z ?? 0;
  if (query.affectedTiles !== undefined) {
    return query.affectedTiles.map((pt) => ({ x: pt.x, y: pt.y, z: pt.z ?? defaultZ }));
  }

  const isWallAt = query.isWallAt ?? ((x: number, y: number, z: number) => defaultIsWallAt(state, x, y, z));

  if (query.traceLineOfFire) {
    const originZ = query.originPos.z ?? 0;
    const targetZ = query.targetPos.z ?? originZ;
    const path = getBresenhamLine3D(
      query.originPos.x,
      query.originPos.y,
      originZ,
      query.targetPos.x,
      query.targetPos.y,
      targetZ
    );
    const tiles: Array<{ readonly x: number; readonly y: number; readonly z: number }> = [];
    for (let i = 1; i < path.length; i++) {
      const pt = path[i];
      if (!pt) break;
      if (query.maxRangeTiles !== undefined) {
        const dist = Math.max(
          Math.abs(pt.x - query.originPos.x),
          Math.abs(pt.y - query.originPos.y),
          Math.abs(pt.z - originZ)
        );
        if (dist > query.maxRangeTiles) break;
      }
      if (isWallAt(pt.x, pt.y, pt.z)) {
        break;
      }
      tiles.push(pt);
    }
    return tiles;
  }

  const radius = Math.max(0, Math.floor(query.radiusTiles ?? 0));
  const tiles: Array<{ readonly x: number; readonly y: number; readonly z: number }> = [];
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > radius * radius) continue;
      const tx = query.targetPos.x + dx;
      const ty = query.targetPos.y + dy;
      if (!isInMapBounds(state.map, tx, ty)) continue;
      if (!hasLineOfEffect2D(query.targetPos.x, query.targetPos.y, tx, ty, defaultZ, isWallAt)) {
        continue;
      }
      tiles.push({ x: tx, y: ty, z: defaultZ });
    }
  }
  return tiles;
}

/** Pre-indexed living fighter cell buckets for O(1) area friendly-fire exposure queries (`M219`). */
export interface CachedAreaExposureIndex {
  readonly cacheKey: string;
  readonly areaId: string;
  readonly mapMutationEpoch: number;
  readonly spatialEpoch: number;
  readonly fighterCount: number;
  readonly fightersByCell: ReadonlyMap<string, ReadonlyArray<EntityId>>;
}

interface CachedAreaExposureIndexSlot {
  readonly globalVersion: number;
  readonly areaVersion: number;
  readonly index: CachedAreaExposureIndex;
}

const areaExposureIndexCache = new WeakMap<ReadonlyMap<string, ReadonlyArray<EntityId>>, CachedAreaExposureIndexSlot>();
let globalExposureCacheVersion = 0;
const areaExposureCacheVersion = new Map<string, number>();

/**
 * Clears the cached area exposure index for `areaId` (or all cached areas when omitted).
 * Automatically subscribed to map tile mutations and bulk derived-world cache invalidations.
 */
export function invalidateExposureIndexCache(areaId?: string): void {
  if (areaId === undefined) {
    globalExposureCacheVersion += 1;
    areaExposureCacheVersion.clear();
    return;
  }
  areaExposureCacheVersion.set(areaId, (areaExposureCacheVersion.get(areaId) ?? 0) + 1);
}

registerMapInvalidationListener((event) => {
  invalidateExposureIndexCache(event.areaId);
});

registerDerivedWorldCacheClearer(() => {
  invalidateExposureIndexCache();
});

/**
 * Returns (or builds and caches) the living-fighter cell index for the active area scoped by
 * `state.spatialIndex` identity and keyed by `(currentAreaId, mapMutationEpoch, spatialIndexEpoch, entities.length, livingSignature)`.
 */
export function getOrBuildAreaExposureIndex(state: Readonly<GameState>): CachedAreaExposureIndex {
  const areaId = state.currentAreaId;
  const mapMutationEpoch = state.map.mapMutationEpoch ?? 0;
  const spatialEpoch = getSpatialIndexEpoch(state.spatialIndex);
  let livingSignature = 0;
  for (const candId of state.entities) {
    const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    if (fighter && fighter.hp > 0) {
      livingSignature = (livingSignature * 31 + (candId as number)) | 0;
    }
  }
  const cacheKey = `${areaId}|m:${mapMutationEpoch}|s:${spatialEpoch}|n:${state.entities.length}|l:${livingSignature}`;
  const currentAreaVersion = areaExposureCacheVersion.get(areaId) ?? 0;
  const cached = areaExposureIndexCache.get(state.spatialIndex);
  if (
    cached &&
    cached.globalVersion === globalExposureCacheVersion &&
    cached.areaVersion === currentAreaVersion &&
    cached.index.cacheKey === cacheKey
  ) {
    return cached.index;
  }

  const mutableBuckets = new Map<string, EntityId[]>();
  let fighterCount = 0;
  for (const candId of state.entities) {
    const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
    if (!fighter || fighter.hp <= 0) continue;
    const pos = getComponent(state, candId, ComponentType.Position) as PositionComponent | undefined;
    if (!pos) continue;
    fighterCount += 1;
    const cells = getPositionFootprintCells(pos);
    for (const cell of cells) {
      const cellKey = `${cell.x},${cell.y},${cell.z}`;
      let list = mutableBuckets.get(cellKey);
      if (!list) {
        list = [];
        mutableBuckets.set(cellKey, list);
      }
      if (!list.includes(candId)) {
        list.push(candId);
      }
    }
  }

  const index: CachedAreaExposureIndex = {
    cacheKey,
    areaId,
    mapMutationEpoch,
    spatialEpoch,
    fighterCount,
    fightersByCell: mutableBuckets
  };
  areaExposureIndexCache.set(state.spatialIndex, {
    globalVersion: globalExposureCacheVersion,
    areaVersion: currentAreaVersion,
    index
  });
  return index;
}

/**
 * Predicts all living combatants (hostiles, allies, neutrals, and self) that would actually be harmed
 * by a proposed AoE, breath, or line-of-fire attack under the effective {@link FriendlyFirePolicy}.
 *
 * Used uniformly by AI behaviors (`spell.behavior.ts`, `ranged.behavior.ts`), spell preview helpers,
 * and player targeting cursor HUD warnings (`tactical_snapshot.ts`, `viewport_snapshot.ts`).
 *
 * @param state The current GameState.
 * @param attackerId Initiating actor EntityId.
 * @param query Spatial and mechanical query descriptor.
 * @returns Partitioned FriendlyFireExposureResult.
 */
export function predictFriendlyFireExposure(
  state: GameState,
  attackerId: EntityId,
  query: FriendlyFireExposureQuery
): FriendlyFireExposureResult {
  const policy = query.policyOverride ?? resolveEffectiveFriendlyFirePolicy(state);
  const tiles = collectQueryAffectedTiles(state, query);
  const tileKeys = new Set<string>(tiles.map((pt) => `${pt.x},${pt.y},${pt.z}`));

  const hostileIds: EntityId[] = [];
  const allyIds: EntityId[] = [];
  const neutralIds: EntityId[] = [];
  let hitsSelf = false;

  const isOffensive = query.isOffensive ?? true;
  const allowSelfHit =
    query.allowSelfHit ?? (query.deliveryKind === AttackDeliveryKind.AreaEffect && !query.traceLineOfFire);

  // For LineOfFire (bolts/projectiles), stop at the first harmable living Fighter along the ray.
  if (query.traceLineOfFire && query.deliveryKind === AttackDeliveryKind.LineOfFire) {
    const seen = new Set<EntityId>();
    for (const pt of tiles) {
      const isDest =
        pt.x === query.targetPos.x &&
        pt.y === query.targetPos.y &&
        pt.z === (query.targetPos.z ?? query.originPos.z ?? 0);
      const occupants = getEntitiesAtPosition(state, pt.x, pt.y, pt.z);
      let stopped = false;
      for (const candId of occupants) {
        if (candId === attackerId || seen.has(candId)) continue;
        const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
        if (!fighter || fighter.hp <= 0) continue;
        seen.add(candId);

        const canHarm = canAttackHarmTarget(state, attackerId, candId, query.deliveryKind, {
          isOffensive,
          skipAllies: query.skipAllies,
          isExplicitTarget: isDest,
          allowSelfHit: false,
          policyOverride: policy
        });
        if (!canHarm) continue;

        if (isHostile(state, attackerId, candId)) {
          hostileIds.push(candId);
        } else if (
          hasControllerBond(state, attackerId, candId) ||
          getFactionRelation(state, attackerId, candId) === 'friendly'
        ) {
          allyIds.push(candId);
        } else {
          neutralIds.push(candId);
        }
        stopped = true;
        break;
      }
      if (stopped) break;
    }
    return {
      hostileIds,
      allyIds,
      neutralIds,
      hitsSelf,
      policy,
      deliveryKind: query.deliveryKind
    };
  }

  const exposureIndex = getOrBuildAreaExposureIndex(state);
  const visitedCandidates = new Set<EntityId>();
  for (const cellKey of tileKeys) {
    const occupants = exposureIndex.fightersByCell.get(cellKey);
    if (!occupants) continue;
    for (const candId of occupants) {
      if (visitedCandidates.has(candId)) continue;
      visitedCandidates.add(candId);
      const fighter = getComponent(state, candId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!fighter || fighter.hp <= 0) continue;

      const canHarm = canAttackHarmTarget(state, attackerId, candId, query.deliveryKind, {
        isOffensive,
        skipAllies: query.skipAllies,
        isExplicitTarget: query.deliveryKind === AttackDeliveryKind.SingleTarget,
        allowSelfHit,
        policyOverride: policy
      });
      if (!canHarm) continue;

      if (candId === attackerId) {
        hitsSelf = true;
      } else if (isHostile(state, attackerId, candId)) {
        hostileIds.push(candId);
      } else if (
        hasControllerBond(state, attackerId, candId) ||
        getFactionRelation(state, attackerId, candId) === 'friendly'
      ) {
        allyIds.push(candId);
      } else {
        neutralIds.push(candId);
      }
    }
  }

  return {
    hostileIds,
    allyIds,
    neutralIds,
    hitsSelf,
    policy,
    deliveryKind: query.deliveryKind
  };
}

/**
 * Resolves an AI actor's effective {@link FriendlyFireDisposition}, automatically escalating
 * confused or berserk actors to {@link FriendlyFireDisposition.Reckless}.
 *
 * Precedence:
 * 1. Runtime status (`confused`) or mental break (`berserk`) -> `Reckless`
 * 2. Behavior-level override (`behaviorOverride`)
 * 3. `AIComponent.friendlyFireDisposition` (from entity template)
 * 4. `AIProfile.friendlyFireDisposition` (from campaign `ai_profiles.json`)
 * 5. {@link DEFAULT_AI_FRIENDLY_FIRE_DISPOSITION} (`'cautious'`)
 *
 * @param state The current GameState.
 * @param actorId The AI actor's EntityId.
 * @param behaviorOverride Optional per-behavior disposition override.
 * @returns Effective FriendlyFireDisposition.
 */
export function resolveActorFriendlyFireDisposition(
  state: GameState,
  actorId: EntityId,
  behaviorOverride?: FriendlyFireDisposition
): FriendlyFireDisposition {
  if (isActorRecklessOverrideActive(state, actorId)) {
    return FriendlyFireDisposition.Reckless;
  }

  if (behaviorOverride !== undefined) {
    return behaviorOverride;
  }

  const aiComp = getComponent(state, actorId, ComponentType.AI) as AIComponent | undefined;
  if (aiComp?.friendlyFireDisposition !== undefined) {
    return aiComp.friendlyFireDisposition;
  }

  if (aiComp?.profileId) {
    const profile = state.campaign.ai[aiComp.profileId];
    if (profile?.friendlyFireDisposition !== undefined) {
      return profile.friendlyFireDisposition;
    }
  }

  return DEFAULT_AI_FRIENDLY_FIRE_DISPOSITION;
}

/**
 * Evaluates whether an AI actor with `disposition` is willing to execute an attack whose
 * predicted friendly-fire exposure is `exposure`.
 *
 * @param disposition Effective actor FriendlyFireDisposition.
 * @param exposure Predicted FriendlyFireExposureResult.
 * @returns True if the AI will proceed with the attack.
 */
export function evaluateDispositionAllowsAttack(
  disposition: FriendlyFireDisposition,
  exposure: FriendlyFireExposureResult
): boolean {
  if (exposure.hostileIds.length === 0) {
    return false;
  }

  switch (disposition) {
    case FriendlyFireDisposition.Cautious:
      return !exposure.hitsSelf && exposure.allyIds.length === 0 && exposure.neutralIds.length === 0;
    case FriendlyFireDisposition.Pragmatic: {
      if (exposure.hitsSelf) return false;
      const nonHostiles = exposure.allyIds.length + exposure.neutralIds.length;
      if (nonHostiles === 0) return true;
      return exposure.hostileIds.length >= nonHostiles * PRAGMATIC_MIN_ENEMIES_PER_ALLY;
    }
    case FriendlyFireDisposition.Reckless:
      return !exposure.hitsSelf;
    case FriendlyFireDisposition.Fanatic:
      return true;
    default:
      return assertNever(disposition);
  }
}

/**
 * Builds cone tiles matching Console zap/cone geometry for targeting preview exposure.
 */
function buildConePreviewTiles(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  rangeTiles: number,
  z: number
): ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number }> {
  const dx = targetX - originX;
  const dy = targetY - originY;
  if (dx === 0 && dy === 0) return [];
  const targetAngle = Math.atan2(dy, dx);
  const tiles: Array<{ readonly x: number; readonly y: number; readonly z: number }> = [];
  for (let y = originY - rangeTiles; y <= originY + rangeTiles; y++) {
    for (let x = originX - rangeTiles; x <= originX + rangeTiles; x++) {
      if (x === originX && y === originY) continue;
      const dist = Math.hypot(x - originX, y - originY);
      if (dist > rangeTiles) continue;
      const angle = Math.atan2(y - originY, x - originX);
      let diff = Math.abs(angle - targetAngle);
      if (diff > Math.PI) diff = 2 * Math.PI - diff;
      if (diff <= CONE_HALF_SPREAD_RADIANS) {
        tiles.push({ x, y, z });
      }
    }
  }
  return tiles;
}

/**
 * Evaluates friendly-fire exposure for the active player's `state.targetingMode`,
 * powering diegetic cursor warnings in both Tactical Overlay and ASCII/ROT viewports.
 *
 * @param state The current GameState.
 * @returns FriendlyFireExposureResult if targeting mode is active and can harm targets, else `undefined`.
 */
export function evaluateTargetingModeFriendlyFire(state: GameState): FriendlyFireExposureResult | undefined {
  const targeting = state.targetingMode;
  if (!targeting?.active) return undefined;

  const playerId = getPlayerEntityId(state);
  if (playerId === undefined) return undefined;

  const playerPos = getComponent(state, playerId, ComponentType.Position) as PositionComponent | undefined;
  if (!playerPos) return undefined;

  const ctx = targeting.context;
  if (ctx?.isOffensive === false) return undefined;

  const originZ = playerPos.z ?? 0;
  const targetZ = targeting.z ?? originZ;
  const originPos = { x: playerPos.x, y: playerPos.y, z: originZ };
  const targetPos = { x: targeting.x, y: targeting.y, z: targetZ };

  // 1. Wand / Zap targeting
  if (ctx?.verb === 'zap' && ctx.toolEntityId !== undefined) {
    const itemComp = getComponent(state, ctx.toolEntityId, ComponentType.Item) as ItemComponent | undefined;
    const zappable = itemComp ? state.campaign.items[itemComp.itemId]?.zappable : undefined;
    if (zappable) {
      const zapEffectDef = state.campaign.effects[zappable.effectId];
      if (!isOffensiveItemEffect(state, zapEffectDef)) {
        return undefined;
      }
      if (zappable.pattern === 'bolt') {
        return predictFriendlyFireExposure(state, playerId, {
          deliveryKind: AttackDeliveryKind.LineOfFire,
          originPos,
          targetPos,
          traceLineOfFire: true,
          maxRangeTiles: zappable.range,
          isOffensive: true,
          skipAllies: ctx.skipAllies,
          allowSelfHit: false
        });
      }
      if (zappable.pattern === 'beam') {
        const lineTiles = getBresenhamLine(originPos.x, originPos.y, targetPos.x, targetPos.y)
          .slice(1)
          .filter((pt) => Math.max(Math.abs(pt.x - originPos.x), Math.abs(pt.y - originPos.y)) <= zappable.range)
          .map((pt) => ({ x: pt.x, y: pt.y, z: originZ }));
        const res = predictFriendlyFireExposure(state, playerId, {
          deliveryKind: AttackDeliveryKind.AreaEffect,
          originPos,
          targetPos,
          affectedTiles: lineTiles,
          isOffensive: true,
          skipAllies: ctx.skipAllies,
          allowSelfHit: false
        });
        return { ...res, previewTiles: lineTiles };
      }
      if (zappable.pattern === 'cone') {
        const coneTiles = buildConePreviewTiles(
          originPos.x,
          originPos.y,
          targetPos.x,
          targetPos.y,
          zappable.range,
          originZ
        );
        const res = predictFriendlyFireExposure(state, playerId, {
          deliveryKind: AttackDeliveryKind.AreaEffect,
          originPos,
          targetPos,
          affectedTiles: coneTiles,
          isOffensive: true,
          skipAllies: ctx.skipAllies,
          allowSelfHit: false
        });
        return { ...res, previewTiles: coneTiles };
      }
    }
  }

  // 2. Thrown projectile targeting
  if (ctx?.verb === 'throw') {
    const itemComp =
      ctx.toolEntityId !== undefined
        ? (getComponent(state, ctx.toolEntityId, ComponentType.Item) as ItemComponent | undefined)
        : undefined;
    const maxRange = itemComp ? state.campaign.items[itemComp.itemId]?.throwable?.range : targeting.maxRangeTiles;
    return predictFriendlyFireExposure(state, playerId, {
      deliveryKind: AttackDeliveryKind.LineOfFire,
      originPos,
      targetPos,
      traceLineOfFire: true,
      maxRangeTiles: maxRange,
      isOffensive: true,
      skipAllies: ctx.skipAllies,
      allowSelfHit: false
    });
  }

  // 3. Ruleset-exact spatial template preview (e.g. D&D 3.5e 90° cones, lines, bursts, spreads with wall occlusion)
  const rulesetTiles = getActiveRuleset(state).computeTargetingPreviewTiles?.(state, playerId, originPos, targetPos);
  if (rulesetTiles && rulesetTiles.length > 0) {
    const isDirectional = ctx?.aoeShape === 'cone' || ctx?.aoeShape === 'line';
    const res = predictFriendlyFireExposure(state, playerId, {
      deliveryKind: AttackDeliveryKind.AreaEffect,
      originPos,
      targetPos,
      affectedTiles: rulesetTiles,
      isOffensive: true,
      skipAllies: ctx?.skipAllies,
      allowSelfHit: !isDirectional
    });
    return { ...res, previewTiles: rulesetTiles };
  }

  // 4. Generic Console directional cone / line fallback
  const radius = targeting.radius ?? 0;
  if (ctx?.aoeShape === 'cone') {
    const rangeTiles = Math.max(1, radius > 0 ? radius : (targeting.maxRangeTiles ?? FF_DEFAULT_AOE_RADIUS_TILES));
    const coneTiles = buildConePreviewTiles(originPos.x, originPos.y, targetPos.x, targetPos.y, rangeTiles, originZ);
    const res = predictFriendlyFireExposure(state, playerId, {
      deliveryKind: AttackDeliveryKind.AreaEffect,
      originPos,
      targetPos,
      affectedTiles: coneTiles,
      isOffensive: true,
      skipAllies: ctx.skipAllies,
      allowSelfHit: false
    });
    return { ...res, previewTiles: coneTiles };
  }
  if (ctx?.aoeShape === 'line') {
    const rangeTiles = Math.max(1, radius > 0 ? radius : (targeting.maxRangeTiles ?? FF_DEFAULT_AOE_RADIUS_TILES));
    const lineTiles = getBresenhamLine(originPos.x, originPos.y, targetPos.x, targetPos.y)
      .slice(1)
      .filter((pt) => Math.max(Math.abs(pt.x - originPos.x), Math.abs(pt.y - originPos.y)) <= rangeTiles)
      .map((pt) => ({ x: pt.x, y: pt.y, z: originZ }));
    const res = predictFriendlyFireExposure(state, playerId, {
      deliveryKind: AttackDeliveryKind.AreaEffect,
      originPos,
      targetPos,
      affectedTiles: lineTiles,
      isOffensive: true,
      skipAllies: ctx.skipAllies,
      allowSelfHit: false
    });
    return { ...res, previewTiles: lineTiles };
  }

  // 5. Circular AoE targeting (spells, bursts, explosions, psionic bursts)
  if (radius > 0) {
    return predictFriendlyFireExposure(state, playerId, {
      deliveryKind: AttackDeliveryKind.AreaEffect,
      originPos,
      targetPos,
      radiusTiles: radius,
      isOffensive: true,
      skipAllies: ctx?.skipAllies,
      allowSelfHit: true
    });
  }

  return undefined;
}
