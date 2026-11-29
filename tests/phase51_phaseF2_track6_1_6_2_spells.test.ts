import { describe, expect, test } from 'bun:test';
import { addComponent, createEntity, getComponent, removeEntity, spawnItem } from '../src/core/ecs.ts';
import {
  applyCharacterCreationToPlayer,
  applyLevelUpToActor,
  type CharacterCreationDraft
} from '../src/rulesets/dnd35e/character_builder.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../src/rulesets/dnd35e/builder/builder_validation.ts';
import { processDnD35eDamage } from '../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { hydrateEntityRoundActionBudget } from '../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import { executeCombatStrikeExchange } from '../src/rulesets/dnd35e/combat/combat_exchange_pipeline.ts';
import { DND35E_SPELL_KEY } from '../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { resolveSpellbookEightHourRest } from '../src/rulesets/dnd35e/magic/aoe_rest.ts';
import { executeDnD35eSpellCast } from '../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { evaluateSpellTurningInterception } from '../src/rulesets/dnd35e/magic/spell_turning.ts';
import { evaluatePrerequisiteAST } from '../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../src/rulesets/dnd35e/progression.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { DnD35UIAdapter } from '../src/rulesets/dnd35e/ui/dnd35e_ui_adapter.ts';
import { buildActorHotbarSlots } from '../src/rulesets/dnd35e/ui/dnd35e_ui_hotbar.ts';
import { buildAnatomyEquipmentSlots, processEquipItemIntent } from '../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../src/systems/lifecycle.system.ts';
import { toggleConsoleStanceGroup, updateActorTacticalDoctrine } from '../src/systems/stance.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent,
  type ItemComponent,
  type PositionComponent,
  type PropertyOverlayComponent,
  type StatusEffectsComponent,
  type TacticalDoctrineComponent
} from '../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../src/types/game-state.types.ts';
import { buildGameState, loadCampaignFromDisk } from './helpers.ts';

function createRealActor(
  stateIn: GameState,
  draft: CharacterCreationDraft,
  opts: {
    readonly isPlayer?: boolean;
    readonly factionId?: string;
    readonly x?: number;
    readonly y?: number;
    readonly mode?: EngineMode;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  let state: GameState = { ...stateIn, engineMode: opts.mode ?? EngineMode.TurnBased };
  if (opts.isPlayer) {
    const existing = state.entities.find((e) => getComponent(state, e, ComponentType.Player) !== undefined);
    if (existing !== undefined) state = removeEntity(state, existing);
  }
  const [s1, entityId] = createEntity(state);
  state = s1;
  if (opts.isPlayer) state = addComponent(state, entityId, { type: ComponentType.Player });
  state = addComponent(state, entityId, { type: ComponentType.Actor, speed: 100 });
  state = addComponent(state, entityId, {
    type: ComponentType.Identity,
    name: draft.characterName,
    mannerisms: []
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Name,
    name: draft.characterName,
    description: 'Phase F2 test actor'
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Position,
    x: opts.x ?? 5,
    y: opts.y ?? 5,
    z: 0
  });
  state = addComponent(state, entityId, {
    type: ComponentType.Faction,
    factionId: opts.factionId ?? 'player'
  });
  if (opts.factionId === 'monsters') {
    state = addComponent(state, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  state = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 60,
    maxHp: 60,
    attack: 2,
    defense: 10,
    level: 1,
    xp: 0,
    xpGiven: 0
  });
  state = addComponent(state, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 30 });
  state = addComponent(state, entityId, {
    type: ComponentType.Equipment,
    slots: buildAnatomyEquipmentSlots('humanoid_biped')
  });
  state = addComponent(state, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  state = applyCharacterCreationToPlayer(state, entityId, draft);
  return { state, entityId };
}

function levelUpActorTo(
  stateIn: GameState,
  entityId: EntityId,
  classId: string,
  targetHd: number,
  skillPointTarget = 'concentration'
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId]!;
  for (let hd = 2; hd <= targetHd; hd++) {
    const dnd = getDnD35EntityData(state, entityId);
    const curClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextHd = prevHd + 1;
    const slots = computeLevelUpFeatSlots(classDef, curClsLvl + 1, nextHd, dnd.selectedAcfs ?? []);
    const picked: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: picked, addedSkillRanks: {} },
        classDef,
        sys,
        picked,
        [],
        []
      );
      const cand = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (dnd.feats.includes(f.id) || picked.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!cand) throw new Error(`No feat candidate at HD ${nextHd}`);
      picked.push(cand.id);
    }
    const res = applyLevelUpToActor(state, entityId, {
      classId,
      hpMethod: 'average',
      selectedFeats: picked,
      addedSkillRanks: { [skillPointTarget]: 1 },
      ...(nextHd % 4 === 0 ? { abilityScoreIncrease: classId === 'cleric' ? 'wis' : 'int' } : {})
    });
    if (!res.success) {
      throw new Error(`Level up failed at HD ${nextHd}: ${res.error ?? 'unknown'}`);
    }
    state = res.state;
  }
  return state;
}

function setPreparedSpellOnActor(
  state: GameState,
  actorId: EntityId,
  classId: string,
  spellId: string,
  spellLevel: number,
  domainSlot = false
): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  const book = dnd.spellbooksByClass?.[classId];
  if (!book) throw new Error(`Missing spellbook ${classId}`);
  const slot = {
    slotId: `slot_${spellId}_${spellLevel}_${(book.preparedSlots ?? []).length}`,
    slotIndex: (book.preparedSlots ?? []).length,
    spellLevel,
    preparedSpellId: spellId,
    expended: false,
    ...(domainSlot ? { isDomainSlot: true } : {})
  };
  const nextSlots = [...(book.preparedSlots ?? []), slot];
  return setDnD35EntityData(state, actorId, {
    ...dnd,
    spellbooksByClass: {
      ...(dnd.spellbooksByClass ?? {}),
      [classId]: {
        ...book,
        preparedSlots: nextSlots,
        preparedSpellIds: Array.from(new Set([...book.preparedSpellIds, spellId]))
      }
    }
  });
}

function giveAndEquipItem(
  stateIn: GameState,
  actorId: EntityId,
  itemId: string
): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const [s1, itemEntityId] = spawnItem(stateIn, itemId);
  if (itemEntityId === null) throw new Error(`Failed to spawn item "${itemId}"`);
  const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent;
  const itemIdx = inv.items.length;
  const s2 = addComponent(s1, actorId, { ...inv, items: [...inv.items, itemEntityId] });
  const equipRes = processEquipItemIntent(s2, actorId, itemIdx);
  if (!equipRes.success) throw new Error(`Failed to equip item "${itemId}"`);
  return { state: equipRes.state, itemEntityId };
}

function buildClericDraft(name: string, deityId = 'pelor'): CharacterCreationDraft {
  return {
    characterName: name,
    raceId: 'human',
    classId: 'cleric',
    alignment: 'LG',
    deityId,
    abilityMethod: 'point_buy',
    pointBuyBudget: 36,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 12, wis: 18, cha: 14 },
    selectedAcfs: [],
    domains: ['sun', 'good'],
    prohibitedSchools: [],
    skillRanks: { concentration: 4, spellcraft: 4 },
    selectedFeats: ['toughness', 'combat_casting'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: []
  };
}

describe('Phase F.2 (Milestone 198.2) — Track 6.1 & 6.2 Engine Primitives & Declarative Spells', () => {
  const baseCampaign = loadCampaignFromDisk('dnd35e-crypt');

  test('Spell Turning (1d4+6 pool) reflects targeted spells, consumes levels, expires on depletion, and handles turning resonance', () => {
    let state = buildGameState(baseCampaign);
    const wizDraft: CharacterCreationDraft = {
      characterName: 'Deflector',
      raceId: 'human',
      classId: 'wizard',
      alignment: 'NG',
      deityId: 'boccob',
      abilityMethod: 'point_buy',
      pointBuyBudget: 36,
      baseAbilityScores: { str: 10, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4, spellcraft: 4 },
      selectedFeats: ['toughness', 'combat_casting'],
      knownSpells: ['spell_turning', 'hold_person', 'blindness_deafness'],
      equipmentMode: 'custom',
      customEquipmentItems: []
    };

    const defenderCreated = createRealActor(state, wizDraft, { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(defenderCreated.state, defenderCreated.entityId, 'wizard', 13, 'spellcraft');
    const defenderId = defenderCreated.entityId;

    const enemyCreated = createRealActor(state, wizDraft, { factionId: 'monsters', x: 7, y: 5 });
    state = levelUpActorTo(enemyCreated.state, enemyCreated.entityId, 'wizard', 7, 'spellcraft');
    const enemyId = enemyCreated.entityId;

    state = setPreparedSpellOnActor(state, defenderId, 'wizard', 'spell_turning', 7);
    const turnCast = executeDnD35eSpellCast(state, defenderId, { x: 5, y: 5 }, {
      classId: 'wizard',
      spellId: 'spell_turning',
      spellLevel: 7
    });
    expect(turnCast.success).toBe(true);
    state = turnCast.state;

    const initialStatus = getComponent(state, defenderId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const initialWard = initialStatus.activeEffects.find((e) => e.effectId === 'spell:spell_turning');
    expect(initialWard).toBeDefined();
    expect(initialWard?.remainingTurnLevels ?? 0).toBeGreaterThanOrEqual(7);
    expect(initialWard?.remainingTurnLevels ?? 0).toBeLessThanOrEqual(10);

    // Enemy casts Hold Person (Level 3, non-touch single target) at Defender -> Reflected onto Enemy!
    state = setPreparedSpellOnActor(state, enemyId, 'wizard', 'hold_person', 3);
    const preLevels = initialWard!.remainingTurnLevels!;
    const holdCast = executeDnD35eSpellCast(state, enemyId, { x: 5, y: 5 }, {
      classId: 'wizard',
      spellId: 'hold_person',
      spellLevel: 3
    });
    expect(holdCast.success).toBe(true);
    state = holdCast.state;

    const afterFirstStatus = getComponent(state, defenderId, ComponentType.StatusEffects) as StatusEffectsComponent;
    const afterFirstWard = afterFirstStatus.activeEffects.find((e) => e.effectId === 'spell:spell_turning');
    expect(afterFirstWard?.remainingTurnLevels).toBe(preLevels - 3);
    expect(state.messages.some((m) => m.text.includes('reflects Hold Person'))).toBe(true);

    // Partial turn & expiry check via evaluateSpellTurningInterception when remaining levels < effectiveSpellLevel
    const sys = getDnD35SystemContent(state.campaign)!;
    const partialRes = evaluateSpellTurningInterception({
      state,
      casterId: enemyId,
      targetId: defenderId,
      spell: { ...sys.spells['hold_person']!, level: 9 },
      effectiveSpellLevel: 9
    });
    expect(partialRes.outcome).toBe('partial_turn');
    const postPartialStatus = getComponent(partialRes.state, defenderId, ComponentType.StatusEffects) as
      | StatusEffectsComponent
      | undefined;
    expect(postPartialStatus?.activeEffects.some((e) => e.effectId === 'spell:spell_turning') ?? false).toBe(false);

    // Turning-vs-Turning resonance when BOTH caster and defender have active spell turning
    state = setPreparedSpellOnActor(state, enemyId, 'wizard', 'spell_turning', 7);
    const enemyTurnCast = executeDnD35eSpellCast(state, enemyId, { x: 7, y: 5 }, {
      classId: 'wizard',
      spellId: 'spell_turning',
      spellLevel: 7
    });
    expect(enemyTurnCast.success).toBe(true);
    state = enemyTurnCast.state;

    const resonanceRes = evaluateSpellTurningInterception({
      state,
      casterId: enemyId,
      targetId: defenderId,
      spell: sys.spells['hold_person']!,
      effectiveSpellLevel: 3,
      forcedResonanceRoll: 75 // 71-80 -> affects both equally
    });
    expect(resonanceRes.outcome).toBe('resonance_field');
    expect(resonanceRes.resonanceResult).toBe('affects_both');
  });

  test('Triadspell multiplies a <=3rd-level prepared slot into 3 casts, updates hotbar, and clears on 8-hour rest', () => {
    let state = buildGameState(baseCampaign);
    const clericCreated = createRealActor(state, buildClericDraft('Triel Triad'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericCreated.state, clericCreated.entityId, 'cleric', 9);
    const clericId = clericCreated.entityId;

    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'bless', 1);
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'triadspell', 5);

    const triadCast = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'triadspell',
      spellLevel: 5,
      subTarget: {
        kind: 'spell_choice',
        classId: 'cleric',
        spellId: 'bless',
        spellLevel: 1
      }
    });
    expect(triadCast.success).toBe(true);
    state = triadCast.state;

    const afterTriadBook = getDnD35EntityData(state, clericId).spellbooksByClass?.['cleric'];
    const blessSlot = afterTriadBook?.preparedSlots?.find((s) => s.preparedSpellId === 'bless');
    expect(blessSlot?.remainingCasts).toBe(3);
    expect(blessSlot?.expended).toBe(false);

    // Hotbar reflects 3 remaining casts for Bless
    const hotbarBefore = buildActorHotbarSlots(getDnD35EntityData(state, clericId), state, clericId);
    const blessHotbar = hotbarBefore.find(
      (s) => s.actionPayload?.kind === 'spell' && s.actionPayload.id === 'bless'
    );
    expect(blessHotbar?.label).toContain('×3');
    expect(
      blessHotbar?.actionPayload?.kind === 'spell' ? blessHotbar.actionPayload.remainingCount : undefined
    ).toBe(3);

    // Cast Bless 3 times sequentially without expending until the 3rd cast!
    for (const expectedRemaining of [2, 1] as const) {
      const pre = getDnD35EntityData(state, clericId);
      state = setDnD35EntityData(state, clericId, {
        ...pre,
        actionBudget: hydrateEntityRoundActionBudget(state, clericId)
      });
      const c = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
        classId: 'cleric',
        spellId: 'bless',
        spellLevel: 1
      });
      expect(c.success).toBe(true);
      state = c.state;
      const slotAfter = getDnD35EntityData(state, clericId).spellbooksByClass?.['cleric']?.preparedSlots?.find(
        (s) => s.slotId === blessSlot?.slotId
      );
      expect(slotAfter?.expended).toBe(false);
      expect(slotAfter?.remainingCasts).toBe(expectedRemaining);
    }

    // 3rd cast expends the slot cleanly
    const preThird = getDnD35EntityData(state, clericId);
    state = setDnD35EntityData(state, clericId, {
      ...preThird,
      actionBudget: hydrateEntityRoundActionBudget(state, clericId)
    });
    const thirdCast = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'bless',
      spellLevel: 1
    });
    expect(thirdCast.success).toBe(true);
    state = thirdCast.state;
    const slotAfterThird = getDnD35EntityData(state, clericId).spellbooksByClass?.['cleric']?.preparedSlots?.find(
      (s) => s.slotId === blessSlot?.slotId
    );
    expect(slotAfterThird?.expended).toBe(true);
    expect(slotAfterThird?.remainingCasts).toBeUndefined();

    // Long rest strips any leftover remainingCasts
    const reTriadState = setPreparedSpellOnActor(state, clericId, 'cleric', 'triadspell', 5);
    const reblessSlotIdx = getDnD35EntityData(reTriadState, clericId).spellbooksByClass?.['cleric']?.preparedSlots?.findIndex(
      (s) => s.preparedSpellId === 'bless'
    )!;
    const clericDnd = getDnD35EntityData(reTriadState, clericId);
    const manualTriadBook = {
      ...clericDnd.spellbooksByClass!['cleric']!,
      preparedSlots: clericDnd.spellbooksByClass!['cleric']!.preparedSlots!.map((s, idx) =>
        idx === reblessSlotIdx ? { ...s, expended: false, remainingCasts: 2 } : s
      )
    };
    const restResult = resolveSpellbookEightHourRest({
      book: manualTriadBook,
      highestLevelBySpellId: { bless: 1 }
    });
    const restedSlot = restResult.updatedBook.preparedSlots?.find((s) => s.preparedSpellId === 'bless');
    expect(restedSlot?.expended).toBe(false);
    expect(restedSlot?.remainingCasts).toBeUndefined();
  });

  test('Protective Interposition atomically swaps ally positions with zero AoOs and grants +2 sacred bonuses', () => {
    let state = buildGameState(baseCampaign);
    const casterRes = createRealActor(state, buildClericDraft('Triel Swap'), { isPlayer: true, x: 5, y: 5 });
    state = casterRes.state;
    const casterId = casterRes.entityId;

    const allyRes = createRealActor(state, buildClericDraft('Valiant Ally'), { factionId: 'player', x: 6, y: 5 });
    state = allyRes.state;
    const allyId = allyRes.entityId;

    state = setPreparedSpellOnActor(state, casterId, 'cleric', 'protective_interposition', 1);
    const casterBeforeDag = evaluateDnD35eEntityDAG(state, casterId)!;
    const allyBeforeDag = evaluateDnD35eEntityDAG(state, allyId)!;

    const castRes = executeDnD35eSpellCast(state, casterId, { x: 6, y: 5 }, {
      classId: 'cleric',
      spellId: 'protective_interposition',
      spellLevel: 1
    });
    expect(castRes.success).toBe(true);
    state = castRes.state;

    const casterPos = getComponent(state, casterId, ComponentType.Position) as PositionComponent;
    const allyPos = getComponent(state, allyId, ComponentType.Position) as PositionComponent;
    expect({ x: casterPos.x, y: casterPos.y }).toEqual({ x: 6, y: 5 });
    expect({ x: allyPos.x, y: allyPos.y }).toEqual({ x: 5, y: 5 });
    expect(state.messages.some((m) => m.text.includes('without provoking AoOs'))).toBe(true);

    const casterAfterDag = evaluateDnD35eEntityDAG(state, casterId)!;
    const allyAfterDag = evaluateDnD35eEntityDAG(state, allyId)!;
    expect(allyAfterDag.dagResult.acBreakdown.fullAC).toBe(allyBeforeDag.dagResult.acBreakdown.fullAC + 2);
    expect(allyAfterDag.dagResult.saves.fort).toBe(allyBeforeDag.dagResult.saves.fort + 2);
    expect(casterAfterDag.attackRoutine.strikes[0]!.attackBonus).toBe(
      casterBeforeDag.attackRoutine.strikes[0]!.attackBonus + 2
    );
  });

  test('Holy Star defaults to Cover (+6 circumstance AC), switches to Turning (1d4+3 non-expiring) and Fire Bolt 90-ft ray', () => {
    let state = buildGameState(baseCampaign);
    const clericCreated = createRealActor(state, buildClericDraft('Triel Star'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericCreated.state, clericCreated.entityId, 'cleric', 14);
    const clericId = clericCreated.entityId;

    const enemyCreated = createRealActor(state, buildClericDraft('Foe Wizard'), { factionId: 'monsters', x: 9, y: 5 });
    state = levelUpActorTo(enemyCreated.state, enemyCreated.entityId, 'cleric', 7);
    const enemyId = enemyCreated.entityId;

    const beforeDag = evaluateDnD35eEntityDAG(state, clericId)!;
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'holy_star', 7);

    const castRes = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'holy_star',
      spellLevel: 7
    });
    expect(castRes.success).toBe(true);
    state = castRes.state;

    // 1. SpC duration 3 rounds & default Cover mode (+6 circumstance AC)
    const starStatus = (
      getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.effectId === 'spell:holy_star');
    expect(starStatus?.duration).toBe(3);
    expect(starStatus?.remainingTurnLevels ?? 0).toBeGreaterThanOrEqual(4);
    expect(starStatus?.remainingTurnLevels ?? 0).toBeLessThanOrEqual(7);

    const coverDag = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(coverDag.dagResult.acBreakdown.fullAC).toBe(beforeDag.dagResult.acBreakdown.fullAC + 6);
    expect(coverDag.selfTags).toContain('stance:holy_star_mode:cover');

    // UI stance bar exposes all 3 modes
    const hotbarDto = new DnD35UIAdapter().getHotbarData({ state, entityId: clericId });
    const starModes = hotbarDto.stanceModes.filter((m) => m.groupId === 'holy_star_mode');
    expect(starModes.map((m) => m.id)).toEqual(['cover', 'turning', 'fire_bolt']);
    expect(starModes.find((m) => m.id === 'cover')?.isActive).toBe(true);

    // 2. Toggle to Turning mode -> Spell Turning reflects enemy Hold Person and keeps pool when depleted if expireWhenDepleted: false
    const docAfterCover = getComponent(state, clericId, ComponentType.TacticalDoctrine) as
      | TacticalDoctrineComponent
      | undefined;
    state = updateActorTacticalDoctrine(state, clericId, {
      activeStanceGroups: toggleConsoleStanceGroup(docAfterCover, 'holy_star_mode', 'turning').activeStanceGroups
    });
    const turningDag = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(turningDag.dagResult.acBreakdown.fullAC).toBe(beforeDag.dagResult.acBreakdown.fullAC);
    expect(turningDag.selfTags).toContain('stance:holy_star_mode:turning');

    state = setPreparedSpellOnActor(state, enemyId, 'cleric', 'hold_person', 2);
    const reflected = executeDnD35eSpellCast(state, enemyId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'hold_person',
      spellLevel: 2
    });
    expect(reflected.success).toBe(true);
    state = reflected.state;
    expect(state.messages.some((m) => m.text.includes('reflects Hold Person'))).toBe(true);

    // 3. Toggle to Fire Bolt mode -> Hotbar exposes spell_ability:holy_star:fire_bolt -> resolveUseAbility -> resolveAimedAction
    const docAfterTurn = getComponent(state, clericId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    state = updateActorTacticalDoctrine(state, clericId, {
      activeStanceGroups: toggleConsoleStanceGroup(docAfterTurn, 'holy_star_mode', 'fire_bolt').activeStanceGroups
    });
    const hotbar = buildActorHotbarSlots(getDnD35EntityData(state, clericId), state, clericId);
    const boltSlot = hotbar.find(
      (s) =>
        s.actionPayload?.kind === 'ability' &&
        s.actionPayload.id === `${DND35E_SPELL_KEY.EffectPrefixSpellAbility}holy_star:fire_bolt`
    );
    expect(boltSlot).toBeDefined();

    state = setDnD35EntityData(state, clericId, {
      ...getDnD35EntityData(state, clericId),
      actionBudget: hydrateEntityRoundActionBudget(state, clericId)
    });
    const enterTargeting = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: 'UseAbility',
      entityId: clericId,
      effectId: `${DND35E_SPELL_KEY.EffectPrefixSpellAbility}holy_star:fire_bolt`
    });
    expect(enterTargeting?.success).toBe(true);
    expect(enterTargeting?.state.targetingMode?.active).toBe(true);
    expect(enterTargeting?.state.targetingMode?.context.verb).toBe(DND35E_SPELL_KEY.VerbSpellRayAttack);

    const enemyPreFighter = getComponent(enterTargeting!.state, enemyId, ComponentType.Fighter) as FighterComponent;
    const fireRes = dnd35eRulesetContract.resolveAimedAction!(
      enterTargeting!.state,
      clericId,
      { x: 9, y: 5 },
      enterTargeting!.state.targetingMode!.context
    );
    expect(fireRes.success).toBe(true);
    const postDamage = processDnD35eDamage(fireRes.state, enemyId);
    const enemyPostFighter = getComponent(postDamage, enemyId, ComponentType.Fighter) as FighterComponent;
    expect(enemyPostFighter.hp).toBeLessThanOrEqual(enemyPreFighter.hp);
    expect(
      postDamage.messages.some((m) => m.text.includes('Holy Star: Fire Bolt'))
    ).toBe(true);
  });

  test('Sacred Item triggers positive energy + Will fear/reversion on weapon hit (Phase 3) and armor retaliation (Phase 4)', () => {
    let state = buildGameState(baseCampaign);
    const clericRes = createRealActor(state, buildClericDraft('Triel Sacred'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericRes.state, clericRes.entityId, 'cleric', 10);
    const clericId = clericRes.entityId;

    const wpnEquip = giveAndEquipItem(state, clericId, 'longsword');
    state = wpnEquip.state;
    const swordId = wpnEquip.itemEntityId;

    const armorEquip = giveAndEquipItem(state, clericId, 'full_plate');
    state = armorEquip.state;
    const plateId = armorEquip.itemEntityId;

    // Undead enemy + evil outsider shapechanger enemy + neutral human sparring partner
    const undeadRes = createRealActor(
      state,
      { ...buildClericDraft('Ghoul Foe', 'nerull'), raceId: 'ghoul', classId: 'fighter', alignment: 'CE' },
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = undeadRes.state;
    const ghoulId = undeadRes.entityId;

    const outsiderRes = createRealActor(
      state,
      { ...buildClericDraft('Fiend Shapeshifter', 'asmodeus'), raceId: 'tiefling', classId: 'fighter', alignment: 'LE' },
      { factionId: 'monsters', x: 6, y: 6 }
    );
    state = outsiderRes.state;
    const outsiderId = outsiderRes.entityId;
    const fakeOverlay: PropertyOverlayComponent = {
      type: ComponentType.PropertyOverlay,
      source: 'disguise:test',
      priority: 100,
      sizeCategoryOverride: 'large'
    };
    state = addComponent(state, outsiderId, fakeOverlay);

    // 1. Imbue Longsword with Sacred Item and strike Ghoul (Phase 3 hit)
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'sacred_item', 4);
    const imbueSword = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'sacred_item',
      spellLevel: 4,
      subTarget: { kind: 'item', itemEntityId: swordId }
    });
    expect(imbueSword.success).toBe(true);
    state = imbueSword.state;

    const swordComp = getComponent(state, swordId, ComponentType.Item) as ItemComponent;
    expect(swordComp.itemOverlays?.some((o) => o.sourceId === 'sacred_item')).toBe(true);

    const clkEval = evaluateDnD35eEntityDAG(state, clericId)!;
    const ghlEval = evaluateDnD35eEntityDAG(state, ghoulId)!;
    const ghoulPreHp = (getComponent(state, ghoulId, ComponentType.Fighter) as FighterComponent).hp;
    const strikeExch = executeCombatStrikeExchange({
      state,
      attackerId: clericId,
      defenderId: ghoulId,
      strike: clkEval.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: clkEval.dndData,
      defenderData: ghlEval.dndData,
      attackerSelfTags: clkEval.selfTags,
      defenderSelfTags: ghlEval.selfTags,
      attackerEval: clkEval,
      defenderEval: ghlEval,
      defenderHpRemaining: ghoulPreHp,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 18
    });
    expect(strikeExch.hit).toBe(true);
    state = processDnD35eDamage(strikeExch.state, ghoulId);
    expect((getComponent(state, ghoulId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(ghoulPreHp);
    const swordAfterHit = getComponent(state, swordId, ComponentType.Item) as ItemComponent;
    expect(swordAfterHit.itemOverlays ?? []).toHaveLength(0);
    expect(state.messages.some((m) => m.text.includes('sacred item discharges against'))).toBe(true);

    // 2. Imbue Full Plate with Sacred Item -> Evil Outsider hits Cleric (Phase 4 retaliation!) -> takes positive energy + reverts shapechanger overlay!
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'sacred_item', 4);
    const imbuePlate = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'sacred_item',
      spellLevel: 4,
      subTarget: { kind: 'item', itemEntityId: plateId }
    });
    expect(imbuePlate.success).toBe(true);
    state = imbuePlate.state;

    const tieflingStrike = executeCombatStrikeExchange({
      state,
      attackerId: outsiderId,
      defenderId: clericId,
      strike: evaluateDnD35eEntityDAG(state, outsiderId)!.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: evaluateDnD35eEntityDAG(state, outsiderId)!.dndData,
      defenderData: evaluateDnD35eEntityDAG(state, clericId)!.dndData,
      attackerSelfTags: evaluateDnD35eEntityDAG(state, outsiderId)!.selfTags,
      defenderSelfTags: evaluateDnD35eEntityDAG(state, clericId)!.selfTags,
      attackerEval: evaluateDnD35eEntityDAG(state, outsiderId)!,
      defenderEval: evaluateDnD35eEntityDAG(state, clericId)!,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20,
      forcedConfirmRoll: 1
    });
    state = processDnD35eDamage(tieflingStrike.state, outsiderId);
    const outsiderPostHp = (getComponent(state, outsiderId, ComponentType.Fighter) as FighterComponent).hp;
    expect(outsiderPostHp).toBeLessThan(60);
    expect(getComponent(state, outsiderId, ComponentType.PropertyOverlay)).toBeUndefined();
    const plateAfterRetal = getComponent(state, plateId, ComponentType.Item) as ItemComponent;
    expect(plateAfterRetal.itemOverlays ?? []).toHaveLength(0);
  });

  test('Brilliant Aura grants allies brilliant_energy weapons bypassing armor/shield AC and passing harmlessly through constructs & undead', () => {
    let state = buildGameState(baseCampaign);
    const clericRes = createRealActor(state, buildClericDraft('Triel Light'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericRes.state, clericRes.entityId, 'cleric', 15);
    const clericId = clericRes.entityId;
    const swordEquip = giveAndEquipItem(state, clericId, 'longsword');
    state = swordEquip.state;

    // Heavily armored human foe: Full Plate (+8 armor) + Heavy Steel Shield (+2 shield) -> AC ~21 vs Touch-like ~11
    const knightRes = createRealActor(
      state,
      { ...buildClericDraft('Armored Foe', 'hextor'), classId: 'fighter', alignment: 'LE' },
      { factionId: 'monsters', x: 6, y: 5 }
    );
    state = giveAndEquipItem(knightRes.state, knightRes.entityId, 'full_plate').state;
    state = giveAndEquipItem(state, knightRes.entityId, 'heavy_steel_shield').state;
    const knightId = knightRes.entityId;

    const undeadRes = createRealActor(
      state,
      { ...buildClericDraft('Skeleton Foe', 'nerull'), raceId: 'skeleton', classId: 'fighter', alignment: 'NE' },
      { factionId: 'monsters', x: 5, y: 6 }
    );
    state = undeadRes.state;
    const skelId = undeadRes.entityId;

    // Cast Brilliant Aura (Cleric 8)
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'brilliant_aura', 8);
    const auraCast = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'brilliant_aura',
      spellLevel: 8
    });
    expect(auraCast.success).toBe(true);
    state = auraCast.state;

    const casterDag = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(casterDag.selfTags).toContain('weapon_bypass:brilliant_energy');

    const knightBaseDag = evaluateDnD35eEntityDAG(state, knightId)!;
    const knightBrilDag = evaluateDnD35eEntityDAG(state, knightId, { effectTags: ['brilliant_energy'] })!;
    expect(knightBrilDag.dagResult.acBreakdown.fullAC).toBeLessThanOrEqual(
      knightBaseDag.dagResult.acBreakdown.fullAC - 10
    );

    // Forced d20 attack roll of 2: total atk (+15) + 2 = 17, which misses full plate + shield AC (21) WITHOUT brilliant aura,
    // but HITS cleanly WITH brilliant aura (ignoring armor + shield AC)!
    const atkAgainstKnight = executeCombatStrikeExchange({
      state,
      attackerId: clericId,
      defenderId: knightId,
      strike: casterDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: casterDag.dndData,
      defenderData: knightBaseDag.dndData,
      attackerSelfTags: casterDag.selfTags,
      defenderSelfTags: knightBaseDag.selfTags,
      attackerEval: casterDag,
      defenderEval: knightBaseDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 2
    });
    expect(atkAgainstKnight.hit).toBe(true);

    // Against Undead: brilliant energy passes harmlessly through nonliving matter even on nat 20
    const skelDag = evaluateDnD35eEntityDAG(state, skelId)!;
    const atkAgainstSkel = executeCombatStrikeExchange({
      state: atkAgainstKnight.state,
      attackerId: clericId,
      defenderId: skelId,
      strike: casterDag.attackRoutine.strikes[0]!,
      strikeIndex: 0,
      totalStrikes: 1,
      attackerData: casterDag.dndData,
      defenderData: skelDag.dndData,
      attackerSelfTags: casterDag.selfTags,
      defenderSelfTags: skelDag.selfTags,
      attackerEval: casterDag,
      defenderEval: skelDag,
      defenderHpRemaining: 60,
      cleavesUsedThisTurn: 0,
      forcedAttackRoll: 20
    });
    expect(atkAgainstSkel.hit).toBe(false);
    expect(atkAgainstSkel.state.messages.some((m) => m.text.includes('passes harmlessly through'))).toBe(true);
  });

  test('Hand of the Faithful creates a 10-ft ward stunning foes while letting co-religionists and holy-symbol bearers pass safely', () => {
    let state = buildGameState(baseCampaign);
    const clericRes = createRealActor(state, buildClericDraft('Triel Ward', 'pelor'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericRes.state, clericRes.entityId, 'cleric', 10);
    const clericId = clericRes.entityId;

    const sameDeityAlly = createRealActor(state, buildClericDraft('Pelor Ally', 'pelor'), {
      factionId: 'player',
      x: 11,
      y: 5
    });
    state = sameDeityAlly.state;
    const sameDeityId = sameDeityAlly.entityId;

    const symbolBearer = createRealActor(state, buildClericDraft('Symbol Friend', 'heironeous'), {
      factionId: 'player',
      x: 11,
      y: 6
    });
    state = symbolBearer.state;
    const symbolBearerId = symbolBearer.entityId;
    const [sItemState, symbolItemId] = spawnItem(state, 'wooden_holy_symbol');
    if (symbolItemId === null) throw new Error('Failed to spawn wooden_holy_symbol');
    const symComp = getComponent(sItemState, symbolItemId, ComponentType.Item) as ItemComponent;
    state = addComponent(sItemState, symbolItemId, {
      ...symComp,
      itemOverlays: [
        {
          overlayId: 'pelor_emblem',
          sourceId: 'deity_emblem',
          sourcePath: 'item:wooden_holy_symbol/deity:pelor',
          remainingTurns: 1,
          isPermanent: true,
          grantedTags: ['holy_symbol', 'holy_symbol:pelor', 'deity:pelor']
        }
      ]
    });
    const symInv = getComponent(state, symbolBearerId, ComponentType.Inventory) as InventoryComponent;
    state = addComponent(state, symbolBearerId, { ...symInv, items: [...symInv.items, symbolItemId] });

    const foeRes = createRealActor(
      state,
      { ...buildClericDraft('Heathen Foe', 'nerull'), classId: 'fighter', alignment: 'LE', baseAbilityScores: { str: 14, dex: 12, con: 8, int: 10, wis: 10, cha: 10 } },
      { factionId: 'monsters', x: 11, y: 7 }
    );
    state = foeRes.state;
    const foeId = foeRes.entityId;

    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'hand_of_the_faithful', 1);
    const wardCast = executeDnD35eSpellCast(state, clericId, { x: 11, y: 6 }, {
      classId: 'cleric',
      spellId: 'hand_of_the_faithful',
      spellLevel: 1
    });
    expect(wardCast.success).toBe(true);
    state = wardCast.state;

    // Trigger turn start for all 3 occupants inside the 10-ft ward
    state = runActorTurnStart(state, sameDeityId);
    state = runActorTurnStart(state, symbolBearerId);

    // Run turn start on foe (guaranteeing Fort failure at DC 15+ if needed)
    let stunnedFoe = false;
    for (let attempt = 0; attempt < 6; attempt++) {
      const next = runActorTurnStart(state, foeId);
      if (getDnD35EntityData(next, foeId).conditions.includes('stunned')) {
        state = next;
        stunnedFoe = true;
        break;
      }
      state = next;
    }

    expect(getDnD35EntityData(state, sameDeityId).conditions.includes('stunned')).toBe(false);
    expect(getDnD35EntityData(state, symbolBearerId).conditions.includes('stunned')).toBe(false);
    expect(stunnedFoe).toBe(true);
  });

  test('Loaded Tier 3 JSONs for Fortunate Fate, Delay Death, and Visions of the Future execute cleanly via live pipeline', () => {
    let state = buildGameState(baseCampaign);
    const clericRes = createRealActor(state, buildClericDraft('Triel CoreSpells'), { isPlayer: true, x: 5, y: 5 });
    state = levelUpActorTo(clericRes.state, clericRes.entityId, 'cleric', 15);
    const clericId = clericRes.entityId;

    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'fortunate_fate', 7);
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'delay_death', 4);
    state = setPreparedSpellOnActor(state, clericId, 'cleric', 'visions_of_the_future', 8);

    const ff = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'fortunate_fate',
      spellLevel: 7
    });
    expect(ff.success).toBe(true);
    state = ff.state;
    const ffStatus = (
      getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.effectId === 'spell:fortunate_fate');
    expect(ffStatus?.contingency?.trigger).toBe('on_lethal_hp_threshold');

    const dd = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'delay_death',
      spellLevel: 4
    });
    expect(dd.success).toBe(true);
    state = dd.state;
    const ddDag = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(ddDag.ruleOverrides.some((r) => r.ruleKey === 'suppress_hp_death_threshold' && r.value === true)).toBe(true);

    const visBefore = ddDag;
    const vf = executeDnD35eSpellCast(state, clericId, { x: 5, y: 5 }, {
      classId: 'cleric',
      spellId: 'visions_of_the_future',
      spellLevel: 8
    });
    expect(vf.success).toBe(true);
    state = vf.state;

    // Continuous +2 dodge AC and +2 sacred saves while active before discharge
    const visAfter = evaluateDnD35eEntityDAG(state, clericId)!;
    expect(visAfter.dagResult.acBreakdown.fullAC).toBe(visBefore.dagResult.acBreakdown.fullAC + 2);
    expect(visAfter.dagResult.saves.will).toBe(visBefore.dagResult.saves.will + 2);
    const vfStatus = (
      getComponent(state, clericId, ComponentType.StatusEffects) as StatusEffectsComponent
    ).activeEffects.find((e) => e.effectId === 'spell:visions_of_the_future');
    expect(vfStatus?.dischargePayload?.grantedModifiers.some((m) => m.value === 7)).toBe(true);
  });
});
