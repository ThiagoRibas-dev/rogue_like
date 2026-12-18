/**
 * @file Leaf XPH Metapsionics & Psionic Focus Rider Resolver (`Gaps 16, 21`).
 * Split from `psionic_focus.ts` so both focus-management and metapsionic transforms remain modular.
 */

import { parseParameterizedFeatId } from '../effect_bundle.ts';
import type { DnD35EntityData } from '../types/dnd35e.types.ts';
import type {
  DnD35FeatDefinition,
  DnD35MetapsionicDescriptor,
  DnD35PsionicDiscipline,
  DnD35PsionicFocusRider,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';

/** Aggregated summary of active `psionicFocusRider` feat benefits for a trigger. */
export interface ResolvedPsionicFocusRiderSummary {
  readonly totalFocusCost: number;
  readonly saveDcBonus: number;
  readonly bonusDamageDice?: string | undefined;
  readonly damageType?: string | undefined;
  readonly allowChargeTurn: boolean;
  readonly deflectRangedAttack: boolean;
  readonly appliedFeatIds: ReadonlyArray<string>;
}

/** Combined metapsionic cost & transformation summary for a power manifestation (`Gap 21`). */
export interface MetapsionicSummary {
  readonly valid: boolean;
  readonly reason?: string | undefined;
  readonly ppFee: number;
  readonly focusCost: number;
  readonly actionOverride?: 'swift' | undefined;
  readonly damageMultiplier?: number | undefined;
  readonly maximizeDice: boolean;
  readonly extendDurationMultiplier?: number | undefined;
  readonly splitRayCount?: number | undefined;
  readonly twinResolution: boolean;
  readonly unconditionalManifest: boolean;
  readonly negativeEnergyUndeadMode: boolean;
  readonly transdimensionalBypass: boolean;
  readonly appliedFeatIds: ReadonlyArray<string>;
}

function resolveFeatDef(
  sys: DnD35SystemContent | null | undefined,
  rawFeatId: string
): DnD35FeatDefinition | undefined {
  if (!sys?.feats) return undefined;
  return sys.feats[rawFeatId] ?? sys.feats[parseParameterizedFeatId(rawFeatId).baseFeatId];
}

function invalidMeta(reason: string): MetapsionicSummary {
  return {
    valid: false,
    reason,
    ppFee: 0,
    focusCost: 0,
    maximizeDice: false,
    twinResolution: false,
    unconditionalManifest: false,
    negativeEnergyUndeadMode: false,
    transdimensionalBypass: false,
    appliedFeatIds: []
  };
}

/** Collects active `psionicFocusRider` feat entries for `trigger`, honoring `replacesFeatId`. */
export function resolvePsionicFocusRiders(
  dndData: Partial<DnD35EntityData>,
  sysContent: DnD35SystemContent | null | undefined,
  trigger: DnD35PsionicFocusRider['trigger'],
  selectedFeatIds?: ReadonlyArray<string> | undefined
): ResolvedPsionicFocusRiderSummary {
  const active: Array<{ readonly featId: string; readonly rider: DnD35PsionicFocusRider }> = [];
  const replacedIds = new Set<string>();
  for (const fid of selectedFeatIds ?? []) {
    if (!(dndData.feats ?? []).some((f) => f === fid || f.startsWith(`${fid}:`))) continue;
    const rider = resolveFeatDef(sysContent, fid)?.psionicFocusRider;
    if (!rider || rider.trigger !== trigger) continue;
    active.push({ featId: fid, rider });
    if (rider.replacesFeatId) replacedIds.add(rider.replacesFeatId);
  }
  let totalFocusCost = 0;
  let saveDcBonus = 0;
  let bonusDamageDice: string | undefined;
  let damageType: string | undefined;
  let allowChargeTurn = false;
  let deflectRangedAttack = false;
  const appliedFeatIds: string[] = [];
  for (const item of active) {
    if (replacedIds.has(item.featId)) continue;
    appliedFeatIds.push(item.featId);
    totalFocusCost += item.rider.focusCost;
    saveDcBonus += item.rider.saveDcBonus;
    if (item.rider.bonusDamageDice) bonusDamageDice = item.rider.bonusDamageDice;
    if (item.rider.damageType) damageType = item.rider.damageType;
    if (item.rider.allowChargeTurn) allowChargeTurn = true;
    if (item.rider.deflectRangedAttack) deflectRangedAttack = true;
  }
  return {
    totalFocusCost,
    saveDcBonus,
    allowChargeTurn,
    deflectRangedAttack,
    appliedFeatIds,
    ...(bonusDamageDice !== undefined ? { bonusDamageDice } : {}),
    ...(damageType !== undefined ? { damageType } : {})
  };
}

/** Validates owned metapsionic feats and summarizes PP fees, focus costs, and power transforms. */
export function summarizeMetapsionics(
  dndData: Partial<DnD35EntityData>,
  sysContent: DnD35SystemContent | null | undefined,
  requestedFeatIds: ReadonlyArray<string> | undefined,
  powerDiscipline?: DnD35PsionicDiscipline
): MetapsionicSummary {
  const uniqueIds = Array.from(new Set(requestedFeatIds ?? []));
  let ppFee = 0;
  let focusCost = 0;
  let actionOverride: 'swift' | undefined;
  let damageMultiplier: number | undefined;
  let maximizeDice = false;
  let extendDurationMultiplier: number | undefined;
  let splitRayCount: number | undefined;
  let twinResolution = false;
  let unconditionalManifest = false;
  let negativeEnergyUndeadMode = false;
  let transdimensionalBypass = false;

  for (const fid of uniqueIds) {
    if (!(dndData.feats ?? []).some((f) => f === fid || f.startsWith(`${fid}:`))) {
      return invalidMeta(`Actor does not possess metapsionic feat "${fid}".`);
    }
    const meta: DnD35MetapsionicDescriptor | undefined = resolveFeatDef(sysContent, fid)?.metapsionicDescriptor;
    if (!meta) return invalidMeta(`Feat "${fid}" is not a metapsionic feat.`);
    if (meta.requiresDiscipline && powerDiscipline && meta.requiresDiscipline !== powerDiscipline) {
      return invalidMeta(`Metapsionic feat "${fid}" requires discipline ${meta.requiresDiscipline}.`);
    }
    ppFee += meta.ppFee;
    focusCost += meta.focusCost;
    if (meta.actionOverride) actionOverride = meta.actionOverride;
    if (meta.damageMultiplier) damageMultiplier = (damageMultiplier ?? 1) * meta.damageMultiplier;
    if (meta.maximizeDice) maximizeDice = true;
    if (meta.extendDurationMultiplier)
      extendDurationMultiplier = (extendDurationMultiplier ?? 1) * meta.extendDurationMultiplier;
    if (meta.splitRayCount) splitRayCount = Math.max(splitRayCount ?? 1, meta.splitRayCount);
    if (meta.twinResolution) twinResolution = true;
    if (meta.unconditionalManifest) unconditionalManifest = true;
    if (meta.negativeEnergyUndeadMode) negativeEnergyUndeadMode = true;
    if (meta.transdimensionalBypass) transdimensionalBypass = true;
  }

  return {
    valid: true,
    ppFee,
    focusCost,
    maximizeDice,
    twinResolution,
    unconditionalManifest,
    negativeEnergyUndeadMode,
    transdimensionalBypass,
    appliedFeatIds: uniqueIds,
    ...(actionOverride !== undefined ? { actionOverride } : {}),
    ...(damageMultiplier !== undefined ? { damageMultiplier } : {}),
    ...(extendDurationMultiplier !== undefined ? { extendDurationMultiplier } : {}),
    ...(splitRayCount !== undefined ? { splitRayCount } : {})
  };
}
