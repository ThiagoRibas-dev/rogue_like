import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { dispatchAction } from '../src/actions/action.registry.ts';
import { addComponent, createEntity, getComponent, removeEntity } from '../src/core/ecs.ts';
import { DnD35eQuickcastOverlay } from '../src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx';
import { getFeatTargetOptions } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSharedFeatsStep.tsx';
import { CharBuilderSoulmeldsStep } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSharedSoulmeldsStep.tsx';
import { DnD35eSheetIncarnumPanel } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSheetIncarnumPanel.tsx';
import { dnd35eUIDefinition } from '../src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx';
import { PaperDollWidget } from '../src/rendering/ui/modals/PaperDollWidget.tsx';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { bindActorSoulmeldToChakra, shapeActorSoulmeld } from '../src/rulesets/dnd35e/magic/incarnum.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildDnD35eQuickcastModel } from '../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { DnD35UIAdapter } from '../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildActorHotbarSlots } from '../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { getDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { buildAnatomyEquipmentSlots } from '../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../src/systems/lifecycle.system.ts';
import { ComponentType } from '../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../src/types/game-state.types.ts';
import { IntentType } from '../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function createRealPlayerEntity(state: GameState): { readonly state: GameState; readonly playerId: EntityId } {
  const existingPlayer = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
  const cleanedState = existingPlayer !== undefined ? removeEntity(state, existingPlayer) : state;
  const [s1, playerId] = createEntity(cleanedState);
  let nextState = addComponent(s1, playerId, { type: ComponentType.Player });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Actor, speed: 100 });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Faction, factionId: 'player' });
  nextState = addComponent(nextState, playerId, {
    type: ComponentType.Fighter,
    hp: 10,
    maxHp: 10,
    attack: 0,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  nextState = addComponent(nextState, playerId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  nextState = addComponent(nextState, playerId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  return { state: nextState, playerId };
}

function buildTotemistProgressionState(campaign: ReturnType<typeof loadCampaignFromDisk>, totemistLevels: number): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  const baseState = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
  const { state: s0, playerId } = createRealPlayerEntity(baseState);
  const draft: CharacterCreationDraft = {
    characterName: 'Incarnum Tester',
    raceId: 'human',
    alignment: 'LG',
    classId: 'monk',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 16, int: 12, wis: 16, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, diplomacy: 4, listen: 4, sense_motive: 4, spot: 4, tumble: 4 },
    selectedFeats: ['shape_soulmeld:incarnate_avatar', 'toughness', 'stunning_fist'],
    knownSpells: [],
    equipmentPackageId: 'pkg_monk'
  };
  let state = applyCharacterCreationToPlayer(s0, playerId, draft);
  for (let i = 1; i <= totemistLevels; i++) {
    const totalLvl = 1 + i;
    const res = applyLevelUpToActor(state, playerId, {
      classId: 'totemist',
      hpMethod: 'average',
      selectedFeats: totalLvl % 3 === 0 ? ['power_attack'] : [],
      addedSkillRanks: {
        concentration: 1,
        handle_animal: 1,
        knowledge_nature: 1,
        listen: 1,
        spot: 1,
        survival: 1
      },
      ...(totalLvl % 4 === 0 ? { abilityScoreIncrease: 'con' } : {})
    });
    if (!res.success) {
      throw new Error(`Level-up failed: ${res.errorReason}`);
    }
    state = res.state;
  }
  return { state, playerId };
}

describe('Phase 51 — Phase E.2 (M197.2): Full Incarnum UI (Quickcast, Sheet Panel, PaperDoll Chakra Locks, Hotbar & Builder)', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Quickcast Incarnum model & Preact overlay render Essentia steppers, Chakra tags & Blink Shirt tile', () => {
    const built = buildTotemistProgressionState(campaign, 2);
    let state = built.state;
    const playerId = built.playerId;

    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;
    state = shapeActorSoulmeld(state, playerId, 'blink_shirt').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'totem').state;
    state = runActorTurnStart(state, playerId);
    state = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"girallon_arms":2}'
    }).state;

    // Pure Totemist/Monk with shaped soulmelds has Quickcast command unlocked even with 0 spells
    const quickcastCmd = dnd35eUIDefinition.dockCommands?.find((c) => c.id === 'dnd35e_quickcast');
    expect(quickcastCmd?.isAvailable?.(state, playerId)).toBe(true);

    const model = buildDnD35eQuickcastModel(state, playerId, { activeModifierIds: [], collapsedClassIds: [] });
    expect(model.incarnum).toBeDefined();
    expect(model.incarnum?.totalEssentia).toBe(2);
    expect(model.incarnum?.unallocatedEssentia).toBe(0);
    expect(model.incarnum?.canReallocateThisRound).toBe(false);

    const girallonRec = model.incarnum?.receptacles.find((r) => r.meldId === 'girallon_arms');
    expect(girallonRec?.allocatedPoints).toBe(2);
    expect(girallonRec?.capacity).toBe(2);
    expect(girallonRec?.boundChakraLabel).toBe('Totem');

    const blinkRec = model.incarnum?.receptacles.find((r) => r.meldId === 'blink_shirt');
    expect(blinkRec?.teleportAction?.actionCost).toBe('standard');
    expect(blinkRec?.teleportAction?.rangeFt).toBe(10);

    const html = renderToString(h(DnD35eQuickcastOverlay, { state }));
    expect(html).toContain('Quickcast &amp; Meldshaping');
    expect(html).toContain('INCARNUM &amp; ESSENTIA');
    expect(html).toContain('Girallon Arms [Totem]');
    expect(html).toContain('Blink Shirt Teleport (10 ft)');
    expect(html).toContain('Apply Essentia (Swift)');
  });

  test('2. Character Sheet Incarnum Panel, PaperDoll Chakra Lock Indicators & Hotbar Teleport Slot', () => {
    const built = buildTotemistProgressionState(campaign, 9);
    let state = built.state;
    const playerId = built.playerId;

    state = shapeActorSoulmeld(state, playerId, 'girallon_arms').state;
    state = shapeActorSoulmeld(state, playerId, 'blink_shirt').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'girallon_arms', 'arms').state;
    state = bindActorSoulmeldToChakra(state, playerId, 'blink_shirt', 'totem').state;
    state = runActorTurnStart(state, playerId);
    state = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: playerId,
      effectId: 'reallocate_points:essentia={"blink_shirt":2}'
    }).state;

    const sheetHtml = renderToString(h(DnD35eSheetIncarnumPanel, { state, playerId }));
    expect(sheetHtml).toContain('Incarnum &amp; Meldshaping');
    expect(sheetHtml).toContain('Unlocked Chakras:');
    expect(sheetHtml).toContain('Arms 🔒');
    expect(sheetHtml).toContain('Totem ✦');
    expect(sheetHtml).toContain('Shape Soulmeld');

    // PaperDoll locks Arms slot visually via lockedByOverlayId & lockedOverlayLabel
    const adapter = new DnD35UIAdapter();
    const invData = adapter.getInventoryData({ state, entityId: playerId });
    const lockedArmSlots = invData.anatomicalSlots?.filter((s) => s.slotType === 'arm') ?? [];
    expect(lockedArmSlots.length).toBeGreaterThan(0);
    expect(lockedArmSlots.every((s) => s.lockedByOverlayId === 'chakra:arms:girallon_arms')).toBe(true);
    expect(lockedArmSlots[0]?.lockedOverlayLabel).toBe('Arms Bind (Girallon Arms)');

    const paperDollHtml = renderToString(h(PaperDollWidget, { data: { ...invData, activeWeaponSetIndex: 1 } }));
    expect(paperDollHtml).toContain('Arms Bind (Girallon Arms)');
    expect(paperDollHtml).toContain('Bound');

    // Hotbar shows Blink Shirt with live 30 ft Essentia-scaled range and canonical soulmeld effect ID
    const dndData = getDnD35EntityData(state, playerId);
    const hotbar = buildActorHotbarSlots(dndData, state, playerId);
    const blinkSlot = hotbar.find((s) => s.actionPayload?.id === 'soulmeld:blink_shirt');
    expect(blinkSlot).toBeDefined();
    expect(blinkSlot?.label).toBe('Blink Shirt (30 ft)');
  });

  test('3. Shared Feats targetCategory=soulmeld & Builder/Level-Up Soulmeld Picker Step SSR', () => {
    const built = buildTotemistProgressionState(campaign, 1);
    const state = built.state;
    const sys = getDnD35SystemContent(campaign)!;

    const featOpts = getFeatTargetOptions(sys, sys.feats['shape_soulmeld']!);
    expect(featOpts).toEqual(['blink_shirt', 'girallon_arms', 'incarnate_avatar', 'unicorn_horn']);

    const builderDraft: CharacterCreationDraft = {
      characterName: 'Totemist Novice',
      raceId: 'human',
      alignment: 'NG',
      classId: 'totemist',
      abilityMethod: 'point_buy',
      pointBuyBudget: 28,
      baseAbilityScores: { str: 14, dex: 12, con: 16, int: 10, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: {},
      selectedFeats: [],
      knownSpells: [],
      selectedSoulmelds: ['girallon_arms'],
      equipmentPackageId: 'pkg_barbarian'
    };

    const pickerHtml = renderToString(
      h(CharBuilderSoulmeldsStep, {
        state,
        draft: builderDraft,
        onUpdateDraft: () => {}
      })
    );
    expect(pickerHtml).toContain('Totemist Soulmelds (1 / 2 Shaped)');
    expect(pickerHtml).toContain('Girallon Arms');
    expect(pickerHtml).toContain('Blink Shirt');
    expect(pickerHtml).toContain('Unicorn Horn');
    // Incarnate-only soulmeld stays excluded from native Totemist picker
    expect(pickerHtml).not.toContain('Incarnate Avatar');
  });
});
