/**
 * @file Declarative target category filtering for D&D 3.5e spells, effect units, and activated abilities.
 */

import { AttackDeliveryKind } from '../../../constants/friendly_fire.constants.ts';
import { getComponent } from '../../../core/ecs/ecs_core.ts';
import { getEntitiesAtPosition } from '../../../core/ecs/ecs_spatial.ts';
import { canAttackHarmTarget } from '../../../systems/combat/friendly_fire.ts';
import type { StatusEffectDefinition } from '../../../types/campaign.types.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type TagsComponent,
  type TrapComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState, TargetingContext } from '../../../types/game-state.types.ts';
import { getFactionRelation, isHostile } from '../../../utils/faction.ts';
import { getMapZBounds, getTileDefAt, isInMapBounds, isMultiZMap } from '../../../map/map_accessor.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { DND35E_DEATH_HP_THRESHOLD } from '../combat/damage_vitality.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import type { DnD35TargetCategory } from '../types/system/effect_system.types.ts';
import type { DnD35PsionicPowerDefinition } from '../types/system/psionics_system.types.ts';
import type {
  DnD35SpellDefinition,
  DnD35SpellEffectUnit,
  DnD35SpellSavingThrow
} from '../types/system/spell_system.types.ts';
import { computeAoEAffectedSquares, computeAoEAffectedSquares3D, type AoETemplateShape } from './aoe_rest.ts';
import { evaluateSpellScalingRule } from './spell_effects.ts';

const ALLEGIANCE_CATEGORIES: ReadonlySet<DnD35TargetCategory> = new Set(['self', 'ally', 'enemy', 'neutral']);

/**
 * Evaluates whether a single `DnD35SpellEffectUnit` is harmful/offensive based strictly on
 * declarative schema fields (zero spell-ID hardcoding).
 */
export function isHarmfulDnD35SpellEffectUnit(
  unit: DnD35SpellEffectUnit,
  spellSavingThrow?: DnD35SpellSavingThrow,
  statusDefs?: Readonly<Record<string, StatusEffectDefinition>>
): boolean {
  if (unit.targetRole === 'caster' || unit.targetRole === 'secondary_ally') {
    return false;
  }
  const effectiveSave = unit.savingThrow ?? spellSavingThrow;
  const isHarmlessSave = effectiveSave?.effect === 'harmless';

  switch (unit.type) {
    case 'damage':
    case 'save_or_die':
    case 'energy_drain':
    case 'ability_harm':
      return true;
    case 'condition': {
      if (unit.curesConditions.length > 0 || isHarmlessSave) return false;
      const statusDef = statusDefs?.[unit.conditionId];
      return statusDef?.detrimental !== false;
    }
    case 'stat_bundle': {
      if (isHarmlessSave) return false;
      return unit.effectBundle.modifiers.some((m) => m.value < 0);
    }
    case 'form_overlay':
      return unit.overlayMode === 'baleful_polymorph';
    case 'dispel':
      return !isHarmlessSave;
    default:
      return false;
  }
}

/**
 * Returns true if a D&D 3.5e spell is harmful/offensive (damage, save-or-die, energy drain,
 * ability harm, detrimental AoE/control conditions, negative stat debuffs, baleful polymorph, or dispel).
 */
export function isOffensiveDnD35Spell(
  spell: DnD35SpellDefinition,
  statusDefs?: Readonly<Record<string, StatusEffectDefinition>>
): boolean {
  if (spell.effectUnits.length > 0) {
    return spell.effectUnits.some((u) => isHarmfulDnD35SpellEffectUnit(u, spell.savingThrow, statusDefs));
  }
  if (spell.damageDice) return true;
  if (spell.effectBundle && spell.savingThrow?.effect !== 'harmless') {
    if (spell.effectBundle.modifiers.some((m) => m.value < 0)) return true;
  }
  return false;
}

/**
 * Returns true if a D&D 3.5e Psionic Power or Psi-Like Ability is harmful/offensive based on
 * declarative power schema fields (damage, lethal save, detrimental status, negative modifiers, or hostile scope).
 */
export function isOffensiveDnD35PsionicPower(
  power: DnD35PsionicPowerDefinition,
  statusDefs?: Readonly<Record<string, StatusEffectDefinition>>
): boolean {
  if (power.targetScope === 'self' || power.targetScope === 'ally' || power.targetScope === 'area_allies') {
    return false;
  }
  if (power.damageDice || power.baseDamageDiceCount > 0 || power.dropHpToNegativeOneOnFailedSave) {
    return true;
  }
  if (power.appliesStatusId !== undefined) {
    const statusDef = statusDefs?.[power.appliesStatusId];
    if (statusDef?.detrimental !== false) return true;
  }
  if (power.modifiers.some((m) => m.value < 0)) {
    return true;
  }
  return power.targetScope === 'hostile' || power.targetScope === 'area_enemies';
}

/** Unified targeting specification produced by {@link buildDnD35eTargetingSpec} for both Magic and Psionics. */
export interface DnD35eTargetingSpec {
  readonly radiusTiles: number;
  readonly maxRangeTiles: number;
  readonly context: TargetingContext;
}

/** Input payload for building a unified D&D 3.5e targeting mode spec across Magic and Psionics. */
export interface BuildDnD35eTargetingSpecParams {
  readonly baseContext: TargetingContext;
  readonly aoeShape?: TargetingContext['aoeShape'] | undefined;
  readonly aoeRadiusFt: number;
  readonly maxRangeTiles: number;
  readonly isOffensive: boolean;
  readonly skipAllies?: boolean | undefined;
}

/**
 * Single-Point-of-Contact builder constructing unified map `targetingMode` metadata (`radiusTiles`,
 * `maxRangeTiles`, `aoeShape`, `isOffensive`, `skipAllies`) for both D&D 3.5e Spells and Psionic Powers.
 */
export function buildDnD35eTargetingSpec(params: BuildDnD35eTargetingSpecParams): DnD35eTargetingSpec {
  const radiusTiles = params.aoeRadiusFt > 0 ? Math.max(1, Math.round(params.aoeRadiusFt / FEET_PER_GRID_SQUARE)) : 0;
  const normalizedShape =
    params.aoeShape === 'burst' ||
    params.aoeShape === 'emanation' ||
    params.aoeShape === 'spread' ||
    params.aoeShape === 'cone' ||
    params.aoeShape === 'line'
      ? params.aoeShape
      : undefined;

  const context: TargetingContext = {
    ...params.baseContext,
    ...(normalizedShape !== undefined ? { aoeShape: normalizedShape } : {}),
    ...(params.skipAllies === true ? { skipAllies: true } : {}),
    isOffensive: params.isOffensive
  };

  return {
    radiusTiles,
    maxRangeTiles: params.maxRangeTiles,
    context
  };
}

/**
 * Projects exact D&D 3.5e AoE preview tiles (`computeAoEAffectedSquares` / `computeAoEAffectedSquares3D`)
 * for an active targeting mode (spells, psionics, breath weapons) so 90° cones, lines, bursts, and
 * spreads match execution geometry and wall occlusion 1:1.
 */
export function computeDnD35eTargetingPreviewTiles(
  state: Readonly<GameState>,
  _actorId: EntityId,
  originPos: { readonly x: number; readonly y: number; readonly z: number },
  targetPos: { readonly x: number; readonly y: number; readonly z: number }
): ReadonlyArray<{ readonly x: number; readonly y: number; readonly z: number }> | undefined {
  const targeting = state.targetingMode;
  if (!targeting?.active) return undefined;
  const ctx = targeting.context;
  const shapeRaw = ctx?.aoeShape;
  const radiusTiles = targeting.radius ?? 0;

  if (
    shapeRaw !== 'cone' &&
    shapeRaw !== 'line' &&
    shapeRaw !== 'burst' &&
    shapeRaw !== 'spread' &&
    shapeRaw !== 'emanation'
  ) {
    return undefined;
  }

  const effectiveRadiusTiles =
    radiusTiles > 0 ? radiusTiles : shapeRaw === 'cone' || shapeRaw === 'line' ? (targeting.maxRangeTiles ?? 0) : 0;
  if (effectiveRadiusTiles <= 0) return undefined;

  const radiusFt = effectiveRadiusTiles * FEET_PER_GRID_SQUARE;
  const templateShape: AoETemplateShape =
    shapeRaw === 'cone' || shapeRaw === 'line' || shapeRaw === 'burst' || shapeRaw === 'emanation'
      ? shapeRaw
      : 'spread';
  const isDirectional = templateShape === 'cone' || templateShape === 'line';
  const origin = isDirectional ? originPos : targetPos;

  // Avoid degenerate zero-vector cone/line when cursor sits directly on the caster.
  if (isDirectional && targetPos.x === originPos.x && targetPos.y === originPos.y) {
    return [];
  }

  if (isMultiZMap(state.map)) {
    const zBounds = getMapZBounds(state.map);
    const isWallAt3D = (x: number, y: number, z: number): boolean => {
      if (z < zBounds.minZ || z > zBounds.maxZ || !isInMapBounds(state.map, x, y, z)) return true;
      const def = getTileDefAt(state, x, y, z);
      if (!def) return true;
      return !def.walkable && def.isOpenAir !== true;
    };
    return computeAoEAffectedSquares3D(templateShape, origin, targetPos, radiusFt, isWallAt3D, {
      state: state as GameState
    });
  }

  const isWallAt2D = (x: number, y: number): boolean => {
    if (!isInMapBounds(state.map, x, y)) return true;
    return !(getTileDefAt(state, x, y)?.walkable ?? false);
  };
  return computeAoEAffectedSquares(templateShape, origin, targetPos, radiusFt, isWallAt2D, {
    state: state as GameState
  }).map((sq) => ({
    x: sq.x,
    y: sq.y,
    z: targetPos.z
  }));
}

/**
 * Determines whether an actor is alive (including `0 HP` Disabled and negative HP above its
 * resolved `deathHpThreshold`, e.g. via Diehard or threshold-expanding feats/spells) and lacks `DeathComponent`.
 */
function isActorAliveForTargeting(state: GameState, candidateId: EntityId): boolean {
  const fighter = getComponent(state, candidateId, ComponentType.Fighter) as FighterComponent | undefined;
  if (!fighter) return false;
  if (getComponent(state, candidateId, ComponentType.Death) !== undefined) return false;
  const dag = evaluateDnD35eEntityDAG(state, candidateId);
  const conIsNull = dag?.dndData.abilityScores?.con?.base === null;
  const deathHpThreshold = dag?.dagResult.deathHpThreshold ?? (conIsNull ? 0 : DND35E_DEATH_HP_THRESHOLD);
  return fighter.hp > deathHpThreshold;
}

/**
 * Evaluates whether `candidateId` matches a composable `validTargetCategories` list relative to `sourceId`.
 * Supports combining allegiance filters (`self`, `ally`, `enemy`, `neutral`) with structural entity kinds
 * (`creature`, `object`, `door`, `wall`, `trap`, `corpse`).
 */
export function matchesTargetCategoryFilter(
  state: GameState,
  sourceId: EntityId,
  candidateId: EntityId,
  validCategories: ReadonlyArray<DnD35TargetCategory>
): boolean {
  if (validCategories.length === 0) return true;

  const fighter = getComponent(state, candidateId, ComponentType.Fighter) as FighterComponent | undefined;
  const death = getComponent(state, candidateId, ComponentType.Death);
  const trap = getComponent(state, candidateId, ComponentType.Trap) as TrapComponent | undefined;
  const lock = getComponent(state, candidateId, ComponentType.Lock);
  const item = getComponent(state, candidateId, ComponentType.Item);
  const tags = (getComponent(state, candidateId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];

  const isLivingCreature = isActorAliveForTargeting(state, candidateId);
  const isCorpse = death !== undefined || (fighter !== undefined && !isLivingCreature) || tags.includes('corpse');
  const isDoor = lock !== undefined || tags.includes('door');
  const isWall = tags.includes('wall');
  const isTrap = trap !== undefined && !trap.triggered;
  const isObject =
    item !== undefined || tags.includes('object') || tags.includes('container') || tags.includes('chest');

  const categorySet = new Set(validCategories);
  const hasAllegianceFilter = validCategories.some((c) => ALLEGIANCE_CATEGORIES.has(c));

  if (isLivingCreature) {
    if (hasAllegianceFilter) {
      if (candidateId === sourceId) return categorySet.has('self');
      const relation = getFactionRelation(state, sourceId, candidateId);
      if (relation === 'friendly') return categorySet.has('ally');
      if (relation === 'hostile') return categorySet.has('enemy');
      return categorySet.has('neutral');
    }
    return categorySet.has('creature');
  }

  if (isCorpse && categorySet.has('corpse')) return true;
  if (isDoor && categorySet.has('door')) return true;
  if (isWall && categorySet.has('wall')) return true;
  if (isTrap && categorySet.has('trap')) return true;
  if (isObject && categorySet.has('object')) return true;

  return false;
}

/** Enumerates all eligible target EntityIds affected at `targetPos` or across an AoE template. */
export function enumerateSpellTargets(
  state: GameState,
  casterId: EntityId,
  casterPos: PositionComponent,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  spell: DnD35SpellDefinition,
  areaMultiplier: number,
  skipAllies = false,
  aoeOverride?: {
    readonly shape?: DnD35SpellDefinition['aoeShape'] | undefined;
    readonly radiusFt?: number | undefined;
  },
  casterLevel?: number,
  allowSelfTarget = false
): ReadonlyArray<EntityId> {
  const effectiveShape = aoeOverride?.shape ?? spell.aoeShape;
  const effectiveRadiusFt = aoeOverride?.radiusFt ?? spell.aoeRadiusFt;
  const isArea =
    aoeOverride !== undefined ||
    spell.targeting?.mode === 'area' ||
    effectiveShape === 'burst' ||
    effectiveShape === 'spread' ||
    effectiveShape === 'cone' ||
    effectiveShape === 'line' ||
    effectiveShape === 'emanation';
  const hasNonCasterUnits =
    spell.effectUnits.length > 0
      ? spell.effectUnits.some((u) => u.type !== 'spatial_field' && u.type !== 'summon' && u.targetRole !== 'caster')
      : Boolean(spell.damageDice);

  const isSelfAnchoredField = spell.effectUnits.some((u) => u.type === 'spatial_field' && u.anchorToCaster);
  if (isSelfAnchoredField) {
    return [casterId];
  }
  if (
    (spell.range === 'personal' || spell.targeting?.mode === 'personal') &&
    (!isArea || effectiveRadiusFt <= 0 || !hasNonCasterUnits)
  ) {
    return [casterId];
  }

  const validCategories = spell.targeting?.validTargetCategories;
  const offensiveSpell = isOffensiveDnD35Spell(spell, state.campaign.status);
  const deliveryKind =
    isArea && effectiveRadiusFt > 0 ? AttackDeliveryKind.AreaEffect : AttackDeliveryKind.SingleTarget;
  const excludesCasterFromPersonalAoE =
    spell.range === 'personal' &&
    !(validCategories?.includes('self') ?? false) &&
    (offensiveSpell || spell.effectUnits.some((u) => u.type === 'condition' && u.curesConditions.length === 0));
  const isEligible = (id: EntityId): boolean => {
    if (excludesCasterFromPersonalAoE && id === casterId) {
      return false;
    }
    if (validCategories !== undefined && validCategories.length > 0) {
      if (!matchesTargetCategoryFilter(state, casterId, id, validCategories)) return false;
    } else {
      if (!isActorAliveForTargeting(state, id)) return false;
    }
    if (
      offensiveSpell &&
      !canAttackHarmTarget(state, casterId, id, deliveryKind, {
        isOffensive: true,
        skipAllies,
        isExplicitTarget: deliveryKind === AttackDeliveryKind.SingleTarget,
        allowSelfHit:
          allowSelfTarget ||
          (validCategories?.includes('self') ?? false) ||
          (deliveryKind === AttackDeliveryKind.AreaEffect &&
            effectiveShape !== 'cone' &&
            !excludesCasterFromPersonalAoE)
      })
    ) {
      return false;
    }
    return true;
  };

  if (isArea && effectiveRadiusFt > 0) {
    const shape: AoETemplateShape =
      effectiveShape === 'cone' ||
      effectiveShape === 'line' ||
      effectiveShape === 'burst' ||
      effectiveShape === 'emanation'
        ? effectiveShape
        : 'spread';
    const origin =
      shape === 'cone' || shape === 'line' || spell.range === 'personal'
        ? { x: casterPos.x, y: casterPos.y, z: casterPos.z ?? 0 }
        : { x: targetPos.x, y: targetPos.y, z: targetPos.z ?? casterPos.z ?? 0 };
    const multiZ = isMultiZMap(state.map);
    const zBounds = getMapZBounds(state.map);
    const squareKeys = new Set<string>();
    if (multiZ) {
      const isWallAt3D = (x: number, y: number, z: number): boolean => {
        if (z < zBounds.minZ || z > zBounds.maxZ || !isInMapBounds(state.map, x, y, z)) return true;
        const def = getTileDefAt(state, x, y, z);
        if (!def) return true;
        return !def.walkable && def.isOpenAir !== true;
      };
      const affected3D = computeAoEAffectedSquares3D(
        shape,
        origin,
        { x: targetPos.x, y: targetPos.y, z: targetPos.z ?? casterPos.z ?? 0 },
        effectiveRadiusFt * areaMultiplier,
        isWallAt3D,
        { state }
      );
      for (const p of affected3D) {
        squareKeys.add(`${p.x},${p.y},${p.z}`);
      }
    } else {
      const isWallAt = (x: number, y: number): boolean => {
        if (!isInMapBounds(state.map, x, y)) return true;
        return !(getTileDefAt(state, x, y)?.walkable ?? false);
      };
      const affectedSquares = computeAoEAffectedSquares(
        shape,
        origin,
        targetPos,
        effectiveRadiusFt * areaMultiplier,
        isWallAt,
        { state }
      );
      for (const p of affectedSquares) {
        squareKeys.add(`${p.x},${p.y},0`);
      }
    }
    const matchedIds = state.entities.filter((id) => {
      const p = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
      if (!p || !isEligible(id)) return false;
      const w = Math.max(1, p.footprintWidth ?? 1);
      const h = Math.max(1, p.footprintHeight ?? 1);
      const pz = p.z ?? 0;
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          if (squareKeys.has(`${p.x + dx},${p.y + dy},${pz}`)) {
            return true;
          }
        }
      }
      return false;
    });
    const maxTargetsRule = spell.targeting?.maxTargetsScaling;
    if (maxTargetsRule !== undefined && casterLevel !== undefined) {
      const maxTargets = Math.max(0, evaluateSpellScalingRule(maxTargetsRule, casterLevel));
      if (matchedIds.length > maxTargets) {
        const distSq = (id: EntityId): number => {
          const p = getComponent(state, id, ComponentType.Position) as PositionComponent | undefined;
          if (!p) return Number.MAX_SAFE_INTEGER;
          const dx = p.x - targetPos.x;
          const dy = p.y - targetPos.y;
          return dx * dx + dy * dy;
        };
        return [...matchedIds]
          .sort((a, b) => {
            if (!offensiveSpell) {
              if (a === casterId && b !== casterId) return -1;
              if (b === casterId && a !== casterId) return 1;
            }
            const da = distSq(a);
            const db = distSq(b);
            if (da !== db) return da - db;
            return a - b;
          })
          .slice(0, maxTargets);
      }
    }
    return matchedIds;
  }

  const entitiesHere = getEntitiesAtPosition(state, targetPos.x, targetPos.y, targetPos.z ?? 0);
  const eligibleHere = entitiesHere.filter((id) => isEligible(id));
  if (eligibleHere.length === 0) return [];
  const preferredActor = eligibleHere.find((id) => isActorAliveForTargeting(state, id));
  return [preferredActor ?? eligibleHere[0]!];
}

/** Predicts hostile, allied, and self victims caught within a candidate spell cast footprint. */
export function predictSpellAoEVictims(
  state: GameState,
  casterId: EntityId,
  casterPos: PositionComponent,
  targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined },
  spell: DnD35SpellDefinition,
  areaMultiplier = 1,
  skipAllies = false
): {
  readonly allTargetIds: ReadonlyArray<EntityId>;
  readonly hostileIds: ReadonlyArray<EntityId>;
  readonly allyIds: ReadonlyArray<EntityId>;
  readonly hitsSelf: boolean;
} {
  const allTargetIds = enumerateSpellTargets(state, casterId, casterPos, targetPos, spell, areaMultiplier, skipAllies);
  const livingActors = allTargetIds.filter((id) => isActorAliveForTargeting(state, id));
  const hostileIds = livingActors.filter((id) => id !== casterId && isHostile(state, casterId, id));
  const allyIds = livingActors.filter((id) => id !== casterId && !isHostile(state, casterId, id));
  const hitsSelf = livingActors.includes(casterId);
  return { allTargetIds, hostileIds, allyIds, hitsSelf };
}
