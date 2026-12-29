/**
 * @file Authentic live-pipeline regression suite for Milestone 254a:
 * Tier 1 Status Lifecycle, Consumable/Activation SPOC, `queueDamageInstance` & Rule #22 Fixes.
 *
 * Covers:
 * - `B1`: Exhaustive status payload refresh (`ACTIVE_STATUS_PAYLOAD_KEYS`) + declarative `stackingMode`
 *   (`refresh_max`, `extend`, `replace`, `stack_instances`).
 * - Bulk jump `advanceActorStatusEffectsByTurns(10)` secondary-stage provenance (`sourceEntityId` + `interaction`).
 * - `wakeSleepingActor` & `applyHealAndCureConsequence` routing through `removeStatusEffect` (`expiredHistory` + `#2`).
 * - `B10`: Suspended status ignored (and unsuspended `#2` respected) across `evaluateActorRestSafety`,
 *   `resolveActorVitalityProfile`, and `resolveEffectiveFertilityAndVirility`.
 * - `B2`: Capture trap stays armed/hidden on non-matching actor, fires on matching actor.
 * - `B3`: `processUseAbilityIntent` validates budget read-only before executing ruleset/Console resolver.
 * - `B8`: Tainted consumable triggers `onDnD35eItemConsumed` through both `processUseItemIntent` and
 *   `processApplyIntent` (`reactions.json:use_consumable`), hybrid budget+charge blocking without charge burn
 *   or double-logging, multi-charge oil flask decrement in `refuelLightEmitter`, and wand `keep_at_zero`.
 * - `queueDamageInstance` multi-source append + JSON save/load round-trip.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { updateSpatialIndex } from '../../src/core/ecs/ecs_spatial.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { TAG_LIFECYCLE_CAPTURED } from '../../src/constants/lifecycle.constants.ts';
import {
  buildSuspendStatusEffectKey,
  CONSOLE_DAMAGE_TAG,
  CONSOLE_VITALITY_STAT_KEY,
  CONSOLE_VITALITY_TAG
} from '../../src/constants/protocol_keys.constants.ts';
import {
  DND35E_SPELL_KEY,
  DND35E_TAINT_METADATA_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { processApplyIntent } from '../../src/systems/apply.system.ts';
import { queueDamageInstance } from '../../src/systems/combat/damage_queue.ts';
import { processUseAbilityIntent, processUseItemIntent } from '../../src/systems/effects.system.ts';
import { resolveActorVitalityProfile } from '../../src/systems/healing.system.ts';
import { createInteractionChain } from '../../src/systems/interaction_provenance.system.ts';
import { resolveEffectiveFertilityAndVirility } from '../../src/systems/lifecycle/reproduction.system.ts';
import { refuelLightEmitter } from '../../src/systems/light_emitter.system.ts';
import { evaluateActorRestSafety, wakeSleepingActor } from '../../src/systems/rest.system.ts';
import {
  advanceActorStatusEffectsByTurns,
  applyStatusEffect,
  removeStatusEffect
} from '../../src/systems/status-effect.system.ts';
import { applyHealAndCureConsequence, processTraps } from '../../src/systems/trigger/systemic.ts';
import { processWandZap } from '../../src/systems/zap.system.ts';
import {
  ComponentType,
  type ActorComponent,
  type DamageComponent,
  type InventoryComponent,
  type ItemComponent,
  type LightEmitterComponent,
  type StatusEffectsComponent,
  type TrapComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildDefaultArena(seed = 2541): { state: GameState; playerId: EntityId } {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('default');
  return buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 });
}

function buildDnD35eArena(seed = 2542): { state: GameState; playerId: EntityId } {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 20, height: 20, playerX: 5, playerY: 5 });
}

function addInventoryItem(
  state: GameState,
  ownerId: EntityId,
  itemId: string,
  extra?: Partial<Omit<ItemComponent, 'type' | 'itemId'>>
): { state: GameState; itemEntityId: EntityId } {
  const [s1, itemEntityId] = createEntity(state);
  const itemComp: ItemComponent = {
    type: ComponentType.Item,
    itemId,
    ...extra
  };
  let nextState = addComponent(s1, itemEntityId, itemComp);
  const inv = (getComponent(nextState, ownerId, ComponentType.Inventory) as InventoryComponent | undefined) ?? {
    type: ComponentType.Inventory,
    items: [],
    baseCapacity: 20
  };
  nextState = addComponent(nextState, ownerId, {
    ...inv,
    items: [...inv.items, itemEntityId]
  });
  return { state: nextState, itemEntityId };
}

describe('Milestone 254a: Tier 1 Status Lifecycle, Consumable/Activation SPOC & Rule #22', () => {
  it('B1: refresh_max preserves all payload fields that previously dropped, and stackingMode dispatches declaratively', () => {
    const base = buildDefaultArena();
    let state: GameState = {
      ...base.state,
      campaign: {
        ...base.state.campaign,
        status: {
          ...base.state.campaign.status,
          mod_extend: {
            id: 'mod_extend',
            name: 'Extended Ward',
            description: 'Extends duration on reapply.',
            color: '#3498db',
            detrimental: false,
            stackingMode: 'extend'
          },
          mod_replace: {
            id: 'mod_replace',
            name: 'Replaced Ward',
            description: 'Archives old instance and replaces on reapply.',
            color: '#e67e22',
            detrimental: false,
            stackingMode: 'replace'
          },
          mod_stack: {
            id: 'mod_stack',
            name: 'Stacking Mark',
            description: 'Spawns numbered instances on reapply.',
            color: '#e74c3c',
            detrimental: true,
            stackingMode: 'stack_instances'
          }
        }
      }
    };

    const targetId = base.playerId;

    // 1. Verify B1 refresh_max updates ALL 8 previously dropped payload fields on refresh (fail-before / pass-after)
    state = applyStatusEffect(state, targetId, 'haste', 5, undefined, undefined, {
      energyAbsorptionRemaining: { fire: 12 },
      declaredRollBonus: { eligibleRollKinds: ['attack'], bonusValue: 1, bonusType: 'insight' },
      ageYearsDelta: 2,
      ageStageOffset: 1,
      breaksOnHostileAction: false,
      decoyPool: { remaining: 2, max: 2, hitChancePct: 40, sourceLabel: 'OldMirror' },
      onMovementStepDamage: { dice: '1d4', flat: 0, damageTags: ['piercing'], sourceLabel: 'OldSpikes' },
      illusionMask: { sourceLabel: 'OldGlamour', disbeliefDc: 12, revealed: false }
    });
    state = applyStatusEffect(state, targetId, 'haste', 9, undefined, undefined, {
      energyAbsorptionRemaining: { fire: 36, cold: 18 },
      declaredRollBonus: { eligibleRollKinds: ['save'], bonusValue: 4, bonusType: 'luck' },
      ageYearsDelta: 10,
      ageStageOffset: 2,
      breaksOnHostileAction: true,
      decoyPool: { remaining: 5, max: 5, hitChancePct: 60, sourceLabel: 'NewMirror' },
      onMovementStepDamage: { dice: '2d6', flat: 3, damageTags: ['slashing'], sourceLabel: 'NewSpikes' },
      illusionMask: { sourceLabel: 'NewGlamour', disbeliefDc: 19, revealed: false }
    });
    const refreshed = getComponent(state, targetId, ComponentType.StatusEffects)?.activeEffects.find(
      (e) => e.effectId === 'haste'
    );
    expect(refreshed?.duration).toBe(9);
    expect(refreshed?.energyAbsorptionRemaining).toEqual({ fire: 36, cold: 18 });
    expect(refreshed?.declaredRollBonus?.bonusValue).toBe(4);
    expect(refreshed?.declaredRollBonus?.bonusType).toBe('luck');
    expect(refreshed?.ageYearsDelta).toBe(10);
    expect(refreshed?.ageStageOffset).toBe(2);
    expect(refreshed?.breaksOnHostileAction).toBe(true);
    expect(refreshed?.decoyPool?.remaining).toBe(5);
    expect(refreshed?.decoyPool?.sourceLabel).toBe('NewMirror');
    expect(refreshed?.onMovementStepDamage?.sourceLabel).toBe('NewSpikes');
    expect(refreshed?.onMovementStepDamage?.flat).toBe(3);
    expect(refreshed?.illusionMask?.disbeliefDc).toBe(19);
    expect(refreshed?.illusionMask?.sourceLabel).toBe('NewGlamour');

    // 2. extend
    state = applyStatusEffect(state, targetId, 'mod_extend', 6);
    state = applyStatusEffect(state, targetId, 'mod_extend', 4);
    const extended = getComponent(state, targetId, ComponentType.StatusEffects)?.activeEffects.find(
      (e) => e.effectId === 'mod_extend'
    );
    expect(extended?.duration).toBe(10);

    // 3. replace (archives old instance into expiredHistory)
    state = applyStatusEffect(state, targetId, 'mod_replace', 8, undefined, undefined, { summary: 'first' });
    state = applyStatusEffect(state, targetId, 'mod_replace', 3, undefined, undefined, { summary: 'second' });
    const replacedComp = getComponent(state, targetId, ComponentType.StatusEffects);
    const replaced = replacedComp?.activeEffects.find((e) => e.effectId === 'mod_replace');
    expect(replaced?.duration).toBe(3);
    expect(replaced?.summary).toBe('second');
    expect(replacedComp?.expiredHistory?.some((h) => h.effectId === 'mod_replace' && h.reason === 'replaced')).toBe(
      true
    );

    // 4. stack_instances
    state = applyStatusEffect(state, targetId, 'mod_stack', 5);
    state = applyStatusEffect(state, targetId, 'mod_stack', 7);
    const stacked = (getComponent(state, targetId, ComponentType.StatusEffects)?.activeEffects ?? []).filter(
      (e) => e.effectId === 'mod_stack' || e.baseStatusId === 'mod_stack'
    );
    expect(stacked.length).toBe(2);
    expect(stacked.some((e) => e.effectId === 'mod_stack#2' && e.baseStatusId === 'mod_stack')).toBe(true);
  });

  it('bulk advanceActorStatusEffectsByTurns(10) takes step>1 fast path and preserves secondary-stage provenance', () => {
    const base = buildDefaultArena(2543);
    // Delayed secondary-stage status WITHOUT perTurnDamage/perTurnHeal so hasPerTurnStatusActivity is false
    // and advanceActorStatusEffectsByTurns genuinely takes the bulk step = 5 jump!
    let state: GameState = {
      ...base.state,
      campaign: {
        ...base.state.campaign,
        status: {
          ...base.state.campaign.status,
          delayed_toxin: {
            id: 'delayed_toxin',
            name: 'Delayed Toxin',
            description: 'Triggers secondary damage after 5 turns with no per-turn DoT.',
            color: '#00d2d3',
            detrimental: true,
            tags: ['effect:poison'],
            secondaryTriggerAfterTurns: 5,
            secondaryDamage: 4
          }
        }
      }
    };
    const [s1, casterId] = createEntity(state);
    state = s1;
    const chain = createInteractionChain(casterId, [{ kind: 'effect', effectId: 'delayed_toxin', effectKind: 'status' }]);

    state = applyStatusEffect(state, base.playerId, 'delayed_toxin', 15, casterId, chain);
    state = advanceActorStatusEffectsByTurns(state, base.playerId, 10);

    const dmg = getComponent(state, base.playerId, ComponentType.Damage) as DamageComponent | undefined;
    expect(dmg).toBeDefined();
    expect(dmg!.instances.length).toBe(1);
    const secondary = dmg!.instances[0];
    expect(secondary?.amount).toBe(4);
    expect(secondary?.tags?.includes(CONSOLE_DAMAGE_TAG.SecondaryStatus)).toBe(true);
    expect(secondary?.sourceEntityId).toBe(casterId);
    expect(secondary?.interaction?.originatorEntityId).toBe(casterId);
  });

  it('wakeSleepingActor and applyHealAndCureConsequence route through removeStatusEffect (history, #2, and D&D 3.5e onStatusEffectExpired)', () => {
    const base = buildDefaultArena(2544);
    let state = base.state;
    state = applyStatusEffect(state, base.playerId, 'sleeping', 10);
    state = applyStatusEffect(state, base.playerId, 'poison', 10);
    state = applyStatusEffect(state, base.playerId, 'poison', 10, undefined, undefined, {
      stackingMode: 'stack_instances'
    });

    state = wakeSleepingActor(state, base.playerId);
    state = applyHealAndCureConsequence(state, base.playerId, { cureStatusIds: ['poison'] });

    const comp = getComponent(state, base.playerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(comp.activeEffects.length).toBe(0);
    const history = comp.expiredHistory ?? [];
    expect(history.some((h) => h.effectId === 'sleeping')).toBe(true);
    expect(history.some((h) => h.effectId === 'poison' && h.reason === 'cured')).toBe(true);
    expect(history.some((h) => h.effectId === 'poison#2' && h.reason === 'cured')).toBe(true);

    // Verify D&D 3.5e onStatusEffectExpired revokes sourcePath statModifiers when cured via applyHealAndCureConsequence
    const dndBase = buildDnD35eArena(2551);
    const { state: withHero, entityId: heroId } = createLiveDnD35eActor(dndBase.state, {
      characterName: 'Cure Tester',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: [],
      skillRanks: {},
      selectedFeats: []
    });
    const modSourcePath = 'status:m254a_hex/str_penalty';
    const dndData = getDnD35EntityData(withHero, heroId);
    let dndState = setDnD35EntityData(withHero, heroId, {
      ...dndData,
      statModifiers: [
        ...(dndData.statModifiers ?? []),
        {
          id: 'm254a_hex_mod',
          source: 'M254a Hex',
          sourcePath: modSourcePath,
          targetStat: 'str',
          bonusType: 'untyped',
          value: -2
        }
      ]
    });
    dndState = applyStatusEffect(dndState, heroId, 'poison', 10, undefined, undefined, {
      sourcePath: modSourcePath
    });
    expect(
      (getDnD35EntityData(dndState, heroId).statModifiers ?? []).some((m) => m.sourcePath === modSourcePath)
    ).toBe(true);

    dndState = applyHealAndCureConsequence(dndState, heroId, { cureStatusIds: ['poison'] });
    expect(
      (getDnD35EntityData(dndState, heroId).statModifiers ?? []).some((m) => m.sourcePath === modSourcePath)
    ).toBe(false);
  });

  it('B10: suspended status effects are ignored (and unsuspended #2 respected) in rest safety, vitality, and fertility', () => {
    const base = buildDefaultArena(2545);
    let state: GameState = {
      ...base.state,
      campaign: {
        ...base.state.campaign,
        rules: {
          ...base.state.campaign.rules,
          rest: {
            ...(base.state.campaign.rules.rest ?? {}),
            blockOnPerTurnDamage: true
          }
        },
        status: {
          ...base.state.campaign.status,
          bleed_wound: {
            id: 'bleed_wound',
            name: 'Bleeding',
            description: 'Bleeds each turn.',
            color: '#e74c3c',
            detrimental: true,
            tags: ['effect:bleed'],
            perTurnDamage: 2
          },
          vitality_surge: {
            id: 'vitality_surge',
            name: 'Vitality Surge',
            description: 'Doubles natural healing and grants +3 healing/round.',
            color: '#2ecc71',
            detrimental: false,
            tags: [CONSOLE_VITALITY_TAG.DoubleNaturalHealing],
            customStatModifiers: [{ targetStat: CONSOLE_VITALITY_STAT_KEY.NaturalHealingPerRound, value: 3 }]
          },
          suppress_statuses: {
            id: 'suppress_statuses',
            name: 'Stasis Ward',
            description: 'Suspends bleed, vitality surge, and contraception.',
            color: '#3498db',
            detrimental: false
          }
        }
      }
    };

    const actorId = base.playerId;
    // Unsuspended stacked #2 instances (verifying baseStatusId lookup via resolveStatusDefForEffect)
    state = applyStatusEffect(state, actorId, 'bleed_wound#2', 10, undefined, undefined, {
      baseStatusId: 'bleed_wound'
    });
    state = applyStatusEffect(state, actorId, 'vitality_surge#2', 10, undefined, undefined, {
      baseStatusId: 'vitality_surge'
    });
    state = applyStatusEffect(state, actorId, 'contraception_active#2', 10, undefined, undefined, {
      baseStatusId: 'contraception_active'
    });

    expect(evaluateActorRestSafety(state, actorId).safe).toBe(false);
    const unsuspendedVitality = resolveActorVitalityProfile(state, actorId);
    expect(unsuspendedVitality.healingRateMultiplier).toBe(2);
    expect(unsuspendedVitality.baseNaturalHealingPerRound).toBeGreaterThanOrEqual(3);
    expect(unsuspendedVitality.sourcePaths.some((p) => p.includes('vitality_surge#2'))).toBe(true);
    expect(resolveEffectiveFertilityAndVirility(state, actorId).fertility).toBeLessThan(0);

    // Apply stasis suppressor targeting base IDs via canonical suspend grantedTags -> all 3 ignore suspended #2 statuses
    state = applyStatusEffect(state, actorId, 'suppress_statuses', 10, undefined, undefined, {
      grantedTags: [
        buildSuspendStatusEffectKey('bleed_wound'),
        buildSuspendStatusEffectKey('vitality_surge'),
        buildSuspendStatusEffectKey('contraception_active')
      ]
    });
    expect(evaluateActorRestSafety(state, actorId).safe).toBe(true);
    const suspendedVitality = resolveActorVitalityProfile(state, actorId);
    expect(suspendedVitality.healingRateMultiplier).toBe(1);
    expect(suspendedVitality.sourcePaths.some((p) => p.includes('vitality_surge#2'))).toBe(false);
    expect(resolveEffectiveFertilityAndVirility(state, actorId).fertility).toBeGreaterThanOrEqual(0);

    // Removing stasis ward re-exposes the stacked #2 statuses across all 3 consumers
    state = removeStatusEffect(state, actorId, 'suppress_statuses', 'removed');
    expect(evaluateActorRestSafety(state, actorId).safe).toBe(false);
    expect(resolveActorVitalityProfile(state, actorId).healingRateMultiplier).toBe(2);
    expect(resolveEffectiveFertilityAndVirility(state, actorId).fertility).toBeLessThan(0);
  });

  it('B2: captureProfile trap stays armed and hidden on non-matching actor, fires on matching actor', () => {
    const base = buildDefaultArena(2546);
    let state = base.state;

    // Non-beast actor at (8, 5)
    const [s1, humanId] = createEntity(state);
    state = addComponent(s1, humanId, { type: ComponentType.Position, x: 8, y: 5 });
    state = addComponent(state, humanId, { type: ComponentType.Tags, tags: ['humanoid'] });

    // Beast actor at (9, 5)
    const [s2, wolfId] = createEntity(state);
    state = addComponent(s2, wolfId, { type: ComponentType.Position, x: 9, y: 5 });
    state = addComponent(state, wolfId, { type: ComponentType.Tags, tags: ['beast'] });

    // Hidden capture snare at (8, 5)
    const [s3, trapId] = createEntity(state);
    state = addComponent(s3, trapId, { type: ComponentType.Position, x: 8, y: 5 });
    state = addComponent(state, trapId, {
      type: ComponentType.Trap,
      triggerId: 'snare_1',
      triggered: false,
      armed: true,
      captureProfile: {
        allowedTargetTagsAny: ['beast'],
        restraintStatusId: 'sleeping',
        durationTurns: 5
      }
    } satisfies TrapComponent);
    state = updateSpatialIndex(state);

    // Human steps on snare -> stays armed, hidden, no status
    state = processTraps(state, humanId);
    const trapAfterHuman = getComponent(state, trapId, ComponentType.Trap) as TrapComponent;
    expect(trapAfterHuman.triggered).toBe(false);
    expect(trapAfterHuman.armed).toBe(true);
    expect(getComponent(state, trapId, ComponentType.Renderable)).toBeUndefined();
    expect(getComponent(state, humanId, ComponentType.StatusEffects)).toBeUndefined();

    // Move wolf onto snare -> fires, reveals, applies restraint + captured tag
    state = addComponent(state, wolfId, { type: ComponentType.Position, x: 8, y: 5 });
    state = updateSpatialIndex(state);
    state = processTraps(state, wolfId);
    const trapAfterWolf = getComponent(state, trapId, ComponentType.Trap) as TrapComponent;
    expect(trapAfterWolf.triggered).toBe(true);
    expect(trapAfterWolf.armed).toBe(false);
    expect(getComponent(state, trapId, ComponentType.Renderable)).toBeDefined();
    const wolfStatuses = getComponent(state, wolfId, ComponentType.StatusEffects)?.activeEffects ?? [];
    expect(wolfStatuses.some((e) => e.effectId === 'sleeping' && e.grantedTags?.includes(TAG_LIFECYCLE_CAPTURED))).toBe(
      true
    );
  });

  it('B3: processUseAbilityIntent does not burn budget on failure and burns on success', () => {
    const base = buildDnD35eArena(2547);
    const { state: withHero, entityId: heroId } = createLiveDnD35eActor(base.state, {
      characterName: 'Budget Tester',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: [],
      skillRanks: {},
      selectedFeats: []
    });
    let state = withHero;

    const budgetDef = { maxUses: 1, period: 'day' as const, budgetId: 'm254a_ability' };

    // Failing ruleset ability (real D&D 3.5e spell ability handler invoked by a Fighter with no spell slots)
    const failRes = processUseAbilityIntent(state, {
      type: IntentType.UseAbility,
      entityId: heroId,
      abilityName: 'Unavailable Spell',
      effectId: `${DND35E_SPELL_KEY.EffectPrefixSpellAbility}fireball`,
      activationBudget: budgetDef
    });
    expect(failRes.success).toBe(false);
    const actorAfterFail = getComponent(failRes.state, heroId, ComponentType.Actor) as ActorComponent | undefined;
    expect(actorAfterFail?.abilityActivationBudgets?.['m254a_ability']).toBeUndefined();

    // Failing Console fallback ability (unknown effectId) must also leave activation budget unburned
    const unknownRes = processUseAbilityIntent(state, {
      type: IntentType.UseAbility,
      entityId: heroId,
      abilityName: 'Missing Effect',
      effectId: 'nonexistent_m254a_effect',
      activationBudget: budgetDef
    });
    expect(unknownRes.success).toBe(false);
    const actorAfterUnknown = getComponent(unknownRes.state, heroId, ComponentType.Actor) as ActorComponent | undefined;
    expect(actorAfterUnknown?.abilityActivationBudgets?.['m254a_ability']).toBeUndefined();

    // Succeeding Console ability using a campaign effect
    const validEffectId = Object.keys(state.campaign.effects).find(
      (id) => state.campaign.effects[id]?.type === 'apply_status' || state.campaign.effects[id]?.type === 'heal'
    );
    expect(validEffectId).toBeDefined();
    const okRes = processUseAbilityIntent(state, {
      type: IntentType.UseAbility,
      entityId: heroId,
      abilityName: 'Minor Boon',
      effectId: validEffectId!,
      activationBudget: budgetDef
    });
    expect(okRes.success).toBe(true);
    const actorAfterOk = getComponent(okRes.state, heroId, ComponentType.Actor) as ActorComponent;
    expect(actorAfterOk.abilityActivationBudgets?.['m254a_ability']?.usesRemaining).toBe(0);

    // Exhausted repeat attempt -> blocked
    const blockedRes = processUseAbilityIntent(okRes.state, {
      type: IntentType.UseAbility,
      entityId: heroId,
      abilityName: 'Minor Boon',
      effectId: validEffectId!,
      activationBudget: budgetDef
    });
    expect(blockedRes.success).toBe(false);
  });

  it('B8: unifies tainted consumable onItemConsumed, hybrid budget+charge blocking, multi-charge oil, and wand keep_at_zero', () => {
    const base = buildDnD35eArena(2548);
    const { state: withHero, entityId: heroId } = createLiveDnD35eActor(base.state, {
      characterName: 'Consumable Tester',
      raceId: 'human',
      classId: 'fighter',
      alignment: 'LG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 32,
      baseAbilityScores: { str: 14, dex: 12, con: 14, int: 10, wis: 10, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      knownSpells: [],
      equipmentMode: 'custom',
      customEquipmentItems: [],
      skillRanks: {},
      selectedFeats: []
    });

    let state: GameState = {
      ...withHero,
      playerId: heroId,
      campaign: {
        ...withHero.campaign,
        effects: {
          ...withHero.campaign.effects,
          m254a_minor_heal: {
            id: 'm254a_minor_heal',
            type: 'heal',
            value: 1,
            message: '{target} sips the {item}.'
          }
        },
        items: {
          ...withHero.campaign.items,
          m254a_tainted_tonic: {
            id: 'm254a_tainted_tonic',
            name: 'Tainted Tonic',
            category: 'consumable',
            glyph: '!',
            color: '#2ecc71',
            weight: 1,
            value: 10,
            consumable: { effectId: 'm254a_minor_heal', charges: 1 }
          },
          m254a_hybrid_flask: {
            id: 'm254a_hybrid_flask',
            name: 'Hybrid Flask',
            category: 'consumable',
            glyph: '!',
            color: '#9b59b6',
            weight: 1,
            value: 50,
            consumable: { effectId: 'm254a_minor_heal', charges: 2 },
            activationBudget: { maxUses: 1, period: 'day' }
          },
          m254a_oil_flask: {
            id: 'm254a_oil_flask',
            name: 'Oil Flask',
            category: 'consumable',
            glyph: '!',
            color: '#f39c12',
            weight: 1,
            value: 5,
            tags: ['fuel', 'flammable_oil'],
            deployment: { fieldId: 'oil', duration: 50 }
          },
          m254a_lantern: {
            id: 'm254a_lantern',
            name: 'Hooded Lantern',
            category: 'tool',
            glyph: '(',
            color: '#f1c40f',
            weight: 2,
            value: 10,
            tags: ['refuelable_oil', 'light_source']
          },
          m254a_wand: {
            id: 'm254a_wand',
            name: 'Wand of Sparks',
            category: 'wand',
            glyph: '/',
            color: '#3498db',
            weight: 1,
            value: 100,
            zappable: {
              effectId: 'm254a_minor_heal',
              pattern: 'bolt',
              range: 4
            }
          }
        }
      }
    };

    // 1. Tainted consumable via processUseItemIntent triggers onDnD35eItemConsumed
    const taintItemAdd = addInventoryItem(state, heroId, 'm254a_tainted_tonic', {
      charges: 1,
      customMetadata: { [DND35E_TAINT_METADATA_KEY.AfflictionId]: 'arsenic' }
    });
    const invIdx1 = (getComponent(taintItemAdd.state, heroId, ComponentType.Inventory) as InventoryComponent).items
      .indexOf(taintItemAdd.itemEntityId);
    const useItemRes = processUseItemIntent(taintItemAdd.state, heroId, invIdx1);
    expect(useItemRes.success).toBe(true);
    expect(useItemRes.state.messages.some((m) => m.text.includes('tastes strangely tainted'))).toBe(true);

    // 2. Tainted consumable via processApplyIntent (reactions.json:use_consumable) triggers onDnD35eItemConsumed
    const taintItemAdd2 = addInventoryItem(state, heroId, 'm254a_tainted_tonic', {
      charges: 1,
      customMetadata: { [DND35E_TAINT_METADATA_KEY.AfflictionId]: 'arsenic' }
    });
    const applyRes = processApplyIntent(taintItemAdd2.state, {
      type: IntentType.Apply,
      entityId: heroId,
      verb: 'apply',
      target: { type: 'item', itemEntityId: taintItemAdd2.itemEntityId }
    });
    expect(applyRes.success).toBe(true);
    expect(applyRes.state.messages.some((m) => m.text.includes('tastes strangely tainted'))).toBe(true);

    // 3. Hybrid activationBudget + charges item via processApplyIntent
    const hybridAdd = addInventoryItem(state, heroId, 'm254a_hybrid_flask', { charges: 2 });
    const firstHybrid = processApplyIntent(hybridAdd.state, {
      type: IntentType.Apply,
      entityId: heroId,
      verb: 'apply',
      target: { type: 'item', itemEntityId: hybridAdd.itemEntityId }
    });
    expect(firstHybrid.success).toBe(true);
    const hybridAfterFirst = getComponent(firstHybrid.state, hybridAdd.itemEntityId, ComponentType.Item) as ItemComponent;
    expect(hybridAfterFirst.charges).toBe(1);
    expect(hybridAfterFirst.activationBudget?.usesRemaining).toBe(0);

    const msgsBeforeBlock = firstHybrid.state.messages.length;
    const secondHybrid = processApplyIntent(firstHybrid.state, {
      type: IntentType.Apply,
      entityId: heroId,
      verb: 'apply',
      target: { type: 'item', itemEntityId: hybridAdd.itemEntityId }
    });
    expect(secondHybrid.success).toBe(false);
    const hybridAfterBlock = getComponent(secondHybrid.state, hybridAdd.itemEntityId, ComponentType.Item) as ItemComponent;
    expect(hybridAfterBlock.charges).toBe(1);
    // Single blocked message (no double log)
    expect(secondHybrid.state.messages.length - msgsBeforeBlock).toBe(1);

    // 4. Multi-charge oil flask decrements from 3 to 2 instead of being deleted
    const oilAdd = addInventoryItem(state, heroId, 'm254a_oil_flask', { charges: 3 });
    const lanternAdd = addInventoryItem(oilAdd.state, heroId, 'm254a_lantern');
    const sWithEmitter = addComponent(lanternAdd.state, lanternAdd.itemEntityId, {
      type: ComponentType.LightEmitter,
      isLit: false,
      brightRadius: 4,
      dimRadius: 8,
      fuelTurns: 100,
      maxFuelTurns: 3600
    } satisfies LightEmitterComponent);
    const refuelRes = refuelLightEmitter(sWithEmitter, heroId, lanternAdd.itemEntityId, oilAdd.itemEntityId);
    expect(refuelRes.success).toBe(true);
    const oilAfter = getComponent(refuelRes.state, oilAdd.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    expect(oilAfter?.charges).toBe(2);
    expect(
      (getComponent(refuelRes.state, heroId, ComponentType.Inventory) as InventoryComponent).items.includes(
        oilAdd.itemEntityId
      )
    ).toBe(true);

    // 5. 1-charge wand clamps to 0 (keep_at_zero) and remains in inventory (Console default campaign)
    const defaultArena = buildDefaultArena(2550);
    const consoleWandState: GameState = {
      ...defaultArena.state,
      campaign: {
        ...defaultArena.state.campaign,
        effects: {
          ...defaultArena.state.campaign.effects,
          m254a_minor_heal: {
            id: 'm254a_minor_heal',
            type: 'heal',
            value: 1,
            message: '{target} sips the {item}.'
          }
        },
        items: {
          ...defaultArena.state.campaign.items,
          m254a_wand: {
            id: 'm254a_wand',
            name: 'Wand of Sparks',
            category: 'wand',
            glyph: '/',
            color: '#3498db',
            weight: 1,
            value: 100,
            zappable: {
              effectId: 'm254a_minor_heal',
              pattern: 'bolt',
              range: 4
            }
          }
        }
      }
    };
    const wandAdd = addInventoryItem(consoleWandState, defaultArena.playerId, 'm254a_wand', { charges: 1 });
    const zapRes = processWandZap(wandAdd.state, {
      type: IntentType.Apply,
      entityId: defaultArena.playerId,
      verb: 'zap',
      toolEntityId: wandAdd.itemEntityId,
      target: { type: 'tile', x: 7, y: 5 }
    });
    expect(zapRes.success).toBe(true);
    const wandAfter = getComponent(zapRes.state, wandAdd.itemEntityId, ComponentType.Item) as ItemComponent | undefined;
    expect(wandAfter?.charges).toBe(0);
    expect(
      (getComponent(zapRes.state, defaultArena.playerId, ComponentType.Inventory) as InventoryComponent).items.includes(
        wandAdd.itemEntityId
      )
    ).toBe(true);
  });

  it('queueDamageInstance appends multiple sources cleanly and round-trips through JSON save/load', () => {
    const base = buildDefaultArena(2549);
    let state = queueDamageInstance(base.state, base.playerId, {
      amount: 4,
      tags: ['fire', 'field']
    });
    state = queueDamageInstance(state, base.playerId, {
      amount: 7,
      tags: ['bludgeoning', 'falling']
    });

    const dmg = getComponent(state, base.playerId, ComponentType.Damage) as DamageComponent;
    expect(dmg.instances.length).toBe(2);
    expect(dmg.instances[0]?.amount).toBe(4);
    expect(dmg.instances[1]?.amount).toBe(7);

    const restored = deserializeGameState(serializeGameState(state), base.state.campaign);
    const restoredDmg = getComponent(restored, base.playerId, ComponentType.Damage) as DamageComponent | undefined;
    expect(restoredDmg?.instances.length).toBe(2);
    expect(restoredDmg?.instances[0]?.amount).toBe(4);
    expect(restoredDmg?.instances[1]?.amount).toBe(7);
  });
});
