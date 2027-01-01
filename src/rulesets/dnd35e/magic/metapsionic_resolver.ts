/**
 * @file Leaf XPH Metapsionics & Psionic Focus Rider Resolver (`Gaps 16, 21`).
 * Split from `psionic_focus.ts` so both focus-management and metapsionic transforms remain modular.
 */

import { DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { parseParameterizedFeatId } from '../effect_bundle.ts';
import type { DnD35Alignment, DnD35EntityData } from '../types/dnd35e.types.ts';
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
  readonly resolveAsTouchAttack: boolean;
  readonly conDamageOnHit: number;
  readonly bypassIncorporealMissChance: boolean;
  readonly alignmentDamageBypass?: 'good' | 'evil' | 'lawful' | 'chaotic' | 'self_alignment' | undefined;
  readonly dazzleRoundsOnEnergyPower: number;
  readonly ignoreHardnessBonus?: number | undefined;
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
  readonly rangeMultiplier?: number | undefined;
  readonly areaMultiplier?: number | undefined;
  readonly chainSecondaryTargets?: number | undefined;
  readonly delayRoundsMax?: number | undefined;
  readonly burrowThroughCover: boolean;
  readonly allowOpportunityManifesting: boolean;
  readonly proneOnDamage: boolean;
  readonly energyDamageTypeOverride?: string | undefined;
  readonly drainPpOnHitDice?: string | undefined;
  readonly linkSecondaryPowerIdSupported: boolean;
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
    burrowThroughCover: false,
    allowOpportunityManifesting: false,
    proneOnDamage: false,
    linkSecondaryPowerIdSupported: false,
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
  let resolveAsTouchAttack = false;
  let conDamageOnHit = 0;
  let bypassIncorporealMissChance = false;
  let alignmentDamageBypass: ResolvedPsionicFocusRiderSummary['alignmentDamageBypass'];
  let dazzleRoundsOnEnergyPower = 0;
  let ignoreHardnessBonus: number | undefined;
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
    if (item.rider.resolveAsTouchAttack) resolveAsTouchAttack = true;
    if (item.rider.conDamageOnHit) conDamageOnHit += item.rider.conDamageOnHit;
    if (item.rider.bypassIncorporealMissChance) bypassIncorporealMissChance = true;
    if (item.rider.alignmentDamageBypass) alignmentDamageBypass = item.rider.alignmentDamageBypass;
    if (item.rider.dazzleRoundsOnEnergyPower) {
      dazzleRoundsOnEnergyPower = Math.max(dazzleRoundsOnEnergyPower, item.rider.dazzleRoundsOnEnergyPower);
    }
    if (item.rider.ignoreHardnessBonus !== undefined) {
      ignoreHardnessBonus = Math.max(ignoreHardnessBonus ?? 0, item.rider.ignoreHardnessBonus);
    }
  }
  return {
    totalFocusCost,
    saveDcBonus,
    allowChargeTurn,
    deflectRangedAttack,
    resolveAsTouchAttack,
    conDamageOnHit,
    bypassIncorporealMissChance,
    dazzleRoundsOnEnergyPower,
    appliedFeatIds,
    ...(bonusDamageDice !== undefined ? { bonusDamageDice } : {}),
    ...(damageType !== undefined ? { damageType } : {}),
    ...(alignmentDamageBypass !== undefined ? { alignmentDamageBypass } : {}),
    ...(ignoreHardnessBonus !== undefined ? { ignoreHardnessBonus } : {})
  };
}

/**
 * Projects DR/incorporeal/hardness bypass tags from an active `on_weapon_strike` psionic focus rider
 * (`ghost_attack`, `aligned_attack`, `focused_sunder`) for both melee and ranged attack pipelines.
 */
export function resolveFocusRiderBypassTags(
  rider: Pick<
    ResolvedPsionicFocusRiderSummary,
    'bypassIncorporealMissChance' | 'alignmentDamageBypass' | 'ignoreHardnessBonus'
  >,
  attackerAlignment?: DnD35Alignment | undefined
): ReadonlyArray<string> {
  const extra: string[] = [];
  if (rider.bypassIncorporealMissChance) {
    extra.push(DR_BYPASS_KEY.Incorporeal, 'ghost_touch');
  }
  if (rider.alignmentDamageBypass) {
    if (rider.alignmentDamageBypass === 'self_alignment') {
      if (attackerAlignment === 'LG' || attackerAlignment === 'NG' || attackerAlignment === 'CG') {
        extra.push(DR_BYPASS_KEY.Good);
      }
      if (attackerAlignment === 'LE' || attackerAlignment === 'NE' || attackerAlignment === 'CE') {
        extra.push(DR_BYPASS_KEY.Evil);
      }
      if (attackerAlignment === 'LG' || attackerAlignment === 'LN' || attackerAlignment === 'LE') {
        extra.push(DR_BYPASS_KEY.Lawful);
      }
      if (attackerAlignment === 'CG' || attackerAlignment === 'CN' || attackerAlignment === 'CE') {
        extra.push(DR_BYPASS_KEY.Chaotic);
      }
    } else {
      extra.push(rider.alignmentDamageBypass);
    }
  }
  if (rider.ignoreHardnessBonus !== undefined && rider.ignoreHardnessBonus > 0) {
    extra.push(DR_BYPASS_KEY.Hardness20);
  }
  return extra;
}

/** Validates owned metapsionic feats and summarizes PP fees, focus costs, and power transforms. */
export function summarizeMetapsionics(
  dndData: Partial<DnD35EntityData>,
  sysContent: DnD35SystemContent | null | undefined,
  requestedFeatIds: ReadonlyArray<string> | undefined,
  powerDiscipline?: DnD35PsionicDiscipline,
  powerId?: string
): MetapsionicSummary {
  const uniqueIds = Array.from(new Set(requestedFeatIds ?? []));
  let ppFee = 0;
  let ppFeeReduction = 0;
  let focusCost = 0;
  let actionOverride: 'swift' | undefined;
  let damageMultiplier: number | undefined;
  let maximizeDice = false;
  let extendDurationMultiplier: number | undefined;
  let rangeMultiplier: number | undefined;
  let areaMultiplier: number | undefined;
  let chainSecondaryTargets: number | undefined;
  let delayRoundsMax: number | undefined;
  let burrowThroughCover = false;
  let allowOpportunityManifesting = false;
  let proneOnDamage = false;
  let energyDamageTypeOverride: string | undefined;
  let drainPpOnHitDice: string | undefined;
  let linkSecondaryPowerIdSupported = false;
  let splitRayCount: number | undefined;
  let twinResolution = false;
  let unconditionalManifest = false;
  let negativeEnergyUndeadMode = false;
  let transdimensionalBypass = false;

  for (const fid of uniqueIds) {
    const ownedMatches = (dndData.feats ?? []).filter((f) => f === fid || f.startsWith(`${fid}:`));
    if (ownedMatches.length === 0) {
      return invalidMeta(`Actor does not possess metapsionic feat "${fid}".`);
    }
    const meta: DnD35MetapsionicDescriptor | undefined = resolveFeatDef(sysContent, fid)?.metapsionicDescriptor;
    if (!meta) return invalidMeta(`Feat "${fid}" is not a metapsionic feat.`);
    if (meta.requiresDiscipline && powerDiscipline && meta.requiresDiscipline !== powerDiscipline) {
      return invalidMeta(`Metapsionic feat "${fid}" requires discipline ${meta.requiresDiscipline}.`);
    }
    ppFee += meta.ppFee;
    if (meta.ppFeeReductionForBoundPower) {
      const boundMatchesPower =
        powerId === undefined ||
        ownedMatches.some((owned) => {
          const parsed = parseParameterizedFeatId(owned);
          return parsed.targetId === undefined || parsed.targetId === powerId;
        });
      if (boundMatchesPower) {
        ppFeeReduction += meta.ppFeeReductionForBoundPower;
      }
    }
    focusCost += meta.focusCost;
    if (meta.actionOverride) actionOverride = meta.actionOverride;
    if (meta.damageMultiplier) damageMultiplier = (damageMultiplier ?? 1) * meta.damageMultiplier;
    if (meta.maximizeDice) maximizeDice = true;
    if (meta.extendDurationMultiplier)
      extendDurationMultiplier = (extendDurationMultiplier ?? 1) * meta.extendDurationMultiplier;
    if (meta.rangeMultiplier) rangeMultiplier = (rangeMultiplier ?? 1) * meta.rangeMultiplier;
    if (meta.areaMultiplier) areaMultiplier = (areaMultiplier ?? 1) * meta.areaMultiplier;
    if (meta.chainSecondaryTargets) {
      chainSecondaryTargets = Math.max(chainSecondaryTargets ?? 0, meta.chainSecondaryTargets);
    }
    if (meta.delayRoundsMax) delayRoundsMax = Math.max(delayRoundsMax ?? 0, meta.delayRoundsMax);
    if (meta.burrowThroughCover) burrowThroughCover = true;
    if (meta.allowOpportunityManifesting) allowOpportunityManifesting = true;
    if (meta.proneOnDamage) proneOnDamage = true;
    if (meta.energyDamageTypeOverride) energyDamageTypeOverride = meta.energyDamageTypeOverride;
    if (meta.drainPpOnHitDice) drainPpOnHitDice = meta.drainPpOnHitDice;
    if (meta.linkSecondaryPowerIdSupported) linkSecondaryPowerIdSupported = true;
    if (meta.splitRayCount) splitRayCount = Math.max(splitRayCount ?? 1, meta.splitRayCount);
    if (meta.twinResolution) twinResolution = true;
    if (meta.unconditionalManifest) unconditionalManifest = true;
    if (meta.negativeEnergyUndeadMode) negativeEnergyUndeadMode = true;
    if (meta.transdimensionalBypass) transdimensionalBypass = true;
  }

  return {
    valid: true,
    ppFee: Math.max(0, ppFee - ppFeeReduction),
    focusCost,
    maximizeDice,
    burrowThroughCover,
    allowOpportunityManifesting,
    proneOnDamage,
    linkSecondaryPowerIdSupported,
    twinResolution,
    unconditionalManifest,
    negativeEnergyUndeadMode,
    transdimensionalBypass,
    appliedFeatIds: uniqueIds,
    ...(actionOverride !== undefined ? { actionOverride } : {}),
    ...(damageMultiplier !== undefined ? { damageMultiplier } : {}),
    ...(extendDurationMultiplier !== undefined ? { extendDurationMultiplier } : {}),
    ...(rangeMultiplier !== undefined ? { rangeMultiplier } : {}),
    ...(areaMultiplier !== undefined ? { areaMultiplier } : {}),
    ...(chainSecondaryTargets !== undefined ? { chainSecondaryTargets } : {}),
    ...(delayRoundsMax !== undefined ? { delayRoundsMax } : {}),
    ...(energyDamageTypeOverride !== undefined ? { energyDamageTypeOverride } : {}),
    ...(drainPpOnHitDice !== undefined ? { drainPpOnHitDice } : {}),
    ...(splitRayCount !== undefined ? { splitRayCount } : {})
  };
}
