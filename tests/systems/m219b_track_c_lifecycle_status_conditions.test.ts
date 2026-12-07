import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import { resolveSimulationCadenceConfig } from '../../src/core/simulation_cadence.ts';
import { createBlankSlateCampaign } from '../../src/editor/blank_slate_campaign.ts';
import { CONSOLE_STATUS_KEY, MAX_EXPIRED_STATUS_HISTORY } from '../../src/constants/protocol_keys.constants.ts';
import { processDamageSystem } from '../../src/systems/damage.system.ts';
import {
  absorbDamageIntoDelayedBuffer,
  applyHealingWithDelayedBuffer
} from '../../src/systems/delayed_damage.system.ts';
import {
  evaluateActorIntentAffordability,
  hasActorActedThisTurn,
  hasActorMovementInProgress,
  resolveActorActionEnergyCost,
  runActorMovementStep,
  runActorTurnEnd,
  runActorTurnStart
} from '../../src/systems/lifecycle.system.ts';
import { processMoveIntent } from '../../src/systems/movement.system.ts';
import { toggleActorCampaignStance } from '../../src/systems/stance.system.ts';
import {
  applyStatusEffect,
  processStatusEffectsTick,
  resolveActorConditionSemantics,
  resolveConditionFlags,
  shouldSkipTurn
} from '../../src/systems/status-effect.system.ts';
import { advanceWorldTimeBulk } from '../../src/systems/world_time_skip.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type DelayedDamageBufferComponent,
  type FighterComponent,
  type StatusEffectsComponent
} from '../../src/types/components.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState } from '../_helpers/fixtures.ts';

describe('M219B Track C — Turn Lifecycle, Delayed Buffer, Status Semantics & Condition Flags (8 Gaps)', () => {
  test('1-2. Console turn-window invariants, default energy cost, and Console runActorTurnEnd delayed buffer drain', () => {
    const campaign = createBlankSlateCampaign('classic');
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;

    state = runActorTurnStart(state, playerId);
    expect(hasActorActedThisTurn(state, playerId)).toBe(false);
    expect(hasActorMovementInProgress(state, playerId)).toBe(false);

    const energy = resolveActorActionEnergyCost(state, {
      type: IntentType.Wait,
      entityId: playerId
    });
    expect(energy.energyCost).toBe(100);
    state = energy.state;

    state = runActorMovementStep(state, playerId, { x: 1, y: 1 }, { x: 2, y: 1 });
    expect(hasActorActedThisTurn(state, playerId)).toBe(true);
    expect(hasActorMovementInProgress(state, playerId)).toBe(true);

    // Load delayed damage buffer and test causal healing + turn-end Console drain
    state = addComponent(state, playerId, {
      type: ComponentType.DelayedDamageBuffer,
      maxCapacity: 10,
      pendingDrainAmount: 0,
      deferredNextTurnAmount: 0,
      bufferedAmount: 0,
      isActorsOwnTurn: false
    } as DelayedDamageBufferComponent);

    const absorbed = absorbDamageIntoDelayedBuffer(state, playerId, 8);
    expect(absorbed.absorbed).toBe(8);
    state = absorbed.state;

    const fighterBeforeHeal = getComponent(state, playerId, ComponentType.Fighter) as FighterComponent;
    const healed = applyHealingWithDelayedBuffer(
      state,
      playerId,
      3,
      fighterBeforeHeal.maxHp,
      'reduce_buffer_first',
      playerId
    );
    expect(healed.bufferReduced).toBe(3);
    expect(healed.interaction?.frames.length).toBeGreaterThan(0);
    state = healed.state;

    const hpBeforeDrain = (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp;
    state = runActorTurnEnd(state, playerId);
    const hpAfterDrain = (getComponent(state, playerId, ComponentType.Fighter) as FighterComponent).hp;
    const bufferAfter = getComponent(state, playerId, ComponentType.DelayedDamageBuffer) as DelayedDamageBufferComponent;
    expect(bufferAfter.bufferedAmount).toBe(0);
    expect(hpAfterDrain).toBe(hpBeforeDrain - 5);
    expect(hasActorMovementInProgress(state, playerId)).toBe(false);
  });

  test('3. Data-driven rules.cadence intervals and bulk time advance cache invalidation', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      rules: {
        ...base.rules,
        cadence: {
          localNarrativeTickInterval: 3,
          nemesisEvaluationInterval: 11,
          rivalryEvaluationInterval: 7,
          schemeCadenceInterval: 4,
          worldEventTickInterval: 9
        }
      }
    };

    let state = buildGameState(campaign);
    const cadence = resolveSimulationCadenceConfig(state);
    expect(cadence.localNarrativeTickInterval).toBe(3);
    expect(cadence.nemesisEvaluationInterval).toBe(11);
    expect(cadence.schemeCadenceInterval).toBe(4);

    state = { ...state, fovNeedsUpdate: false };
    const bulk = advanceWorldTimeBulk(state, 20);
    expect(bulk.state.fovNeedsUpdate).toBe(true);
  });

  test('4-7. Status expiredHistory FIFO cap, break-on-hit, required stance prune, secondary stage, and strict suspension + unsuspendable', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      stanceGroups: {
        blade_arts: {
          id: 'blade_arts',
          label: 'Blade Arts',
          exclusive: true,
          allowDeselect: false,
          options: [
            { id: 'focus_stance', label: 'Focus Stance', grantsSelfTags: ['stance:focus'] },
            { id: 'guard_stance', label: 'Guard Stance', grantsSelfTags: ['stance:guard'] }
          ]
        }
      },
      status: {
        ...base.status,
        minor_tick: {
          id: 'minor_tick',
          name: 'Minor Tick',
          description: 'Expires fast',
          color: '#aaa',
          detrimental: false
        },
        focus_aura: {
          id: 'focus_aura',
          name: 'Focus Aura',
          description: 'Requires Focus Stance',
          color: '#0ff',
          detrimental: false
        },
        mesmerized: {
          id: 'mesmerized',
          name: 'Mesmerized',
          description: 'Breaks on hit from caster',
          color: '#f0f',
          detrimental: true
        },
        delayed_venom: {
          id: 'delayed_venom',
          name: 'Delayed Venom',
          description: 'Deals secondary formula damage',
          color: '#0a0',
          detrimental: true,
          secondaryTriggerAfterTurns: 2,
          secondarySaveDc: 99,
          secondaryDamageFormula: '2d4',
          resistedByStatusIds: ['antivenom_ward']
        },
        antivenom_ward: {
          id: 'antivenom_ward',
          name: 'Antivenom Ward',
          description: 'Blocks delayed venom',
          color: '#0f0',
          detrimental: false
        },
        burning_dot: {
          id: 'burning_dot',
          name: 'Burning',
          description: 'Fire DoT',
          color: '#f50',
          detrimental: true,
          perTurnDamage: 4,
          tags: ['fire_dot']
        },
        absolute_curse: {
          id: 'absolute_curse',
          name: 'Absolute Curse',
          description: 'Cannot be suspended',
          color: '#a00',
          detrimental: true,
          perTurnDamage: 2,
          tags: ['fire_dot'],
          unsuspendable: true
        },
        fire_suppressor: {
          id: 'fire_suppressor',
          name: 'Fire Suppressor',
          description: 'Suspends fire_dot tag',
          color: '#0af',
          detrimental: false
        }
      }
    };

    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    const [s1, enemyId] = spawnEntity(state, Object.keys(campaign.entities)[0] ?? 'goblin', 3, 3);
    state = s1;

    // 4a. Stance-bound status auto-prunes when stance switches
    state = toggleActorCampaignStance(state, playerId, 'blade_arts', 'focus_stance');
    state = applyStatusEffect(state, playerId, 'focus_aura', 10, undefined, undefined, {
      modalRequiredStanceTag: 'stance:focus'
    });
    expect(
      (getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some(
        (e) => e.effectId === 'focus_aura'
      )
    ).toBe(true);
    state = toggleActorCampaignStance(state, playerId, 'blade_arts', 'guard_stance');
    const afterStance = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(afterStance.activeEffects.some((e) => e.effectId === 'focus_aura')).toBe(false);
    expect(afterStance.expiredHistory?.some((h) => h.effectId === 'focus_aura' && h.reason === 'stance_lost')).toBe(
      true
    );

    // 4b. Break-on-hit removes status when attacker matches breakOnHitSourceEntityId
    state = applyStatusEffect(state, playerId, 'mesmerized', 10, enemyId, undefined, {
      breakOnHitSourceEntityId: enemyId
    });
    state = addComponent(state, playerId, {
      type: ComponentType.Damage,
      instances: [{ amount: 1, sourceEntityId: enemyId, tags: ['slashing'] }]
    });
    state = processDamageSystem(state);
    const afterHit = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(afterHit.activeEffects.some((e) => e.effectId === 'mesmerized')).toBe(false);
    expect(afterHit.expiredHistory?.some((h) => h.effectId === 'mesmerized' && h.reason === 'broken_on_hit')).toBe(
      true
    );

    // 5. Console secondary stage: resistedByStatusIds blocks it; without ward, deals formula damage
    state = applyStatusEffect(state, playerId, 'delayed_venom', 5);
    state = processStatusEffectsTick(state, playerId);
    state = processStatusEffectsTick(state, playerId);
    const dmgFromVenom = getComponent(state, playerId, ComponentType.Damage);
    expect(dmgFromVenom).toBeDefined();

    // 6. Strict suspension pauses burning_dot but NOT unsuspendable absolute_curse
    state = addComponent(state, playerId, { type: ComponentType.Damage, instances: [] });
    state = addComponent(state, playerId, { type: ComponentType.StatusEffects, activeEffects: [] });
    state = applyStatusEffect(state, playerId, 'burning_dot', 5);
    state = applyStatusEffect(state, playerId, 'absolute_curse', 5);
    state = applyStatusEffect(state, playerId, 'fire_suppressor', 5, undefined, undefined, {
      grantedTags: [`${CONSOLE_STATUS_KEY.SuspendTagPrefix}fire_dot`]
    });
    state = processStatusEffectsTick(state, playerId);
    const dotDmg = getComponent(state, playerId, ComponentType.Damage);
    // Only absolute_curse (2 dmg) should fire; burning_dot (4 dmg) is suspended!
    expect(dotDmg?.instances.reduce((s, d) => s + d.amount, 0)).toBe(2);

    // 7. FIFO expiredHistory cap at MAX_EXPIRED_STATUS_HISTORY (20)
    for (let i = 0; i < MAX_EXPIRED_STATUS_HISTORY + 5; i++) {
      state = applyStatusEffect(state, playerId, 'minor_tick', 1);
      state = processStatusEffectsTick(state, playerId);
    }
    const finalStatus = getComponent(state, playerId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect((finalStatus.expiredHistory?.length ?? 0) <= MAX_EXPIRED_STATUS_HISTORY).toBe(true);
    expect(finalStatus.expiredHistory?.length).toBe(MAX_EXPIRED_STATUS_HISTORY);
  });

  test('8. Open campaign.conditionFlags registry evaluated across scheduler, affordability, and movement', () => {
    const base = createBlankSlateCampaign('classic');
    const campaign: CampaignData = {
      ...base,
      conditionFlags: {
        time_frozen: {
          id: 'time_frozen',
          label: 'Time Frozen',
          skipsTurn: true,
          blocksMovement: true,
          blocksActions: true
        }
      },
      status: {
        ...base.status,
        stasis_lock: {
          id: 'stasis_lock',
          name: 'Stasis Lock',
          description: 'Frozen in time',
          color: '#88f',
          detrimental: true,
          conditionFlags: ['time_frozen']
        }
      }
    };

    expect(resolveConditionFlags(campaign).time_frozen?.skipsTurn).toBe(true);
    let state = buildGameState(campaign);
    const playerId = getPlayerEntityId(state)!;
    state = applyStatusEffect(state, playerId, 'stasis_lock', 3);

    const semantics = resolveActorConditionSemantics(state, playerId);
    expect(semantics.skipsTurn).toBe(true);
    expect(semantics.blocksMovement).toBe(true);
    expect(shouldSkipTurn(state, playerId)).toBe(true);

    const afford = evaluateActorIntentAffordability(state, {
      type: IntentType.Move,
      entityId: playerId,
      dx: 1,
      dy: 0
    });
    expect(afford.allowed).toBe(false);

    const moveRes = processMoveIntent(state, {
      type: IntentType.Move,
      entityId: playerId,
      dx: 1,
      dy: 0
    });
    expect(moveRes.success).toBe(false);
  });
});
