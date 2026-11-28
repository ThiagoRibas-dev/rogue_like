import { describe, expect, test } from 'bun:test';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { addComponent, createEntity, getComponent, removeEntity } from '../src/core/ecs.ts';
import { DnD35eQuickcastOverlay } from '../src/rendering/ui/cartridges/dnd35e/DnD35eQuickcastOverlay.tsx';
import { DnD35eSheetAttacksCol } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSheetAttacksCol.tsx';
import { DnD35eSheetOverviewCol } from '../src/rendering/ui/cartridges/dnd35e/DnD35eSheetOverviewCol.tsx';
import { dnd35eUIDefinition } from '../src/rendering/ui/cartridges/dnd35e/dnd35e_ui_registration.tsx';
import { evaluateDnD35eEntityDAG } from '../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../src/rulesets/dnd35e/builder/builder_validation.ts';
import { getNextDeclarativeReactionTrigger } from '../src/rulesets/dnd35e/combat/immediate_reactions.ts';
import { syncActorResourcePoolsComponent } from '../src/rulesets/dnd35e/level_ledger.ts';
import { evaluatePrerequisiteAST } from '../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { applyCreatureTemplate } from '../src/rulesets/dnd35e/templates.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35UIAdapter } from '../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildDnD35eQuickcastModel } from '../src/rulesets/dnd35e/ui/dnd35e_quickcast_model.ts';
import { buildActorHotbarSlots } from '../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { buildAnatomyEquipmentSlots } from '../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../src/systems/lifecycle.system.ts';
import { ComponentType, type ResourcePoolComponent } from '../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function setupPhrenicActorForUi(campaign: ReturnType<typeof loadCampaignFromDisk>): {
  readonly state: GameState;
  readonly playerId: EntityId;
} {
  const base = { ...buildGameState(campaign), engineMode: EngineMode.TurnBased };
  const existing = base.entities.find((e) => getComponent(base, e, ComponentType.Player) !== undefined);
  const cleaned = existing !== undefined ? removeEntity(base, existing) : base;
  const [s1, playerId] = createEntity(cleaned);
  let state = addComponent(s1, playerId, { type: ComponentType.Player });
  state = addComponent(state, playerId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, playerId, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
  state = addComponent(state, playerId, { type: ComponentType.Faction, factionId: 'player' });
  state = addComponent(state, playerId, {
    type: ComponentType.Fighter,
    hp: 20,
    maxHp: 20,
    attack: 0,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, playerId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, playerId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });

  const draft: CharacterCreationDraft = {
    characterName: 'Phrenic UI Hero',
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 14, dex: 12, con: 14, int: 14, wis: 14, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { concentration: 4 },
    selectedFeats: ['power_attack', 'cleave', 'toughness'],
    knownSpells: []
  };
  state = applyCharacterCreationToPlayer(state, playerId, draft);
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes.fighter!;

  for (let hd = 2; hd <= 14; hd++) {
    const dnd = getDnD35EntityData(state, playerId);
    const nextClsLvl = (dnd.tracks.find((t) => t.trackId === 'fighter')?.levels ?? 0) + 1;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextTotalHd = prevHd + 1;
    const slots = computeLevelUpFeatSlots(classDef, nextClsLvl, nextTotalHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId: 'fighter', hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const match = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!match) throw new Error(`No eligible feat at HD ${hd}`);
      picked.push(match.id);
    }
    const res = applyLevelUpToActor(state, playerId, {
      classId: 'fighter',
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: {},
      ...(nextTotalHd % 4 === 0 ? { abilityScoreIncrease: 'cha' } : {})
    });
    if (!res.success) throw new Error(res.errorReason ?? 'level-up failed');
    state = res.state;
  }

  let updatedDnd = applyCreatureTemplate(getDnD35EntityData(state, playerId), sys.templates.phrenic!, { sysContent: sys });
  // Also grant two known psionic powers to exercise Quickcast Augmentation PP steppers cleanly
  updatedDnd = {
    ...updatedDnd,
    knownPsionicPowersByClass: { psion: ['mind_thrust', 'energy_current'] }
  };
  state = setDnD35EntityData(state, playerId, updatedDnd);
  state = syncActorResourcePoolsComponent(state, playerId, updatedDnd, sys);

  const poolsComp = getComponent(state, playerId, ComponentType.ResourcePool) as ResourcePoolComponent;
  const comps = new Map(state.components);
  comps.set(playerId, {
    ...comps.get(playerId)!,
    [ComponentType.ResourcePool]: {
      ...poolsComp,
      pools: {
        ...poolsComp.pools,
        power_points: { ...poolsComp.pools.power_points!, current: 18, max: 18 }
      }
    }
  });
  state = runActorTurnStart({ ...state, components: comps }, playerId);
  return { state, playerId };
}

describe('Milestone 197.4 (Phase E.4): Full Psionics UI (Quickcast Accordions, Augmentation Steppers, Sheet & Hotbar)', () => {
  const campaign = loadCampaignFromDisk('dnd35e-crypt');

  test('1. Quickcast model & Preact overlay render Psionics/PLA accordions, PP balance, DCs, and live Augmentation steppers', () => {
    const { state, playerId } = setupPhrenicActorForUi(campaign);

    // Pure fighter/phrenic with PLAs unlocks Quickcast dock command even without Vancian spells
    const quickcastCmd = dnd35eUIDefinition.dockCommands?.find((c) => c.id === 'dnd35e_quickcast');
    expect(quickcastCmd?.isAvailable?.(state, playerId)).toBe(true);

    const model = buildDnD35eQuickcastModel(state, playerId, {
      activeModifierIds: [],
      collapsedClassIds: [],
      augmentPpByPowerId: { mind_thrust: 5 }
    });
    expect(model.psionics).toBeDefined();
    expect(model.psionics?.powerPointsCurrent).toBe(18);
    expect(model.psionics?.manifesterLevel).toBe(14);
    expect(model.psionics?.plaTiles.length).toBeGreaterThanOrEqual(12);

    const emptyMindTile = model.psionics?.plaTiles.find((t) => t.powerId === 'empty_mind');
    expect(emptyMindTile?.effectId).toBe('pla:empty_mind');
    expect(emptyMindTile?.remainingUses).toBe(3);

    const augThrust = model.psionics?.manifestedTiles.find((t) => t.powerId === 'mind_thrust');
    expect(augThrust?.effectId).toBe('psionic:mind_thrust=5');
    expect(augThrust?.augmentPp).toBe(5);
    expect(augThrust?.maxAugmentPp).toBe(13);

    const html = renderToString(h(DnD35eQuickcastOverlay, { state }));
    expect(html).toContain('PSIONICS &amp; PSI-LIKE ABILITIES');
    expect(html).toContain('PP 18/18');
    expect(html).toContain('ML 14');
    expect(html).toContain('Mind Thrust');
    expect(html).toContain('Empty Mind');
    expect(html).toContain('+0 Aug');
  });

  test('2. Sheet Overview/Attacks columns & Hotbar render PR, Transparency badge, PLAs, and Immediate Reaction toggles', () => {
    const { state, playerId } = setupPhrenicActorForUi(campaign);
    const armedState = addComponent(state, playerId, {
      type: ComponentType.TacticalDoctrine,
      reactionPolicies: {
        'pla:empty_mind': { trigger: 'on_will_save', enabled: true },
        'pla:intellect_fortress': { trigger: 'on_incoming_psionic_or_spell', enabled: true }
      }
    });

    const adapter = new DnD35UIAdapter();
    const evalResult = evaluateDnD35eEntityDAG(armedState, playerId);
    const sheetModel = adapter.getCharacterSheetData({ state: armedState, entityId: playerId, evalResult });

    const overviewHtml = renderToString(
      h(DnD35eSheetOverviewCol, { state: armedState, playerId, evalResult, sheetModel })
    );
    expect(overviewHtml).toContain('PR');
    expect(overviewHtml).toContain('24');

    const attacksHtml = renderToString(
      h(DnD35eSheetAttacksCol, { state: armedState, playerId, evalResult, sheetModel })
    );
    expect(attacksHtml).toContain('Psionics &amp; Psi-Like Abilities');
    expect(attacksHtml).toContain('PR 24 (SR ↔ PR Transparency)');
    expect(attacksHtml).toContain('React: Will Save');
    expect(attacksHtml).toContain('React: Incoming Spell/Psi');

    // Declarative cycling helper cycles cleanly between declared triggers and off
    expect(getNextDeclarativeReactionTrigger('off', ['on_will_save'])).toBe('on_will_save');
    expect(getNextDeclarativeReactionTrigger('on_will_save', ['on_will_save'])).toBe('off');

    // Hotbar exposes PLAs directly and excludes raw power_points fuel pool
    const bank1 = adapter.getHotbarData({ state: armedState, entityId: playerId }, 1).slots;
    const bank2 = adapter.getHotbarData({ state: armedState, entityId: playerId }, 2).slots;
    const hotbar = [...bank1, ...bank2];
    expect(hotbar.some((s) => s.actionPayload?.id === 'power_points')).toBe(false);
    expect(hotbar.some((s) => s.actionPayload?.id === 'pla:defensive_precognition')).toBe(true);
  });
});
