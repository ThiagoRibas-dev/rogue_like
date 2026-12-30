import { addComponent, getComponent } from '../../../core/ecs/ecs_core.ts';
import { resolveEntityDisplayName } from '../../../core/ecs/ecs_display.ts';
import { CONSOLE_EFFECT_TAG } from '../../../constants/protocol_keys.constants.ts';
import { addMessage, MessageLogCategory } from '../../../systems/message.system.ts';
import { canUseTriggeredReactionThisRound, incrementTriggeredReactionUse } from '../../../systems/stance.system.ts';
import {
  ComponentType,
  type DamageComponent,
  type EquipmentComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../../../types/components.types.ts';
import type { EntityId, GameState } from '../../../types/game-state.types.ts';
import { matchesEntityTagCondition } from '../../../systems/reaction.system.ts';
import { evaluateDnD35eEntityDAG } from '../cartridge/dnd35e_dag_adapter.ts';
import { canMakeAttackOfOpportunity, consumeAttackOfOpportunity, MAX_AOO_CHAIN_DEPTH } from '../action_economy.ts';
import { buildBypassTag, DND35E_RULE_KEY, DR_BYPASS_KEY } from '../constants/protocol_keys.constants.ts';
import { resolveEffectiveItemDefinition } from '../equipment/item_inheritance.ts';
import { resolveActiveStatusCapabilitySource } from '../capabilities/capability_status_source.ts';
import { isEntityInAntimagicZone } from '../magic/antimagic_zone.ts';
import { evaluateActiveSpellAuraContributions } from '../magic/spell_aura_resolver.ts';
import { evaluateSpellScalingRule, projectSpellEffectTags } from '../magic/spell_effects.ts';
import { evaluateDiceExpression } from '../math/dice.ts';
import { getCapabilityUnit, isOriginSuppressedByAntimagic } from '../modifiers/capability_units.ts';
import { resolveActiveMartialStanceDefinitions } from './maneuver_stance_helpers.ts';
import { isTargetWithinMeleeReach, measureFootprintToFootprintDistanceFt } from '../spatial/footprint_resolver.ts';
import { FEET_PER_GRID_SQUARE } from '../spatial/grid_geometry.ts';
import {
  getDnD35EntityData,
  getDnD35ItemsRegistry,
  resolveDnD35eRulesetOptions,
  setDnD35EntityData
} from '../srd_registry.ts';
import type { DamageReductionRule, DnD35EntityData, StatModifier } from '../types/dnd35e.types.ts';
import { getDnD35SystemContent, type DnD35DamageType } from '../types/dnd35e_system.types.ts';
import type { DnD35SpellEffectUnit } from '../types/system/spell_system.types.ts';
import { resolveAttackRoll } from './attack_roll.ts';
import {
  collectActorIncomingDamageMultipliers,
  mitigateIncomingDamage,
  resolveEffectiveDamageReduction
} from './damage_vitality.ts';
import { resolveEffectiveEnergyResistance } from './invariant_scaling.ts';
import { resolveItemOverlayContactTriggers } from './item_overlay_triggers.ts';

/** Maximum grid distance in tiles (`1`, i.e. 5 ft.) considered adjacent for `melee_adjacent` / `melee_or_spell_adjacent`. */
const ADJACENT_MAX_TILE_DISTANCE = 1;

/**
 * Active target-side retaliation rider instance protecting an actor.
 */
export interface ActiveRetaliationRiderEntry {
  readonly spellId: string;
  readonly spellName?: string | undefined;
  readonly castId: string;
  readonly casterLevel: number;
  readonly unit: Extract<DnD35SpellEffectUnit, { readonly type: 'retaliation_rider' }>;
}

/**
 * Single damage payload emitted by a triggered retaliation rider.
 */
export interface RetaliationDamageInstance {
  readonly amount: number;
  readonly rawAmount: number;
  readonly damageType: DnD35DamageType;
  readonly bypassesDr: boolean;
}

/**
 * Result of resolving all active target-side retaliation riders on a struck defender.
 */
export interface RetaliationResolutionResult {
  readonly totalDamageToAttacker: number;
  readonly damageInstances: ReadonlyArray<RetaliationDamageInstance>;
  readonly updatedDefenderDoctrine: TacticalDoctrineComponent | undefined;
  readonly logMessages: ReadonlyArray<string>;
}

/**
 * Resolves all active target-side `retaliation_rider` units protecting a defender when struck by an attacker.
 */
export function resolveRetaliationRiders(params: {
  readonly activeRiders: ReadonlyArray<ActiveRetaliationRiderEntry>;
  readonly defenderDoctrine: TacticalDoctrineComponent | undefined;
  readonly defenderSelfTags?: ReadonlyArray<string> | undefined;
  readonly triggerType: 'melee' | 'spell' | 'ranged';
  readonly chebyshevDistanceTiles: number;
  readonly attackerName: string;
  readonly defenderName: string;
  readonly attackerDr?: DamageReductionRule | undefined;
  readonly attackerEnergyResistance?: Readonly<Record<string, number>> | undefined;
  readonly energyResistanceCap?: number | undefined;
  readonly attackerImmunities?: ReadonlyArray<string> | undefined;
  readonly attackerVulnerabilities?: ReadonlyArray<string> | undefined;
  readonly attackerIncomingDamageMultipliers?:
    | ReadonlyArray<{
        readonly effectTagsAny: ReadonlyArray<string>;
        readonly effectTagsAll?: ReadonlyArray<string> | undefined;
        readonly effectTagsNone?: ReadonlyArray<string> | undefined;
        readonly selfTagsAll?: ReadonlyArray<string> | undefined;
        readonly multiplier: number;
        readonly zeroOnSuccessfulRefHalf?: boolean | undefined;
      }>
    | undefined;
  readonly forcedDiceTotal?: number | undefined;
}): RetaliationResolutionResult {
  if (params.activeRiders.length === 0) {
    return {
      totalDamageToAttacker: 0,
      damageInstances: [],
      updatedDefenderDoctrine: params.defenderDoctrine,
      logMessages: []
    };
  }

  let runningDoctrine = params.defenderDoctrine;
  let totalDamageToAttacker = 0;
  const damageInstances: RetaliationDamageInstance[] = [];
  const logMessages: string[] = [];
  const isAdjacent = params.chebyshevDistanceTiles <= ADJACENT_MAX_TILE_DISTANCE;

  for (const entry of params.activeRiders) {
    const { unit, spellId, castId, casterLevel } = entry;
    if (
      unit.requiredStanceTag !== undefined &&
      params.defenderSelfTags !== undefined &&
      !params.defenderSelfTags.includes(unit.requiredStanceTag)
    ) {
      continue;
    }
    if (unit.triggerCondition === 'melee_adjacent') {
      if (params.triggerType !== 'melee' || !isAdjacent) continue;
    } else if (unit.triggerCondition === 'melee_or_spell_adjacent') {
      if ((params.triggerType !== 'melee' && params.triggerType !== 'spell') || !isAdjacent) continue;
    }

    const triggerKey = `retaliation:${spellId}:${castId}:${unit.unitId}`;
    if (!canUseTriggeredReactionThisRound(runningDoctrine, triggerKey, unit.maxUsesPerRound)) {
      continue;
    }

    runningDoctrine = incrementTriggeredReactionUse(runningDoctrine, triggerKey);
    const rolledDice =
      params.forcedDiceTotal !== undefined ? params.forcedDiceTotal : evaluateDiceExpression(unit.dice).total;
    const flatBonus = evaluateSpellScalingRule(unit.flatBonusScaling, casterLevel);
    const rawDamage = Math.max(0, rolledDice + flatBonus);

    const dmgType: DnD35DamageType = unit.damageType;
    const effectiveDr = unit.bypassesDr ? undefined : params.attackerDr;
    const mitigated = mitigateIncomingDamage({
      rawDamage,
      damageType: dmgType,
      attackBypassTags: [
        CONSOLE_EFFECT_TAG.Spell,
        dmgType,
        ...(unit.bypassesDr ? [buildBypassTag(DR_BYPASS_KEY.All)] : [])
      ],
      ...(effectiveDr !== undefined ? { damageReduction: effectiveDr } : {}),
      ...(params.attackerEnergyResistance !== undefined ? { energyResistance: params.attackerEnergyResistance } : {}),
      ...(params.energyResistanceCap !== undefined ? { energyResistanceCap: params.energyResistanceCap } : {}),
      ...(params.attackerImmunities !== undefined ? { immunities: params.attackerImmunities } : {}),
      ...(params.attackerVulnerabilities !== undefined ? { vulnerabilities: params.attackerVulnerabilities } : {}),
      ...(params.attackerIncomingDamageMultipliers !== undefined
        ? { incomingDamageMultipliers: params.attackerIncomingDamageMultipliers }
        : {})
    });

    totalDamageToAttacker += mitigated.finalDamage;
    if (mitigated.finalDamage > 0) {
      damageInstances.push({
        amount: mitigated.finalDamage,
        rawAmount: rawDamage,
        damageType: dmgType,
        bypassesDr: unit.bypassesDr
      });
    }
    const riderLabel = entry.spellName ?? 'ward';
    logMessages.push(
      `Retaliating ${riderLabel} (${params.defenderName}) strikes ${params.attackerName} for ${mitigated.finalDamage} ${dmgType} damage!`
    );
  }

  return {
    totalDamageToAttacker,
    damageInstances,
    updatedDefenderDoctrine: runningDoctrine,
    logMessages
  };
}

function collectDirectCapabilityRetaliationRiders(
  state: GameState,
  defenderId: EntityId,
  defenderSelfTags: ReadonlyArray<string>
): ReadonlyArray<ActiveRetaliationRiderEntry> {
  const sys = getDnD35SystemContent(state.campaign);
  if (!sys) return [];
  const defenderData = getDnD35EntityData(state, defenderId);
  const directRiders: ActiveRetaliationRiderEntry[] = [];
  const inAntimagic = isEntityInAntimagicZone(state, defenderId);

  const directMods = (defenderData.statModifiers ?? []).filter((m) => m.targetStat === 'retaliation_rider_active');
  for (const mod of directMods) {
    const path = mod.sourcePath ?? '';
    const segments = path.split('/');
    const spellSeg = segments.find((s) => s.startsWith('spell:'));
    const unitSeg = segments.find((s) => s.startsWith('unit:'));
    if (!spellSeg || !unitSeg) continue;
    const spellParts = spellSeg.split(':');
    const spellId = spellParts[1];
    const castId = spellParts.slice(2).join(':') || `direct_${spellId}`;
    const unitId = unitSeg.slice(5);
    if (!spellId) continue;
    const spell = sys.spells[spellId];
    if (!spell) continue;
    const unit = spell.effectUnits.find(
      (u): u is Extract<DnD35SpellEffectUnit, { readonly type: 'retaliation_rider' }> =>
        u.type === 'retaliation_rider' && u.unitId === unitId
    );
    if (!unit) continue;
    if (unit.requiredStanceTag !== undefined && !defenderSelfTags.includes(unit.requiredStanceTag)) {
      continue;
    }
    const effectTags = projectSpellEffectTags(spell);
    if (unit.condition && !matchesEntityTagCondition(unit.condition, defenderSelfTags, effectTags, defenderSelfTags)) {
      continue;
    }
    directRiders.push({
      spellId: spell.id,
      spellName: spell.name,
      castId,
      casterLevel: Math.max(1, mod.value),
      unit
    });
  }

  for (const stanceDef of resolveActiveMartialStanceDefinitions(state, defenderId, sys, inAntimagic)) {
    for (const unit of stanceDef.effectUnits ?? []) {
      if (unit.type !== 'retaliation_rider') continue;
      if (unit.requiredStanceTag !== undefined && !defenderSelfTags.includes(unit.requiredStanceTag)) continue;
      if (unit.condition && !matchesEntityTagCondition(unit.condition, defenderSelfTags, [], defenderSelfTags))
        continue;
      directRiders.push({
        spellId: stanceDef.id,
        spellName: stanceDef.name,
        castId: `stance_${stanceDef.id}`,
        casterLevel: Math.max(1, stanceDef.level),
        unit
      });
    }
  }

  const statusComp = getComponent(state, defenderId, ComponentType.StatusEffects) as StatusEffectsComponent | undefined;
  if (statusComp) {
    for (const eff of statusComp.activeEffects) {
      if (eff.duration <= 0 && eff.isPermanent !== true) continue;
      const capSrc = resolveActiveStatusCapabilitySource(eff.effectId, sys, { sourcePath: eff.sourcePath });
      if (!capSrc || capSrc.capabilityKind === 'spell') continue;
      if (inAntimagic && getCapabilityUnit(capSrc.classification).isSuppressedInAntimagic(true)) continue;
      if (inAntimagic && isOriginSuppressedByAntimagic(capSrc.classification)) continue;
      for (const unit of capSrc.effectUnits) {
        if (unit.type !== 'retaliation_rider') continue;
        if (unit.requiredStanceTag !== undefined && !defenderSelfTags.includes(unit.requiredStanceTag)) continue;
        if (unit.condition && !matchesEntityTagCondition(unit.condition, defenderSelfTags, [], defenderSelfTags)) {
          continue;
        }
        directRiders.push({
          spellId: capSrc.id,
          spellName: capSrc.name,
          castId: `status_${eff.effectId}`,
          casterLevel: Math.max(1, eff.casterLevel ?? 1),
          unit
        });
      }
    }
  }

  return directRiders;
}

/**
 * Executes Phase 4 (`PostStrikeReactionPhase`) of the melee combat exchange pipeline,
 * evaluating defender aura and direct retaliation riders and queueing retaliation damage onto the attacker.
 */
export function applyPostStrikeRetaliationPhase(
  state: GameState,
  attackerId: EntityId,
  defenderId: EntityId,
  attackerData: DnD35EntityData,
  defenderSelfTags: ReadonlyArray<string>,
  attackerStatModifiers?: ReadonlyArray<StatModifier>,
  attackerSelfTags?: ReadonlyArray<string>
): GameState {
  const sysContent = getDnD35SystemContent(state.campaign) ?? undefined;
  const defenderAuraContrib = evaluateActiveSpellAuraContributions(state, defenderId, defenderSelfTags);
  const directRiders = collectDirectCapabilityRetaliationRiders(state, defenderId, defenderSelfTags);
  const seenKeys = new Set<string>();
  const combinedRiders: ActiveRetaliationRiderEntry[] = [];
  for (const entry of [...defenderAuraContrib.retaliationRiders, ...directRiders]) {
    if (entry.unit.requiredStanceTag !== undefined && !defenderSelfTags.includes(entry.unit.requiredStanceTag)) {
      continue;
    }
    const k = `${entry.spellId}:${entry.castId}:${entry.unit.unitId}`;
    if (!seenKeys.has(k)) {
      seenKeys.add(k);
      const resolvedSpellName = entry.spellName ?? sysContent?.spells?.[entry.spellId]?.name;
      combinedRiders.push({
        ...entry,
        ...(resolvedSpellName !== undefined ? { spellName: resolvedSpellName } : {})
      });
    }
  }
  let runningState = state;
  if (combinedRiders.length > 0) {
    const attackerPos = getComponent(runningState, attackerId, ComponentType.Position) as PositionComponent | undefined;
    const defenderPos = getComponent(runningState, defenderId, ComponentType.Position) as PositionComponent | undefined;
    const distTiles =
      attackerPos && defenderPos
        ? Math.floor(
            measureFootprintToFootprintDistanceFt(
              attackerPos.x,
              attackerPos.y,
              attackerPos.footprintWidth ?? 1,
              attackerPos.footprintHeight ?? 1,
              defenderPos.x,
              defenderPos.y,
              defenderPos.footprintWidth ?? 1,
              defenderPos.footprintHeight ?? 1
            ) / FEET_PER_GRID_SQUARE
          )
        : 1;
    const defenderDoctrine = getComponent(runningState, defenderId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const attackerName = resolveEntityDisplayName(runningState, attackerId, 'Attacker');
    const defenderName = resolveEntityDisplayName(runningState, defenderId, 'Defender');

    const resolvedAttackerSelfTags =
      attackerSelfTags ?? evaluateDnD35eEntityDAG(runningState, attackerId)?.selfTags ?? [];
    const attackerIncomingMultipliers = collectActorIncomingDamageMultipliers(
      runningState,
      attackerId,
      attackerData,
      resolvedAttackerSelfTags,
      sysContent
    );
    const energyResistanceCap = resolveDnD35eRulesetOptions(runningState.campaign).energyResistanceCap;
    const retResult = resolveRetaliationRiders({
      activeRiders: combinedRiders,
      defenderDoctrine,
      defenderSelfTags,
      triggerType: 'melee',
      chebyshevDistanceTiles: distTiles,
      attackerName,
      defenderName,
      attackerDr: resolveEffectiveDamageReduction(attackerData),
      attackerEnergyResistance: resolveEffectiveEnergyResistance(
        attackerData,
        attackerStatModifiers,
        resolvedAttackerSelfTags
      ),
      ...(energyResistanceCap !== undefined ? { energyResistanceCap } : {}),
      attackerImmunities: attackerData.immunities,
      attackerVulnerabilities: attackerData.vulnerabilities,
      ...(attackerIncomingMultipliers.length > 0
        ? { attackerIncomingDamageMultipliers: attackerIncomingMultipliers }
        : {})
    });

    if (retResult.updatedDefenderDoctrine) {
      runningState = addComponent(runningState, defenderId, retResult.updatedDefenderDoctrine);
    }
    for (const msg of retResult.logMessages) {
      runningState = addMessage(runningState, msg, MessageLogCategory.CombatHit);
    }
    if (retResult.damageInstances.length > 0) {
      const attackerExistingDmg = getComponent(runningState, attackerId, ComponentType.Damage) as
        DamageComponent | undefined;
      const queuedInstances = retResult.damageInstances
        .filter((inst) => inst.amount > 0)
        .map((inst) => ({
          amount: inst.rawAmount,
          sourceEntityId: defenderId,
          tags: [
            'retaliation',
            inst.damageType,
            CONSOLE_EFFECT_TAG.Spell,
            ...(inst.bypassesDr ? [buildBypassTag(DR_BYPASS_KEY.All)] : [])
          ]
        }));
      if (queuedInstances.length > 0) {
        runningState = addComponent(runningState, attackerId, {
          type: ComponentType.Damage,
          instances: [...(attackerExistingDmg?.instances ?? []), ...queuedInstances]
        });
      }
    }
  }

  const equipComp = getComponent(runningState, defenderId, ComponentType.Equipment) as EquipmentComponent | undefined;
  if (equipComp) {
    const itemsRegistry = getDnD35ItemsRegistry(runningState.campaign);
    const seenArmorShieldIds = new Set<EntityId>();
    const attackerSelfTags = evaluateDnD35eEntityDAG(runningState, attackerId)?.selfTags ?? [];
    for (const slot of equipComp.slots) {
      if (slot.equippedItem === null || slot.suppressed === true || seenArmorShieldIds.has(slot.equippedItem)) {
        continue;
      }
      const itemComp = getComponent(runningState, slot.equippedItem, ComponentType.Item) as ItemComponent | undefined;
      if (!itemComp?.itemOverlays || itemComp.itemOverlays.length === 0) continue;
      const rawDef = itemsRegistry[itemComp.itemId];
      const effDef = rawDef ? resolveEffectiveItemDefinition(rawDef, itemsRegistry, itemComp) : undefined;
      if (
        !effDef ||
        (effDef.category !== 'armor' && effDef.armorStats === undefined && !effDef.tags.includes('shield'))
      ) {
        continue;
      }
      seenArmorShieldIds.add(slot.equippedItem);
      const triggerRes = resolveItemOverlayContactTriggers(
        runningState,
        slot.equippedItem,
        defenderId,
        attackerId,
        attackerSelfTags,
        defenderSelfTags
      );
      runningState = triggerRes.state;
    }
  }

  const defenderFighter = getComponent(runningState, defenderId, ComponentType.Fighter) as
    { readonly hp: number } | undefined;
  const defenderEval =
    attackerId !== defenderId && (defenderFighter === undefined || defenderFighter.hp > 0)
      ? evaluateDnD35eEntityDAG(runningState, defenderId, {
          targetTags: attackerSelfTags,
          effectTags: ['attack:aoo']
        })
      : undefined;
  const provokesPostStrikeAoo =
    defenderEval?.ruleOverrides?.some(
      (ro) =>
        ro.ruleKey === DND35E_RULE_KEY.ProvokePostStrikeAoo &&
        ro.value === true &&
        (!ro.condition || matchesEntityTagCondition(ro.condition, undefined, undefined, defenderEval.selfTags))
    ) ?? false;
  if (
    provokesPostStrikeAoo &&
    defenderEval &&
    isTargetWithinMeleeReach(runningState, defenderId, attackerId, defenderEval).inReach
  ) {
    const defBudget = defenderEval.dndData.actionBudget;
    const aooBudget = defBudget?.unlimitedAoO ? MAX_AOO_CHAIN_DEPTH : Math.max(1, defBudget?.aooMax ?? 1);
    const hasAooRemaining = canMakeAttackOfOpportunity(defBudget);
    const defenderDoctrine = getComponent(runningState, defenderId, ComponentType.TacticalDoctrine) as
      TacticalDoctrineComponent | undefined;
    const aooStrike = defenderEval.attackRoutine.strikes[0];
    if (
      aooStrike &&
      hasAooRemaining &&
      canUseTriggeredReactionThisRound(defenderDoctrine, DND35E_RULE_KEY.ProvokePostStrikeAoo, aooBudget)
    ) {
      const attackerEval = evaluateDnD35eEntityDAG(runningState, attackerId);
      const attackerAc = attackerEval?.dagResult.acBreakdown.fullAC ?? 10;
      const aooRoll = resolveAttackRoll({
        attackBonus: aooStrike.attackBonus,
        targetAC: attackerAc,
        weaponDice: aooStrike.weaponDice,
        strModifier: 0,
        handedness: 'one_handed',
        flatDamageBonus: aooStrike.strDamageBonus + aooStrike.doctrineDamageBonus + aooStrike.flatDamageBonus,
        critThreatMin: aooStrike.critThreatMin,
        critMultiplier: aooStrike.critMultiplier
      });
      const updatedDoctrine = incrementTriggeredReactionUse(defenderDoctrine, DND35E_RULE_KEY.ProvokePostStrikeAoo);
      runningState = addComponent(runningState, defenderId, updatedDoctrine);
      if (defBudget && canMakeAttackOfOpportunity(defBudget)) {
        const curDefDnd = getDnD35EntityData(runningState, defenderId);
        if (curDefDnd.actionBudget) {
          runningState = setDnD35EntityData(runningState, defenderId, {
            ...curDefDnd,
            actionBudget: consumeAttackOfOpportunity(curDefDnd.actionBudget)
          });
        }
      }
      const defenderName = resolveEntityDisplayName(runningState, defenderId, 'Defender');
      const attackerName = resolveEntityDisplayName(runningState, attackerId, 'Attacker');
      if (aooRoll.hit && aooRoll.totalDamage > 0) {
        const attackerExistingDmg = getComponent(runningState, attackerId, ComponentType.Damage) as
          DamageComponent | undefined;
        runningState = addComponent(runningState, attackerId, {
          type: ComponentType.Damage,
          instances: [
            ...(attackerExistingDmg?.instances ?? []),
            {
              amount: aooRoll.totalDamage,
              sourceEntityId: defenderId,
              tags: ['melee', 'aoo', aooStrike.weaponDamageType, ...aooStrike.bypassTags]
            }
          ]
        });
        runningState = addMessage(
          runningState,
          `${defenderName} executes a retaliatory Attack of Opportunity against ${attackerName} for ${aooRoll.totalDamage} damage!`,
          MessageLogCategory.CombatHit
        );
      } else {
        runningState = addMessage(
          runningState,
          `${defenderName}'s retaliatory Attack of Opportunity against ${attackerName} misses.`,
          MessageLogCategory.CombatMiss
        );
      }
    }
  }
  return runningState;
}
