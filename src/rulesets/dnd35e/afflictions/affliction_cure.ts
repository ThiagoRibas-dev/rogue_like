import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import {
  applyTreatmentToStatusEffects,
  collectSuspendedStatusSets,
  isStatusEffectSuspended,
  purgeStatusEffectsMatchingTag
} from '../../../systems/status-effect.system.ts';
import {
  ComponentType,
  type ActiveStatusEffect,
  type StatusEffectsComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import type { StatusPurgeAttemptContext, StatusPurgeAttemptResult } from '../../../types/ruleset.types.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../srd_registry.ts';
import {
  DND35E_DIAGNOSIS_HEAL_DC,
  DND35E_POISON_QUALITY,
  DND35E_RULE_KEY
} from '../constants/protocol_keys.constants.ts';
import { getDnD35SystemContent } from '../types/dnd35e_system.types.ts';
import {
  resolveAfflictionBehaviorProfile,
  resolveAfflictionPresetByKind
} from './affliction_profile.ts';
import {
  getGrippingDegreeFromQualities,
  hasPoisonQuality,
  resolveEffectivePoisonQualities
} from './affliction_qualities.ts';

const CL_CHECK_DICE = '1d20';
const TREAT_BONUS_VALUE = 4;

/**
 * Cartridge `tryPurgeStatusEffect` SPOC enforcing D&D 3.5e lock gates (`Mummy Rot` curse lock),
 * caster-level checks, spell resistance on magic-resistant poisons, and *Gripping* poison save-credits
 * whenever a magical cure or curse-removal spell targets active status effects.
 */
export function tryDnD35ePurgeStatusEffect(
  state: GameState,
  _entityId: EntityId,
  activeEffect: ActiveStatusEffect,
  context: StatusPurgeAttemptContext
): StatusPurgeAttemptResult {
  const prog = activeEffect.progressionState;
  if (!prog) {
    return { state, handled: false, cured: false };
  }

  let runningState = state;
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const def = sysContent?.poisons?.[prog.payloadId] ?? sysContent?.diseases?.[prog.payloadId];
  const cl = context.casterLevel ?? 1;
  const label = activeEffect.displayName ?? def?.name ?? prog.payloadId;
  const locks = prog.lockedByTags ?? [];

  if (context.purgeKind === 'curse_unlock') {
    if (!locks.includes(context.requiredTag) && !locks.includes('lock:curse')) {
      return { state: runningState, handled: true, cured: false, updatedEffect: activeEffect };
    }
    const dc = def?.cureRequirements.casterLevelCheckDc ?? 0;
    if (dc > 0) {
      const roll = evaluateDiceExpression(CL_CHECK_DICE).total;
      if (roll + cl < dc) {
        const msg = `Caster level check failed to break curse on ${label} (${roll} + ${cl} vs DC ${dc}).`;
        runningState = addMessage(runningState, msg, MessageLogCategory.System);
        return { state: runningState, handled: true, cured: false, message: msg };
      }
    }
    const nextLocks = locks.filter((l) => l !== context.requiredTag && l !== 'lock:curse');
    const updatedEffect: ActiveStatusEffect = {
      ...activeEffect,
      grantedTags: (activeEffect.grantedTags ?? []).filter((t) => t !== context.requiredTag && t !== 'lock:curse'),
      progressionState: {
        ...prog,
        lockedByTags: nextLocks
      }
    };
    const msg = `Curse lock lifted from ${label} (${nextLocks.length === 0 ? 'now curable' : 'partially unlocked'})!`;
    runningState = addMessage(runningState, msg, MessageLogCategory.System);
    return { state: runningState, handled: true, cured: false, updatedEffect, message: msg };
  }

  // Enforce curse / prerequisite locks (e.g. Mummy Rot requires Remove Curse before Remove Disease / Heal).
  if (locks.length > 0 && context.bypassLocks !== true) {
    const msg = `${label} is locked by ${locks.join(', ')} and cannot be cured until that lock is removed!`;
    runningState = addMessage(runningState, msg, MessageLogCategory.System);
    return { state: runningState, handled: true, cured: false, message: msg };
  }

  const mergedQualities = resolveEffectivePoisonQualities(def?.qualities, prog.qualities);
  const grippingDegree = prog.grippingDegree ?? getGrippingDegreeFromQualities(mergedQualities);
  const isSpellResistant =
    def?.cureRequirements.spellResistanceFromDc === true ||
    hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.SpellResistant);

  // Spell-resistant poison (Dragon #322 / custom) requires CL check vs base DC.
  if (isSpellResistant) {
    const spellResistance = prog.overrideDc ?? def?.defaultDc ?? 15;
    const clRoll = evaluateDiceExpression(CL_CHECK_DICE).total;
    if (clRoll + cl < spellResistance) {
      const msg = `${label} resists magical curing (CL check ${clRoll} + ${cl} vs SR ${spellResistance}).`;
      runningState = addMessage(runningState, msg, MessageLogCategory.System);
      return { state: runningState, handled: true, cured: false, message: msg };
    }
  }

  // Explicit CL check gate on curing for unlocked diseases that do NOT use a separate curse-unlock CL check
  // (per SRD Mummy Rot, once Remove Curse passes its DC 20 CL check, Remove Disease cures it as a normal disease).
  const usesCurseUnlockGate = (def?.cureRequirements.requiredLockTagsFirst.length ?? 0) > 0;
  if (
    !usesCurseUnlockGate &&
    locks.length === 0 &&
    def?.cureRequirements.casterLevelCheckDc &&
    context.purgeKind === 'magic_cure'
  ) {
    const dc = def.cureRequirements.casterLevelCheckDc;
    const clRoll = evaluateDiceExpression(CL_CHECK_DICE).total;
    if (clRoll + cl < dc) {
      const msg = `Caster level check failed to cure ${label} (${clRoll} + ${cl} vs DC ${dc}).`;
      runningState = addMessage(runningState, msg, MessageLogCategory.System);
      return { state: runningState, handled: true, cured: false, message: msg };
    }
  }

  // Gripping quality: Neutralize Poison counts as 1 successful save instead of instant removal.
  const defGrippingCount = def?.cureRequirements.neutralizeCountsAsSaves ?? 0;
  const grippingCount = defGrippingCount > 0 ? defGrippingCount : grippingDegree > 0 ? 1 : 0;
  if (grippingCount > 0 && context.purgeKind === 'neutralize') {
    const hasRepeating = hasPoisonQuality(mergedQualities, DND35E_POISON_QUALITY.Repeating);
    const req =
      grippingDegree > 0
        ? hasRepeating
          ? Math.max(2, grippingDegree)
          : grippingDegree
        : (prog.recoverySavesRequired ?? def?.recovery.savesRequired ?? 1);
    const nextConsec = prog.consecutiveSuccesses + grippingCount;
    if (nextConsec < req) {
      const updatedEffect: ActiveStatusEffect = {
        ...activeEffect,
        progressionState: {
          ...prog,
          consecutiveSuccesses: nextConsec,
          totalSuccesses: prog.totalSuccesses + grippingCount
        }
      };
      const msg = `Neutralize Poison weakens ${label}'s grip (${nextConsec}/${req} recovery saves).`;
      runningState = addMessage(runningState, msg, MessageLogCategory.System);
      return { state: runningState, handled: true, cured: false, updatedEffect, message: msg };
    }
  }

  return {
    state: runningState,
    handled: true,
    cured: true,
    message: `${label} has been cured!`
  };
}

/**
 * Cures active D&D 3.5e afflictions and matching condition flags on `targetId` for spells and restorative
 * items (`Remove Disease`, `Neutralize Poison`, `Heal`, `Remove Curse`, `Panacea`), routing cleanly
 * through Console `purgeStatusEffectsMatchingTag` and keeping `dndData.conditions` synchronized.
 */
export function cureOrTreatDnD35eAfflictions(params: {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly cureTags: ReadonlyArray<string>;
  readonly casterLevel?: number | undefined;
}): {
  readonly state: GameState;
  readonly curedCount: number;
  readonly unlockedCount: number;
  readonly blockedCureTags: ReadonlyArray<string>;
} {
  let runningState = params.state;
  let curedCount = 0;
  let unlockedCount = 0;
  const blockedCureTags: string[] = [];

  for (const rawCure of params.cureTags) {
    const lower = rawCure.toLowerCase();
    if (lower === 'cursed' || lower === 'curse' || lower === 'lock:curse') {
      const unlockRes = purgeStatusEffectsMatchingTag(runningState, params.targetId, 'lock:curse', {
        ...(params.casterLevel !== undefined ? { casterLevel: params.casterLevel } : {}),
        purgeKind: 'curse_unlock'
      });
      runningState = unlockRes.state;
      unlockedCount += unlockRes.unlockedCount;
      if (unlockRes.blockedCount > 0) {
        blockedCureTags.push(lower);
      }
      continue;
    }

    if (lower === 'diseased' || lower === 'disease' || lower === 'effect:disease') {
      const purgeRes = purgeStatusEffectsMatchingTag(runningState, params.targetId, 'effect:disease', {
        ...(params.casterLevel !== undefined ? { casterLevel: params.casterLevel } : {}),
        purgeKind: 'magic_cure'
      });
      runningState = purgeRes.state;
      curedCount += purgeRes.curedCount;
      if (purgeRes.blockedCount === 0) {
        const curDnd = getDnD35EntityData(runningState, params.targetId);
        if (curDnd.conditions.includes('diseased')) {
          runningState = setDnD35EntityData(runningState, params.targetId, {
            ...curDnd,
            conditions: curDnd.conditions.filter((c) => c !== 'diseased')
          });
        }
      } else {
        blockedCureTags.push('diseased', 'disease', 'effect:disease');
      }
      continue;
    }

    if (lower === 'poisoned' || lower === 'poison' || lower === 'effect:poison') {
      const purgeRes = purgeStatusEffectsMatchingTag(runningState, params.targetId, 'effect:poison', {
        ...(params.casterLevel !== undefined ? { casterLevel: params.casterLevel } : {}),
        purgeKind: 'neutralize'
      });
      runningState = purgeRes.state;
      curedCount += purgeRes.curedCount;
      if (purgeRes.blockedCount > 0) {
        blockedCureTags.push('poisoned', 'poison', 'effect:poison');
      }
      continue;
    }

    // Condition-linked dynamic status cure (e.g. 'blinded', 'sickened', 'paralyzed')
    const purgeCondRes = purgeStatusEffectsMatchingTag(runningState, params.targetId, rawCure, {
      ...(params.casterLevel !== undefined ? { casterLevel: params.casterLevel } : {}),
      purgeKind: 'magic_cure'
    });
    runningState = purgeCondRes.state;
    curedCount += purgeCondRes.curedCount;
    if (purgeCondRes.blockedCount > 0) {
      blockedCureTags.push(lower);
    }
  }

  return { state: runningState, curedCount, unlockedCount, blockedCureTags };
}

/**
 * Checks whether any active non-suspended affliction, gripping poison, or `prevent_natural_ability_healing`
 * rule override blocks natural ability-damage healing during rest for `actorId`.
 */
export function isNaturalAbilityHealingBlocked(state: GameState, actorId: EntityId): boolean {
  const statusComp = getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (statusComp && statusComp.activeEffects.length > 0) {
    const sysContent = getDnD35SystemContent(state.campaign);
    const suspendedSets = collectSuspendedStatusSets(statusComp.activeEffects);
    const blockedByAffliction = statusComp.activeEffects.some((eff) => {
      if (eff.progressionState?.stage === 'recovered') return false;
      const statusDef = state.campaign.status[eff.baseStatusId ?? eff.effectId];
      if (isStatusEffectSuspended(eff, statusDef, suspendedSets)) return false;
      if (eff.grantedTags?.includes('prevent_natural_ability_healing')) return true;
      if ((eff.progressionState?.grippingDegree ?? 0) > 0) return true;
      const payloadId = eff.progressionState?.payloadId;
      if (!payloadId) return false;
      const affDef = sysContent?.diseases?.[payloadId] ?? sysContent?.poisons?.[payloadId];
      return (
        affDef?.initialEffects?.preventNaturalAbilityHealing === true ||
        affDef?.periodicEffects.payload.preventNaturalAbilityHealing === true
      );
    });
    if (blockedByAffliction) return true;
  }
  const dag = evaluateDnD35eEntityDAG(state, actorId);
  return (
    dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.PreventNaturalAbilityHealing && r.value === true) ??
    false
  );
}

/**
 * Evaluates whether active non-suspended afflictions on `targetId` block magical ability-damage
 * restoration (e.g. `preventMagicalAbilityHealing` on *Mummy Rot* prior to *Remove Curse*, or
 * `antimagic` poisons such as *Creeping Nullscourge*), honoring `healingCasterLevelCheckDc` and
 * live DAG `DND35E_RULE_KEY.PreventMagicalAbilityHealing` overrides.
 */
export function checkMagicalAbilityHealingAllowed(params: {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly casterLevel?: number | undefined;
}): { readonly state: GameState; readonly allowed: boolean } {
  const dag = evaluateDnD35eEntityDAG(params.state, params.targetId);
  const blockedByRule =
    dag?.ruleOverrides?.some((r) => r.ruleKey === DND35E_RULE_KEY.PreventMagicalAbilityHealing && r.value === true) ??
    false;
  if (blockedByRule) {
    const targetName = resolveEntityDisplayName(params.state, params.targetId, 'Creature');
    return {
      state: addMessage(
        params.state,
        `An active effect prevents magical ability restoration on ${targetName}!`,
        MessageLogCategory.System
      ),
      allowed: false
    };
  }

  const statuses = getComponent(params.state, params.targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (!statuses || statuses.activeEffects.length === 0) {
    return { state: params.state, allowed: true };
  }
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const suspended = collectSuspendedStatusSets(statuses.activeEffects);
  const cl = params.casterLevel ?? 1;

  for (const eff of statuses.activeEffects) {
    const prog = eff.progressionState;
    if (!prog || prog.stage === 'recovered') continue;
    const statusDef = params.state.campaign.status[eff.baseStatusId ?? eff.effectId];
    if (isStatusEffectSuspended(eff, statusDef, suspended)) continue;
    const affDef = sysContent?.diseases?.[prog.payloadId] ?? sysContent?.poisons?.[prog.payloadId];
    const blocksMagicAbilityHeal =
      eff.grantedTags?.includes('prevent_magical_ability_healing') === true ||
      affDef?.initialEffects?.preventMagicalAbilityHealing === true ||
      affDef?.periodicEffects.payload.preventMagicalAbilityHealing === true ||
      affDef?.targetingAndBypass.antimagic === true;
    if (!blocksMagicAbilityHeal) continue;

    // Once a curse-locked disease (e.g. Mummy Rot) has had its lock lifted, magical healing is no longer gated.
    const requiredLocks = affDef?.cureRequirements.requiredLockTagsFirst ?? [];
    const activeLocks = prog.lockedByTags ?? [];
    if (requiredLocks.length > 0 && activeLocks.length === 0) continue;

    const gateDc = affDef?.cureRequirements.healingCasterLevelCheckDc;
    const targetName = resolveEntityDisplayName(params.state, params.targetId, 'Creature');
    const affLabel = eff.displayName ?? affDef?.name ?? prog.payloadId;
    if (gateDc !== undefined && gateDc > 0) {
      const clRoll = evaluateDiceExpression(CL_CHECK_DICE).total;
      if (clRoll + cl < gateDc) {
        return {
          state: addMessage(
            params.state,
            `${affLabel} blocks magical ability restoration on ${targetName} (CL check ${clRoll} + ${cl} vs DC ${gateDc})!`,
            MessageLogCategory.System
          ),
          allowed: false
        };
      }
      continue;
    }

    return {
      state: addMessage(
        params.state,
        `${affLabel} prevents magical ability restoration on ${targetName}!`,
        MessageLogCategory.System
      ),
      allowed: false
    };
  }

  return { state: params.state, allowed: true };
}

/** Structured diagnostic record for an affliction detected via `Heal DC 20` or *Detect Disease*. */
export interface DiagnosedAfflictionEntry {
  readonly payloadId: string;
  readonly name: string;
  readonly stage: string;
  readonly asymptomaticCarrier: boolean;
}

/**
 * Reveals hidden incubating diseases and asymptomatic carriers on `targetId`, marking them
 * `diagnosed: true` and returning a structured diagnostic summary.
 */
export function diagnoseActorAfflictions(params: {
  readonly state: GameState;
  readonly targetId: EntityId;
  readonly observerLabel?: string | undefined;
}): {
  readonly state: GameState;
  readonly findings: ReadonlyArray<DiagnosedAfflictionEntry>;
} {
  const statusComp = getComponent(params.state, params.targetId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  if (!statusComp || statusComp.activeEffects.length === 0) {
    return { state: params.state, findings: [] };
  }
  const sysContent = getDnD35SystemContent(params.state.campaign);
  const findings: DiagnosedAfflictionEntry[] = [];
  let changed = false;

  const updatedEffects = statusComp.activeEffects.map((eff) => {
    const prog = eff.progressionState;
    if (!prog || prog.stage === 'recovered') return eff;
    const def = sysContent?.diseases?.[prog.payloadId] ?? sysContent?.poisons?.[prog.payloadId];
    const profile = def ? resolveAfflictionBehaviorProfile(def) : resolveAfflictionPresetByKind(prog.kind);
    if (!profile?.diagnosableByHeal) return eff;
    const name = eff.displayName ?? def?.name ?? prog.payloadId;
    findings.push({
      payloadId: prog.payloadId,
      name,
      stage: prog.asymptomaticCarrier === true ? 'asymptomatic_carrier' : prog.stage,
      asymptomaticCarrier: prog.asymptomaticCarrier === true
    });
    if (prog.diagnosed !== true) {
      changed = true;
      return {
        ...eff,
        progressionState: {
          ...prog,
          diagnosed: true
        }
      };
    }
    return eff;
  });

  let runningState = changed
    ? addComponent(params.state, params.targetId, { ...statusComp, activeEffects: updatedEffects })
    : params.state;

  if (findings.length > 0 && params.observerLabel) {
    const targetName = resolveEntityDisplayName(runningState, params.targetId, 'the target');
    const summary = findings
      .map((f) => (f.asymptomaticCarrier ? `${f.name} (Asymptomatic Carrier)` : `${f.name} (${f.stage})`))
      .join(', ');
    runningState = addMessage(
      runningState,
      `${params.observerLabel} diagnoses ${targetName}: ${summary}.`,
      MessageLogCategory.System
    );
  }

  return { state: runningState, findings };
}

/**
 * Resolves RAW D&D 3.5e `Heal` skill checks for `Treat Poison` and `Treat Disease`
 * (`Heal` check >= affliction DC -> grants `+4 competence` bonus on the victim's next saving throw
 * against that poison/disease; `Heal` check >= 20 also diagnoses hidden incubating diseases and
 * asymptomatic carriers).
 */
export function applyMedicalTreatmentCheckToActor(params: {
  readonly state: GameState;
  readonly healerId: EntityId;
  readonly patientId: EntityId;
  readonly healRollTotal: number;
}): {
  readonly state: GameState;
  readonly treatedNames: ReadonlyArray<string>;
} {
  let runningState = params.state;
  const sysContent = getDnD35SystemContent(runningState.campaign);
  const statuses = getComponent(runningState, params.patientId, ComponentType.StatusEffects) as
    StatusEffectsComponent | undefined;
  const activeList = statuses?.activeEffects ?? [];
  const treatedNames: string[] = [];

  if (params.healRollTotal >= DND35E_DIAGNOSIS_HEAL_DC) {
    const healerName = resolveEntityDisplayName(runningState, params.healerId, 'Healer');
    const diagRes = diagnoseActorAfflictions({
      state: runningState,
      targetId: params.patientId,
      observerLabel: healerName
    });
    runningState = diagRes.state;
  }

  for (const eff of activeList) {
    const prog = eff.progressionState;
    if (!prog || prog.stage === 'recovered') continue;
    const def = sysContent?.poisons?.[prog.payloadId] ?? sysContent?.diseases?.[prog.payloadId];
    const dc = (prog.overrideDc ?? def?.defaultDc ?? 15) + (prog.dcEscalationOffset ?? 0);
    if (params.healRollTotal < dc) continue;

    const profile = def ? resolveAfflictionBehaviorProfile(def) : resolveAfflictionPresetByKind(prog.kind);
    const tag = profile?.primaryCureTag ?? `effect:${prog.kind}`;
    const treatRes = applyTreatmentToStatusEffects(
      runningState,
      params.patientId,
      tag,
      {
        value: TREAT_BONUS_VALUE,
        bonusType: 'competence',
        remainingUses: 1,
        providerEntityId: params.healerId
      },
      { setDiagnosed: true, targetEffectId: eff.effectId }
    );
    runningState = treatRes.state;
    if (treatRes.treatedEffects.length > 0) {
      treatedNames.push(eff.displayName ?? def?.name ?? prog.payloadId);
    }
  }

  if (treatedNames.length > 0) {
    const patientName = resolveEntityDisplayName(runningState, params.patientId, 'the patient');
    runningState = addMessage(
      runningState,
      `Medical treatment aids ${patientName} (+4 competence bonus on next save vs ${treatedNames.join(', ')}).`,
      MessageLogCategory.System
    );
  }

  return { state: runningState, treatedNames };
}
