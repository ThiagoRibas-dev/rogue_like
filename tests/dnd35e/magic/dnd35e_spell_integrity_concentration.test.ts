import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { spawnItem } from '../../../src/core/ecs/ecs_item_promoter.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { processDnD35eDamage } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { dnd35eRulesetContract } from '../../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import {
  beginSpellConcentration,
  onActorDamagedConcentrationCheck,
  tickActorConcentrationOnTurnStart
} from '../../../src/rulesets/dnd35e/magic/concentration_lifecycle.ts';
import { validateAndConsumeSpellComponents } from '../../../src/rulesets/dnd35e/magic/spell_cast_components.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { hydratePreparedSpellSlot } from '../../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { evaluateAndSpendDnD35eXp } from '../../../src/rulesets/dnd35e/progression/xp_expenditure.ts';
import { getDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { addEntityCurrency } from '../../../src/systems/currency.system.ts';
import {
  getActorInvariantTracks,
  markInvariantTrackViolated
} from '../../../src/systems/invariant_track.system.ts';
import {
  ComponentType,
  type FighterComponent,
  type InventoryComponent
} from '../../../src/types/components.types.ts';
import { type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

function giveInventoryItem(stateIn: GameState, actorId: EntityId, itemId: string): { readonly state: GameState; readonly itemEntityId: EntityId } {
  const [s1, itemEntityId] = spawnItem(stateIn, itemId);
  const inv = getComponent(s1, actorId, ComponentType.Inventory) as InventoryComponent;
  const s2 = addComponent(s1, actorId, { ...inv, items: [...inv.items, itemEntityId] });
  return { state: s2, itemEntityId };
}

describe('Wave 221A (B3.1–B3.3): Spell Components, XP Costs, Penance & Live Concentration', () => {
  test('B3.1: costly material components, Eschew Materials waiver, and SLA exemption', () => {
    initRNG(22101);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    const clericDraft = {
      ...buildClericDraft('Aurelia', 'pelor', 'LG'),
      selectedFeats: ['eschew_materials', 'combat_casting']
    };
    const created = createLiveDnD35eActor(baseState, clericDraft, { isPlayer: true, x: 5, y: 5 });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 9);
    const casterId = created.entityId;

    const dag = evaluateDnD35eEntityDAG(state, casterId)!;
    const revivify = sys.spells['revivify']!;
    const mageArmor = sys.spells['mage_armor']!;

    // Eschew Materials waives <= 1 gp material requirements without a pouch
    const cheapRes = validateAndConsumeSpellComponents(state, casterId, mageArmor, dag.ruleOverrides ?? [], {
      requireCheapPouch: true
    });
    expect(cheapRes.ok).toBe(true);

    // Costly 1,000 gp diamond required for Revivify fails when actor has neither diamond nor coin
    const missingDiamond = validateAndConsumeSpellComponents(state, casterId, revivify, dag.ruleOverrides ?? [], {
      requireDivineFocusItem: true
    });
    expect(missingDiamond.ok).toBe(false);

    // Grant holy symbol + 1,000 gp diamond -> succeeds and consumes diamond (not holy symbol)
    const withSymbol = giveInventoryItem(state, casterId, 'silver_holy_symbol');
    const withDiamond = giveInventoryItem(withSymbol.state, casterId, 'diamond_1000gp');
    state = withDiamond.state;

    const paidRes = validateAndConsumeSpellComponents(state, casterId, revivify, dag.ruleOverrides ?? [], {
      requireDivineFocusItem: true
    });
    expect(paidRes.ok).toBe(true);
    expect(paidRes.consumedItemIds).toContain(withDiamond.itemEntityId);
    const invAfter = getComponent(paidRes.state, casterId, ComponentType.Inventory) as InventoryComponent;
    expect(invAfter.items).not.toContain(withDiamond.itemEntityId);
    expect(invAfter.items).toContain(withSymbol.itemEntityId);

    // SLA exemption bypasses costly material & DF checks
    const slaRes = validateAndConsumeSpellComponents(created.state, casterId, revivify, [], {
      isSpellLikeAbility: true,
      requireDivineFocusItem: true
    });
    expect(slaRes.ok).toBe(true);
  });

  test('B3.2: XP cost expenditure enforces current-level XP floor and Atonement assigns penance', () => {
    initRNG(22102);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const clericCreated = createLiveDnD35eActor(baseState, buildClericDraft('Brother Marcus', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(clericCreated.state, clericCreated.entityId, 'cleric', 9);
    const casterId = clericCreated.entityId;

    // Level 9 XP floor is 36,000 XP; give 36,200 XP (only 200 spare)
    const fighter = getComponent(state, casterId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, casterId, { ...fighter, xp: 36200 });

    const blockedSpend = evaluateAndSpendDnD35eXp(state, casterId, 500, 'Atonement');
    expect(blockedSpend.ok).toBe(false);
    expect(blockedSpend.currentXp - blockedSpend.levelFloorXp).toBe(200);

    // Grant 37,000 XP -> 500 XP spend succeeds, leaving 36,500 XP
    state = addComponent(state, casterId, { ...fighter, xp: 37000 });
    const okSpend = evaluateAndSpendDnD35eXp(state, casterId, 500, 'Atonement');
    expect(okSpend.ok).toBe(true);
    const fighterAfter = getComponent(okSpend.state, casterId, ComponentType.Fighter) as FighterComponent;
    expect(fighterAfter.xp).toBe(36500);

    // Live cast of Atonement onto a fallen paladin with a violated invariant track
    const paladinCreated = createLiveDnD35eActor(
      okSpend.state,
      {
        ...buildClericDraft('Sir Galen', 'pelor', 'LG'),
        classId: 'paladin',
        domains: []
      },
      { isPlayer: false, factionId: 'player', x: 6, y: 5 }
    );
    state = paladinCreated.state;
    const paladinId = paladinCreated.entityId;

    // Violate Sir Galen's live paladin_code_of_conduct track from paladin.json through canonical Tier 1 SPOC
    expect(
      getActorInvariantTracks(state, paladinId).find((t) => t.trackId === 'paladin_code_of_conduct')?.status
    ).toBe('active');
    state = markInvariantTrackViolated(state, paladinId, 'paladin_code_of_conduct', 'Broke paladin code').state;
    expect(
      getActorInvariantTracks(state, paladinId).find((t) => t.trackId === 'paladin_code_of_conduct')?.status
    ).toBe('violated');

    // Give caster holy symbol, 500 gp incense fallback coin, spare XP, and prepare Atonement
    state = giveInventoryItem(state, casterId, 'silver_holy_symbol').state;
    state = giveInventoryItem(state, casterId, 'spell_component_pouch').state;
    state = addEntityCurrency(state, casterId, 200000).state;
    const clericFighter = getComponent(state, casterId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, casterId, { ...clericFighter, xp: 40000 });
    state = hydratePreparedSpellSlot(state, casterId, 'cleric', 'atonement', 5);
    const casterBook = getDnD35EntityData(state, casterId).spellbooksByClass?.['cleric']!;
    const atonementSlot = casterBook.preparedSlots.find((s) => s.preparedSpellId === 'atonement' && !s.expended)!;

    const castRes = executeDnD35eSpellCast(
      state,
      casterId,
      { x: 6, y: 5 },
      { classId: 'cleric', spellId: 'atonement', slotId: atonementSlot.slotId }
    );
    expect(castRes.success).toBe(true);
    const clericXpAfter = (getComponent(castRes.state, casterId, ComponentType.Fighter) as FighterComponent).xp;
    expect(clericXpAfter).toBeLessThan(40000);
    const tracksAfter = getActorInvariantTracks(castRes.state, paladinId);
    expect(tracksAfter.find((t) => t.trackId === 'paladin_code_of_conduct')?.status).toBe('active');
    expect(tracksAfter.find((t) => t.trackId === 'atonement_penance')).toBeDefined();
  });

  test('B3.3: live concentration check on damage, turn maintenance, and voluntary release', () => {
    initRNG(22103);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Lyra', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(created.state, created.entityId, 'cleric', 5);
    const casterId = created.entityId;

    // Begin maintaining a Concentration spell
    state = beginSpellConcentration(state, casterId, {
      castId: 'cast_test_conc_1',
      spellId: 'detect_magic',
      spellLevel: 0,
      spellName: 'Detect Magic',
      sourcePath: 'spell:detect_magic/cast_test_conc_1',
      startedTurn: state.globalTurn,
      maxDurationTurns: 5,
      maintainedFieldIds: [],
      maintainedEntityIds: [],
      maintainedStatusRefs: []
    });
    expect(getDnD35EntityData(state, casterId).activeConcentration?.spellId).toBe('detect_magic');

    // Turn-start tick maintains concentration while within maxDurationTurns
    state = tickActorConcentrationOnTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, casterId);
    expect(getDnD35EntityData(state, casterId).activeConcentration?.spellId).toBe('detect_magic');

    // Turn-start tick expires concentration once maxDurationTurns elapses
    const expiredState = tickActorConcentrationOnTurnStart({ ...state, globalTurn: state.globalTurn + 5 }, casterId);
    expect(getDnD35EntityData(expiredState, casterId).activeConcentration).toBeUndefined();

    // Massive hit (DC = 10 + 200 + 0 = 210) breaks concentration via live damage processor
    const attackerCreated = createLiveDnD35eActor(state, buildClericDraft('Brute', 'pelor', 'CE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 6,
      y: 5
    });
    state = attackerCreated.state;
    const queuedDamageState = addComponent(state, casterId, {
      type: ComponentType.Damage,
      instances: [{ amount: 200, sourceEntityId: attackerCreated.entityId, tags: ['bludgeoning'] }]
    });
    const damagedState = processDnD35eDamage(queuedDamageState);
    // Regardless of survival, huge damage breaks concentration via live processDnD35eDamage
    expect(getDnD35EntityData(damagedState, casterId).activeConcentration).toBeUndefined();

    // Direct concentration check with survivable huge damage on full-HP caster
    const fCaster = getComponent(state, casterId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, casterId, { ...fCaster, hp: 500, maxHp: 500 });
    const concFail = onActorDamagedConcentrationCheck(state, casterId, 120);
    expect(concFail.maintained).toBe(false);
    expect(getDnD35EntityData(concFail.state, casterId).activeConcentration).toBeUndefined();

    // Voluntary release through live dnd35eRulesetContract.resolveUseAbility
    state = beginSpellConcentration(state, casterId, {
      castId: 'cast_test_conc_2',
      spellId: 'detect_magic',
      spellLevel: 0,
      spellName: 'Detect Magic',
      sourcePath: 'spell:detect_magic/cast_test_conc_2',
      startedTurn: state.globalTurn,
      maxDurationTurns: 5,
      maintainedFieldIds: [],
      maintainedEntityIds: [],
      maintainedStatusRefs: []
    });
    const relRes = dnd35eRulesetContract.resolveUseAbility!(state, {
      type: IntentType.UseAbility,
      entityId: casterId,
      effectId: 'dnd35e:release_concentration'
    });
    expect(relRes.success).toBe(true);
    expect(getDnD35EntityData(relRes.state, casterId).activeConcentration).toBeUndefined();
  });
});
