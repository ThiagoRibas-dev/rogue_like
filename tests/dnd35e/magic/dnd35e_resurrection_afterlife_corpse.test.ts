import { describe, expect, test } from 'bun:test';
import { processSelectDialogueOptionIntent } from '../../../src/actions/dialogue.actions.ts';
import { addComponent, getComponent } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import {
  completeDnD35eResurrection,
  resolveDnD35eCorpseCommuneUnit,
  resolveDnD35eResurrectionUnit
} from '../../../src/rulesets/dnd35e/magic/resurrection_resolver.ts';
import { validateDnD35eSystemContentIntegrity } from '../../../src/rulesets/dnd35e/dnd35e_validator.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import type { DnD35SpellEffectUnit } from '../../../src/rulesets/dnd35e/types/system/spell_system.types.ts';
import { resolveCorpseDecayTurns } from '../../../src/systems/corpse.system.ts';
import { processDeathSystem } from '../../../src/systems/death.system.ts';
import { evaluateDeceasedSoulWillingness } from '../../../src/systems/social/deceased_soul_dialogue.ts';
import {
  ComponentType,
  type CorpseComponent,
  type FighterComponent,
  type SocialGraphComponent,
  type TagsComponent
} from '../../../src/types/components.types.ts';
import { UIMode, type EntityId, type GameState } from '../../../src/types/game-state.types.ts';
import { IntentType } from '../../../src/types/intents/intent.enum.ts';
import { buildClericDraft, createLiveDnD35eActor, levelUpActorTo } from '../../_helpers/dnd35e_live.ts';
import { buildGameState, loadCampaignFromDisk } from '../../_helpers/fixtures.ts';

function slayActor(
  stateIn: GameState,
  victimId: EntityId,
  killerId: EntityId,
  options?: { readonly causeOfDeath?: string | undefined }
): GameState {
  let state = addComponent(stateIn, victimId, {
    type: ComponentType.Death,
    killerId,
    causeOfDeath: options?.causeOfDeath ?? 'slain'
  });
  state = processDeathSystem(state);
  return state;
}

function findCorpseForSource(state: GameState, sourceEntityId: EntityId): EntityId | undefined {
  return state.entities.find((id) => {
    const c = getComponent(state, id, ComponentType.Corpse) as CorpseComponent | undefined;
    return c?.sourceEntityId === sourceEntityId;
  });
}

describe('Wave 221A (Task 221A.2): Layered Corpse Decay, Resurrection Suite & Dead-Soul Dialogue', () => {
  test('7-layer priority-ordered resolveCorpseDecayTurns respects default -> notable -> type -> subtype -> template -> explicit', () => {
    initRNG(22120);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);

    const created = createLiveDnD35eActor(baseState, buildClericDraft('Aldric', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 6,
      y: 5
    });
    let state = created.state;
    const victimId = created.entityId;

    // Layer 0: default (200 turns in dnd35e-crypt)
    expect(resolveCorpseDecayTurns(state, victimId)).toBe(200);

    // Layer 1: archived notable actor (144,000 turns)
    expect(resolveCorpseDecayTurns(state, victimId, { isArchivedNotable: true })).toBe(144000);

    // Layer 2: creatureType ('ooze' -> 20 turns overrides notable)
    state = setDnD35EntityData(state, victimId, {
      ...getDnD35EntityData(state, victimId),
      creatureType: 'ooze'
    });
    expect(resolveCorpseDecayTurns(state, victimId, { isArchivedNotable: true })).toBe(20);

    // Layer 3: subtype ('cold' -> 72,000 turns overrides creatureType)
    state = setDnD35EntityData(state, victimId, {
      ...getDnD35EntityData(state, victimId),
      subtypes: ['cold']
    });
    expect(resolveCorpseDecayTurns(state, victimId, { isArchivedNotable: true })).toBe(72000);

    // Layer 4: appliedTemplateIds ('lich' -> 288,000 turns overrides subtype)
    state = setDnD35EntityData(state, victimId, {
      ...getDnD35EntityData(state, victimId),
      appliedTemplateIds: ['lich']
    });
    expect(resolveCorpseDecayTurns(state, victimId, { isArchivedNotable: true })).toBe(288000);

    // Layer 6: explicit decay override ('never' & numeric)
    expect(resolveCorpseDecayTurns(state, victimId, { explicitDecayTurns: 'never' })).toBe(Number.MAX_SAFE_INTEGER);
    expect(resolveCorpseDecayTurns(state, victimId, { explicitDecayTurns: 42 })).toBe(42);
  });

  test('Revivify (<=1 round, -1 HP stable, 0 level loss) & Raise Dead (1 level loss + midpoint XP OR level-1 -2 Con)', () => {
    initRNG(22121);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    const revivifySpell = sys.spells['revivify']!;
    const revivifyUnit = revivifySpell.effectUnits.find(
      (u): u is Extract<DnD35SpellEffectUnit, { type: 'resurrection' }> => u.type === 'resurrection'
    )!;
    const raiseDeadSpell = sys.spells['raise_dead']!;
    const raiseDeadUnit = raiseDeadSpell.effectUnits.find(
      (u): u is Extract<DnD35SpellEffectUnit, { type: 'resurrection' }> => u.type === 'resurrection'
    )!;

    const clericRes = createLiveDnD35eActor(baseState, buildClericDraft('High Priestess', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    let state = levelUpActorTo(clericRes.state, clericRes.entityId, 'cleric', 17);
    const clericId = clericRes.entityId;

    const allyRes = createLiveDnD35eActor(state, buildClericDraft('Sir Roland', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 6,
      y: 5
    });
    state = levelUpActorTo(allyRes.state, allyRes.entityId, 'cleric', 5);
    const allyId = allyRes.entityId;

    const enemyRes = createLiveDnD35eActor(state, buildClericDraft('Crypt Marauder', 'pelor', 'CE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 9,
      y: 5
    });
    state = enemyRes.state;
    const enemyId = enemyRes.entityId;

    // Slay Sir Roland by an enemy -> archives into state.deceasedActors + leaves CorpseComponent (willing soul)
    state = slayActor(state, allyId, enemyId);
    expect(state.deceasedActors?.[allyId]).toBeDefined();
    expect(findCorpseForSource(state, allyId)).toBeDefined();

    // Revivify within 1 round: restores at -1 HP stable, 0 level loss, no soul willingness check
    const revivifyState = resolveDnD35eResurrectionUnit({
      state,
      casterId: clericId,
      casterLevel: 17,
      targetPos: { x: 6, y: 5, z: 0 },
      spell: revivifySpell,
      unit: revivifyUnit
    });
    expect(revivifyState.deceasedActors?.[allyId]).toBeUndefined();
    const rolandFighter = getComponent(revivifyState, allyId, ComponentType.Fighter) as FighterComponent;
    expect(rolandFighter.hp).toBe(-1);
    const rolandDnd = getDnD35EntityData(revivifyState, allyId);
    expect(rolandDnd.tracks.reduce((acc, t) => acc + t.levels, 0)).toBe(5);
    expect(rolandDnd.isStable).toBe(true);

    // Raise Dead on same archived state (after advancing 5 turns so Revivify would have expired): loses 1 level (5 -> 4), XP midpoint of level 4 (8000 XP), 1 HP/HD (4 HP)
    const laterState: GameState = { ...state, globalTurn: state.globalTurn + 5 };
    const raisedState = resolveDnD35eResurrectionUnit({
      state: laterState,
      casterId: clericId,
      casterLevel: 17,
      targetPos: { x: 6, y: 5, z: 0 },
      spell: raiseDeadSpell,
      unit: raiseDeadUnit
    });
    expect(raisedState.deceasedActors?.[allyId]).toBeUndefined();
    const raisedDnd = getDnD35EntityData(raisedState, allyId);
    expect(raisedDnd.tracks.reduce((acc, t) => acc + t.levels, 0)).toBe(4);
    const raisedFighter = getComponent(raisedState, allyId, ComponentType.Fighter) as FighterComponent;
    expect(raisedFighter.xp).toBe(8000);
    expect(raisedFighter.hp).toBe(4);

    // Level-1 victim raised by Raise Dead loses 2 Constitution instead of a level
    const lvl1Res = createLiveDnD35eActor(laterState, buildClericDraft('Squire Pip', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 7,
      y: 5
    });
    const conBefore = getDnD35EntityData(lvl1Res.state, lvl1Res.entityId).abilityScores!.con.base!;
    const pipDead = slayActor(lvl1Res.state, lvl1Res.entityId, enemyId);
    const pipRaised = completeDnD35eResurrection(pipDead, {
      casterEntityId: clericId,
      deceasedEntityId: lvl1Res.entityId,
      spellId: 'raise_dead',
      casterLevel: 17,
      targetPos: { x: 7, y: 5, z: 0 }
    });
    const conAfter = getDnD35EntityData(pipRaised, lvl1Res.entityId).abilityScores!.con.base!;
    expect(conAfter).toBe(conBefore - 2);
  });

  test('Resurrection (death-effect victim), True Resurrection (no remains), Reincarnate (new body), Unwilling Soul Dialogue & Speak with Dead', () => {
    initRNG(22122);
    const campaign = loadCampaignFromDisk('dnd35e-crypt');
    const baseState = buildGameState(campaign);
    const sys = getDnD35SystemContent(campaign)!;

    const raiseDeadSpell = sys.spells['raise_dead']!;
    const raiseDeadUnit = raiseDeadSpell.effectUnits.find(
      (u): u is Extract<DnD35SpellEffectUnit, { type: 'resurrection' }> => u.type === 'resurrection'
    )!;
    const resurrectionSpell = sys.spells['resurrection']!;
    const resurrectionUnit = resurrectionSpell.effectUnits.find(
      (u): u is Extract<DnD35SpellEffectUnit, { type: 'resurrection' }> => u.type === 'resurrection'
    )!;
    const speakDeadSpell = sys.spells['speak_with_dead']!;
    const speakDeadUnit = speakDeadSpell.effectUnits.find(
      (u): u is Extract<DnD35SpellEffectUnit, { type: 'corpse_commune' }> => u.type === 'corpse_commune'
    )!;

    const clericRes = createLiveDnD35eActor(baseState, buildClericDraft('Archcleric', 'pelor', 'LG'), {
      isPlayer: true,
      x: 5,
      y: 5
    });
    const state = levelUpActorTo(clericRes.state, clericRes.entityId, 'cleric', 17);
    const clericId = clericRes.entityId;

    // 1. Death-effect victim: blocked by Raise Dead, revived at full HP by Resurrection
    const victimRes = createLiveDnD35eActor(state, buildClericDraft('Kaelen', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 6,
      y: 5
    });
    let vState = levelUpActorTo(victimRes.state, victimRes.entityId, 'cleric', 4);
    const kaelenId = victimRes.entityId;
    const intBefore = getDnD35EntityData(vState, kaelenId).abilityScores?.int.base ?? 12;
    const wisBefore = getDnD35EntityData(vState, kaelenId).abilityScores?.wis.base ?? 18;
    const slayerRes = createLiveDnD35eActor(vState, buildClericDraft('Death Knight', 'pelor', 'CE'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 9,
      y: 5
    });
    const preDeathState = slayerRes.state;
    vState = slayActor(preDeathState, kaelenId, slayerRes.entityId, { causeOfDeath: 'death_effect' });

    const blockedRaise = resolveDnD35eResurrectionUnit({
      state: vState,
      casterId: clericId,
      casterLevel: 17,
      targetPos: { x: 6, y: 5, z: 0 },
      spell: raiseDeadSpell,
      unit: raiseDeadUnit
    });
    // Still deceased because Raise Dead cannot revive death-effect victims
    expect(blockedRaise.deceasedActors?.[kaelenId]).toBeDefined();

    const resurrected = resolveDnD35eResurrectionUnit({
      state: vState,
      casterId: clericId,
      casterLevel: 17,
      targetPos: { x: 6, y: 5, z: 0 },
      spell: resurrectionSpell,
      unit: resurrectionUnit
    });
    expect(resurrected.deceasedActors?.[kaelenId]).toBeUndefined();
    const resFighter = getComponent(resurrected, kaelenId, ComponentType.Fighter) as FighterComponent;
    expect(resFighter.hp).toBe(resFighter.maxHp);
    const resGraph = getComponent(resurrected, kaelenId, ComponentType.SocialGraph) as SocialGraphComponent | undefined;
    expect(resGraph?.edges[String(clericId)]?.opinionModifiers.some((m) => m.modifierId === 'resurrected_by')).toBe(
      true
    );

    // 2. True Resurrection restores with NO corpse required & 0 level loss
    const trueResState = completeDnD35eResurrection(vState, {
      casterEntityId: clericId,
      deceasedEntityId: kaelenId,
      spellId: 'true_resurrection',
      casterLevel: 17,
      targetPos: { x: 6, y: 5, z: 0 }
    });
    expect(trueResState.deceasedActors?.[kaelenId]).toBeUndefined();
    expect(getDnD35EntityData(trueResState, kaelenId).tracks.reduce((acc, t) => acc + t.levels, 0)).toBe(4);

    // 3. Reincarnate swaps physical race & physical traits while preserving mental ability scores and clearing Wave 221A transient spell states
    const dirtyPreDeath = setDnD35EntityData(preDeathState, kaelenId, {
      ...getDnD35EntityData(preDeathState, kaelenId),
      planarPhase: 'ethereal',
      planarPhaseExpiresTurn: 999,
      srSuppressedUntilTurn: 999
    });
    const normalDeathState = slayActor(dirtyPreDeath, kaelenId, slayerRes.entityId);
    const reincState = completeDnD35eResurrection(normalDeathState, {
      casterEntityId: clericId,
      deceasedEntityId: kaelenId,
      spellId: 'reincarnate',
      casterLevel: 17,
      targetPos: { x: 6, y: 5, z: 0 }
    });
    expect(reincState.deceasedActors?.[kaelenId]).toBeUndefined();
    const reincDnd = getDnD35EntityData(reincState, kaelenId);
    expect(reincDnd.abilityScores?.int.base).toBe(intBefore);
    expect(reincDnd.abilityScores?.wis.base).toBe(wisBefore);
    expect(reincDnd.planarPhase).toBeUndefined();
    expect(reincDnd.srSuppressedUntilTurn).toBeUndefined();
    const expectedNewRace = sys.races[reincDnd.raceId!]!;
    expect(reincDnd.sizeCategory).toBe(expectedNewRace.size);
    expect(reincDnd.movementModes?.land).toBe(expectedNewRace.movementModes?.land ?? expectedNewRace.baseLandSpeedFt);
    const reincTags = (getComponent(reincState, kaelenId, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
    expect(reincTags).toContain(`race:${reincDnd.raceId}`);
    expect(reincTags).toContain(`size:${expectedNewRace.size}`);

    // 4. Hesitant/grudge soul opens M205 UIMode.Dialogue (`resurrection_negotiation`)
    const rivalRes = createLiveDnD35eActor(state, buildClericDraft('Reluctant Rival', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'player',
      x: 7,
      y: 5
    });
    let rState = rivalRes.state;
    const rivalId = rivalRes.entityId;
    rState = addComponent(rState, rivalId, {
      type: ComponentType.SocialGraph,
      edges: {
        [String(clericId)]: {
          targetEntityId: clericId,
          axes: { affection: 30 },
          opinionModifiers: [],
          bonds: [],
          lastInteractionTurn: rState.globalTurn
        }
      }
    } satisfies SocialGraphComponent);
    rState = slayActor(rState, rivalId, clericId);

    const willingness = evaluateDeceasedSoulWillingness(rState, clericId, rivalId);
    expect(willingness.disposition).toBe('hesitant');

    const dlgState = resolveDnD35eResurrectionUnit({
      state: rState,
      casterId: clericId,
      casterLevel: 17,
      targetPos: { x: 7, y: 5, z: 0 },
      spell: raiseDeadSpell,
      unit: raiseDeadUnit
    });
    expect(dlgState.uiMode).toBe(UIMode.Dialogue);
    expect(dlgState.activeDialogue?.deceasedSoulContext?.mode).toBe('resurrection_negotiation');

    // 5. Speak with Dead opens `corpse_commune` M205 dialogue, answers question, and stamps 7-day cooldown
    const communeState = resolveDnD35eCorpseCommuneUnit({
      state: rState,
      casterId: clericId,
      casterLevel: 10,
      saveDc: 20,
      targetPos: { x: 7, y: 5, z: 0 },
      spell: speakDeadSpell,
      unit: speakDeadUnit
    });
    expect(communeState.uiMode).toBe(UIMode.Dialogue);
    expect(communeState.activeDialogue?.deceasedSoulContext?.mode).toBe('corpse_commune');
    const qBudgetBefore = communeState.activeDialogue!.deceasedSoulContext!.questionsRemaining!;
    expect(qBudgetBefore).toBe(5);
    const afterQuestion = processSelectDialogueOptionIntent(communeState, {
      type: IntentType.SelectDialogueOption,
      entityId: clericId,
      optionId: 'ask_who_killed_you'
    }).state;
    expect(afterQuestion.activeDialogue?.deceasedSoulContext?.questionsRemaining).toBe(qBudgetBefore - 1);
    const corpseId = findCorpseForSource(afterQuestion, rivalId)!;
    const corpseAfter = getComponent(afterQuestion, corpseId, ComponentType.Corpse) as CorpseComponent;
    expect(corpseAfter.lastSpokenWithTurn).toBe(afterQuestion.globalTurn);

    // Second Speak with Dead within 7-day cooldown is blocked
    const closedAfterCommune: GameState = { ...afterQuestion, uiMode: UIMode.Game, activeDialogue: undefined };
    const blockedCommune = resolveDnD35eCorpseCommuneUnit({
      state: closedAfterCommune,
      casterId: clericId,
      casterLevel: 10,
      casterAbilityMod: 4,
      targetPos: { x: 7, y: 5, z: 0 },
      spell: speakDeadSpell,
      unit: speakDeadUnit
    });
    expect(blockedCommune.uiMode).toBe(UIMode.Game);

    // 6. Speak with Dead rejects construct corpses
    const constructRes = createLiveDnD35eActor(state, buildClericDraft('Golem Shell', 'pelor', 'LG'), {
      isPlayer: false,
      factionId: 'monsters',
      x: 8,
      y: 5
    });
    const constructDnd = getDnD35EntityData(constructRes.state, constructRes.entityId);
    const constructReady = setDnD35EntityData(constructRes.state, constructRes.entityId, {
      ...constructDnd,
      creatureType: 'construct'
    });
    const deadConstruct = slayActor(constructReady, constructRes.entityId, clericId);
    const blockedConstructCommune = resolveDnD35eCorpseCommuneUnit({
      state: deadConstruct,
      casterId: clericId,
      casterLevel: 10,
      targetPos: { x: 8, y: 5, z: 0 },
      spell: speakDeadSpell,
      unit: speakDeadUnit
    });
    expect(blockedConstructCommune.uiMode).toBe(UIMode.Game);

    // 7. Validator detects unknown raceId and missing d100 coverage in reincarnateTables
    const brokenSys = {
      ...sys,
      reincarnateTables: {
        broken_table: {
          id: 'broken_table',
          name: 'Broken Table',
          entries: [
            {
              minRoll: 1,
              maxRoll: 50,
              raceId: 'nonexistent_race_xyz',
              label: 'Missing Race',
              physicalMods: { str: 0, dex: 0, con: 0 }
            }
          ]
        }
      }
    };
    const valErrors = validateDnD35eSystemContentIntegrity(brokenSys);
    expect(valErrors.some((e) => e.message.includes('nonexistent_race_xyz'))).toBe(true);
    expect(valErrors.some((e) => e.message.includes('missing d100 roll coverage'))).toBe(true);
  });
});
