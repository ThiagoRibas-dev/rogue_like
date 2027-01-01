/**
 * @file Per-target effect-unit application helpers for runtime D&D 3.5e spell execution.
 * Applies evaluated `DnD35SpellEffectUnit`s and top-level `effectBundle`s.
 */

import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import { addComponent, getComponent, queryEntities, removeComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { upsertPropertyOverlayLayer } from '../../../core/ecs/property_overlay.ts';
import { addFloatingText } from '../../../systems/damage.system.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { isHostile } from '../../../utils/faction.ts';
import { applyStatusEffect, removeStatusEffect } from '../../../systems/status-effect.system.ts';
import { getEffectiveWorldClockConfig } from '../../../systems/world_clock.system.ts';
import {
  ComponentType,
  type ActiveStatusBreathModeDescriptor,
  type ActiveStatusContingency,
  type ActiveStatusDischargePayload,
  type ActiveStatusIllusionMask,
  type ActiveStatusModifierCondition,
  type ActiveStatusModifierEntry,
  type ActiveStatusMovementStepDamage,
  type DamageComponent,
  type FighterComponent,
  type ItemComponent,
  type ItemOverlayEntry,
  type ItemOverlayTriggerDescriptor,
  type MovementModes,
  type PositionComponent,
  type PropertyOverlayLayer,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState, SubTargetRef } from '../../../types/game-state.types.ts';
import { assertNever } from '../../../utils/assert.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import {
  buildBypassTag,
  buildCombatRoundTag,
  buildNaturalLimbMagicTag,
  buildNaturalLimbTag,
  DND35E_CONDITION_ID,
  DND35E_CREATURE_TYPE_TAG,
  DND35E_DAMAGE_MODE_TAG,
  DND35E_DELIVERY_TAG,
  DND35E_ENERGY_BYPASS_TAG,
  DND35E_IMMUNITY_KEY,
  DND35E_NATURAL_LIMB_KEY,
  DND35E_RULE_KEY,
  DND35E_STATUS_TAG,
  DND35E_TEMPORAL_TAG,
  DR_BYPASS_KEY
} from '../constants/protocol_keys.constants.ts';
import { resolveAttackRoll } from '../combat/attack_roll.ts';
import { resolveTargetCritImmunity } from '../combat/crit_immunity.ts';
import { applyConditionWithEscalation } from '../combat/condition_registry.ts';
import { evaluateSimpleDurationRounds } from '../combat/item_overlay_triggers.ts';
import { applyDnD35eHealingToActor } from '../combat/maneuver_healing.ts';
import { hasNegativeEnergyAffinity } from './energy_affinity.ts';
import { tryExecuteDeclarativeRollReroll } from '../combat/roll_intervention.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import {
  measureFootprintToFootprintDistanceFt,
  syncDnD35eActorSpatialFootprint
} from '../spatial/footprint_resolver.ts';
import { revokeModifiersByPathPrefix } from '../modifiers/provenance.ts';
import { resolveTypedModifiers } from '../modifiers/stacking_engine.ts';
import { checkMagicalAbilityHealingAllowed, cureOrTreatDnD35eAfflictions } from '../afflictions/affliction_cure.ts';
import { exposeActorToAffliction } from '../afflictions/affliction_exposure.ts';
import { resolveAfflictionBehaviorProfile } from '../afflictions/affliction_profile.ts';
import { applyDnD35eAbilityLossToActor } from '../combat/ability_loss_helper.ts';
import { hasActorImmunity } from '../semantic_tags.ts';
import { getDnD35EntityData, getDnD35ItemsRegistry, setDnD35EntityData } from '../srd_registry.ts';
import {
  ALL_ABILITY_IDS,
  type AbilityScoresRecord,
  type DamageReductionRule,
  type DnD35ConditionId,
  type StatModifier,
  type TemporaryDamageReductionEntry
} from '../types/dnd35e.types.ts';
import { applyNegativeLevelsToActor } from '../progression/ledger_level_drain.ts';
import type {
  DnD35EffectBundle,
  DnD35MetamagicDescriptor,
  DnD35RaceDefinition,
  DnD35SystemContent
} from '../types/dnd35e_system.types.ts';
import type { DnD35SpellDefinition, DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import { evaluateMetamagicDamage, type MetamagicSpellModifiers } from './metamagic_dispel.ts';
import { executePositionSwap } from './planar_transit_resolver.ts';
import { applyMagicPsionicDamageMitigation } from './resistance_resolver.ts';
import { applySpecialSpellUnit } from './spell_cast_units.ts';
import { initializeSpellTurningPool } from './spell_turning.ts';
import {
  evaluateSpellScalingRule,
  materializeSpellUnitModifiers,
  materializeTopLevelSpellModifiers,
  projectSpellEffectTags
} from './spell_effects.ts';
import {
  classifyEffectPolarity,
  EXTEND_METAMAGIC_DURATION_MULTIPLIER,
  formatSpellModifiersSummary,
  parseSpellDurationTurns,
  POLARITY_COLORS
} from './spell_duration.ts';
import {
  collectActorNaturalLimbCandidates,
  collectActorSubTargetCandidates,
  findNaturalLimbCandidate,
  formatSubTargetCastMessage,
  itemMatchesOverlayFilter,
  resolveItemOwnershipRelation
} from './spell_subtarget.ts';

const MIN_ABILITY_SCORE_DEFAULT = 1;
const DEFAULT_FORM_ABILITY_SCORE = 10;
const DEFAULT_FORM_LAND_SPEED_FT = 30;
const SHAPECHANGE_OVERLAY_PRIORITY = 115;
const POLYMORPH_OVERLAY_PRIORITY = 110;
const ENERGY_IMMUNITY_EQUIVALENT_RESISTANCE = 999;
const BASE_SPELL_SAVE_DC = 10;
const BASE_TOUCH_AC = 10;
const DEFAULT_RANGED_TOUCH_CRIT_THREAT = 20;
const DEFAULT_RANGED_TOUCH_CRIT_MULTIPLIER = 2;
const CURE_ONLY_CONDITION_SENTINELS: ReadonlySet<string> = new Set([
  'none',
  'heal_restoration',
  'flesh_restored',
  'poison_neutralized'
]);

/** Canonical condition ID -> actor immunity token(s) blocking condition application from spells. */
const CONDITION_IMMUNITY_KEY_MAP: Readonly<Record<string, ReadonlyArray<string>>> = {
  paralyzed: [DND35E_IMMUNITY_KEY.Paralysis],
  asleep: [DND35E_IMMUNITY_KEY.Sleep],
  stunned: [DND35E_IMMUNITY_KEY.Stunning, 'stun'],
  blinded: [DND35E_IMMUNITY_KEY.Blindness, 'blind'],
  deafened: [DND35E_IMMUNITY_KEY.Deafness, 'deaf']
};

/** Maximum radius in feet for Healing Hymn performance aura (`30 ft`, Complete Champion p. 47). */
export const HEALING_HYMN_RADIUS_FT = 30;

/**
 * Computes the bonus healing granted by an active Healing Hymn performed by the caster or
 * a nearby ally within 30 feet (Complete Champion p. 47).
 * Grants +1 HP per Perform rank of the highest-ranking active performer.
 */
export function resolveHealingHymnBonus(state: GameState, casterId: EntityId): number {
  const casterPos = getComponent(state, casterId, ComponentType.Position) as PositionComponent | undefined;
  let maxBonus = 0;

  const candidateIds = queryEntities(state, [ComponentType.StatusEffects]);
  for (const candidateId of candidateIds) {
    const statusComp = getComponent(state, candidateId, ComponentType.StatusEffects) as
      StatusEffectsComponent | undefined;
    if (!statusComp || !statusComp.activeEffects.some((eff) => eff.effectId === 'healing_hymn_active')) {
      continue;
    }
    if (candidateId !== casterId) {
      if (isHostile(state, casterId, candidateId)) continue;
      if (casterPos) {
        const candidatePos = getComponent(state, candidateId, ComponentType.Position) as PositionComponent | undefined;
        if (candidatePos) {
          const dist = measureFootprintToFootprintDistanceFt(
            casterPos.x,
            casterPos.y,
            casterPos.footprintWidth ?? 1,
            casterPos.footprintHeight ?? 1,
            candidatePos.x,
            candidatePos.y,
            candidatePos.footprintWidth ?? 1,
            candidatePos.footprintHeight ?? 1
          );
          if (dist > HEALING_HYMN_RADIUS_FT) continue;
        }
      }
    }

    const singerDnd = getDnD35EntityData(state, candidateId);
    let performRanks = singerDnd.skillRanks['perform'] ?? 0;
    for (const [skillId, ranks] of Object.entries(singerDnd.skillRanks)) {
      if (skillId.startsWith('perform') && ranks > performRanks) {
        performRanks = ranks;
      }
    }
    if (performRanks > maxBonus) {
      maxBonus = performRanks;
    }
  }

  return maxBonus;
}

/** Inputs required to apply resolved spell units onto a single target entity. */
export interface ApplySpellEffectsContext {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly targetPos: { readonly x: number; readonly y: number; readonly z?: number | undefined };
  readonly spell: DnD35SpellDefinition;
  readonly units: ReadonlyArray<DnD35SpellEffectUnit>;
  readonly casterLevel: number;
  readonly castId: string;
  readonly metamagic: MetamagicSpellModifiers;
  readonly casterAbilityMod: number;
  readonly totalBab: number;
  readonly saveResultByUnitId: Readonly<Record<string, boolean>>;
  readonly sysContent: DnD35SystemContent | undefined;
  readonly dcBonus?: number | undefined;
  readonly effectiveSaveDc?: number | undefined;
  readonly targetItemEntityId?: EntityId | undefined;
  readonly subTarget?: SubTargetRef | undefined;
  readonly damageConversion?: DnD35MetamagicDescriptor['damageConversion'] | undefined;
  readonly alignmentDamageProfile?: DnD35MetamagicDescriptor['alignmentDamageProfile'] | undefined;
  readonly damageMultiplier?: number | undefined;
  readonly statusIdOverride?: string | undefined;
  readonly sourcePathOverride?: string | undefined;
  readonly casterStatModifiers?: ReadonlyArray<StatModifier> | undefined;
  readonly casterSelfTags?: ReadonlyArray<string> | undefined;
}

function extractEffectBundleDamageReduction(
  bundle: DnD35EffectBundle,
  casterLevel: number
): TemporaryDamageReductionEntry | undefined {
  if (bundle.damageReduction !== undefined) {
    let resolvedAmount = bundle.damageReduction.amount;
    if (bundle.damageReduction.tiers && bundle.damageReduction.tiers.length > 0) {
      let bestMinCl = -1;
      for (const tier of bundle.damageReduction.tiers) {
        if (casterLevel >= tier.minCl && tier.minCl >= bestMinCl) {
          bestMinCl = tier.minCl;
          resolvedAmount = tier.amount;
        }
      }
    }
    if (resolvedAmount <= 0) return undefined;
    let remainingAbsorb: number | undefined;
    if (bundle.damageReduction.absorbPerCl !== undefined) {
      const scaled = bundle.damageReduction.absorbPerCl * Math.max(1, casterLevel);
      remainingAbsorb =
        bundle.damageReduction.absorbMax !== undefined ? Math.min(scaled, bundle.damageReduction.absorbMax) : scaled;
    } else if (bundle.damageReduction.absorbFlat !== undefined) {
      remainingAbsorb = bundle.damageReduction.absorbFlat;
    }
    return {
      sourcePath: '',
      amount: resolvedAmount,
      bypassTags: bundle.damageReduction.bypassTags,
      ...(bundle.damageReduction.requireAllTags !== undefined
        ? { requireAllTags: bundle.damageReduction.requireAllTags }
        : {}),
      ...(remainingAbsorb !== undefined ? { remainingAbsorb } : {})
    };
  }
  const drMod = bundle.modifiers.find((m) => m.target === 'dr' && m.value > 0);
  if (!drMod) return undefined;
  const bypassOverride = bundle.ruleOverrides.find((r) => r.ruleKey === 'dr_bypass_tags');
  const rawBypass = bypassOverride?.value;
  const bypassTags: string[] =
    typeof rawBypass === 'string' && rawBypass.trim().length > 0
      ? rawBypass
          .split(',')
          .map((t) => t.trim())
          .filter((t) => t.length > 0)
      : [];
  return {
    sourcePath: '',
    amount: drMod.value,
    bypassTags
  };
}

function appendSpellTemporaryDamageReduction(
  state: GameState,
  targetId: EntityId,
  spellSourcePath: string,
  drRule: DamageReductionRule & { readonly remainingAbsorb?: number | undefined }
): GameState {
  if (drRule.amount <= 0) return state;
  const targetDnd = getDnD35EntityData(state, targetId);
  const existing = (targetDnd.temporaryDamageReductions ?? []).filter(
    (entry) => entry.sourcePath !== spellSourcePath && !entry.sourcePath.startsWith(`${spellSourcePath}/`)
  );
  const nextEntry: TemporaryDamageReductionEntry = {
    sourcePath: spellSourcePath,
    amount: drRule.amount,
    bypassTags: drRule.bypassTags,
    ...(drRule.requireAllTags !== undefined ? { requireAllTags: drRule.requireAllTags } : {}),
    ...(drRule.remainingAbsorb !== undefined ? { remainingAbsorb: drRule.remainingAbsorb } : {})
  };
  return setDnD35EntityData(state, targetId, {
    ...targetDnd,
    temporaryDamageReductions: [...existing, nextEntry]
  });
}

const MAX_ITEM_OVERLAY_ENHANCEMENT = 5;

function applyLimbSpellOverlay(params: {
  readonly state: GameState;
  readonly casterId: EntityId;
  readonly targetId: EntityId;
  readonly spell: DnD35SpellDefinition;
  readonly unitId: string;
  readonly castId: string;
  readonly casterLevel: number;
  readonly parsedDuration: { readonly isPermanent: boolean; readonly durationTurns: number };
  readonly limbKey: string;
  readonly limbLabel: string;
  readonly bonusMagnitude: number | undefined;
  readonly extraTags: ReadonlyArray<string>;
  readonly extraMods: ReadonlyArray<StatModifier>;
}): GameState {
  const {
    state,
    casterId,
    targetId,
    spell,
    unitId,
    castId,
    casterLevel,
    parsedDuration,
    limbKey,
    limbLabel,
    bonusMagnitude,
    extraTags,
    extraMods
  } = params;
  const sourcePath = `spell:${spell.id}:${castId}/unit:${unitId}/limb:${limbKey}`;
  const effectTagsAny =
    limbKey === DND35E_NATURAL_LIMB_KEY.All ? [DND35E_NATURAL_LIMB_KEY.TagAll] : [buildNaturalLimbTag(limbKey)];
  const limbMods: StatModifier[] = [...extraMods];
  if (bonusMagnitude !== undefined && bonusMagnitude > 0) {
    limbMods.push(
      {
        targetStat: 'strike_attack',
        value: bonusMagnitude,
        bonusType: 'enhancement',
        sourceId: `${spell.id}:${limbKey}:atk`,
        sourcePath: `${sourcePath}/atk`,
        origin: 'spell',
        condition: { effectTagsAny }
      },
      {
        targetStat: 'strike_damage',
        value: bonusMagnitude,
        bonusType: 'enhancement',
        sourceId: `${spell.id}:${limbKey}:dmg`,
        sourcePath: `${sourcePath}/dmg`,
        origin: 'spell',
        condition: { effectTagsAny }
      }
    );
  }

  const targetDnd = getDnD35EntityData(state, targetId);
  const limbSuffix = `/limb:${limbKey}/`;
  const existingMods = (targetDnd.statModifiers ?? []).filter((m) => {
    const p = m.sourcePath ?? '';
    return !(p.startsWith(`spell:${spell.id}:`) && p.includes(limbSuffix));
  });
  let nextState = setDnD35EntityData(state, targetId, {
    ...targetDnd,
    statModifiers: [...existingMods, ...limbMods]
  });
  const magicTag =
    limbKey === DND35E_NATURAL_LIMB_KEY.All ? DND35E_NATURAL_LIMB_KEY.MagicAll : buildNaturalLimbMagicTag(limbKey);
  const grantedTags = Array.from(
    new Set([...(bonusMagnitude !== undefined && bonusMagnitude > 0 ? [magicTag] : []), ...extraTags])
  );
  const statusComp = getComponent(nextState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const bonusLabel = bonusMagnitude !== undefined && bonusMagnitude > 0 ? ` (+${bonusMagnitude})` : '';
  const entry = {
    effectId: `${spell.id}:${limbKey}`,
    duration: parsedDuration.isPermanent ? 1 : parsedDuration.durationTurns,
    sourceEntityId: casterId,
    sourcePath,
    casterLevel,
    polarity: 'buff' as const,
    displayName: `${spell.name}${bonusLabel} — ${limbLabel}`,
    summary: `Enhances ${limbLabel}${bonusLabel}`,
    color: POLARITY_COLORS.buff,
    ...(parsedDuration.isPermanent ? { isPermanent: true } : {}),
    ...(grantedTags.length > 0 ? { grantedTags } : {})
  };
  const filtered = (statusComp?.activeEffects ?? []).filter((e) => e.effectId !== entry.effectId);
  nextState = addComponent(nextState, targetId, {
    type: ComponentType.StatusEffects,
    activeEffects: [...filtered, entry]
  });
  return nextState;
}

export function buildScaledDiceExpression(baseDice: string, scaledDiceCount: number, scaledFlat: number): string {
  const normalized = baseDice.replace(/\s+/g, '');
  if (normalized === '0') {
    return String(scaledFlat);
  }
  const match = /^(\d+)d(\d+)(?:([+-])(\d+))?$/i.exec(normalized);
  if (!match) {
    return scaledFlat !== 0 ? `${normalized}${scaledFlat > 0 ? `+${scaledFlat}` : scaledFlat}` : normalized;
  }
  const count = scaledDiceCount > 0 ? scaledDiceCount : Number.parseInt(match[1] ?? '1', 10);
  const sides = Number.parseInt(match[2] ?? '6', 10);
  const baseSign = match[3] === '-' ? -1 : 1;
  const baseFlat = match[4] !== undefined ? Number.parseInt(match[4], 10) : 0;
  const totalFlat = baseSign * baseFlat + scaledFlat;
  if (totalFlat === 0) return `${count}d${sides}`;
  return totalFlat > 0 ? `${count}d${sides}+${totalFlat}` : `${count}d${sides}${totalFlat}`;
}

const DIE_SIZE_STEPS: ReadonlyArray<number> = [4, 6, 8, 10, 12];

function stepDieSides(baseDice: string, dieStepDelta: number): string {
  if (dieStepDelta === 0) return baseDice;
  const normalized = baseDice.replace(/\s+/g, '');
  const match = /^(\d+)d(\d+)(.*)$/i.exec(normalized);
  if (!match) return baseDice;
  const count = match[1] ?? '1';
  const rawSides = Number.parseInt(match[2] ?? '6', 10);
  const rest = match[3] ?? '';
  const idx = DIE_SIZE_STEPS.indexOf(rawSides);
  if (idx < 0) return baseDice;
  const nextIdx = Math.max(0, Math.min(DIE_SIZE_STEPS.length - 1, idx + dieStepDelta));
  return `${count}d${DIE_SIZE_STEPS[nextIdx]}${rest}`;
}

function resolveAlignmentDamageEntry(
  state: Readonly<GameState>,
  targetId: EntityId,
  profile: DnD35MetamagicDescriptor['alignmentDamageProfile'] | undefined
): { readonly multiplier: number; readonly dieStepDelta?: number | undefined } | undefined {
  if (!profile) return undefined;
  const targetAlignment = getDnD35EntityData(state as GameState, targetId).alignment;
  if (!targetAlignment) return undefined;
  if (targetAlignment.includes('G')) return profile.good;
  if (targetAlignment.includes('E')) return profile.evil;
  return profile.neutral;
}

function buildSpellDeliveryAndTemporalTags(
  state: Readonly<GameState>,
  casterId: EntityId,
  spell: DnD35SpellDefinition
): ReadonlyArray<string> {
  const tags: string[] = [];
  if (spell.aoeShape !== 'single' && spell.aoeRadiusFt > 0) {
    tags.push(DND35E_DELIVERY_TAG.Area);
  } else if (spell.range === 'touch') {
    tags.push(DND35E_DELIVERY_TAG.MeleeTouch);
  } else if (spell.targeting?.mode === 'ray') {
    tags.push(DND35E_DELIVERY_TAG.Ray, DND35E_DELIVERY_TAG.RangedTouch, DND35E_DELIVERY_TAG.FirstRay);
  }

  const combatStartedTurn = getDnD35EntityData(state as GameState, casterId).combatStartedTurn;
  const round = combatStartedTurn !== undefined ? Math.max(1, (state.globalTurn ?? 0) - combatStartedTurn + 1) : 1;
  if (round <= 1) {
    tags.push(DND35E_TEMPORAL_TAG.FirstRoundOfCombat);
  }
  tags.push(buildCombatRoundTag(round));
  return tags;
}

function queueDamageOnEntity(
  state: GameState,
  targetId: EntityId,
  sourceEntityId: EntityId,
  amount: number,
  damageType: string,
  extraTags: ReadonlyArray<string> = []
): GameState {
  const mitigatedAmount = applyMagicPsionicDamageMitigation(state, targetId, amount);
  if (mitigatedAmount <= 0) return state;
  const existing = getComponent(state, targetId, ComponentType.Damage) as DamageComponent | undefined;
  const nextInstance = {
    amount: mitigatedAmount,
    sourceEntityId,
    tags: Array.from(new Set([CONSOLE_EFFECT_TAG.Spell, damageType, buildBypassTag(DR_BYPASS_KEY.All), ...extraTags]))
  };
  return addComponent(state, targetId, {
    type: ComponentType.Damage,
    instances: [...(existing?.instances ?? []), nextInstance]
  });
}

function appendTargetModifiers(
  state: GameState,
  targetId: EntityId,
  spellId: string,
  castId: string,
  newModifiers: ReadonlyArray<StatModifier>
): GameState {
  if (newModifiers.length === 0) return state;
  const targetDnd = getDnD35EntityData(state, targetId);
  const existing = targetDnd.statModifiers ?? [];
  const bareSpellRoot = `spell:${spellId}`;
  const currentCastPrefix = `spell:${spellId}:${castId}`;
  const incomingPaths = new Set(newModifiers.map((m) => m.sourcePath ?? m.sourceId));
  const cleaned = existing.filter((m) => {
    const path = m.sourcePath ?? m.sourceId;
    if (incomingPaths.has(path)) return false;
    const isThisSpell =
      path === bareSpellRoot || path.startsWith(`${bareSpellRoot}:`) || path.startsWith(`${bareSpellRoot}/`);
    if (!isThisSpell) return true;
    return path === currentCastPrefix || path.startsWith(`${currentCastPrefix}/`);
  });
  return setDnD35EntityData(state, targetId, {
    ...targetDnd,
    statModifiers: [...cleaned, ...newModifiers]
  });
}

interface AppliedTargetSpellEffectsTracker {
  readonly modifiers: StatModifier[];
  readonly grantedTags: string[];
  readonly appliedConditions: Array<{
    readonly unitId: string;
    readonly conditionId: string;
    readonly unit: Extract<DnD35SpellEffectUnit, { type: 'condition' }>;
  }>;
  hasAbilityHarm: boolean;
  hasTemporaryDr?: boolean | undefined;
  contingency?: ActiveStatusContingency | undefined;
  dischargePayload?: ActiveStatusDischargePayload | undefined;
  remainingTurnLevels?: number | undefined;
  modalRequiredStanceTag?: string | undefined;
  expireTurningWhenDepleted?: boolean | undefined;
  modalSpellId?: string | undefined;
  activeModeId?: string | undefined;
  dynamicEnergyResistances?: Record<string, number> | undefined;
  energyAbsorptionRemaining?: Record<string, number> | undefined;
  abilityDamageAbsorptionRemaining?:
    { readonly remaining: number; readonly abilities?: ReadonlyArray<string> | undefined } | undefined;
  grantedBreathModes?: ActiveStatusBreathModeDescriptor[] | undefined;
  appliedSpellDamageBonus?: boolean | undefined;
  breaksOnHostileAction?: boolean | undefined;
  onMovementStepDamage?: ActiveStatusMovementStepDamage | undefined;
  illusionMask?: ActiveStatusIllusionMask | undefined;
  hasPersistentBundlePayload?: boolean | undefined;
}

function resolveEffectiveSpellSaveDc(ctx: ApplySpellEffectsContext): number {
  return ctx.effectiveSaveDc ?? BASE_SPELL_SAVE_DC + ctx.spell.level + ctx.casterAbilityMod + (ctx.dcBonus ?? 0);
}

function captureEffectBundleStatusMetadata(
  tracker: AppliedTargetSpellEffectsTracker,
  bundle: DnD35EffectBundle,
  effectiveSaveDc: number
): void {
  if (bundle.breaksOnHostileAction === true) {
    tracker.breaksOnHostileAction = true;
  }
  if (bundle.onMovementStepDamage !== undefined) {
    tracker.onMovementStepDamage = {
      dice: bundle.onMovementStepDamage.dice,
      damageType: bundle.onMovementStepDamage.damageType,
      ...(bundle.onMovementStepDamage.saveType !== undefined ? { saveType: bundle.onMovementStepDamage.saveType } : {}),
      ...(bundle.onMovementStepDamage.saveEffect !== undefined
        ? { saveEffect: bundle.onMovementStepDamage.saveEffect }
        : {})
    };
  }
  if (bundle.illusionMaskProfile !== undefined) {
    const prof = bundle.illusionMaskProfile;
    tracker.illusionMask = {
      maskKind: prof.maskKind,
      ...(prof.maskedAuraSchool !== undefined ? { maskedAuraSchool: prof.maskedAuraSchool } : {}),
      willDisbeliefDc: effectiveSaveDc,
      ...(prof.falseSceneSummary !== undefined ? { falseSceneSummary: prof.falseSceneSummary } : {})
    };
  }
  if ((bundle.weaponStrikeRiders?.length ?? 0) > 0 || (bundle.incomingDamageMultipliers?.length ?? 0) > 0) {
    tracker.hasPersistentBundlePayload = true;
  }
}

function resolveOncePerTargetSpellDamageBonus(
  ctx: ApplySpellEffectsContext,
  tracker: AppliedTargetSpellEffectsTracker,
  damageType: string
): number {
  if (tracker.appliedSpellDamageBonus === true) return 0;
  const casterMods = ctx.casterStatModifiers;
  if (!casterMods || casterMods.length === 0) return 0;
  const dmgMods = casterMods.filter((m) => m.targetStat === 'spell_damage');
  if (dmgMods.length === 0) return 0;
  const effectTags = Array.from(new Set([...projectSpellEffectTags(ctx.spell, ctx.metamagic), damageType]));
  const bonus = resolveTypedModifiers(dmgMods, {
    ...(ctx.casterSelfTags !== undefined ? { selfTags: ctx.casterSelfTags } : {}),
    effectTags
  });
  if (bonus !== 0) {
    tracker.appliedSpellDamageBonus = true;
  }
  return bonus;
}

function applySingleSpellUnit(
  ctx: ApplySpellEffectsContext,
  unit: DnD35SpellEffectUnit,
  saved: boolean,
  tracker: AppliedTargetSpellEffectsTracker
): GameState {
  const { casterId, targetId, targetPos, spell, casterLevel, castId, metamagic, sysContent } = ctx;
  let runningState = ctx.state;
  const targetStatusesForCapImm = getComponent(runningState, targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const isImmuneToCapability = (targetStatusesForCapImm?.activeEffects ?? []).some(
    (eff) =>
      (eff.duration > 0 || eff.isPermanent === true) &&
      eff.immuneCapabilityIds !== undefined &&
      eff.immuneCapabilityIds.includes(spell.id)
  );
  if (isImmuneToCapability) {
    return addMessage(
      runningState,
      `${resolveEntityDisplayName(runningState, targetId, 'Target')} is immune to ${spell.name}!`,
      MessageLogCategory.CombatMiss
    );
  }
  const saveEffect = unit.savingThrow?.effect ?? spell.savingThrow?.effect ?? 'negates';

  if (saved && (saveEffect === 'negates' || saveEffect === 'disbelief')) {
    return runningState;
  }
  if (saved && saveEffect === 'partial') {
    const unitSaveType = unit.savingThrow?.saveType ?? spell.savingThrow?.saveType;
    if (unitSaveType === 'fort' || unitSaveType === 'will') {
      const targetDagForMettle = evaluateDnD35eEntityDAG(runningState, targetId);
      const hasMettle =
        targetDagForMettle?.ruleOverrides?.some(
          (r) => r.ruleKey === DND35E_RULE_KEY.MettleFortWillNegate && r.value === true
        ) ?? false;
      if (hasMettle) {
        return runningState;
      }
    }
  }

  switch (unit.type) {
    case 'damage': {
      const alignEntry = resolveAlignmentDamageEntry(runningState, targetId, ctx.alignmentDamageProfile);
      if (alignEntry && alignEntry.multiplier <= 0) {
        return runningState;
      }
      const usePartialSaveDice = saved && saveEffect === 'partial' && unit.partialSaveDamageDice !== undefined;
      const diceCount =
        !usePartialSaveDice && unit.diceCountScaling ? evaluateSpellScalingRule(unit.diceCountScaling, casterLevel) : 0;
      const flatBonus =
        !usePartialSaveDice && unit.flatBonusScaling ? evaluateSpellScalingRule(unit.flatBonusScaling, casterLevel) : 0;
      const projectiles =
        !usePartialSaveDice && unit.projectileCountScaling
          ? Math.max(1, evaluateSpellScalingRule(unit.projectileCountScaling, casterLevel))
          : 1;
      const rawUnitDice = usePartialSaveDice ? unit.partialSaveDamageDice! : unit.dice;
      const baseDice = alignEntry?.dieStepDelta ? stepDieSides(rawUnitDice, alignEntry.dieStepDelta) : rawUnitDice;
      const expr = usePartialSaveDice ? baseDice : buildScaledDiceExpression(baseDice, diceCount, flatBonus);
      const unitMeta = unit.metamagicScalable ? metamagic : undefined;
      let totalAmt = 0;
      for (let p = 0; p < projectiles; p++) {
        totalAmt += evaluateMetamagicDamage(expr, unitMeta).totalDamage;
      }
      totalAmt = Math.max(0, totalAmt + resolveOncePerTargetSpellDamageBonus(ctx, tracker, unit.damageType));
      if (ctx.damageMultiplier !== undefined && unit.metamagicScalable) {
        totalAmt = Math.floor(totalAmt * ctx.damageMultiplier);
      }
      if (alignEntry) {
        totalAmt = Math.floor(totalAmt * alignEntry.multiplier);
      }
      if (saved && saveEffect === 'half') {
        const unitSaveType = unit.savingThrow?.saveType ?? spell.savingThrow?.saveType;
        const targetDagForMettle = evaluateDnD35eEntityDAG(runningState, targetId);
        const hasMettle =
          (unitSaveType === 'fort' || unitSaveType === 'will') &&
          (targetDagForMettle?.ruleOverrides?.some(
            (r) => r.ruleKey === DND35E_RULE_KEY.MettleFortWillNegate && r.value === true
          ) ??
            false);
        totalAmt = hasMettle ? 0 : Math.floor(totalAmt / 2);
      }
      const deliveryTags = buildSpellDeliveryAndTemporalTags(runningState, casterId, spell);
      const conv = ctx.damageConversion;
      const convApplies =
        conv !== undefined &&
        (conv.requiredSourceDamageTypes === undefined ||
          conv.requiredSourceDamageTypes.length === 0 ||
          conv.requiredSourceDamageTypes.includes(unit.damageType));
      const bypassTags: string[] = [...deliveryTags, ...(unit.isNonlethal ? [DND35E_DAMAGE_MODE_TAG.Nonlethal] : [])];
      if (convApplies) {
        if (conv.bypassEnergyResistance) {
          bypassTags.push(DND35E_ENERGY_BYPASS_TAG.EnergyResistance);
        }
        if (conv.halfDamageAgainstImmunity) {
          bypassTags.push(DND35E_ENERGY_BYPASS_TAG.EnergyImmunityHalf);
        }
      }
      if (convApplies && conv.splitUntypedRatio !== undefined && conv.splitUntypedRatio > 0 && totalAmt > 0) {
        const splitAmt = Math.floor(totalAmt * conv.splitUntypedRatio);
        const remainderAmt = Math.max(0, totalAmt - splitAmt);
        if (remainderAmt > 0) {
          runningState = queueDamageOnEntity(
            runningState,
            targetId,
            casterId,
            remainderAmt,
            unit.damageType,
            bypassTags
          );
        }
        if (splitAmt > 0) {
          runningState = queueDamageOnEntity(
            runningState,
            targetId,
            casterId,
            splitAmt,
            conv.splitDamageType ?? 'divine',
            unit.isNonlethal ? [...deliveryTags, DND35E_DAMAGE_MODE_TAG.Nonlethal] : deliveryTags
          );
        }
      } else if (unit.damageType === 'negative') {
        const targetDnd = getDnD35EntityData(runningState, targetId);
        const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
        if (hasNegativeEnergyAffinity(targetDnd, targetDag?.selfTags ?? [])) {
          const healRes = applyDnD35eHealingToActor(runningState, targetId, totalAmt);
          runningState = healRes.state;
        } else {
          runningState = queueDamageOnEntity(runningState, targetId, casterId, totalAmt, unit.damageType, bypassTags);
        }
      } else {
        runningState = queueDamageOnEntity(runningState, targetId, casterId, totalAmt, unit.damageType, bypassTags);
      }
      if (!saved && unit.ongoingBurnOnFailedSave) {
        const burnCfg = unit.ongoingBurnOnFailedSave;
        const burnDag = evaluateDnD35eEntityDAG(runningState, targetId);
        const isImmuneToBurnType =
          (burnDag?.dndData.immunities ?? []).includes(burnCfg.damageType) ||
          (burnDag?.dndData.energyResistance?.[burnCfg.damageType] ?? 0) >= ENERGY_IMMUNITY_EQUIVALENT_RESISTANCE;
        if (!isImmuneToBurnType) {
          const burnDur = burnCfg.durationRounds * (metamagic.extend ? EXTEND_METAMAGIC_DURATION_MULTIPLIER : 1);
          runningState = applyStatusEffect(
            runningState,
            targetId,
            `${burnCfg.statusId}:${spell.id}`,
            burnDur,
            casterId,
            undefined,
            {
              displayName: burnCfg.displayName ?? `${spell.name} Burn`,
              polarity: 'debuff',
              color: POLARITY_COLORS.debuff,
              sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}:burn`,
              casterLevel,
              ongoingBurn: {
                damageDice: burnCfg.damageDice,
                damageType: burnCfg.damageType
              },
              replaceExisting: true
            }
          );
          runningState = addMessage(
            runningState,
            `${resolveEntityDisplayName(runningState, targetId, 'Target')} catches fire (${burnCfg.damageDice} ${burnCfg.damageType}/rd)!`,
            MessageLogCategory.CombatHit
          );
        }
      }
      return runningState;
    }

    case 'healing': {
      const flatBonus = unit.flatBonusScaling ? evaluateSpellScalingRule(unit.flatBonusScaling, casterLevel) : 0;
      const projectiles = unit.projectileCountScaling
        ? Math.max(1, evaluateSpellScalingRule(unit.projectileCountScaling, casterLevel))
        : 1;
      const expr = buildScaledDiceExpression(unit.dice, 0, flatBonus);
      const unitMeta = unit.metamagicScalable ? metamagic : undefined;
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
      const isUndead =
        targetDnd.creatureType === 'undead' ||
        (targetDag?.selfTags.includes(DND35E_CREATURE_TYPE_TAG.Undead) ?? false) ||
        (targetDag?.selfTags.includes('undead') ?? false);
      const hasNegAffinity = hasNegativeEnergyAffinity(targetDnd, targetDag?.selfTags ?? []);
      if (hasNegAffinity && unit.invertsForUndead) {
        let totalHostileDmg = 0;
        if (unit.requiresRangedTouchForHostile && isHostile(runningState, casterId, targetId)) {
          const casterDag = evaluateDnD35eEntityDAG(runningState, casterId);
          const strMod = casterDag?.dagResult.effectiveAbilityModifiers.str ?? 0;
          const dexMod = casterDag?.dagResult.effectiveAbilityModifiers.dex ?? 0;
          const rayAtkBonus =
            casterDag !== undefined ? casterDag.dagResult.attackBonus - strMod + dexMod : ctx.totalBab + dexMod;
          const touchAc = targetDag?.dagResult.acBreakdown.touchAC ?? BASE_TOUCH_AC;
          const targetImmuneToCrits = resolveTargetCritImmunity({
            attackerSelfTags: casterDag?.selfTags,
            targetSelfTags: targetDag?.selfTags,
            targetImmunities: targetDag?.dndData.immunities,
            baseImmuneOverride:
              isUndead || (targetDag?.dndData.immunities ?? []).includes(DND35E_IMMUNITY_KEY.CriticalHits),
            mode: 'crit'
          }).effectiveImmune;
          let hitCount = 0;
          for (let p = 0; p < projectiles; p++) {
            const rollRes = resolveAttackRoll({
              attackBonus: rayAtkBonus,
              targetAC: touchAc,
              weaponDice: expr,
              strModifier: 0,
              handedness: 'one_handed',
              flatDamageBonus: 0,
              critThreatMin: DEFAULT_RANGED_TOUCH_CRIT_THREAT,
              critMultiplier: DEFAULT_RANGED_TOUCH_CRIT_MULTIPLIER,
              targetImmuneToCrits
            });
            if (rollRes.hit) {
              hitCount++;
              const baseRayDmg = Math.max(1, evaluateMetamagicDamage(expr, unitMeta).totalDamage);
              const critMult =
                rollRes.isCriticalConfirmed && !targetImmuneToCrits ? DEFAULT_RANGED_TOUCH_CRIT_MULTIPLIER : 1;
              totalHostileDmg += baseRayDmg * critMult;
            }
          }
          if (hitCount === 0) {
            return addMessage(
              runningState,
              `${spell.name}: All ${projectiles} ray(s) miss ${resolveEntityDisplayName(runningState, targetId, 'target')} (Touch AC ${touchAc}).`,
              MessageLogCategory.CombatMiss
            );
          }
        } else {
          for (let p = 0; p < projectiles; p++) {
            totalHostileDmg += Math.max(1, evaluateMetamagicDamage(expr, unitMeta).totalDamage);
          }
          if (saved && saveEffect === 'half') {
            totalHostileDmg = Math.floor(totalHostileDmg / 2);
          }
        }
        return queueDamageOnEntity(runningState, targetId, casterId, totalHostileDmg, 'positive');
      }

      const rollHealAmount = (): number => {
        let rolled = 0;
        for (let p = 0; p < projectiles; p++) {
          rolled += Math.max(1, evaluateMetamagicDamage(expr, unitMeta).totalDamage);
        }
        return rolled;
      };
      let amount = rollHealAmount();
      const healReroll = tryExecuteDeclarativeRollReroll({
        state: runningState,
        entityId: casterId,
        rollKind: 'healing',
        initialNaturalRoll: amount,
        initialTotal: amount,
        rollLabel: `${spell.name} healing`,
        rerollFn: () => {
          const nextRoll = rollHealAmount();
          return { naturalRoll: nextRoll, total: nextRoll };
        }
      });
      runningState = healReroll.state;
      if (healReroll.rerolled) {
        amount = healReroll.total;
      }
      if (ctx.damageMultiplier !== undefined && unit.metamagicScalable) {
        amount = Math.floor(amount * ctx.damageMultiplier);
      }
      const hymnBonus = resolveHealingHymnBonus(runningState, casterId);
      if (hymnBonus > 0) {
        amount += hymnBonus;
        runningState = addMessage(
          runningState,
          `Healing Hymn empowers healing (+${hymnBonus} HP).`,
          MessageLogCategory.CombatHit
        );
      }
      if (saved && saveEffect === 'half') {
        amount = Math.floor(amount / 2);
      }
      if (unit.isTemporaryHp) {
        const nextTemp = Math.max(targetDnd.tempHp, amount);
        runningState = setDnD35EntityData(runningState, targetId, { ...targetDnd, tempHp: nextTemp });
        runningState = addFloatingText(runningState, targetId, `+${amount} TMP`, '#38bdf8');
        return addMessage(runningState, `${spell.name} grants ${amount} temporary HP.`, MessageLogCategory.System);
      }
      const fighter = getComponent(runningState, targetId, ComponentType.Fighter) as FighterComponent | undefined;
      if (!fighter) return runningState;
      const healRes = applyDnD35eHealingToActor(runningState, targetId, amount, {
        sourceKind: 'spell',
        casterLevel,
        ...(spell.subschool !== undefined ? { spellSubschool: spell.subschool } : {}),
        effectTags: [
          ...spell.descriptors,
          `spell:${spell.id}`,
          `school:${spell.school}`,
          ...(spell.subschool !== undefined ? [`subschool:${spell.subschool}`] : [])
        ]
      });
      runningState = healRes.state;
      if (healRes.deniedByRule !== undefined) {
        return runningState;
      }
      return addMessage(
        runningState,
        `${spell.name} heals ${healRes.hpRestored} HP${healRes.bufferReduced > 0 ? ` and reduces delayed damage by ${healRes.bufferReduced}` : ''}.`,
        MessageLogCategory.System
      );
    }

    case 'stat_bundle': {
      captureEffectBundleStatusMetadata(tracker, unit.effectBundle, resolveEffectiveSpellSaveDc(ctx));
      const unitMods = materializeSpellUnitModifiers(spell, unit, casterLevel, castId, {
        isSelfTarget: targetId === casterId
      });
      tracker.modifiers.push(...unitMods);
      for (const gTag of unit.effectBundle.grantedTags) {
        if (!tracker.grantedTags.includes(gTag)) tracker.grantedTags.push(gTag);
      }
      if (unit.effectBundle.energyAbsorption) {
        for (const [el, amt] of Object.entries(unit.effectBundle.energyAbsorption)) {
          if (amt <= 0) continue;
          const prevAbs = tracker.energyAbsorptionRemaining ?? {};
          tracker.energyAbsorptionRemaining = {
            ...prevAbs,
            [el]: Math.max(prevAbs[el] ?? 0, amt)
          };
        }
      }
      if (unit.chosenEnergyResistance) {
        const cfg = unit.chosenEnergyResistance;
        const requestedElem = ctx.subTarget?.kind === 'energy_type' ? ctx.subTarget.energyType : undefined;
        const chosenElement =
          requestedElem && cfg.allowedElements.includes(requestedElem as typeof cfg.defaultElement)
            ? requestedElem
            : cfg.defaultElement;
        let resistVal = 0;
        if (cfg.tiers && cfg.tiers.length > 0) {
          for (const tier of cfg.tiers) {
            if (casterLevel >= tier.minCl && tier.value > resistVal) {
              resistVal = tier.value;
            }
          }
        } else if (cfg.scaling) {
          resistVal = Math.max(0, evaluateSpellScalingRule(cfg.scaling, casterLevel));
        }
        if (resistVal > 0) {
          if (cfg.mode === 'absorption') {
            const prevAbs = tracker.energyAbsorptionRemaining ?? {};
            tracker.energyAbsorptionRemaining = {
              ...prevAbs,
              [chosenElement]: Math.max(prevAbs[chosenElement] ?? 0, resistVal)
            };
            runningState = addMessage(
              runningState,
              `${spell.name} grants ${chosenElement} absorption (${resistVal} pts) to ${resolveEntityDisplayName(runningState, targetId, 'Target')}.`,
              MessageLogCategory.System
            );
          } else {
            const prevResMap = tracker.dynamicEnergyResistances ?? {};
            tracker.dynamicEnergyResistances = {
              ...prevResMap,
              [chosenElement]: Math.max(prevResMap[chosenElement] ?? 0, resistVal)
            };
            runningState = addMessage(
              runningState,
              `${spell.name} grants ${chosenElement} resistance ${resistVal} to ${resolveEntityDisplayName(runningState, targetId, 'Target')}.`,
              MessageLogCategory.System
            );
          }
        }
      }
      const toggleAct = unit.effectBundle.activatedAbilities.find((a) => a.toggleGroup !== undefined);
      if (toggleAct) {
        tracker.modalSpellId = spell.id;
        const defaultAct =
          unit.effectBundle.activatedAbilities.find(
            (a) => a.toggleGroup === toggleAct.toggleGroup && a.isDefaultInGroup === true
          ) ?? toggleAct;
        if (tracker.activeModeId === undefined) {
          tracker.activeModeId = defaultAct.abilityId;
        }
      }
      runningState = appendTargetModifiers(runningState, targetId, spell.id, castId, unitMods);
      const unitDr = extractEffectBundleDamageReduction(unit.effectBundle, casterLevel);
      if (unitDr !== undefined) {
        const drSourcePath = ctx.sourcePathOverride ?? `spell:${spell.id}:${castId}`;
        runningState = appendSpellTemporaryDamageReduction(runningState, targetId, drSourcePath, unitDr);
        tracker.hasTemporaryDr = true;
      }
      if (unit.effectBundle.abilityDamageAbsorption !== undefined) {
        tracker.abilityDamageAbsorptionRemaining = {
          remaining: unit.effectBundle.abilityDamageAbsorption.amount,
          ...(unit.effectBundle.abilityDamageAbsorption.abilities !== undefined
            ? { abilities: unit.effectBundle.abilityDamageAbsorption.abilities }
            : {})
        };
      }
      const clearsDrain = unit.effectBundle.ruleOverrides.some(
        (r) => r.ruleKey === 'clears_negative_levels_and_ability_drain' && r.value === true
      );
      if (clearsDrain) {
        const abHealCheck = checkMagicalAbilityHealingAllowed({
          state: runningState,
          targetId,
          casterLevel
        });
        runningState = abHealCheck.state;
        let restoredAnything = false;
        const preDnd = getDnD35EntityData(runningState, targetId);
        if ((preDnd.negativeLevels ?? 0) > 0) {
          runningState = applyNegativeLevelsToActor(runningState, targetId, 0);
          restoredAnything = true;
        }
        if (abHealCheck.allowed) {
          const curDnd = getDnD35EntityData(runningState, targetId);
          const nextAbilities: Record<string, AbilityScoresRecord[keyof AbilityScoresRecord]> = {
            ...curDnd.abilityScores
          };
          for (const abId of ALL_ABILITY_IDS) {
            const score = curDnd.abilityScores[abId];
            if (score.damage > 0 || score.drain > 0 || score.tempPenalty > 0) {
              nextAbilities[abId] = { ...score, damage: 0, drain: 0, tempPenalty: 0 };
              restoredAnything = true;
            }
          }
          const abilityIdSet = new Set<string>(ALL_ABILITY_IDS);
          const existingMods = curDnd.statModifiers ?? [];
          const removedPrefixes = new Set<string>();
          const cleanedMods = existingMods.filter((m) => {
            const shouldRemove = m.origin === 'spell' && m.value < 0 && abilityIdSet.has(m.targetStat);
            if (shouldRemove && m.sourcePath) {
              removedPrefixes.add(m.sourcePath.split('/').slice(0, 2).join('/'));
            }
            return !shouldRemove;
          });
          if (cleanedMods.length !== existingMods.length) {
            restoredAnything = true;
          }
          if (restoredAnything) {
            runningState = setDnD35EntityData(runningState, targetId, {
              ...curDnd,
              abilityScores: nextAbilities as unknown as AbilityScoresRecord,
              statModifiers: cleanedMods
            });
            if (removedPrefixes.size > 0) {
              const statusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
                StatusEffectsComponent | undefined;
              if (statusComp) {
                const filteredStatuses = statusComp.activeEffects.filter((eff) => {
                  if (!eff.sourcePath || !removedPrefixes.has(eff.sourcePath)) return true;
                  const stillHasMods = cleanedMods.some((m) => (m.sourcePath ?? '').startsWith(eff.sourcePath!));
                  return stillHasMods || eff.linkedConditionId !== undefined || (eff.grantedTags?.length ?? 0) > 0;
                });
                if (filteredStatuses.length === 0) {
                  runningState = removeComponent(runningState, targetId, ComponentType.StatusEffects);
                } else if (filteredStatuses.length !== statusComp.activeEffects.length) {
                  runningState = addComponent(runningState, targetId, {
                    ...statusComp,
                    activeEffects: filteredStatuses
                  });
                }
              }
            }
          }
        }
        if (restoredAnything) {
          runningState = addMessage(
            runningState,
            abHealCheck.allowed
              ? `${spell.name} restores drained abilities and dispels negative levels.`
              : `${spell.name} dispels negative levels (ability restoration remains blocked).`,
            MessageLogCategory.System
          );
        }
      }
      const lesserHealOverride = unit.effectBundle.ruleOverrides.find(
        (r) => r.ruleKey === 'heals_temporary_ability_damage_and_fatigue'
      );
      if (lesserHealOverride) {
        const abHealCheck = checkMagicalAbilityHealingAllowed({
          state: runningState,
          targetId,
          casterLevel
        });
        runningState = abHealCheck.state;
        const curDnd = getDnD35EntityData(runningState, targetId);
        const healAmt = Math.max(
          1,
          evaluateDiceExpression(typeof lesserHealOverride.value === 'string' ? lesserHealOverride.value : '1d4').total
        );
        const nextAbilities: Record<string, AbilityScoresRecord[keyof AbilityScoresRecord]> = {
          ...curDnd.abilityScores
        };
        let worstAb: (typeof ALL_ABILITY_IDS)[number] | undefined;
        let worstDmg = 0;
        let changed = false;
        for (const abId of ALL_ABILITY_IDS) {
          const score = curDnd.abilityScores[abId];
          if (abHealCheck.allowed && score.damage > worstDmg) {
            worstDmg = score.damage;
            worstAb = abId;
          }
          if (abHealCheck.allowed && score.tempPenalty > 0) {
            nextAbilities[abId] = { ...nextAbilities[abId]!, tempPenalty: 0 };
            changed = true;
          }
        }
        if (abHealCheck.allowed && worstAb !== undefined && worstDmg > 0) {
          const prevScore = nextAbilities[worstAb]!;
          nextAbilities[worstAb] = { ...prevScore, damage: Math.max(0, prevScore.damage - healAmt) };
          changed = true;
        }
        const abilityIdSet = new Set<string>(ALL_ABILITY_IDS);
        const existingMods = curDnd.statModifiers ?? [];
        const cleanedMods = existingMods.filter(
          (m) => !(m.origin === 'spell' && m.value < 0 && abilityIdSet.has(m.targetStat))
        );
        if (cleanedMods.length !== existingMods.length) changed = true;

        const prevConds = curDnd.conditions ?? [];
        let nextConds: ReadonlyArray<DnD35ConditionId> = [...prevConds];
        if (nextConds.includes('exhausted')) {
          nextConds = applyConditionWithEscalation(
            nextConds.filter((c) => c !== 'exhausted'),
            'fatigued',
            sysContent?.conditionEffects
          );
          changed = true;
        } else if (nextConds.includes('fatigued')) {
          nextConds = nextConds.filter((c) => c !== 'fatigued');
          changed = true;
        }
        if (changed) {
          runningState = setDnD35EntityData(runningState, targetId, {
            ...curDnd,
            abilityScores: nextAbilities as unknown as AbilityScoresRecord,
            statModifiers: cleanedMods,
            conditions: nextConds
          });
          runningState = addMessage(
            runningState,
            `${spell.name} restores temporary ability damage and relieves fatigue.`,
            MessageLogCategory.System
          );
        }
      }
      return runningState;
    }

    case 'condition': {
      const cureSet = new Set(unit.curesConditions);
      let blockedCureSet = new Set<string>();
      if (unit.curesConditions.length > 0) {
        const cureRes = cureOrTreatDnD35eAfflictions({
          state: runningState,
          targetId,
          cureTags: unit.curesConditions,
          casterLevel
        });
        runningState = cureRes.state;
        blockedCureSet = new Set(cureRes.blockedCureTags);
        const postCureStatusComp = getComponent(runningState, targetId, ComponentType.StatusEffects) as
          StatusEffectsComponent | undefined;
        const curedCurseSourcePaths: string[] = [];
        for (const eff of postCureStatusComp?.activeEffects ?? []) {
          const effTags = eff.grantedTags ?? [];
          const effSpellId = eff.effectId.startsWith('spell:') ? eff.effectId.slice('spell:'.length) : eff.effectId;
          const effSpell = sysContent?.spells?.[effSpellId];
          const isCurseEffect =
            effTags.includes(DND35E_STATUS_TAG.CurseUndispellable) ||
            (effSpell?.tags?.includes(DND35E_STATUS_TAG.Curse) ?? false) ||
            (effSpell?.effectBundle?.grantedTags?.includes(DND35E_STATUS_TAG.CurseUndispellable) ?? false) ||
            (effSpell?.effectUnits?.some(
              (su) =>
                su.type === 'stat_bundle' && su.effectBundle.grantedTags.includes(DND35E_STATUS_TAG.CurseUndispellable)
            ) ??
              false);
          const matchesCurseCure =
            cureSet.has(DND35E_CONDITION_ID.Cursed) && isCurseEffect && !blockedCureSet.has(DND35E_CONDITION_ID.Cursed);
          if ((cureSet.has(eff.effectId) || matchesCurseCure) && !blockedCureSet.has(eff.effectId.toLowerCase())) {
            runningState = removeStatusEffect(runningState, targetId, eff.effectId, 'cured');
            if (eff.sourcePath) {
              curedCurseSourcePaths.push(eff.sourcePath.split('/').slice(0, 2).join('/'));
            }
          }
        }
        if (curedCurseSourcePaths.length > 0) {
          const curTargetDnd = getDnD35EntityData(runningState, targetId);
          let remainingMods = curTargetDnd.statModifiers ?? [];
          for (const prefix of curedCurseSourcePaths) {
            remainingMods = revokeModifiersByPathPrefix(remainingMods, prefix);
          }
          if (remainingMods.length !== (curTargetDnd.statModifiers ?? []).length) {
            runningState = setDnD35EntityData(runningState, targetId, {
              ...curTargetDnd,
              statModifiers: remainingMods
            });
          }
        }
      }
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const filtered = targetDnd.conditions.filter((c) => !cureSet.has(c) || blockedCureSet.has(c.toLowerCase()));
      const rawCondId = unit.conditionId;
      const conditionImmunityKeys = CONDITION_IMMUNITY_KEY_MAP[rawCondId];
      let blockedByImmunity = false;
      if (conditionImmunityKeys !== undefined) {
        const condTargetDag = evaluateDnD35eEntityDAG(runningState, targetId);
        const targetImm = condTargetDag?.dndData.immunities ?? targetDnd.immunities;
        const targetSelfTags = condTargetDag?.selfTags ?? [];
        blockedByImmunity = conditionImmunityKeys.some((k) => hasActorImmunity(targetImm, targetSelfTags, k));
      }
      const isValidCondition =
        !blockedByImmunity &&
        rawCondId !== 'none' &&
        (sysContent?.conditionEffects === undefined
          ? !CURE_ONLY_CONDITION_SENTINELS.has(rawCondId)
          : sysContent.conditionEffects[rawCondId] !== undefined);
      if (blockedByImmunity) {
        const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
        runningState = addMessage(
          runningState,
          `${targetName} is immune to ${rawCondId}!`,
          MessageLogCategory.CombatMiss
        );
      }
      if (unit.afflictionId !== undefined) {
        if (filtered.length !== targetDnd.conditions.length) {
          runningState = setDnD35EntityData(runningState, targetId, { ...targetDnd, conditions: filtered });
        }
        const affDef = sysContent?.poisons?.[unit.afflictionId] ?? sysContent?.diseases?.[unit.afflictionId];
        const affProfile = affDef ? resolveAfflictionBehaviorProfile(affDef) : undefined;
        const isPurePoison =
          affProfile !== undefined &&
          affProfile.effectTags.includes('effect:poison') &&
          !affProfile.effectTags.includes('effect:ravage');
        const expRes = exposeActorToAffliction({
          state: runningState,
          targetId,
          afflictionId: unit.afflictionId,
          sourceEntityId: casterId,
          originOverride: 'sp',
          skipInitialSave: true,
          immediateOnset: unit.immediateOnset ?? true,
          ...(isPurePoison && ctx.effectiveSaveDc !== undefined ? { dcOverride: ctx.effectiveSaveDc } : {}),
          sourcePath: `spell:${spell.id}:${castId}`,
          casterLevel
        });
        runningState = expRes.state;
        if (expRes.contracted && isValidCondition) {
          const postDnd = getDnD35EntityData(runningState, targetId);
          const nextConds = applyConditionWithEscalation(
            postDnd.conditions,
            rawCondId as DnD35ConditionId,
            sysContent?.conditionEffects
          );
          runningState = setDnD35EntityData(runningState, targetId, { ...postDnd, conditions: nextConds });
          tracker.appliedConditions.push({ unitId: unit.unitId, conditionId: rawCondId, unit });
        }
        return runningState;
      }
      const nextConds = isValidCondition
        ? applyConditionWithEscalation(filtered, rawCondId as DnD35ConditionId, sysContent?.conditionEffects)
        : filtered;
      runningState = setDnD35EntityData(runningState, targetId, { ...targetDnd, conditions: nextConds });
      if (isValidCondition) {
        tracker.appliedConditions.push({ unitId: unit.unitId, conditionId: rawCondId, unit });
      }
      return runningState;
    }

    case 'ability_harm': {
      const flat = unit.flatBonusScaling ? evaluateSpellScalingRule(unit.flatBonusScaling, casterLevel) : 0;
      const expr = buildScaledDiceExpression(unit.dice, 0, flat);
      let rawLoss = Math.max(MIN_ABILITY_SCORE_DEFAULT, evaluateDiceExpression(expr).total);
      if (saved && (saveEffect === 'half' || saveEffect === 'partial')) {
        rawLoss = Math.max(1, Math.floor(rawLoss / 2));
      }
      const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
      const targetDnd = targetDag?.dndData ?? getDnD35EntityData(runningState, targetId);
      const imm = targetDag?.dndData.immunities ?? [];
      if (spell.descriptors.some((desc) => imm.includes(desc))) {
        const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
        return addMessage(runningState, `${targetName} is immune to ${spell.name}.`, MessageLogCategory.CombatMiss);
      }
      if (unit.harmKind === 'damage' || unit.harmKind === 'drain') {
        const lossRes = applyDnD35eAbilityLossToActor(
          runningState,
          targetId,
          [
            {
              ability: unit.ability,
              kind: unit.harmKind,
              amount: rawLoss,
              ...(unit.minimumScore !== undefined ? { minimumScore: unit.minimumScore } : {})
            }
          ],
          { killerId: casterId }
        );
        runningState = lossRes.state;
        const appliedAmount = lossRes.applied.reduce((sum, entry) => sum + entry.amount, 0);
        if (appliedAmount <= 0) return runningState;
        const targetName = resolveEntityDisplayName(runningState, targetId, 'Target');
        return addMessage(
          runningState,
          `${spell.name} deals ${appliedAmount} ${unit.ability.toUpperCase()} ${unit.harmKind} to ${targetName}.`,
          MessageLogCategory.CombatHit
        );
      }
      const mod: StatModifier = {
        sourceId: unit.unitId,
        sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
        targetStat: unit.ability,
        bonusType: 'untyped',
        value: -rawLoss,
        origin: 'spell'
      };
      tracker.modifiers.push(mod);
      tracker.hasAbilityHarm = true;
      return setDnD35EntityData(runningState, targetId, {
        ...targetDnd,
        statModifiers: [...(targetDnd.statModifiers ?? []), mod]
      });
    }

    case 'spatial_field':
    case 'dispel':
    case 'summon':
    case 'spell_strike':
    case 'save_or_die':
    case 'energy_drain':
    case 'terrain_sculpt':
    case 'fluid_spawn':
    case 'penance_assignment':
    case 'planar_transit':
    case 'resurrection':
    case 'corpse_commune':
    case 'modify_taint':
    case 'diagnose_afflictions':
    case 'purify_consumables':
    case 'apply_reactive_affliction_ward':
    case 'information_query':
    case 'decoy_pool':
    case 'grant_temporary_sla':
    case 'random_effect_table':
    case 'initiative_shift':
    case 'grant_ally_action':
    case 'cleanse_conditions':
    case 'ally_immediate_attack_or_move':
    case 'resource_pool_delta':
      return applySpecialSpellUnit({
        state: runningState,
        casterId,
        targetId,
        targetPos,
        spell,
        unit,
        saved,
        casterLevel,
        castId,
        metamagic,
        casterAbilityMod: ctx.casterAbilityMod,
        totalBab: ctx.totalBab,
        sysContent,
        ...(ctx.dcBonus !== undefined ? { dcBonus: ctx.dcBonus } : {}),
        effectiveSaveDc: resolveEffectiveSpellSaveDc(ctx),
        ...(ctx.subTarget !== undefined ? { subTarget: ctx.subTarget } : {}),
        queueDamage: queueDamageOnEntity,
        buildDice: buildScaledDiceExpression
      });

    case 'quicken_cast_grant': {
      const maxQuickenLevel = evaluateSpellScalingRule(unit.maxSpellLevelScaling, casterLevel);
      const quickenMod: StatModifier = {
        sourceId: unit.unitId,
        sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
        targetStat: 'quicken_max_spell_level',
        bonusType: 'untyped',
        value: maxQuickenLevel,
        origin: 'spell',
        ...(unit.condition !== undefined ? { condition: unit.condition } : {})
      };
      tracker.modifiers.push(quickenMod);
      runningState = appendTargetModifiers(runningState, targetId, spell.id, castId, [quickenMod]);
      return addMessage(
        runningState,
        `${spell.name} enables quickened casting up to spell level ${maxQuickenLevel}.`,
        MessageLogCategory.System
      );
    }

    case 'retaliation_rider': {
      const riderMod: StatModifier = {
        sourceId: unit.unitId,
        sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
        targetStat: 'retaliation_rider_active',
        bonusType: 'untyped',
        value: Math.max(1, casterLevel),
        origin: 'spell',
        ...(unit.condition !== undefined ? { condition: unit.condition } : {})
      };
      tracker.modifiers.push(riderMod);
      return appendTargetModifiers(runningState, targetId, spell.id, castId, [riderMod]);
    }

    case 'form_overlay': {
      const isOffensivePolymorph =
        unit.overlayMode === 'baleful_polymorph' ||
        (casterId !== targetId && isHostile(runningState, casterId, targetId));
      if (isOffensivePolymorph) {
        const targetDnd = getDnD35EntityData(runningState, targetId);
        const targetDag = evaluateDnD35eEntityDAG(runningState, targetId);
        if (hasActorImmunity(targetDnd.immunities ?? [], targetDag?.selfTags ?? [], DND35E_IMMUNITY_KEY.Polymorph)) {
          return addMessage(
            runningState,
            `${resolveEntityDisplayName(runningState, targetId)} is immune to polymorph effects.`,
            MessageLogCategory.System
          );
        }
      }
      const races = sysContent?.races ?? {};
      const maxHd =
        typeof unit.maxHitDiceScaling === 'number'
          ? unit.maxHitDiceScaling
          : unit.maxHitDiceScaling !== undefined
            ? evaluateSpellScalingRule(unit.maxHitDiceScaling, casterLevel)
            : unit.overlayMode === 'baleful_polymorph'
              ? 1
              : Math.max(1, casterLevel);
      const getRaceHd = (race: DnD35RaceDefinition): number =>
        Math.max(1, race.rhdProgression?.baseHdCount || race.racialHitDice?.count || 1);
      const eligible = Object.values(races).filter((race) => {
        if (unit.allowedCreatureTypes.length > 0 && !unit.allowedCreatureTypes.includes(race.creatureType)) {
          return false;
        }
        return getRaceHd(race) <= maxHd;
      });
      if (eligible.length === 0) return runningState;

      eligible.sort((a, b) => {
        const hdA = getRaceHd(a);
        const hdB = getRaceHd(b);
        const strA = a.defaultAbilityScores?.str ?? DEFAULT_FORM_ABILITY_SCORE + (a.abilityAdjustments?.str ?? 0);
        const strB = b.defaultAbilityScores?.str ?? DEFAULT_FORM_ABILITY_SCORE + (b.abilityAdjustments?.str ?? 0);
        if (unit.overlayMode === 'baleful_polymorph') {
          return hdA - hdB || strA - strB;
        }
        const naA = a.naturalArmorBonus ?? 0;
        const naB = b.naturalArmorBonus ?? 0;
        return hdB - hdA || strB + naB - (strA + naA);
      });

      const chosen = eligible[0]!;
      const str =
        chosen.defaultAbilityScores?.str ?? DEFAULT_FORM_ABILITY_SCORE + (chosen.abilityAdjustments?.str ?? 0);
      const dex =
        chosen.defaultAbilityScores?.dex ?? DEFAULT_FORM_ABILITY_SCORE + (chosen.abilityAdjustments?.dex ?? 0);
      const con =
        chosen.defaultAbilityScores?.con ?? DEFAULT_FORM_ABILITY_SCORE + (chosen.abilityAdjustments?.con ?? 0);
      const movementModesOverride: MovementModes = {
        land: chosen.movementModes?.land ?? chosen.baseLandSpeedFt ?? DEFAULT_FORM_LAND_SPEED_FT,
        ...(chosen.movementModes?.fly !== undefined ? { fly: chosen.movementModes.fly } : {}),
        ...(chosen.movementModes?.swim !== undefined ? { swim: chosen.movementModes.swim } : {}),
        ...(chosen.movementModes?.climb !== undefined ? { climb: chosen.movementModes.climb } : {}),
        ...(chosen.movementModes?.burrow !== undefined ? { burrow: chosen.movementModes.burrow } : {})
      };
      const isPermanent = spell.duration === 'instantaneous' || unit.overlayMode === 'baleful_polymorph';
      const durationTurns = Math.max(1, casterLevel) * (metamagic.extend ? 2 : 1);
      const overlayLayer: PropertyOverlayLayer = {
        layerId: `spell:${unit.overlayMode}`,
        source: `spell:${spell.id}:${castId}`,
        priority: unit.overlayMode === 'shapechange' ? SHAPECHANGE_OVERLAY_PRIORITY : POLYMORPH_OVERLAY_PRIORITY,
        ...(!isPermanent ? { durationTurns } : {}),
        sizeCategoryOverride: chosen.size,
        creatureTypeOverride: chosen.creatureType,
        movementModesOverride,
        ...(chosen.naturalWeapons && chosen.naturalWeapons.length > 0
          ? { naturalWeaponsOverride: chosen.naturalWeapons }
          : {}),
        ...(chosen.footprint !== undefined ? { footprintOverride: chosen.footprint } : {}),
        ...(chosen.footprintsBySize !== undefined ? { footprintsBySizeOverride: chosen.footprintsBySize } : {}),
        statOverrides: {
          str,
          dex,
          con,
          naturalArmorBonus: chosen.naturalArmorBonus ?? 0
        },
        grantedTags: [
          `form:${chosen.id}`,
          chosen.creatureType,
          `overlay:${unit.overlayMode}`,
          unit.overlayMode === 'baleful_polymorph' ? 'baleful_polymorphed' : 'polymorphed'
        ]
      };
      runningState = upsertPropertyOverlayLayer(runningState, targetId, overlayLayer);
      runningState = addFloatingText(runningState, targetId, chosen.name.toUpperCase(), '#a855f7');
      return addMessage(
        runningState,
        `${spell.name} transforms target into a ${chosen.name}!`,
        MessageLogCategory.CombatHit
      );
    }

    case 'item_overlay': {
      const parsed = parseSpellDurationTurns(spell.duration, casterLevel, {
        extend: metamagic.extend === true,
        persistent: metamagic.persistent === true,
        isConditionOrBuffSpell: true,
        clock: getEffectiveWorldClockConfig(runningState)
      });
      if (!parsed.isPermanent && parsed.durationTurns <= 0) return runningState;

      const scaledBonus = unit.enhancementScaling
        ? Math.min(
            MAX_ITEM_OVERLAY_ENHANCEMENT,
            Math.max(0, evaluateSpellScalingRule(unit.enhancementScaling, casterLevel))
          )
        : undefined;
      const overlayMods = unit.effectBundle
        ? materializeSpellUnitModifiers(
            spell,
            { ...unit, type: 'stat_bundle', effectBundle: unit.effectBundle },
            casterLevel,
            castId
          )
        : [];
      const grantedTags = Array.from(
        new Set([
          ...(unit.effectBundle?.grantedTags ?? []),
          ...(unit.emitsTargetItemTag ? [unit.emitsTargetItemTag] : [])
        ])
      );
      const ownerName = resolveEntityDisplayName(runningState, targetId, 'Target');
      const itemsRegistry = getDnD35ItemsRegistry(runningState.campaign);

      let chosenRef: SubTargetRef | undefined = ctx.subTarget;
      if (!chosenRef && ctx.targetItemEntityId !== undefined) {
        chosenRef = { kind: 'item', itemEntityId: ctx.targetItemEntityId };
      }
      if (!chosenRef && getComponent(runningState, targetId, ComponentType.Item) !== undefined) {
        chosenRef = { kind: 'item', itemEntityId: targetId };
      }
      if (unit.allowCreatureTarget === true && (!chosenRef || chosenRef.kind === 'entity')) {
        return runningState;
      }
      if (!chosenRef) {
        const autoCandidates = collectActorSubTargetCandidates(runningState, targetId, unit.targetItemFilter, {
          spellId: spell.id,
          singleBonusPreview: scaledBonus,
          ...(unit.allMatchingOption !== undefined ? { allMatchingOption: unit.allMatchingOption } : {})
        });
        chosenRef = autoCandidates[0]?.ref;
      }
      if (!chosenRef) {
        return addMessage(
          runningState,
          `${spell.name}: No eligible target item or natural weapon found.`,
          MessageLogCategory.System
        );
      }

      const applySingleRef = (
        curState: GameState,
        ref: SubTargetRef,
        overrideBonus?: number
      ): { readonly state: GameState; readonly applied: boolean } => {
        const effectiveBonus = overrideBonus ?? scaledBonus;
        if (ref.kind === 'item') {
          const itemComp = getComponent(curState, ref.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
          const rawDef = itemComp ? itemsRegistry[itemComp.itemId] : undefined;
          const effDef = rawDef ? resolveEffectiveItemDefinition(rawDef, itemsRegistry, itemComp) : undefined;
          if (!itemComp || !effDef || !itemMatchesOverlayFilter(effDef, unit.targetItemFilter)) {
            return { state: curState, applied: false };
          }
          let triggerDescriptor: ItemOverlayTriggerDescriptor | undefined;
          if (unit.triggerDescriptor) {
            const td = unit.triggerDescriptor;
            const scaledDiceCount = td.damageDiceCountScaling
              ? evaluateSpellScalingRule(td.damageDiceCountScaling, casterLevel)
              : 0;
            const diceExpr = td.damageDice ? buildScaledDiceExpression(td.damageDice, scaledDiceCount, 0) : undefined;
            const failDur = evaluateSimpleDurationRounds(td.onFailedSaveDurationFormula, casterLevel);
            const saveDur = td.onSavedDurationFormula
              ? evaluateSimpleDurationRounds(td.onSavedDurationFormula, casterLevel)
              : undefined;
            const saveDc = BASE_SPELL_SAVE_DC + spell.level + ctx.casterAbilityMod + (ctx.dcBonus ?? 0);
            triggerDescriptor = {
              triggerType: td.triggerType,
              targetTagsAny: [...td.targetTagsAny],
              ...(td.targetCondition !== undefined ? { targetCondition: td.targetCondition } : {}),
              charges: td.charges,
              ...(diceExpr !== undefined ? { damageDice: diceExpr } : {}),
              ...(td.damageType !== undefined ? { damageType: td.damageType } : {}),
              ...(td.saveType !== undefined ? { saveType: td.saveType, saveDc } : {}),
              ...(td.onFailedSaveConditionId !== undefined
                ? { onFailedSaveConditionId: td.onFailedSaveConditionId, onFailedSaveDurationRounds: failDur }
                : {}),
              ...(td.onSavedConditionId !== undefined
                ? { onSavedConditionId: td.onSavedConditionId, onSavedDurationRounds: saveDur }
                : {}),
              ...(td.revertsShapechanger ? { revertsShapechanger: true } : {})
            };
          }
          const overlayEntry: ItemOverlayEntry = {
            overlayId: `spell:${spell.id}:${unit.unitId}`,
            sourceId: spell.id,
            sourcePath: `spell:${spell.id}:${castId}/unit:${unit.unitId}`,
            applierId: casterId,
            powerLevel: casterLevel,
            remainingTurns: parsed.isPermanent ? 1 : parsed.durationTurns,
            ...(parsed.isPermanent ? { isPermanent: true } : {}),
            ...(effectiveBonus !== undefined ? { bonusMagnitude: effectiveBonus } : {}),
            ...(grantedTags.length > 0 ? { grantedTags } : {}),
            ...(overlayMods.length > 0 ? { statModifiers: overlayMods } : {}),
            ...(triggerDescriptor !== undefined ? { triggerDescriptor } : {})
          };
          const nextOverlays = [...(itemComp.itemOverlays ?? []).filter((o) => o.sourceId !== spell.id), overlayEntry];
          let sNext = addComponent(curState, ref.itemEntityId, { ...itemComp, itemOverlays: nextOverlays });
          const itemName = resolveEntityDisplayName(sNext, ref.itemEntityId, effDef.name);
          const relation = resolveItemOwnershipRelation(sNext, targetId, ref.itemEntityId, effDef);
          sNext = addMessage(
            sNext,
            formatSubTargetCastMessage({
              spellName: spell.name,
              bonusMagnitude: effectiveBonus,
              targetLabel: itemName,
              relation,
              ownerName
            }),
            MessageLogCategory.System
          );
          return { state: sNext, applied: true };
        }

        if (ref.kind === 'natural_limb') {
          const limbCand = findNaturalLimbCandidate(curState, targetId, ref);
          const limbKey = limbCand?.limbKey ?? `${ref.limbId}#${ref.limbIndex ?? 0}`;
          const limbLabel = limbCand ? limbCand.label.replace(/\s*\([^)]*\)$/, '') : ref.limbId.replace(/_/g, ' ');
          let sNext = applyLimbSpellOverlay({
            state: curState,
            casterId,
            targetId,
            spell,
            unitId: unit.unitId,
            castId,
            casterLevel,
            parsedDuration: parsed,
            limbKey,
            limbLabel,
            bonusMagnitude: effectiveBonus,
            extraTags: grantedTags,
            extraMods: overlayMods
          });
          sNext = addMessage(
            sNext,
            formatSubTargetCastMessage({
              spellName: spell.name,
              bonusMagnitude: effectiveBonus,
              targetLabel: limbLabel,
              relation: 'of',
              ownerName
            }),
            MessageLogCategory.System
          );
          return { state: sNext, applied: true };
        }

        if (ref.kind === 'batch') {
          let sNext = curState;
          let anyApplied = false;
          for (const childRef of ref.refs) {
            const r = applySingleRef(sNext, childRef, effectiveBonus);
            sNext = r.state;
            if (r.applied) anyApplied = true;
          }
          return { state: sNext, applied: anyApplied };
        }

        // kind === 'all_matching'
        const effectiveFilter = unit.allMatchingOption?.filterOverride ?? unit.targetItemFilter;
        const allBonus = unit.allMatchingOption?.fixedBonusMagnitude ?? effectiveBonus;
        if (effectiveFilter === 'natural_weapon') {
          const limbs = collectActorNaturalLimbCandidates(curState, targetId);
          if (limbs.length === 0) return { state: curState, applied: false };
          const allLabel = unit.allMatchingOption?.label ?? 'All Natural Weapons';
          let sNext = applyLimbSpellOverlay({
            state: curState,
            casterId,
            targetId,
            spell,
            unitId: unit.unitId,
            castId,
            casterLevel,
            parsedDuration: parsed,
            limbKey: DND35E_NATURAL_LIMB_KEY.All,
            limbLabel: allLabel,
            bonusMagnitude: allBonus,
            extraTags: grantedTags,
            extraMods: overlayMods
          });
          sNext = addMessage(
            sNext,
            formatSubTargetCastMessage({
              spellName: spell.name,
              bonusMagnitude: allBonus,
              targetLabel: allLabel,
              relation: 'of',
              ownerName
            }),
            MessageLogCategory.System
          );
          return { state: sNext, applied: true };
        }

        const matching = collectActorSubTargetCandidates(curState, targetId, effectiveFilter, {
          spellId: spell.id
        }).filter((c) => c.ref.kind === 'item' || c.ref.kind === 'natural_limb');
        let sNext = curState;
        let anyApplied = false;
        for (const cand of matching) {
          const r = applySingleRef(sNext, cand.ref, allBonus);
          sNext = r.state;
          if (r.applied) anyApplied = true;
        }
        return { state: sNext, applied: anyApplied };
      };

      const appliedRes = applySingleRef(runningState, chosenRef);
      if (!appliedRes.applied) {
        return addMessage(
          runningState,
          `${spell.name}: No eligible target item or natural weapon found.`,
          MessageLogCategory.System
        );
      }
      return appliedRes.state;
    }

    case 'contingency': {
      tracker.contingency = {
        trigger: unit.trigger,
        ...(unit.healPerCl !== undefined ? { healPerCl: unit.healPerCl } : {}),
        ...(unit.healCap !== undefined ? { healCap: unit.healCap } : {}),
        ...(unit.flatHeal !== undefined ? { flatHeal: unit.flatHeal } : {}),
        ...(unit.cureConditionIds.length > 0 ? { cureConditionIds: [...unit.cureConditionIds] } : {}),
        consumesStatus: unit.consumesStatus
      };
      return runningState;
    }

    case 'discharge_buff': {
      const unitBundleMods = materializeSpellUnitModifiers(
        spell,
        {
          type: 'stat_bundle',
          unitId: unit.unitId,
          targetRole: unit.targetRole,
          condition: unit.condition,
          statScalingRules: unit.statScalingRules,
          effectBundle: unit.effectBundle
        },
        casterLevel,
        castId
      );
      const scaledMods: ActiveStatusModifierEntry[] = unitBundleMods.map((mod) => {
        const scalingRule = unit.statScalingRules?.[mod.targetStat];
        const value = scalingRule ? evaluateSpellScalingRule(scalingRule, casterLevel) : mod.value;
        const cond: ActiveStatusModifierCondition | undefined = mod.condition
          ? {
              ...(mod.condition.selfTagsAll ? { selfTagsAll: [...mod.condition.selfTagsAll] } : {}),
              ...(mod.condition.selfTagsAny ? { selfTagsAny: [...mod.condition.selfTagsAny] } : {}),
              ...(mod.condition.effectTagsAny ? { effectTagsAny: [...mod.condition.effectTagsAny] } : {}),
              ...(mod.condition.targetTagsAll ? { targetTagsAll: [...mod.condition.targetTagsAll] } : {}),
              ...(mod.condition.targetTagsAny ? { targetTagsAny: [...mod.condition.targetTagsAny] } : {})
            }
          : undefined;
        return {
          targetStat: mod.targetStat,
          value,
          bonusType: mod.bonusType,
          ...(cond !== undefined ? { condition: cond } : {})
        };
      });
      tracker.dischargePayload = {
        triggerWindows: [...unit.triggerWindows],
        durationRoundsAfterDischarge: unit.durationRoundsAfterDischarge,
        actionCost: unit.actionCost,
        grantedModifiers: scaledMods,
        ...(unit.effectBundle.grantedTags.length > 0 ? { grantedTags: [...unit.effectBundle.grantedTags] } : {})
      };
      return runningState;
    }

    case 'spell_turning_pool': {
      const rolledLevels = initializeSpellTurningPool(unit.turnLevelsDice);
      tracker.remainingTurnLevels = rolledLevels;
      tracker.expireTurningWhenDepleted = unit.expireWhenDepleted;
      if (unit.modalRequiredStanceTag !== undefined) {
        tracker.modalRequiredStanceTag = unit.modalRequiredStanceTag;
      }
      return addMessage(
        runningState,
        `${spell.name} surrounds target with a spell turning field (${rolledLevels} spell levels).`,
        MessageLogCategory.System
      );
    }

    case 'spell_slot_multiply': {
      const targetDnd = getDnD35EntityData(runningState, targetId);
      const chosenSub = ctx.subTarget?.kind === 'spell_choice' ? ctx.subTarget : undefined;
      const nextBooks = { ...targetDnd.spellbooksByClass };
      let updatedClassId: string | undefined;
      let updatedSpellName: string | undefined;

      const tryMultiplyInBook = (classId: string): boolean => {
        const book = nextBooks[classId];
        if (!book) return false;
        if (unit.requirePrepared && book.castingMode !== 'prepared') return false;
        const slots = book.preparedSlots ?? [];
        const matchIdx = slots.findIndex((s) => {
          if (s.expended || !s.preparedSpellId) return false;
          if (s.spellLevel > unit.maxSpellLevel) return false;
          if (chosenSub) {
            if (chosenSub.slotId !== undefined) return s.slotId === chosenSub.slotId;
            return s.preparedSpellId === chosenSub.spellId && s.spellLevel === chosenSub.spellLevel;
          }
          return true;
        });
        if (matchIdx < 0) return false;
        const targetSlot = slots[matchIdx]!;
        const nextSlots = slots.map((s, idx) => (idx === matchIdx ? { ...s, remainingCasts: unit.multiplier } : s));
        nextBooks[classId] = { ...book, preparedSlots: nextSlots };
        updatedClassId = classId;
        updatedSpellName = sysContent?.spells?.[targetSlot.preparedSpellId ?? '']?.name ?? targetSlot.preparedSpellId;
        return true;
      };

      if (chosenSub?.classId && tryMultiplyInBook(chosenSub.classId)) {
        // Applied to chosen class book
      } else {
        for (const classId of Object.keys(nextBooks)) {
          if (tryMultiplyInBook(classId)) break;
        }
      }

      if (!updatedClassId || !updatedSpellName) {
        return addMessage(
          runningState,
          `${spell.name}: No eligible prepared spell of level <= ${unit.maxSpellLevel} available to multiply.`,
          MessageLogCategory.System
        );
      }

      runningState = setDnD35EntityData(runningState, targetId, {
        ...targetDnd,
        spellbooksByClass: nextBooks
      });
      const ownerName = resolveEntityDisplayName(runningState, targetId, 'Caster');
      return addMessage(
        runningState,
        `${spell.name}: ${ownerName}'s ${updatedSpellName} may now be cast ${unit.multiplier} times from that slot!`,
        MessageLogCategory.System
      );
    }

    case 'swap_positions': {
      return executePositionSwap({
        state: runningState,
        casterId,
        targetId,
        effectName: spell.name,
        requireWillingAlly: unit.requireWillingAlly,
        provokesAoO: unit.provokesAoO
      }).state;
    }

    case 'grant_breath_weapon': {
      const subModeId = ctx.subTarget?.kind === 'breath_mode' ? ctx.subTarget.modeId : undefined;
      const chosenMode =
        (subModeId ? unit.modes.find((m) => m.modeId === subModeId) : undefined) ??
        unit.modes.find((m) => m.modeId === unit.defaultModeId) ??
        unit.modes[0];
      if (!chosenMode) return runningState;

      const scaledDiceCount =
        chosenMode.diceCountOverride ??
        (unit.diceCountScaling ? Math.max(1, evaluateSpellScalingRule(unit.diceCountScaling, casterLevel)) : 0);
      const saveDc = BASE_SPELL_SAVE_DC + spell.level + ctx.casterAbilityMod + (ctx.dcBonus ?? 0);
      const descriptor: ActiveStatusBreathModeDescriptor = {
        modeId: chosenMode.modeId,
        name: chosenMode.name,
        shape: chosenMode.shape,
        baseRangeFt: chosenMode.baseRangeFt,
        damageTypes: [...chosenMode.damageTypes],
        dieType: chosenMode.dieType,
        diceCountOverride: scaledDiceCount,
        saveType: chosenMode.saveType,
        saveEffect: chosenMode.saveEffect,
        rechargeDice: chosenMode.rechargeDice,
        dcOverride: saveDc,
        ...(chosenMode.applyConditionId !== undefined ? { applyConditionId: chosenMode.applyConditionId } : {}),
        ...(chosenMode.conditionDurationDice !== undefined
          ? { conditionDurationDice: chosenMode.conditionDurationDice }
          : {})
      };
      tracker.grantedBreathModes = [...(tracker.grantedBreathModes ?? []), descriptor];
      return addMessage(
        runningState,
        `${spell.name} grants ${chosenMode.name} (${chosenMode.baseRangeFt}-ft ${chosenMode.shape}, DC ${saveDc})!`,
        MessageLogCategory.System
      );
    }

    default:
      return assertNever(unit);
  }
}

/**
 * Applies top-level `spell.effectBundle` and all evaluated `units` onto a single target entity,
 * registering timed/permanent spell buffs, debuffs, and conditions in `StatusEffectsComponent`.
 */
export function applyResolvedSpellEffectsToTarget(ctx: ApplySpellEffectsContext): GameState {
  let runningState = ctx.state;
  const hasDualCreatureItemOverlay = ctx.units.some((u) => u.type === 'item_overlay' && u.allowCreatureTarget === true);
  const isItemSubTargetSelected =
    ctx.subTarget?.kind === 'item' || ctx.subTarget?.kind === 'all_matching' || ctx.targetItemEntityId !== undefined;
  const skipTopLevelCreatureBundle = hasDualCreatureItemOverlay && isItemSubTargetSelected;

  const topToggleAct = !skipTopLevelCreatureBundle
    ? ctx.spell.effectBundle?.activatedAbilities.find((a) => a.toggleGroup !== undefined)
    : undefined;
  const topDefaultAct = topToggleAct
    ? (ctx.spell.effectBundle?.activatedAbilities.find(
        (a) => a.toggleGroup === topToggleAct.toggleGroup && a.isDefaultInGroup === true
      ) ?? topToggleAct)
    : undefined;
  const tracker: AppliedTargetSpellEffectsTracker = {
    modifiers: [],
    grantedTags: skipTopLevelCreatureBundle ? [] : [...(ctx.spell.effectBundle?.grantedTags ?? [])],
    appliedConditions: [],
    hasAbilityHarm: false,
    ...(topToggleAct !== undefined ? { modalSpellId: ctx.spell.id, activeModeId: topDefaultAct?.abilityId } : {})
  };

  if (!skipTopLevelCreatureBundle) {
    if (ctx.spell.effectBundle !== undefined) {
      captureEffectBundleStatusMetadata(tracker, ctx.spell.effectBundle, resolveEffectiveSpellSaveDc(ctx));
    }
    const topEnergyAbs = ctx.spell.effectBundle?.energyAbsorption;
    if (topEnergyAbs) {
      for (const [el, amt] of Object.entries(topEnergyAbs)) {
        if (amt <= 0) continue;
        const prevAbs = tracker.energyAbsorptionRemaining ?? {};
        tracker.energyAbsorptionRemaining = {
          ...prevAbs,
          [el]: Math.max(prevAbs[el] ?? 0, amt)
        };
      }
    }

    const topMods = materializeTopLevelSpellModifiers(ctx.spell, ctx.castId);
    if (topMods.length > 0) {
      tracker.modifiers.push(...topMods);
      runningState = appendTargetModifiers(runningState, ctx.targetId, ctx.spell.id, ctx.castId, topMods);
    }
    const topDr = ctx.spell.effectBundle
      ? extractEffectBundleDamageReduction(ctx.spell.effectBundle, ctx.casterLevel)
      : undefined;
    if (topDr !== undefined) {
      const topDrSourcePath = ctx.sourcePathOverride ?? `spell:${ctx.spell.id}:${ctx.castId}`;
      runningState = appendSpellTemporaryDamageReduction(runningState, ctx.targetId, topDrSourcePath, topDr);
      tracker.hasTemporaryDr = true;
    }
    if (ctx.spell.effectBundle?.abilityDamageAbsorption !== undefined) {
      tracker.abilityDamageAbsorptionRemaining = {
        remaining: ctx.spell.effectBundle.abilityDamageAbsorption.amount,
        ...(ctx.spell.effectBundle.abilityDamageAbsorption.abilities !== undefined
          ? { abilities: ctx.spell.effectBundle.abilityDamageAbsorption.abilities }
          : {})
      };
    }
  }

  for (const unit of ctx.units) {
    if (
      hasDualCreatureItemOverlay &&
      !isItemSubTargetSelected &&
      unit.type === 'item_overlay' &&
      unit.allowCreatureTarget === true
    ) {
      continue;
    }
    const saved = ctx.saveResultByUnitId[unit.unitId] === true;
    runningState = applySingleSpellUnit({ ...ctx, state: runningState }, unit, saved, tracker);
  }

  if (ctx.units.length === 0 && ctx.spell.damageDice && !ctx.spell.effectBundle) {
    const alignEntry = resolveAlignmentDamageEntry(runningState, ctx.targetId, ctx.alignmentDamageProfile);
    if (!alignEntry || alignEntry.multiplier > 0) {
      const diceExpr = alignEntry?.dieStepDelta
        ? stepDieSides(ctx.spell.damageDice, alignEntry.dieStepDelta)
        : ctx.spell.damageDice;
      let rolled = evaluateMetamagicDamage(diceExpr, ctx.metamagic).totalDamage;
      const damageType = ctx.spell.damageType ?? 'untyped';
      rolled = Math.max(0, rolled + resolveOncePerTargetSpellDamageBonus(ctx, tracker, damageType));
      if (alignEntry) {
        rolled = Math.floor(rolled * alignEntry.multiplier);
      }
      const saved = ctx.saveResultByUnitId['top_level'] === true;
      const finalDmg = saved ? Math.floor(rolled / 2) : rolled;
      const deliveryTags = buildSpellDeliveryAndTemporalTags(runningState, ctx.casterId, ctx.spell);
      const conv = ctx.damageConversion;
      const convApplies =
        conv !== undefined &&
        (conv.requiredSourceDamageTypes === undefined ||
          conv.requiredSourceDamageTypes.length === 0 ||
          conv.requiredSourceDamageTypes.includes(damageType));
      const bypassTags: string[] = [...deliveryTags];
      if (convApplies) {
        if (conv.bypassEnergyResistance) bypassTags.push(DND35E_ENERGY_BYPASS_TAG.EnergyResistance);
        if (conv.halfDamageAgainstImmunity) bypassTags.push(DND35E_ENERGY_BYPASS_TAG.EnergyImmunityHalf);
      }
      if (convApplies && conv.splitUntypedRatio !== undefined && conv.splitUntypedRatio > 0 && finalDmg > 0) {
        const splitAmt = Math.floor(finalDmg * conv.splitUntypedRatio);
        const remainderAmt = Math.max(0, finalDmg - splitAmt);
        if (remainderAmt > 0) {
          runningState = queueDamageOnEntity(
            runningState,
            ctx.targetId,
            ctx.casterId,
            remainderAmt,
            damageType,
            bypassTags
          );
        }
        if (splitAmt > 0) {
          runningState = queueDamageOnEntity(
            runningState,
            ctx.targetId,
            ctx.casterId,
            splitAmt,
            conv.splitDamageType ?? 'divine',
            deliveryTags
          );
        }
      } else {
        runningState = queueDamageOnEntity(runningState, ctx.targetId, ctx.casterId, finalDmg, damageType, bypassTags);
      }
    }
  }

  const spellSourcePath = ctx.sourcePathOverride ?? `spell:${ctx.spell.id}:${ctx.castId}`;
  const spellStatusId = ctx.statusIdOverride ?? `spell:${ctx.spell.id}`;
  const isExtended = ctx.metamagic.extend === true;
  const isPersistent = ctx.metamagic.persistent === true;
  const activeClock = getEffectiveWorldClockConfig(runningState);

  if (
    tracker.modifiers.length > 0 ||
    tracker.grantedTags.length > 0 ||
    tracker.hasTemporaryDr === true ||
    tracker.contingency !== undefined ||
    tracker.dischargePayload !== undefined ||
    tracker.remainingTurnLevels !== undefined ||
    tracker.modalSpellId !== undefined ||
    tracker.dynamicEnergyResistances !== undefined ||
    tracker.energyAbsorptionRemaining !== undefined ||
    tracker.abilityDamageAbsorptionRemaining !== undefined ||
    tracker.grantedBreathModes !== undefined ||
    tracker.breaksOnHostileAction === true ||
    tracker.onMovementStepDamage !== undefined ||
    tracker.illusionMask !== undefined ||
    tracker.hasPersistentBundlePayload === true
  ) {
    const parsed = parseSpellDurationTurns(ctx.spell.duration, ctx.casterLevel, {
      extend: isExtended,
      persistent: isPersistent,
      isConditionOrBuffSpell: true,
      clock: activeClock
    });
    if (parsed.isPermanent || parsed.durationTurns > 0) {
      const singleCondId =
        tracker.appliedConditions.length === 1 ? tracker.appliedConditions[0]!.conditionId : undefined;
      const linkedCondTags =
        singleCondId !== undefined ? (ctx.sysContent?.conditionEffects?.[singleCondId]?.grantedTags ?? []) : [];
      const mergedGrantedTags = Array.from(new Set([...tracker.grantedTags, ...linkedCondTags]));
      const polarity = classifyEffectPolarity(tracker.modifiers, {
        ...(singleCondId !== undefined ? { linkedConditionId: singleCondId } : {}),
        hasAbilityHarm: tracker.hasAbilityHarm
      });
      const baseSummary = formatSpellModifiersSummary(tracker.modifiers, {
        grantedTags: mergedGrantedTags,
        ...(singleCondId !== undefined ? { linkedConditionId: singleCondId } : {})
      });
      const dynamicSummaryParts: string[] = [];
      if (baseSummary) dynamicSummaryParts.push(baseSummary);
      if (tracker.dynamicEnergyResistances) {
        for (const [el, amt] of Object.entries(tracker.dynamicEnergyResistances)) {
          dynamicSummaryParts.push(`Resist ${el} ${amt}`);
        }
      }
      if (tracker.energyAbsorptionRemaining) {
        for (const [el, amt] of Object.entries(tracker.energyAbsorptionRemaining)) {
          dynamicSummaryParts.push(`Absorb ${el} ${amt}`);
        }
      }
      if (tracker.abilityDamageAbsorptionRemaining) {
        dynamicSummaryParts.push(`Absorb Ability Dmg ${tracker.abilityDamageAbsorptionRemaining.remaining}`);
      }
      if (tracker.grantedBreathModes) {
        for (const bm of tracker.grantedBreathModes) {
          dynamicSummaryParts.push(bm.name);
        }
      }
      const summary = dynamicSummaryParts.join('; ');
      runningState = applyStatusEffect(
        runningState,
        ctx.targetId,
        spellStatusId,
        parsed.isPermanent ? 1 : parsed.durationTurns,
        ctx.casterId,
        undefined,
        {
          displayName: ctx.spell.name,
          ...(summary ? { summary } : {}),
          polarity,
          color: POLARITY_COLORS[polarity],
          sourcePath: spellSourcePath,
          casterLevel: ctx.casterLevel,
          ...(singleCondId !== undefined ? { linkedConditionId: singleCondId } : {}),
          ...(mergedGrantedTags.length > 0 ? { grantedTags: mergedGrantedTags } : {}),
          ...(parsed.isPermanent ? { isPermanent: true } : {}),
          ...(tracker.contingency !== undefined ? { contingency: tracker.contingency } : {}),
          ...(tracker.dischargePayload !== undefined ? { dischargePayload: tracker.dischargePayload } : {}),
          ...(tracker.remainingTurnLevels !== undefined ? { remainingTurnLevels: tracker.remainingTurnLevels } : {}),
          ...(tracker.modalRequiredStanceTag !== undefined
            ? { modalRequiredStanceTag: tracker.modalRequiredStanceTag }
            : {}),
          ...(tracker.expireTurningWhenDepleted !== undefined
            ? { expireTurningWhenDepleted: tracker.expireTurningWhenDepleted }
            : {}),
          ...(tracker.modalSpellId !== undefined ? { modalSpellId: tracker.modalSpellId } : {}),
          ...(tracker.activeModeId !== undefined ? { activeModeId: tracker.activeModeId } : {}),
          ...(tracker.dynamicEnergyResistances !== undefined
            ? { dynamicEnergyResistances: tracker.dynamicEnergyResistances }
            : {}),
          ...(tracker.energyAbsorptionRemaining !== undefined
            ? { energyAbsorptionRemaining: tracker.energyAbsorptionRemaining }
            : {}),
          ...(tracker.abilityDamageAbsorptionRemaining !== undefined
            ? { abilityDamageAbsorptionRemaining: tracker.abilityDamageAbsorptionRemaining }
            : {}),
          ...(tracker.grantedBreathModes !== undefined ? { grantedBreathModes: tracker.grantedBreathModes } : {}),
          ...(tracker.breaksOnHostileAction === true ? { breaksOnHostileAction: true } : {}),
          ...(tracker.onMovementStepDamage !== undefined ? { onMovementStepDamage: tracker.onMovementStepDamage } : {}),
          ...(tracker.illusionMask !== undefined ? { illusionMask: tracker.illusionMask } : {}),
          replaceExisting: true
        }
      );
    }
  }

  const shouldRegisterIndividualConditions =
    tracker.appliedConditions.length > 1 ||
    (tracker.appliedConditions.length === 1 && tracker.modifiers.length === 0 && tracker.grantedTags.length === 0);

  if (shouldRegisterIndividualConditions) {
    const singleCond = tracker.appliedConditions.length === 1;
    for (const entry of tracker.appliedConditions) {
      let condDurationTurns = 0;
      let condIsPermanent = false;
      if (entry.unit.durationRoundsScaling) {
        condDurationTurns = Math.max(1, evaluateSpellScalingRule(entry.unit.durationRoundsScaling, ctx.casterLevel));
        if (isExtended) condDurationTurns *= EXTEND_METAMAGIC_DURATION_MULTIPLIER;
      } else {
        const parsedCond = parseSpellDurationTurns(entry.unit.duration ?? ctx.spell.duration, ctx.casterLevel, {
          extend: isExtended,
          persistent: isPersistent,
          fallbackRoundsForCondition: true,
          clock: activeClock
        });
        condDurationTurns = parsedCond.durationTurns;
        condIsPermanent = parsedCond.isPermanent;
      }
      if (!condIsPermanent && condDurationTurns <= 0) continue;

      const polarity = classifyEffectPolarity([], {
        linkedConditionId: entry.conditionId,
        targetRole: entry.unit.targetRole
      });
      const summary = formatSpellModifiersSummary([], { linkedConditionId: entry.conditionId });
      const condStatusId = singleCond ? spellStatusId : `${spellStatusId}:${entry.unitId}`;
      const condGrantedTags = ctx.sysContent?.conditionEffects?.[entry.conditionId]?.grantedTags ?? [];
      runningState = applyStatusEffect(
        runningState,
        ctx.targetId,
        condStatusId,
        condIsPermanent ? 1 : condDurationTurns,
        ctx.casterId,
        undefined,
        {
          displayName: ctx.spell.name,
          ...(summary ? { summary } : {}),
          polarity,
          color: POLARITY_COLORS[polarity],
          sourcePath: spellSourcePath,
          casterLevel: ctx.casterLevel,
          linkedConditionId: entry.conditionId,
          ...(condGrantedTags.length > 0 ? { grantedTags: condGrantedTags } : {}),
          ...(condIsPermanent ? { isPermanent: true } : {}),
          replaceExisting: true
        }
      );
    }
  }

  return syncDnD35eActorSpatialFootprint(runningState, ctx.targetId);
}
