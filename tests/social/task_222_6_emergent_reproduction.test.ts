/**
 * @file Authentic live-pipeline verification suite for Task 222.6:
 * - Layer-3 runtime SpeciesCompatibilityRule overrides (world/area rituals, status effects, equipped artifacts),
 *   sourcePath revocation, priority precedence, expiration, and strict invariant preservation
 *   (fertilityMode === 'off', juvenile stage, additive contraception <= 0)
 * - Race-only delivery (Minotaur with Large 2x2 footprint & zero campaign entity template) and
 *   dynamic parent-blending synthesis ('blend_parents') with permanent PropertyOverlayLayer surviving Wild Shape
 * - Pasture-zone bounded AI (wander/routine/follow), displaced return navigation, manual 'breed' husbandry verb,
 *   newborn pasture auto-enrollment, and bounded idempotent carrying-capacity-capped catch-up breeding
 * - Immutable biological Genealogy DAG (survival across death/removal/severed social bonds, cycle-safe BFS
 *   ancestors/descendants/blood-relatives) and Save v5 round-trip + nextEntityId watermark safety
 */

import { describe, expect, test } from 'bun:test';
import { followBehavior, syncShareInitiativeCompanionsOnMove } from '../../src/ai/follow.behavior.ts';
import { isCoordInPasture } from '../../src/ai/pasture_navigation.ts';
import {
  HYBRID_BLEND_OVERLAY_SOURCE,
  TAG_LIFECYCLE_HYBRID
} from '../../src/constants/lifecycle.constants.ts';
import { addComponent, getComponent, removeEntity } from '../../src/core/ecs/ecs_core.ts';
import { tickControllerLinksAndOverlays } from '../../src/core/ecs/ecs_lifecycle.ts';
import { spawnItem } from '../../src/core/ecs/ecs_item_promoter.ts';
import { spawnEntity } from '../../src/core/ecs/ecs_spawner.ts';
import {
  extractPropertyOverlayLayers,
  removeAlternateFormPropertyOverlayLayers
} from '../../src/core/ecs/property_overlay.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { getDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import {
  applyWildShapeForm,
  resolveEffectiveEntityDataWithOverlays,
  revertWildShapeForm,
  selectBestEligibleWildShapeForm
} from '../../src/rulesets/dnd35e/wild_shape.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { processDeathSystem } from '../../src/systems/death.system.ts';
import { processEquipItemIntent } from '../../src/systems/inventory/equipment_slots.ts';
import {
  applyPastureHusbandryCatchUp,
  assignLivestockToPasture,
  createPastureZone,
  executeHusbandryVerb,
  findCompatiblePastureMate,
  getValidHusbandryVerbsForEntity,
  resolveActorHusbandryProfile
} from '../../src/systems/labor/pasture.system.ts';
import {
  collectActiveLifeStageEffects,
  createLifeCycleComponentForActor
} from '../../src/systems/lifecycle/age_stage.system.ts';
import {
  getAncestors,
  getBloodRelativeDetails,
  getBloodRelatives,
  getDescendants,
  getGenealogyRecord
} from '../../src/systems/lifecycle/genealogy.system.ts';
import { deliverDueGestation, hatchIncubatingEgg } from '../../src/systems/lifecycle/gestation_egg.system.ts';
import {
  matchReproductionMatrixEntry,
  pruneExpiredRuntimeSpeciesCompatibilityRules,
  registerRuntimeSpeciesCompatibilityRule,
  resolveReproductionAttempt,
  revokeRuntimeSpeciesCompatibilityRulesByPathPrefix
} from '../../src/systems/lifecycle/reproduction.system.ts';
import { resolveDnD35eActorEffectiveTags } from '../../src/rulesets/dnd35e/lifecycle_resolver.ts';
import { removeSocialBond } from '../../src/systems/social/social_graph.system.ts';
import { applyStatusEffect } from '../../src/systems/status-effect.system.ts';
import { getTurnsPerDay } from '../../src/systems/world_clock.system.ts';
import type { CampaignData } from '../../src/types/campaign.types.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type EquipmentComponent,
  type FighterComponent,
  type HusbandryComponent,
  type IdentityComponent,
  type InventoryComponent,
  type LifeCycleComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type RulesetDataComponent,
  type SocialGraphComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import type { SpeciesCompatibilityRule } from '../../src/types/lifecycle.types.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildCompositeDnD35eHomesteadCampaign(): CampaignData {
  const dnd = loadCampaignFromDisk('dnd35e-crypt');
  const def = loadCampaignFromDisk('default');
  return {
    ...dnd,
    ai: { ...def.ai, ...dnd.ai },
    entities: { ...def.entities, ...dnd.entities },
    items: { ...def.items, ...dnd.items },
    status: { ...def.status, ...dnd.status },
    stageTables: { ...def.stageTables, ...dnd.stageTables },
    speciesCompatibility: { ...def.speciesCompatibility, ...dnd.speciesCompatibility },
    genders: { ...def.genders, ...dnd.genders }
  };
}

function setAdultGender(state: GameState, entityId: EntityId, speciesKey: string, genderId: string): GameState {
  const lc = createLifeCycleComponentForActor(state, speciesKey, {
    initialStageId: 'adult',
    genderId
  });
  return addComponent(state, entityId, lc);
}

describe('Task 222.6 — Emergent Reproduction Overrides, Hybrid Synthesis, Pasture AI & Genealogy', () => {
  test('1. Layer-3 compatibility overrides, ontology bypass safety invariants, status/artifact providers, expiration & race-only Minotaur delivery', () => {
    initRNG(22261);
    const campaign = buildCompositeDnD35eHomesteadCampaign();
    expect(campaign.entities['minotaur']).toBeUndefined();

    const arena = buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 2, playerY: 2 });
    let state = arena.state;
    const playerId = arena.playerId;

    let farmerId: EntityId;
    let bullId: EntityId;
    [state, farmerId] = spawnEntity(state, 'homestead_farmer', 10, 10);
    [state, bullId] = spawnEntity(state, 'homestead_bull', 11, 10);
    state = setAdultGender(state, farmerId, 'human', 'female');

    // Baseline human + bovine pairing fails both matrix lookup and sentient/beast ontology gate
    const baseline = resolveReproductionAttempt(state, farmerId, bullId, { forceConception: true });
    expect(baseline.conceived).toBe(false);

    // Register a scoped, timed Layer-3 ritual rule with bypassOntologyGate: true & raceId-only 'minotaur'
    const ritualRule: SpeciesCompatibilityRule = {
      id: 'ritual_labyrinth_curse',
      provenance: 'homebrew',
      speciesA: 'human',
      speciesB: 'bovine',
      compatible: true,
      baseConceptionChance: 1,
      birthMode: 'live',
      gestationDays: 1,
      gestationDaysMultiplier: 1,
      priority: 150,
      bypassOntologyGate: true,
      genderMatrix: [
        {
          id: 'female_male',
          gendersA: ['female'],
          gendersB: ['male'],
          carrierSlot: 'A',
          compatible: true
        }
      ],
      outcomes: [
        {
          id: 'minotaur_curse_outcome',
          weight: 100,
          raceId: 'minotaur',
          stageTableId: 'human',
          synthesisMode: 'template',
          appliedTemplateIds: [],
          grantedTags: []
        }
      ]
    };

    const withRitual = registerRuntimeSpeciesCompatibilityRule(state, {
      sourcePath: 'ritual:minos_curse/altar',
      rule: ritualRule,
      areaId: state.currentAreaId,
      expiresAtTurn: 500,
      priority: 150,
      bypassOntologyGate: true
    });

    // Safety Invariant 1: fertilityMode === 'off' still blocks even when bypassOntologyGate === true
    const offModeState: GameState = {
      ...withRitual,
      campaign: {
        ...withRitual.campaign,
        rules: {
          ...withRitual.campaign.rules,
          lifeSim: { ...withRitual.campaign.rules.lifeSim, fertilityMode: 'off' }
        }
      }
    };
    expect(resolveReproductionAttempt(offModeState, farmerId, bullId, { forceConception: true }).conceived).toBe(false);

    // Safety Invariant 2: Contraception status (fertility <= 0) still blocks even when bypassOntologyGate === true
    const contracepted = applyStatusEffect(withRitual, farmerId, 'contraception_active', 100);
    expect(resolveReproductionAttempt(contracepted, farmerId, bullId, { forceConception: true }).conceived).toBe(false);

    // Safety Invariant 3: Juvenile stage (canReproduce === false) still blocks
    const juvenileLc = createLifeCycleComponentForActor(withRitual, 'human', {
      initialStageId: 'child',
      genderId: 'female'
    });
    const juvenileFarmerState = addComponent(withRitual, farmerId, juvenileLc);
    expect(collectActiveLifeStageEffects(juvenileFarmerState, farmerId)?.canReproduce).toBe(false);
    expect(
      resolveReproductionAttempt(juvenileFarmerState, farmerId, bullId, { forceConception: true }).conceived
    ).toBe(false);

    // Revocation by sourcePath prefix immediately restores baseline rejection
    const revoked = revokeRuntimeSpeciesCompatibilityRulesByPathPrefix(withRitual, 'ritual:minos_curse');
    expect(resolveReproductionAttempt(revoked, farmerId, bullId, { forceConception: true }).conceived).toBe(false);

    // Area scoping + timed expiration pruning work cleanly
    const otherAreaState = registerRuntimeSpeciesCompatibilityRule(state, {
      sourcePath: 'ritual:other_area',
      rule: ritualRule,
      areaId: 'nonexistent_area_99'
    });
    expect(resolveReproductionAttempt(otherAreaState, farmerId, bullId, { forceConception: true }).conceived).toBe(false);

    const expiredPruned = pruneExpiredRuntimeSpeciesCompatibilityRules({ ...withRitual, globalTurn: 500 });
    expect(expiredPruned.runtimeSpeciesCompatibilityRules).toBeUndefined();

    // Valid adult conception via Layer-3 rule delivers D&D 3.5e Minotaur via raceId with zero entity template
    const conceived = resolveReproductionAttempt(withRitual, farmerId, bullId, { forceConception: true });
    expect(conceived.conceived).toBe(true);
    const dueState: GameState = { ...conceived.state, globalTurn: conceived.dueTurn! + 1 };
    const delivered = deliverDueGestation(dueState, farmerId);
    expect(delivered.delivered).toBe(true);
    const minotaurId = delivered.spawnedEntityId!;

    const minotaurRuleset = getComponent(delivered.state, minotaurId, ComponentType.RulesetData) as RulesetDataComponent;
    const minotaurPos = getComponent(delivered.state, minotaurId, ComponentType.Position) as PositionComponent;
    const minotaurEquip = getComponent(delivered.state, minotaurId, ComponentType.Equipment) as
      | EquipmentComponent
      | undefined;
    const minotaurDnd = getDnD35EntityData(delivered.state, minotaurId)!;
    expect(minotaurRuleset.payload['raceId']).toBe('minotaur');
    expect(minotaurDnd.sizeCategory).toBe('large');
    expect(minotaurPos.footprintWidth).toBe(2);
    expect(minotaurPos.footprintHeight).toBe(2);
    expect(minotaurEquip?.slots.some((s) => s.slotType === 'main_hand')).toBe(true);

    // Active StatusEffectDefinition.speciesCompatibilityOverrides (`minotaur_curse`) works automatically
    const cursedState = applyStatusEffect(state, farmerId, 'minotaur_curse', 200);
    const curseAttempt = resolveReproductionAttempt(cursedState, farmerId, bullId, { forceConception: true });
    expect(curseAttempt.conceived).toBe(true);
    expect(curseAttempt.matchedRuleId).toBe('labyrinth_human_bovine');

    // Equipped ItemDefinition.speciesCompatibilityOverrides (`chimera_charm`) works via real equipment slot
    let cowId: EntityId;
    let boarId: EntityId;
    [state, cowId] = spawnEntity(state, 'dairy_cow', 14, 10);
    [state, boarId] = spawnEntity(state, 'farm_boar', 15, 10);
    const [withCharmItem, charmItemId] = spawnItem(state, 'chimera_charm', 0, 0);
    const inv = getComponent(withCharmItem, cowId, ComponentType.Inventory) as InventoryComponent;
    const charmIndex = inv.items.length;
    const withCharmInPack = addComponent(withCharmItem, cowId, {
      ...inv,
      items: [...inv.items, charmItemId]
    });
    const equippedRes = processEquipItemIntent(withCharmInPack, cowId, charmIndex);
    expect(equippedRes.success).toBe(true);
    const charmAttempt = resolveReproductionAttempt(equippedRes.state, cowId, boarId, { forceConception: true });
    expect(charmAttempt.conceived).toBe(true);
    expect(charmAttempt.matchedRuleId).toBe('charm_porcine_bovine');

    // Higher-priority Layer-3 override beats static campaign `human_same` rule on identical specificity
    let fatherHumanId: EntityId;
    [state, fatherHumanId] = spawnEntity(state, 'homestead_farmer', 4, 4);
    state = setAdultGender(state, fatherHumanId, 'human', 'male');
    const overrideHumanState = registerRuntimeSpeciesCompatibilityRule(state, {
      sourcePath: 'blessing:minotaur_bloodline',
      priority: 150,
      overridesRuleId: 'human_same',
      rule: {
        ...ritualRule,
        id: 'human_bloodline_mutation',
        speciesA: 'human',
        speciesB: 'human',
        priority: 150,
        bypassOntologyGate: false
      }
    });
    const highPrioMatch = matchReproductionMatrixEntry(
      overrideHumanState,
      { entityId: farmerId, speciesKey: 'human', tags: ['species:human'], genderId: 'female' },
      { entityId: fatherHumanId, speciesKey: 'human', tags: ['species:human'], genderId: 'male' }
    );
    expect(highPrioMatch?.rule.id).toBe('human_bloodline_mutation');
    expect(playerId).toBeGreaterThan(0);
  });

  test('2. Dynamic parent-blending offspring synthesis (blend_parents) and Wild Shape overlay layer preservation', () => {
    initRNG(22262);
    const campaign = buildCompositeDnD35eHomesteadCampaign();
    const arena = buildOpenArenaState(campaign, { width: 25, height: 25 });
    let state = arena.state;

    let cowId: EntityId;
    let boarId: EntityId;
    [state, cowId] = spawnEntity(state, 'dairy_cow', 10, 10);
    [state, boarId] = spawnEntity(state, 'farm_boar', 11, 10);

    // Apply Chimeric Blessing status (unlocks bovine + porcine -> blend_parents)
    state = applyStatusEffect(state, cowId, 'chimeric_blessing', 300);
    const conceived = resolveReproductionAttempt(state, cowId, boarId, { forceConception: true });
    expect(conceived.conceived).toBe(true);

    state = { ...conceived.state, globalTurn: conceived.dueTurn! + 1 };
    const delivered = deliverDueGestation(state, cowId);
    expect(delivered.delivered).toBe(true);
    const hybridId = delivered.spawnedEntityId!;
    state = delivered.state;

    // 1. Blended Tier-1 identity, tags, equipment & HusbandryComponent.customProfile (Cow's milk + Boar's food)
    const hybridIdentity = getComponent(state, hybridId, ComponentType.Identity) as IdentityComponent;
    const hybridTags = (getComponent(state, hybridId, ComponentType.Tags) as TagsComponent).tags;
    const hybridHusbandry = getComponent(state, hybridId, ComponentType.Husbandry) as HusbandryComponent;
    const hybridEquip = getComponent(state, hybridId, ComponentType.Equipment) as EquipmentComponent | undefined;
    const hybridProfile = resolveActorHusbandryProfile(state, hybridId);
    const hybridBaseDnd = getDnD35EntityData(state, hybridId);

    expect(hybridIdentity.name).toContain('-');
    expect(hybridTags).toContain(TAG_LIFECYCLE_HYBRID);
    expect(hybridTags).toContain('species:bovine');
    expect(hybridTags).toContain('species:porcine');
    expect(hybridHusbandry.customProfile).toBeDefined();
    expect(hybridProfile?.yields.some((y) => y.verb === 'milk')).toBe(true);
    expect(hybridProfile?.feedTags).toContain('food');
    expect(hybridEquip?.slots.some((s) => s.slotType === 'neck')).toBe(true);

    // Real hydrated Cow (STR 18, Gore 1d6, animal) + Pig (STR 12, Bite 1d4, animal) stats were blended
    expect(hybridBaseDnd.abilityScores.str.base).toBe(15);
    expect(hybridBaseDnd.naturalWeapons?.map((w) => w.naturalType)).toEqual(
      expect.arrayContaining(['gore', 'bite'])
    );
    expect(hybridBaseDnd.senses?.scentRangeFt).toBe(30);
    expect(hybridBaseDnd.feats).toContain('endurance');

    // 2. Permanent D&D 3.5e PropertyOverlayLayer survives Wild Shape assumption/reversion, form-revert riders & expiry
    const overlayBefore = getComponent(state, hybridId, ComponentType.PropertyOverlay) as PropertyOverlayComponent;
    expect(overlayBefore).toBeDefined();
    const layersBefore = extractPropertyOverlayLayers(overlayBefore);
    expect(layersBefore.some((l) => l.source === HYBRID_BLEND_OVERLAY_SOURCE && l.durationTurns === undefined)).toBe(true);

    const races = getDnD35SystemContent(state.campaign)?.races ?? {};
    const bearForm = selectBestEligibleWildShapeForm(8, races);
    expect(bearForm).toBeDefined();

    const wildShaped = applyWildShapeForm(state, hybridId, bearForm!, 8);
    const shapedLayers = extractPropertyOverlayLayers(
      getComponent(wildShaped, hybridId, ComponentType.PropertyOverlay) as PropertyOverlayComponent
    );
    expect(shapedLayers.some((l) => l.source === HYBRID_BLEND_OVERLAY_SOURCE)).toBe(true);
    expect(shapedLayers.some((l) => l.source.startsWith('wild_shape:'))).toBe(true);
    expect(
      (getComponent(wildShaped, hybridId, ComponentType.Equipment) as EquipmentComponent).slots.some(
        (s) => s.suppressed === true
      )
    ).toBe(true);

    // Tick past temporary Wild Shape duration -> expires temporary layer ONLY, un-melds equipment & keeps hybrid layer!
    const tickedPastWildShape = tickControllerLinksAndOverlays(wildShaped, 600 * 10);
    const layersAfterExpiry = extractPropertyOverlayLayers(
      getComponent(tickedPastWildShape, hybridId, ComponentType.PropertyOverlay) as PropertyOverlayComponent
    );
    expect(layersAfterExpiry.some((l) => l.source === HYBRID_BLEND_OVERLAY_SOURCE)).toBe(true);
    expect(layersAfterExpiry.some((l) => l.source.startsWith('wild_shape:'))).toBe(false);
    expect(
      (getComponent(tickedPastWildShape, hybridId, ComponentType.Equipment) as EquipmentComponent).slots.every(
        (s) => s.suppressed !== true
      )
    ).toBe(true);

    // Combat form-reversion SPOC strips Wild Shape/Shapeshift/Spell layers while leaving permanent hybrid intact
    const combatReverted = removeAlternateFormPropertyOverlayLayers(wildShaped, hybridId);
    expect(combatReverted.removedAny).toBe(true);
    const layersAfterCombatRevert = extractPropertyOverlayLayers(
      getComponent(combatReverted.state, hybridId, ComponentType.PropertyOverlay) as PropertyOverlayComponent
    );
    expect(layersAfterCombatRevert.some((l) => l.source === HYBRID_BLEND_OVERLAY_SOURCE)).toBe(true);
    expect(layersAfterCombatRevert.some((l) => l.source.startsWith('wild_shape:'))).toBe(false);

    // Explicit revertWildShapeForm also leaves permanent hybrid layer intact & projected
    const reverted = revertWildShapeForm(wildShaped, hybridId);
    const overlayAfterRevert = getComponent(reverted, hybridId, ComponentType.PropertyOverlay) as
      | PropertyOverlayComponent
      | undefined;
    const layersAfterRevert = extractPropertyOverlayLayers(overlayAfterRevert);
    expect(layersAfterRevert.some((l) => l.source === HYBRID_BLEND_OVERLAY_SOURCE)).toBe(true);
    const effectiveData = resolveEffectiveEntityDataWithOverlays(
      getDnD35EntityData(reverted, hybridId),
      overlayAfterRevert
    );
    expect(effectiveData.creatureType).toBe('magical_beast');
    expect(resolveDnD35eActorEffectiveTags(reverted, hybridId)).toContain(TAG_LIFECYCLE_HYBRID);

    // Natural animal + animal blend (without creatureTypeOverride) preserves shared 'animal' creatureType
    const naturalBlendState = registerRuntimeSpeciesCompatibilityRule(arena.state, {
      sourcePath: 'test:natural_animal_blend',
      priority: 150,
      rule: {
        id: 'natural_bovine_porcine',
        provenance: 'homebrew',
        speciesA: 'bovine',
        speciesB: 'porcine',
        compatible: true,
        baseConceptionChance: 1,
        birthMode: 'live',
        gestationDays: 1,
        gestationDaysMultiplier: 1,
        priority: 150,
        bypassOntologyGate: false,
        genderMatrix: [{ id: 'f_m', gendersA: ['female'], gendersB: ['male'], carrierSlot: 'A', compatible: true }],
        outcomes: [
          {
            id: 'natural_hybrid',
            weight: 100,
            synthesisMode: 'blend_parents',
            appliedTemplateIds: [],
            grantedTags: []
          }
        ]
      }
    });
    const [s1, natCow] = spawnEntity(naturalBlendState, 'dairy_cow', 6, 6);
    const [s2, natBoar] = spawnEntity(s1, 'farm_boar', 7, 6);
    const natConceived = resolveReproductionAttempt(s2, natCow, natBoar, { forceConception: true });
    expect(natConceived.conceived).toBe(true);
    const natDelivered = deliverDueGestation(
      { ...natConceived.state, globalTurn: natConceived.dueTurn! + 1 },
      natCow
    );
    expect(natDelivered.delivered).toBe(true);
    expect(getDnD35EntityData(natDelivered.state, natDelivered.spawnedEntityId!).creatureType).toBe('animal');
  });

  test('3. Pasture-zone bounded AI, follow exemption, manual breed verb, newborn auto-enrollment & capacity-capped catch-up', () => {
    initRNG(22263);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 2, playerY: 2 });
    let state = arena.state;
    const playerId = arena.playerId;

    const pastureCells = [];
    for (let y = 10; y <= 12; y++) {
      for (let x = 10; x <= 12; x++) {
        pastureCells.push({ x, y, z: 0 });
      }
    }
    state = createPastureZone(state, {
      id: 'homestead_pasture',
      name: 'North Meadow',
      cells: pastureCells,
      carryingCapacity: 3
    });

    let cowId: EntityId;
    let bullId: EntityId;
    [state, cowId] = spawnEntity(state, 'dairy_cow', 11, 11);
    [state, bullId] = spawnEntity(state, 'homestead_bull', 12, 11);

    state = assignLivestockToPasture(state, cowId, playerId, 'homestead_pasture').state;
    state = assignLivestockToPasture(state, bullId, playerId, 'homestead_pasture').state;

    // 1. followBehavior & syncShareInitiativeCompanionsOnMove never pull pastured livestock out of pen
    expect(followBehavior(state, cowId, {})).toBeNull();
    const withShareInit = addComponent(state, cowId, {
      ...(getComponent(state, cowId, ComponentType.ControllerLink) as ControllerLinkComponent),
      stance: 'follow',
      shareInitiative: true
    });
    const afterFollowSync = syncShareInitiativeCompanionsOnMove(withShareInit, playerId);
    const cowPosAfterFollow = getComponent(afterFollowSync, cowId, ComponentType.Position) as PositionComponent;
    expect(isCoordInPasture(cowPosAfterFollow, state.colonyState!.pastures['homestead_pasture']!)).toBe(true);

    // 2. Wandering keeps assigned livestock strictly inside pasture.cells across 20 AI turns
    let aiState = state;
    for (let step = 0; step < 20; step++) {
      const turnRes = processAITurn(aiState, cowId);
      if (turnRes.intent && turnRes.intent.type === 'Move') {
        const curPos = getComponent(turnRes.state, cowId, ComponentType.Position) as PositionComponent;
        const nextCoord = { x: curPos.x + turnRes.intent.dx, y: curPos.y + turnRes.intent.dy, z: curPos.z ?? 0 };
        expect(isCoordInPasture(nextCoord, aiState.colonyState!.pastures['homestead_pasture']!)).toBe(true);
        aiState = addComponent(turnRes.state, cowId, { ...curPos, x: nextCoord.x, y: nextCoord.y });
      }
      aiState = { ...aiState, globalTurn: (aiState.globalTurn ?? 0) + 1 };
    }

    // 3. Displaced pastured animal navigates back toward pasture.cells
    const displacedPos = getComponent(state, cowId, ComponentType.Position) as PositionComponent;
    let displacedState = addComponent(state, cowId, { ...displacedPos, x: 5, y: 11 });
    const returnTurn = processAITurn(displacedState, cowId);
    expect(returnTurn.intent?.type).toBe('Move');
    if (returnTurn.intent?.type === 'Move') {
      expect(returnTurn.intent.dx).toBe(1);
    }

    // 4. Manual 'breed' husbandry verb discovers compatible mate, conceives, and newborn auto-enrolls in pasture
    expect(findCompatiblePastureMate(state, cowId)).toBe(bullId);
    expect(getValidHusbandryVerbsForEntity(state, playerId, cowId)).toContain('breed');

    // Run bounded manual 'breed' attempts until 35% bovine conception succeeds deterministically
    let bredState = state;
    let breedSuccess = false;
    for (let attempt = 0; attempt < 25; attempt++) {
      const res = executeHusbandryVerb(bredState, playerId, 'breed', cowId);
      bredState = res.state;
      if (res.success) {
        breedSuccess = true;
        break;
      }
    }
    expect(breedSuccess).toBe(true);

    const cowLc = getComponent(bredState, cowId, ComponentType.LifeCycle) as LifeCycleComponent;
    const dueTurn = cowLc.gestation!.dueTurn;
    const calfDelivery = deliverDueGestation({ ...bredState, globalTurn: dueTurn + 1 }, cowId);
    expect(calfDelivery.delivered).toBe(true);
    const calfId = calfDelivery.spawnedEntityId!;
    const calfLink = getComponent(calfDelivery.state, calfId, ComponentType.ControllerLink) as
      | ControllerLinkComponent
      | undefined;
    expect(calfLink?.assignedZoneId).toBe('homestead_pasture');
    expect(calfDelivery.state.colonyState!.pastures['homestead_pasture']!.assignedEntityIds).toContain(calfId);

    // 5. Autonomous pasture catch-up breeding respects carryingCapacity & is idempotent on same turn
    const capArena = buildOpenArenaState(campaign, { width: 20, height: 20 });
    let capState = capArena.state;
    capState = createPastureZone(capState, {
      id: 'cap_pasture',
      name: 'Bounded Pen',
      cells: pastureCells,
      carryingCapacity: 3
    });
    let capCow: EntityId;
    let capBull: EntityId;
    [capState, capCow] = spawnEntity(capState, 'dairy_cow', 11, 11);
    [capState, capBull] = spawnEntity(capState, 'homestead_bull', 11, 12);
    capState = assignLivestockToPasture(capState, capCow, capArena.playerId, 'cap_pasture').state;
    capState = assignLivestockToPasture(capState, capBull, capArena.playerId, 'cap_pasture').state;

    // Make bovine pasture rule high-chance for deterministic multi-day catch-up check without changing prod
    capState = registerRuntimeSpeciesCompatibilityRule(capState, {
      sourcePath: 'test:fast_herd',
      priority: 120,
      overridesRuleId: 'bovine_calf',
      rule: {
        ...capState.campaign.speciesCompatibility['bovine_calf']!,
        baseConceptionChance: 1,
        priority: 120
      }
    });

    // Legacy pre-Task-222.6 pasture (omitting lastBreedingAttemptDay) still breeds on first catch-up
    const turnsPerDay = getTurnsPerDay(capState);
    const legacyPastureRaw = capState.colonyState!.pastures['cap_pasture']!;
    const { lastBreedingAttemptDay: _omitted, ...legacyPasture } = legacyPastureRaw;
    const legacySkippedState: GameState = {
      ...capState,
      globalTurn: 30 * turnsPerDay,
      colonyState: {
        ...capState.colonyState!,
        pastures: {
          ...capState.colonyState!.pastures,
          cap_pasture: { ...legacyPasture, lastUpdatedTurn: 0 }
        }
      }
    };
    const catchUp1 = applyPastureHusbandryCatchUp(legacySkippedState);
    const capZone1 = catchUp1.state.colonyState!.pastures['cap_pasture']!;
    const gestatingCount = capZone1.assignedEntityIds.filter((id) => {
      const lc = getComponent(catchUp1.state, id, ComponentType.LifeCycle) as LifeCycleComponent | undefined;
      return lc?.gestation !== undefined;
    }).length;
    expect(capZone1.assignedEntityIds.length + gestatingCount).toBeLessThanOrEqual(capZone1.carryingCapacity);
    expect(gestatingCount).toBe(1);

    // Repeating catch-up at the same turn is strictly an O(1) no-op
    const catchUp2 = applyPastureHusbandryCatchUp(catchUp1.state);
    expect(catchUp2.animalsUpdated).toBe(0);
    expect(catchUp2.state.colonyState!.pastures['cap_pasture']!.lastBreedingAttemptDay).toBe(
      capZone1.lastBreedingAttemptDay
    );
  });

  test('4. Immutable 3-generation Genealogy DAG (death/removal/unbond resilience) & Save v5 round-trip', () => {
    initRNG(22264);
    const campaign = loadCampaignFromDisk('default');
    const arena = buildOpenArenaState(campaign, { width: 25, height: 25 });
    let state = arena.state;

    // Gen-0 founders (bovine live-birth + egg hatching lineage check)
    let bullA: EntityId;
    let cowA: EntityId;
    let cowB: EntityId;
    let bullB: EntityId;
    [state, bullA] = spawnEntity(state, 'homestead_bull', 8, 8);
    [state, cowA] = spawnEntity(state, 'dairy_cow', 9, 8);
    [state, cowB] = spawnEntity(state, 'dairy_cow', 10, 8);
    [state, bullB] = spawnEntity(state, 'homestead_bull', 11, 8);

    // Ensure Gen-1 births assign diverse genders so sibling1 + bullB and sibling2 + cowB can breed cousins
    const spawnLiveCalf = (
      s: GameState,
      parentOne: EntityId,
      parentTwo: EntityId,
      genderId: 'male' | 'female'
    ): { readonly state: GameState; readonly childId: EntityId } => {
      const attempt = resolveReproductionAttempt(s, parentOne, parentTwo, { forceConception: true });
      expect(attempt.conceived).toBe(true);
      const carrierId = attempt.carrierEntityId!;
      const delivered = deliverDueGestation({ ...attempt.state, globalTurn: attempt.dueTurn! + 1 }, carrierId);
      expect(delivered.delivered).toBe(true);
      const childId = delivered.spawnedEntityId!;
      const grown = setAdultGender(delivered.state, childId, 'bovine', genderId);
      return { state: grown, childId };
    };

    const g1A = spawnLiveCalf(state, cowA, bullA, 'female');
    const child1 = g1A.childId;
    const g1B = spawnLiveCalf(g1A.state, cowA, bullA, 'male');
    const child2 = g1B.childId;
    const g2A = spawnLiveCalf(g1B.state, child1, bullB, 'female');
    const grandchild1 = g2A.childId;
    const g2B = spawnLiveCalf(g2A.state, cowB, child2, 'male');
    state = g2B.state;
    const grandchild2 = g2B.childId;

    // Also test egg-hatch genealogy capture with chicken clutch
    let henId: EntityId;
    let roosterId: EntityId;
    [state, henId] = spawnEntity(state, 'barn_chicken', 14, 8);
    [state, roosterId] = spawnEntity(state, 'barn_chicken', 15, 8);
    state = setAdultGender(state, roosterId, 'poultry', 'male');
    const clutch = resolveReproductionAttempt(state, henId, roosterId, { forceConception: true });
    const eggLay = deliverDueGestation({ ...clutch.state, globalTurn: clutch.dueTurn! + 1 }, henId);
    expect(eggLay.birthMode).toBe('egg');
    const hatched = hatchIncubatingEgg({ ...eggLay.state, globalTurn: (eggLay.state.globalTurn ?? 0) + 5000 }, eggLay.spawnedEntityId!);
    expect(hatched.hatched).toBe(true);
    state = hatched.state;
    expect(getGenealogyRecord(state, hatched.offspringEntityId!)?.parentIds).toEqual(
      expect.arrayContaining([henId, roosterId])
    );

    // Kill and remove Gen-0 founder bullA AND sever SocialGraph bonds on child1
    const bullFighter = getComponent(state, bullA, ComponentType.Fighter) as FighterComponent;
    state = processDeathSystem(addComponent(state, bullA, { ...bullFighter, hp: 0 }));
    state = removeEntity(state, bullA);
    const child1Graph = getComponent(state, child1, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
    if (child1Graph) {
      state = removeSocialBond(state, child1, bullA);
    }

    // Genealogy DAG retains deceased/removed founder + traverses full lineage safely
    expect(getGenealogyRecord(state, bullA)).toBeDefined();
    expect(getAncestors(state, grandchild1, 1)).toEqual(expect.arrayContaining([child1, bullB]));
    expect(getAncestors(state, grandchild1, 1)).not.toContain(bullA);
    expect(getAncestors(state, grandchild1)).toEqual(expect.arrayContaining([child1, bullB, cowA, bullA]));
    expect(getDescendants(state, bullA)).toEqual(
      expect.arrayContaining([child1, child2, grandchild1, grandchild2])
    );

    // First cousins share grandparents (upward=2, downward=2, degree=4)
    expect(getBloodRelatives(state, grandchild1)).toContain(grandchild2);
    expect(getBloodRelatives(state, grandchild1, 1)).not.toContain(grandchild2);
    const cousinDetail = getBloodRelativeDetails(state, grandchild1).find((d) => d.entityId === grandchild2);
    expect(cousinDetail).toEqual({
      entityId: grandchild2,
      upwardSteps: 2,
      downwardSteps: 2,
      degree: 4
    });

    // Unbounded blood-relatives excludes unrelated mates & in-laws (LCA up-then-down invariant)
    const cowABloodRelatives = getBloodRelatives(state, cowA);
    expect(cowABloodRelatives).toEqual(expect.arrayContaining([child1, child2, grandchild1, grandchild2]));
    expect(cowABloodRelatives).not.toContain(bullA);
    expect(cowABloodRelatives).not.toContain(bullB);
    expect(cowABloodRelatives).not.toContain(cowB);

    // Save v5 round-trip preserves genealogy, runtime compatibility rules & advances nextEntityId safely
    state = registerRuntimeSpeciesCompatibilityRule(state, {
      sourcePath: 'save_test:override',
      expiresAtTurn: (state.globalTurn ?? 0) + 1000,
      rule: {
        id: 'save_roundtrip_rule',
        provenance: 'homebrew',
        speciesA: 'bovine',
        speciesB: 'equine',
        compatible: true,
        baseConceptionChance: 0.5,
        birthMode: 'live',
        gestationDays: 60,
        gestationDaysMultiplier: 1,
        priority: 100,
        bypassOntologyGate: false,
        genderMatrix: [{ id: 'f_m', gendersA: ['female'], gendersB: ['male'], carrierSlot: 'A', compatible: true }],
        outcomes: [{ id: 'hybrid_eq', weight: 100, synthesisMode: 'blend_parents', appliedTemplateIds: [], grantedTags: [] }]
      }
    });

    const serialized = JSON.parse(JSON.stringify(serializeGameState(state)));
    const rehydrated = deserializeGameState(serialized, campaign);
    expect(getAncestors(rehydrated, grandchild1)).toEqual(expect.arrayContaining([bullA, cowA, child1, bullB]));
    expect(rehydrated.runtimeSpeciesCompatibilityRules?.some((r) => r.rule.id === 'save_roundtrip_rule')).toBe(true);
    expect(rehydrated.nextEntityId).toBeGreaterThan(Math.max(grandchild2, hatched.offspringEntityId!));
  });
});
