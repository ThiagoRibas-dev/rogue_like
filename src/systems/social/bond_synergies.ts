import { getComponent } from '../../core/ecs/ecs_core.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type SocialGraphComponent
} from '../../types/components.types.ts';
import type { EntityId, GameState } from '../../types/game-state.types.ts';
import { resolveBondTypes } from './exclusivity.ts';

/**
 * Single conditional stat modifier contribution emitted by an active nearby social bond
 * with hierarchical `sourcePath` provenance (`"bond:<bondKind>/<partnerId>/<synergyId>"` per Rule #19).
 */
export interface BondTacticalModifierContribution {
  readonly targetStat: string;
  readonly value: number;
  readonly bonusType: string;
  readonly sourceId: string;
  readonly sourcePath: string;
  readonly bondKind: string;
  readonly partnerId: EntityId;
  readonly synergyId: string;
}

function normalizeBondSynergyTargetStat(rawTarget: string): string {
  if (rawTarget === 'attack_rolls') return 'attack';
  if (rawTarget === 'damage_rolls') return 'damage';
  if (rawTarget === 'saving_throws_all') return 'saves';
  return rawTarget;
}

/**
 * Evaluates all active Wildermyth-style tactical bond synergies (`BondTypeDefinition.tacticalSynergies`)
 * for `actorId` based on live spatial proximity (`maxRangeTiles`) and partner vitality (`requirePartnerInjured`).
 *
 * Every emitted modifier carries hierarchical `sourcePath: "bond:<bondKind>/<partnerId>/<synergyId>"`
 * per Rule #19 so both D&D 3.5e 18-type bonus stacking (`evaluateEntityDAG`) and Classic combat stats
 * (`computeClassicEffectiveStats`) consume bond synergies without bespoke branches.
 *
 * @param state Current readonly GameState.
 * @param actorId Actor EntityId whose bond synergies are being evaluated.
 * @returns Readonly array of active `BondTacticalModifierContribution` entries.
 */
export function collectActiveBondTacticalSynergies(
  state: Readonly<GameState>,
  actorId: EntityId
): ReadonlyArray<BondTacticalModifierContribution> {
  const socialGraph = getComponent(state, actorId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
  if (!socialGraph) return [];

  const relationEntries = Object.entries(socialGraph.edges);
  if (relationEntries.length === 0) return [];

  const hasAnyBond = relationEntries.some(([, edge]) => edge.bonds.length > 0);
  if (!hasAnyBond) return [];

  const actorPos = getComponent(state, actorId, ComponentType.Position) as PositionComponent | undefined;
  if (!actorPos) return [];

  const bondTypes = resolveBondTypes(state.campaign);
  const activeEntitySet = new Set<EntityId>(state.entities);
  const actorZ = actorPos.z ?? 0;

  const contributions: BondTacticalModifierContribution[] = [];

  for (const [partnerKey, edge] of relationEntries) {
    if (edge.bonds.length === 0) continue;
    const partnerId = edge.targetEntityId;
    if (Number.isNaN(partnerId) || partnerId === actorId || !activeEntitySet.has(partnerId)) {
      continue;
    }

    const partnerFighter = getComponent(state, partnerId, ComponentType.Fighter) as FighterComponent | undefined;
    if (partnerFighter !== undefined && partnerFighter.hp <= 0) {
      continue;
    }

    const partnerPos = getComponent(state, partnerId, ComponentType.Position) as PositionComponent | undefined;
    if (!partnerPos) continue;

    const distTiles = Math.max(
      Math.abs(partnerPos.x - actorPos.x),
      Math.abs(partnerPos.y - actorPos.y),
      Math.abs((partnerPos.z ?? 0) - actorZ)
    );
    const isPartnerInjured = partnerFighter !== undefined && partnerFighter.hp < partnerFighter.maxHp;

    for (const bond of edge.bonds) {
      const bondDef = bondTypes[bond.bondKind];
      if (!bondDef?.tacticalSynergies || bondDef.tacticalSynergies.length === 0) continue;

      for (const synergy of bondDef.tacticalSynergies) {
        if (distTiles > synergy.maxRangeTiles) continue;
        if (synergy.requirePartnerInjured && !isPartnerInjured) continue;

        if (synergy.dnd35eModifiers.length > 0) {
          for (const mod of synergy.dnd35eModifiers) {
            if (!mod.targetStat || mod.value === 0) continue;
            contributions.push({
              targetStat: normalizeBondSynergyTargetStat(mod.targetStat),
              value: mod.value,
              bonusType: mod.bonusType,
              sourceId: `bond:${bond.bondKind}:${synergy.id}`,
              sourcePath: `bond:${bond.bondKind}/${partnerKey}/${synergy.id}`,
              bondKind: bond.bondKind,
              partnerId,
              synergyId: synergy.id
            });
          }
        } else {
          if (synergy.classicAttackBonus !== 0) {
            contributions.push({
              targetStat: 'attack',
              value: synergy.classicAttackBonus,
              bonusType: 'morale',
              sourceId: `bond:${bond.bondKind}:${synergy.id}`,
              sourcePath: `bond:${bond.bondKind}/${partnerKey}/${synergy.id}`,
              bondKind: bond.bondKind,
              partnerId,
              synergyId: synergy.id
            });
          }
          if (synergy.classicDefenseBonus !== 0) {
            contributions.push({
              targetStat: 'ac',
              value: synergy.classicDefenseBonus,
              bonusType: 'morale',
              sourceId: `bond:${bond.bondKind}:${synergy.id}`,
              sourcePath: `bond:${bond.bondKind}/${partnerKey}/${synergy.id}`,
              bondKind: bond.bondKind,
              partnerId,
              synergyId: synergy.id
            });
          }
        }
      }
    }
  }

  return contributions;
}

/**
 * Computes a fast deterministic cache signature for `actorId`'s active bond tactical synergies
 * so `evaluateDnD35eEntityDAG` invalidates its cached DAG entry whenever bonded partners move
 * in/out of synergy range or become injured. Returns `""` immediately for actors without bonds.
 *
 * @param state Current readonly GameState.
 * @param actorId Actor EntityId.
 * @returns Deterministic string signature of active bond synergies.
 */
export function computeBondSynergyCacheSignature(state: Readonly<GameState>, actorId: EntityId): string {
  const active = collectActiveBondTacticalSynergies(state, actorId);
  if (active.length === 0) return '';
  return active.map((c) => `${c.sourcePath}:${c.targetStat}=${c.value}@${c.bonusType}`).join('|');
}
