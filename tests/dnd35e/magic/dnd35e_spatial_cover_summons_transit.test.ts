import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { createRoundActionBudget } from '../../../src/rulesets/dnd35e/action_economy.ts';
import {
  enforceSummonControlBudget,
  issueControlledSummonCommand,
  spawnSummonedRaceActor
} from '../../../src/rulesets/dnd35e/companions/companion_spawning.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import {
  executeDnD35ePlanarTransit,
  isActorTransitBlocked
} from '../../../src/rulesets/dnd35e/magic/planar_transit_resolver.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { hydratePreparedSpellSlot } from '../../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import {
  collectActiveCoverFields,
  evaluateSpatialCoverInState
} from '../../../src/rulesets/dnd35e/spatial/cover_senses.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  ComponentType,
  type AttitudeComponent,
  type ControllerLinkComponent,
  type FieldComponent,
  type InventoryComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

describe('Wave 221A (B3.12–B3.15): Spatial Cover Fields, Templated Summons, Control Budgets & Planar Transit', () => {
  test('B3.12: Blade Barrier spawns a FieldComponent with coverGeometry evaluated by evaluateSpatialCoverInState', () => {
    initRNG(22112);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Solarius', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 11);
    const casterId = created.entityId;

    const [s1, symId] = spawnItem(state, 'silver_holy_symbol');
    const inv = getComponent(s1, casterId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(s1, casterId, { ...inv, items: [...inv.items, symId] });
    state = hydratePreparedSpellSlot(state, casterId, 'cleric', 'blade_barrier', 6);
    const slot = getDnD35EntityData(state, casterId).spellbooksByClass?.['cleric']!.preparedSlots.find(
      (s) => s.preparedSpellId === 'blade_barrier' && !s.expended
    )!;

    const castRes = executeDnD35eSpellCast(state, casterId, { x: 7, y: 5 }, {
      classId: 'cleric',
      spellId: 'blade_barrier',
      slotId: slot.slotId
    });
    expect(castRes.success).toBe(true);

    const fields = collectActiveCoverFields(castRes.state);
    expect(fields.length).toBeGreaterThan(0);
    const bladeField = fields.find((f) => {
      const comp = getComponent(castRes.state, f.entityId, ComponentType.Field) as FieldComponent | undefined;
      return comp?.fieldType === 'blade_barrier';
    });
    expect(bladeField).toBeDefined();
    expect(bladeField?.coverGeometry?.coverTier).toBe('standard');

    // Attacking across the Blade Barrier at (7,5) from (5,5) to (9,5) over open floor grants standard cover (+4 AC, +2 Reflex)
    const coverRes = evaluateSpatialCoverInState(castRes.state, { x: 5, y: 5, z: 0 }, { x: 9, y: 5, z: 0 }, {
      isWallAt: () => false
    });
    expect(coverRes.coverState).toBe('standard');
    expect(coverRes.acBonus).toBe(4);
    expect(coverRes.reflexBonus).toBe(2);
  });

  test('B3.13 & B3.14: templated summon hydration, HD control budget overflow, and command issuance', () => {
    initRNG(22113);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Malakor', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 5);
    const casterId = created.entityId;

    const sys = getDnD35SystemContent(campaign)!;
    const humanRace = sys.races['human']!;

    // B3.13: Hydrate a templated summon (celestial template applied cleanly through spawnSummonedRaceActor)
    const summonRes = spawnSummonedRaceActor({
      state,
      raceDef: humanRace,
      x: 6,
      y: 5,
      factionId: 'player',
      controllerEntityId: casterId,
      expirationTurn: state.globalTurn + 5,
      templateIds: ['celestial'],
      sysContent: sys,
      controlLinkMeta: {
        controlPoolKey: 'animate_dead_pool',
        controlCostHd: 4,
        commandRangeFt: 60,
        onControlLost: 'turn_hostile'
      }
    });
    state = summonRes.state;
    const firstSummonId = summonRes.entityId;
    const summonDnd = getDnD35EntityData(state, firstSummonId);
    expect(summonDnd.appliedTemplateIds ?? []).toContain('celestial');

    // B3.14: Issuing a command within range updates stance
    const cmdRes = issueControlledSummonCommand(state, casterId, firstSummonId, { stance: 'hold' });
    expect(cmdRes.ok).toBe(true);
    state = cmdRes.state;
    const linkAfterCmd = getComponent(state, firstSummonId, ComponentType.ControllerLink) as ControllerLinkComponent;
    expect(linkAfterCmd.stance).toBe('hold');

    // Also reachable via RulesetContract.resolveUseAbility
    const viaAbility = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: casterId,
      effectId: `dnd35e:command_summon:${firstSummonId}:defensive`
    });
    expect(viaAbility.success).toBe(true);
    state = viaAbility.state;
    expect(
      (getComponent(state, firstSummonId, ComponentType.ControllerLink) as ControllerLinkComponent).stance
    ).toBe('defensive');

    // Exceeding control budget (maxControlledHd = 6; existing = 4 + new = 4 -> 8 > 6) releases oldest to turn_hostile
    const secondSummon = spawnSummonedRaceActor({
      state,
      raceDef: humanRace,
      x: 5,
      y: 6,
      factionId: 'player',
      controllerEntityId: casterId,
      expirationTurn: state.globalTurn + 5,
      sysContent: sys,
      controlLinkMeta: {
        controlPoolKey: 'animate_dead_pool',
        controlCostHd: 4,
        commandRangeFt: 60,
        onControlLost: 'turn_hostile'
      }
    });
    state = secondSummon.state;
    const budgetRes = enforceSummonControlBudget(
      state,
      casterId,
      secondSummon.entityId,
      {
        poolKey: 'animate_dead_pool',
        maxTotalHd: 6,
        overflowPolicy: 'release_oldest'
      },
      9
    );
    expect(budgetRes.releasedEntityIds).toContain(firstSummonId);
    const oldLink = getComponent(budgetRes.state, firstSummonId, ComponentType.ControllerLink);
    expect(oldLink).toBeUndefined();
    const oldAtt = getComponent(budgetRes.state, firstSummonId, ComponentType.Attitude) as AttitudeComponent | undefined;
    expect(oldAtt?.attitude).toBe('hostile');
  });

  test('B3.15: Dimension Door, Quicken Manifestation turn-end bypass, Ethereal Jaunt, Blink & Dimensional Anchor lock', () => {
    initRNG(22115);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Aether', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 9);
    const actorId = created.entityId;

    const sys = getDnD35SystemContent(campaign)!;
    const dimDoorSpell = sys.spells['dimension_door']!;
    const etherealSpell = sys.spells['ethereal_jaunt']!;
    const blinkSpell = sys.spells['blink']!;
    const emptyMeta = {};

    // Standard Dimension Door teleports actor and drains remaining actions for the turn
    state = executeDnD35ePlanarTransit({
      state,
      casterId: actorId,
      targetId: actorId,
      targetPos: { x: 9, y: 5, z: 0 },
      spell: dimDoorSpell,
      unit: {
        unitId: 'test_dd_1',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'short_range_teleport',
        maxRangeFt: 400,
        endsCasterTurnAfterTransit: true
      },
      casterLevel: 9,
      castId: 'cast_dd_1',
      metamagic: emptyMeta
    });
    const posAfterTp = getComponent(state, actorId, ComponentType.Position) as PositionComponent;
    expect(posAfterTp.x).toBe(9);
    expect(posAfterTp.y).toBe(5);
    expect(getDnD35EntityData(state, actorId).actionBudget?.standardRemaining).toBe(0);

    // Ethereal Jaunt shifts actor onto the ethereal phase
    state = executeDnD35ePlanarTransit({
      state,
      casterId: actorId,
      targetId: actorId,
      targetPos: { x: 9, y: 5, z: 0 },
      spell: etherealSpell,
      unit: {
        unitId: 'test_ej_1',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'ethereal_jaunt',
        endsCasterTurnAfterTransit: false,
        durationRoundsScaling: { baseValue: 0, perCL: 1, clStepInterval: 1, startAboveCL: 0 }
      },
      casterLevel: 9,
      castId: 'cast_ej_1',
      metamagic: emptyMeta
    });
    expect(getDnD35EntityData(state, actorId).planarPhase).toBe('ethereal');

    // Blink shifts actor into blinking phase
    state = executeDnD35ePlanarTransit({
      state,
      casterId: actorId,
      targetId: actorId,
      targetPos: { x: 9, y: 5, z: 0 },
      spell: blinkSpell,
      unit: {
        unitId: 'test_blink_1',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'blink',
        endsCasterTurnAfterTransit: false,
        durationRoundsScaling: { baseValue: 0, perCL: 1, clStepInterval: 1, startAboveCL: 0 }
      },
      casterLevel: 9,
      castId: 'cast_blink_1',
      metamagic: emptyMeta
    });
    expect(getDnD35EntityData(state, actorId).planarPhase).toBe('blinking');

    // Dimensional Anchor tag blocks further teleportation
    const existingStatuses = (getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects;
    state = addComponent(state, actorId, {
      type: ComponentType.StatusEffects,
      activeEffects: [
        ...existingStatuses,
        {
          effectId: 'dimensional_anchor',
          displayName: 'Dimensional Anchor',
          duration: 10,
          grantedTags: ['transit_lock:all', 'transit_lock:dimensional_anchor']
        }
      ]
    });
    const lockCheck = isActorTransitBlocked(state, actorId);
    expect(lockCheck.blocked).toBe(true);

    const blockedTp = executeDnD35ePlanarTransit({
      state,
      casterId: actorId,
      targetId: actorId,
      targetPos: { x: 5, y: 5, z: 0 },
      spell: dimDoorSpell,
      unit: {
        unitId: 'test_dd_2',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'short_range_teleport',
        maxRangeFt: 400,
        endsCasterTurnAfterTransit: true
      },
      casterLevel: 9,
      castId: 'cast_dd_2',
      metamagic: emptyMeta
    });
    const posBlocked = getComponent(blockedTp, actorId, ComponentType.Position) as PositionComponent;
    expect(posBlocked.x).toBe(9);
    expect(posBlocked.y).toBe(5);

    // Quicken Manifestation feat prevents Dimension Door from ending caster's turn
    const quickDraft = {
      ...buildClericDraft('Nomad', 'pelor', 'LN'),
      selectedFeats: ['quicken_manifestation', 'combat_casting']
    };
    const quickActor = createLiveDnD35eActor(baseState, quickDraft, { isPlayer: true, x: 5, y: 5 });
    let qState = quickActor.state;
    const qDnd = getDnD35EntityData(qState, quickActor.entityId);
    qState = setDnD35EntityData(qState, quickActor.entityId, {
      ...qDnd,
      actionBudget: createRoundActionBudget({ dexModifier: 0 })
    });
    qState = executeDnD35ePlanarTransit({
      state: qState,
      casterId: quickActor.entityId,
      targetId: quickActor.entityId,
      targetPos: { x: 8, y: 5, z: 0 },
      spell: dimDoorSpell,
      unit: {
        unitId: 'test_dd_3',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'short_range_teleport',
        maxRangeFt: 400,
        endsCasterTurnAfterTransit: true
      },
      casterLevel: 9,
      castId: 'cast_dd_3',
      metamagic: emptyMeta
    });
    expect(getDnD35EntityData(qState, quickActor.entityId).actionBudget?.standardRemaining).toBe(1);

    // Dimensional Lock FieldComponent (`suppressedTags: ['teleportation', 'planar_transit']`) blocks outbound & inbound teleportation
    const [withFieldState, lockFieldId] = createEntity(baseState);
    let fieldState = addComponent(withFieldState, lockFieldId, {
      type: ComponentType.Position,
      x: 12,
      y: 12,
      z: 0
    });
    fieldState = addComponent(fieldState, lockFieldId, {
      type: ComponentType.Field,
      fieldType: 'dimensional_lock',
      duration: 10,
      intensity: 1,
      radiusFt: 10,
      suppressedTags: ['teleportation', 'planar_transit']
    } satisfies FieldComponent);

    const lockedActorRes = createLiveDnD35eActor(fieldState, buildClericDraft('Trapped', 'pelor', 'LN'), {
      isPlayer: true,
      x: 12,
      y: 12
    });
    const outboundCheck = isActorTransitBlocked(lockedActorRes.state, lockedActorRes.entityId);
    expect(outboundCheck.blocked).toBe(true);
    const failedOutbound = executeDnD35ePlanarTransit({
      state: lockedActorRes.state,
      casterId: lockedActorRes.entityId,
      targetId: lockedActorRes.entityId,
      targetPos: { x: 4, y: 4, z: 0 },
      spell: dimDoorSpell,
      unit: {
        unitId: 'test_dd_out',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'short_range_teleport',
        maxRangeFt: 400,
        endsCasterTurnAfterTransit: true
      },
      casterLevel: 9,
      castId: 'cast_dd_out',
      metamagic: emptyMeta
    });
    const outPos = getComponent(failedOutbound, lockedActorRes.entityId, ComponentType.Position) as PositionComponent;
    expect(outPos.x).toBe(12);
    expect(outPos.y).toBe(12);

    const outsideActorRes = createLiveDnD35eActor(fieldState, buildClericDraft('Outside', 'pelor', 'LN'), {
      isPlayer: true,
      x: 4,
      y: 4
    });
    const failedInbound = executeDnD35ePlanarTransit({
      state: outsideActorRes.state,
      casterId: outsideActorRes.entityId,
      targetId: outsideActorRes.entityId,
      targetPos: { x: 12, y: 12, z: 0 },
      spell: dimDoorSpell,
      unit: {
        unitId: 'test_dd_in',
        type: 'planar_transit',
        targetRole: 'caster',
        transitKind: 'short_range_teleport',
        maxRangeFt: 400,
        endsCasterTurnAfterTransit: true
      },
      casterLevel: 9,
      castId: 'cast_dd_in',
      metamagic: emptyMeta
    });
    const inPos = getComponent(failedInbound, outsideActorRes.entityId, ComponentType.Position) as PositionComponent;
    expect(inPos.x).toBe(4);
    expect(inPos.y).toBe(4);
  });

  test('Canonical summon_monster_iii & animate_dead JSON spells spawn templated/undead summons via live spell cast', () => {
    initRNG(22116);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    const animUnit = sys.spells['animate_dead']!.effectUnits.find((u) => u.type === 'summon');
    expect(animUnit?.type === 'summon' && animUnit.controlBudget?.poolKey).toBe('animate_dead');
    expect(animUnit?.type === 'summon' && animUnit.summonPool.some((e) => e.raceId === 'skeleton')).toBe(true);

    const casterRes = createLiveDnD35eActor(baseState, buildClericDraft('Summoner', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    const casterId = casterRes.entityId;
    let state = levelUpActorTo(casterRes.state, casterId, 'cleric', 6);
    const [s1, pouchId] = spawnItem(state, 'spell_component_pouch');
    const inv = getComponent(s1, casterId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(s1, casterId, { ...inv, items: [...inv.items, pouchId] });
    state = hydratePreparedSpellSlot(state, casterId, 'cleric', 'summon_monster_iii', 3);
    const slot = getDnD35EntityData(state, casterId).spellbooksByClass?.['cleric']!.preparedSlots.find(
      (s) => s.preparedSpellId === 'summon_monster_iii' && !s.expended
    )!;
    const entitiesBefore = state.entities.length;
    const castRes = executeDnD35eSpellCast(
      state,
      casterId,
      { x: 6, y: 5 },
      {
        classId: 'cleric',
        spellId: 'summon_monster_iii',
        slotId: slot.slotId
      }
    );
    expect(castRes.success).toBe(true);
    expect(castRes.state.entities.length).toBeGreaterThan(entitiesBefore);
  });
});
