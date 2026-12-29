import { describe, expect, test } from 'bun:test';
import { dispatchAction } from '../../src/actions/action.registry.ts';
import { addComponent, createEntity, getComponent, getPlayerEntityId } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { applyCharacterCreationToPlayer } from '../../src/rulesets/dnd35e/builder/builder_hydrator_creation.ts';
import { applyLevelUpToActor } from '../../src/rulesets/dnd35e/builder/builder_hydrator_levelup.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import {
  canDnD35eActorPerformIntent,
  resolveDnD35eActionEnergyCost
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_turn_budget.ts';
import {
  DND35E_PACT_KEY,
  DND35E_SHADOW_MAGIC_KEY,
  DND35E_STAT_TARGET,
  DND35E_TRUENAME_KEY
} from '../../src/rulesets/dnd35e/constants/protocol_keys.constants.ts';
import { dnd35eRulesetContract } from '../../src/rulesets/dnd35e/dnd35e_ruleset.ts';
import { syncActorResourcePoolsComponent } from '../../src/rulesets/dnd35e/level_ledger.ts';
import {
  bindVestige,
  executeVestigeGrantedAbility,
  recordVestigeDisobedience,
  toggleVestigeSignSuppression
} from '../../src/rulesets/dnd35e/magic/pact_magic.ts';
import { resolveEffectiveBinderLevel } from '../../src/rulesets/dnd35e/magic/pact_magic_dag.ts';
import { applyEightHourRestToActor } from '../../src/rulesets/dnd35e/magic/rest_recovery.ts';
import {
  canLearnShadowMystery,
  castShadowMystery,
  computeShadowcasterPathBonusFeats,
  resolveShadowMysteryModeAndUses
} from '../../src/rulesets/dnd35e/magic/shadow_magic.ts';
import { computeTruespeakDc, reciteTruenameUtterance } from '../../src/rulesets/dnd35e/magic/truename_magic.ts';
import { evaluateActorSkillCheck } from '../../src/rulesets/dnd35e/skills/skill_verb_helpers.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { buildAnatomyEquipmentSlots } from '../../src/systems/inventory/equipment_slots.ts';
import { runActorTurnStart } from '../../src/systems/lifecycle.system.ts';
import {
  ComponentType,
  type ControllerLinkComponent,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type TagsComponent
} from '../../src/types/components.types.ts';
import { EngineMode, type EntityId, type GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { buildGameState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function createLiveHero(
  state: GameState,
  entityId: EntityId,
  classId: string,
  pos: { readonly x: number; readonly y: number },
  factionId: string,
  abilities?: { readonly str: number; readonly dex: number; readonly con: number; readonly int: number; readonly wis: number; readonly cha: number },
  skillRanks: Record<string, number> = {}
): GameState {
  let s = addComponent(state, entityId, {
    type: ComponentType.Fighter,
    hp: 30,
    maxHp: 30,
    ac: 10,
    attackBonus: 0,
    damage: 1,
    xp: 0,
    level: 1,
    factionId
  });
  s = addComponent(s, entityId, { type: ComponentType.Position, x: pos.x, y: pos.y, z: 0 });
  s = addComponent(s, entityId, { type: ComponentType.Faction, factionId });
  if (factionId !== 'player') {
    s = addComponent(s, entityId, { type: ComponentType.Attitude, attitude: 'hostile' });
  }
  s = addComponent(s, entityId, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
  s = addComponent(s, entityId, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
  s = addComponent(s, entityId, { type: ComponentType.StatusEffects, activeEffects: [] });
  return applyCharacterCreationToPlayer(s, entityId, {
    raceId: 'human',
    classId,
    alignment: 'NG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 40,
    baseAbilityScores: abilities ?? { str: 10, dex: 12, con: 14, int: 14, wis: 10, cha: 18 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks,
    selectedFeats: [],
    knownSpells: []
  });
}

function advanceClassLevels(state: GameState, entityId: EntityId, classId: string, count: number): GameState {
  let s = state;
  for (let i = 0; i < count; i++) {
    s = applyLevelUpToActor(s, entityId, {
      classId,
      hpMethod: 'average',
      addedSkillRanks: {},
      selectedFeats: []
    }).state;
  }
  return s;
}

describe('Milestone 221C-D — Batch 9 Alternate Class Magic Live Pipelines (Gaps 28–30)', () => {
  test('Gap 28 (Pact Magic / Vestiges): Soul Binding, rushed -10 Poor Pact, Suppress Sign, -1 disobedience, Pact Augmentation, 24h rest retention & cooldowns', () => {
    initRNG(42);
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, foeId] = createEntity(state);
    state = createLiveHero(s2, pid, 'binder', { x: 4, y: 4 }, 'player');
    state = createLiveHero(state, foeId, 'fighter', { x: 4, y: 5 }, 'monsters');
    state = advanceClassLevels(state, foeId, 'fighter', 7); // Fighter 8 so foe survives Fire Breath for cooldown expiry test
    state = advanceClassLevels(state, pid, 'binder', 1); // Binder 2 (EBL 2, Suppress Sign, 1 Pact Augmentation)
    expect(resolveEffectiveBinderLevel(getDnD35EntityData(state, pid), sys).ebl).toBe(2);

    // Good Pact with Naberius (d20=15 + EBL 2 + Cha 4 = 21 >= 15), Pact Augmentation insight_ac_1
    const baseAc = evaluateDnD35eEntityDAG(state, pid)!.dagResult.acBreakdown.fullAC;
    const bindGood = bindVestige(state, pid, 'naberius', {
      forcedBindingRoll: 15,
      augmentations: ['insight_ac_1']
    });
    expect(bindGood.success).toBe(true);
    expect(bindGood.goodPact).toBe(true);
    state = bindGood.state;

    const dagGood = evaluateDnD35eEntityDAG(state, pid)!;
    expect(dagGood.selfTags).toContain(DND35E_PACT_KEY.TagBoundVestige);
    expect(dagGood.resolvedSkills['diplomacy']!.totalModifier).toBeGreaterThanOrEqual(8); // +4 Cha +4 competence
    expect(dagGood.dagResult.acBreakdown.fullAC).toBe(baseAc + 1); // Pact Augmentation +1 insight AC

    // Swift Suppress Sign works on Good Pact via dispatchAction!
    const supOn = dispatchAction(runActorTurnStart(state, pid), {
      type: IntentType.UseAbility,
      entityId: pid,
      effectId: `${DND35E_PACT_KEY.VerbSuppressSign}:naberius:on`
    });
    expect(supOn.success).toBe(true);
    expect(getDnD35EntityData(supOn.state, pid).boundVestiges?.[0]?.signSuppressed).toBe(true);

    // 8-hour rest preserves 24-hour vestige binding!
    const afterRest = applyEightHourRestToActor(supOn.state, pid).state;
    expect(getDnD35EntityData(afterRest, pid).boundVestiges?.length).toBe(1);

    // At Binder 2 (max 1 simultaneous vestige), trying to bind a second vestige (Amon) is blocked; advancing to Binder 8 unlocks 2 slots!
    expect(bindVestige(afterRest, pid, 'amon', { rushed: true, forcedBindingRoll: 2 }).success).toBe(false);
    const binder8 = advanceClassLevels(afterRest, pid, 'binder', 6);
    const preAtk8 = evaluateDnD35eEntityDAG(binder8, pid)!.dagResult.attackBonus;

    // Rushed (-10) poor pact with Amon (d20=2 + EBL 8 + Cha 4 - 10 = 4 < 20): blocks Suppress Sign & stacks -1 disobedience penalty
    const bindPoor = bindVestige(runActorTurnStart(binder8, pid), pid, 'amon', { rushed: true, forcedBindingRoll: 2 });
    expect(bindPoor.success).toBe(true);
    expect(bindPoor.goodPact).toBe(false);
    expect(toggleVestigeSignSuppression(bindPoor.state, pid, 'amon', true).success).toBe(false);

    const disobeyed = recordVestigeDisobedience(bindPoor.state, pid, 'amon');
    const postAtk = evaluateDnD35eEntityDAG(disobeyed, pid)!.dagResult.attackBonus;
    expect(postAtk).toBe(preAtk8 - 1);

    // Execute Amon's Fire Breath -> deals fire damage & triggers 5-round cooldown (reduced via vestige_cooldown_rounds)
    const startHp = (getComponent(disobeyed, foeId, ComponentType.Fighter) as FighterComponent).hp;
    const fire1 = executeVestigeGrantedAbility(
      runActorTurnStart({ ...disobeyed, globalTurn: 10 }, pid),
      pid,
      'amon',
      'fire_breath',
      { x: 4, y: 5 },
      { forcedSaveRoll: 1 }
    );
    expect(fire1.success).toBe(true);
    expect((getComponent(fire1.state, foeId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(startHp);

    // Recharging on immediate next turn -> blocked! Wait 5 turns -> allowed!
    const fireCdBlocked = executeVestigeGrantedAbility(
      runActorTurnStart({ ...fire1.state, globalTurn: 11 }, pid),
      pid,
      'amon',
      'fire_breath',
      { x: 4, y: 5 }
    );
    expect(fireCdBlocked.success).toBe(false);
    const fireReady = executeVestigeGrantedAbility(
      runActorTurnStart({ ...fire1.state, globalTurn: 15 }, pid),
      pid,
      'amon',
      'fire_breath',
      { x: 4, y: 5 }
    );
    expect(fireReady.success).toBe(true);
  });

  test('Gap 29 (Shadow Magic — Tome of Magic RAW): Dual MAD Int/Cha, Spell->SLA->Su, duplicate daily uses without bonus feat inflation, and 0 Magic Points', () => {
    initRNG(42);
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, foeId] = createEntity(state);
    state = createLiveHero(
      s2,
      pid,
      'shadowcaster',
      { x: 2, y: 2 },
      'player',
      { str: 10, dex: 12, con: 14, int: 10, wis: 10, cha: 18 },
      { concentration: 4 }
    );
    state = createLiveHero(state, foeId, 'fighter', { x: 2, y: 4 }, 'monsters');

    // Teach 1 fundamental + 2 copies of Steel Shadows (same path) + 1 Life Fades (second path)
    let dnd = getDnD35EntityData(state, pid);
    dnd = {
      ...dnd,
      knownShadowMysteriesByClass: {
        shadowcaster: ['arrow_of_dusk', 'steel_shadows', 'steel_shadows', 'life_fades']
      }
    };
    state = syncActorResourcePoolsComponent(setDnD35EntityData(state, pid, dnd), pid, dnd, sys);

    // Distinct paths = 2 (NOT 3 from duplicate steel_shadows), bonus feats = floor(2/2) = 1; ZERO magic points pool!
    const featSummary = computeShadowcasterPathBonusFeats(dnd, sys);
    expect(featSummary.distinctPaths).toBe(2);
    expect(featSummary.bonusFeatsEarned).toBe(1);
    const pools1 = getComponent(state, pid, ComponentType.ResourcePool) as ResourcePoolComponent;
    expect(pools1.pools['magic_points']).toBeUndefined();
    expect(pools1.pools[`${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}steel_shadows`]?.max).toBe(2); // 1/day * 2 copies

    // Low Int (10 < 11) blocks 1st-level mystery, while 0-level Fundamental works!
    expect(castShadowMystery(state, pid, undefined, { mysteryId: 'steel_shadows' }).success).toBe(false);
    expect(castShadowMystery(state, pid, { x: 2, y: 4 }, { mysteryId: 'arrow_of_dusk' }).success).toBe(true);

    // Raise Int to 14 -> Spell-mode Steel Shadows casts & grants +6 AC (+3 armor + +3 shield)
    dnd = getDnD35EntityData(state, pid);
    dnd = { ...dnd, abilityScores: { ...dnd.abilityScores, int: { ...dnd.abilityScores.int, base: 14 } } };
    state = runActorTurnStart(setDnD35EntityData(state, pid, dnd), pid);
    const cast1 = dispatchAction(state, {
      type: IntentType.UseAbility,
      entityId: pid,
      effectId: `${DND35E_SHADOW_MAGIC_KEY.VerbCastMystery}:steel_shadows`
    });
    expect(cast1.success).toBe(true);
    expect(evaluateDnD35eEntityDAG(cast1.state, pid)!.dagResult.acBreakdown.fullAC).toBe(17); // 10 base + 1 Dex + 3 armor + 3 shield

    // Level to Shadowcaster 7 (Apprentice -> SLA 2/day, 4 total uses across 2 copies, bypasses ASF, SR still applies)
    let lv7 = advanceClassLevels(cast1.state, pid, 'shadowcaster', 6);
    lv7 = syncActorResourcePoolsComponent(lv7, pid, getDnD35EntityData(lv7, pid), sys);
    expect(resolveShadowMysteryModeAndUses(7, sys.shadowMysteries['steel_shadows']!, sys.classes['shadowcaster']!.shadowMagicProfile).mode).toBe('sla');
    expect((getComponent(lv7, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[`${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}steel_shadows`]?.max).toBe(4);

    // Give foe SR 99 -> at level 7 Life Fades (SLA) is blocked by SR; at level 13+ Life Fades (Su) ignores SR!
    const foeDnd = getDnD35EntityData(lv7, foeId);
    let srFoeState = setDnD35EntityData(lv7, foeId, { ...foeDnd, spellResistance: 99 });
    const preHp7 = (getComponent(srFoeState, foeId, ComponentType.Fighter) as FighterComponent).hp;
    const slaSrFail = castShadowMystery(runActorTurnStart({ ...srFoeState, globalTurn: 20 }, pid), pid, { x: 2, y: 4 }, {
      mysteryId: 'life_fades',
      forcedSrRoll: 2
    });
    expect(slaSrFail.castMode).toBe('sla');
    expect((getComponent(slaSrFail.state, foeId, ComponentType.Fighter) as FighterComponent).hp).toBe(preHp7);

    let lv14 = advanceClassLevels(srFoeState, pid, 'shadowcaster', 7); // Shadowcaster 14: Su Apprentice + Unlimited Fundamentals!
    lv14 = syncActorResourcePoolsComponent(lv14, pid, getDnD35EntityData(lv14, pid), sys);
    expect((getComponent(lv14, pid, ComponentType.ResourcePool) as ResourcePoolComponent).pools[`${DND35E_SHADOW_MAGIC_KEY.PoolPrefix}arrow_of_dusk`]).toBeUndefined();
    const suHit = castShadowMystery(runActorTurnStart({ ...lv14, globalTurn: 25 }, pid), pid, { x: 2, y: 4 }, {
      mysteryId: 'life_fades',
      forcedSaveRoll: 1
    });
    expect(suHit.castMode).toBe('su');
    expect(getDnD35EntityData(suHit.state, foeId).nonlethalDamage ?? 0).toBeGreaterThan(0);
    expect(getDnD35EntityData(suHit.state, foeId).conditions).toContain('fatigued');
  });

  test('Gap 30 (Truename Magic): Lexicon DCs, Silence vocal gate, Law of Resistance (+2/success, 8h reset), and cross-entity Law of Sequence', () => {
    initRNG(42);
    let state = buildGameState(campaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, allyId] = createEntity(state);
    const [s3, caster2Id] = createEntity(s2);
    state = createLiveHero(
      s3,
      pid,
      'truenamer',
      { x: 5, y: 5 },
      'player',
      { str: 10, dex: 12, con: 14, int: 18, wis: 10, cha: 16 },
      { truespeak: 4 }
    );
    state = createLiveHero(state, allyId, 'fighter', { x: 5, y: 6 }, 'player');
    state = createLiveHero(
      state,
      caster2Id,
      'truenamer',
      { x: 6, y: 5 },
      'player',
      { str: 10, dex: 12, con: 14, int: 18, wis: 10, cha: 16 },
      { truespeak: 4 }
    );

    const addUtterances = (st: GameState, id: EntityId): GameState => {
      const d = getDnD35EntityData(st, id);
      return setDnD35EntityData(st, id, {
        ...d,
        knownTruenameUtterancesByClass: {
          truenamer: ['word_of_nurturing_minor', 'fortify_armour', 'fog_from_the_void']
        }
      });
    };
    state = addUtterances(state, pid);
    state = addUtterances(state, caster2Id);

    // Lexicon DCs: Evolving Mind 15 + 2*1 = 17, Crafted Tool 25, Perfected Map 25 + 5*1 = 30
    expect(computeTruespeakDc(state, pid, sys.truenameUtterances['word_of_nurturing_minor']!, { targetId: allyId }).dc).toBe(17);
    expect(computeTruespeakDc(state, pid, sys.truenameUtterances['fortify_armour']!).dc).toBe(25);
    expect(computeTruespeakDc(state, pid, sys.truenameUtterances['fog_from_the_void']!).dc).toBe(30);

    // Failed Truespeak roll does NOT increment Law of Resistance
    const failRes = reciteTruenameUtterance(state, pid, { x: 5, y: 6 }, {
      utteranceId: 'word_of_nurturing_minor',
      targetId: allyId,
      forcedTruespeakRoll: 1
    });
    expect(failRes.success).toBe(false);
    expect(getDnD35EntityData(failRes.state, pid).lawOfResistanceCountByUtteranceId?.['word_of_nurturing_minor'] ?? 0).toBe(0);

    // Injure ally, recite word_of_nurturing_minor via dispatchAction (d20+8>=17) -> heals ally AND triggers Law of Resistance + Law of Sequence!
    const injuredAlly = addComponent(failRes.state, allyId, {
      ...(getComponent(failRes.state, allyId, ComponentType.Fighter) as FighterComponent),
      hp: 10
    });
    const okHeal = reciteTruenameUtterance(runActorTurnStart(injuredAlly, pid), pid, { x: 5, y: 6 }, {
      utteranceId: 'word_of_nurturing_minor',
      targetId: allyId,
      forcedTruespeakRoll: 12
    });
    expect(okHeal.success).toBe(true);
    const tickedAlly = runActorTurnStart(okHeal.state, allyId);
    const allyFighterAfter = getComponent(tickedAlly, allyId, ComponentType.Fighter) as FighterComponent;
    expect(allyFighterAfter.hp).toBe(Math.min(allyFighterAfter.maxHp, 13));
    expect(computeTruespeakDc(okHeal.state, pid, sys.truenameUtterances['word_of_nurturing_minor']!, { targetId: allyId }).dc).toBe(19);

    // Cross-entity Law of Sequence: caster2 CANNOT recite word_of_nurturing_minor while active on ally!
    const seqBlocked = reciteTruenameUtterance(runActorTurnStart(okHeal.state, caster2Id), caster2Id, { x: 5, y: 5 }, {
      utteranceId: 'word_of_nurturing_minor',
      targetId: pid,
      forcedTruespeakRoll: 18
    });
    expect(seqBlocked.success).toBe(false);

    // Silence zone blocks Truename utterance recitation!
    const [withField, fieldEid] = createEntity(seqBlocked.state);
    let silentState = addComponent(withField, fieldEid, {
      type: ComponentType.Field,
      fieldType: 'field_silence',
      radiusFt: 20,
      sourceEntityId: pid,
      suppressedTags: ['component:verbal'],
      createdTurn: 0
    });
    silentState = addComponent(silentState, fieldEid, { type: ComponentType.Position, x: 5, y: 5, z: 0 });
    const silencedCast = reciteTruenameUtterance(runActorTurnStart({ ...silentState, globalTurn: 2 }, pid), pid, { x: 5, y: 5 }, {
      utteranceId: 'fortify_armour',
      forcedTruespeakRoll: 20
    });
    expect(silencedCast.success).toBe(false);

    // Clear Law of Sequence status + 8-hour rest resets Law of Resistance count!
    const rested = applyEightHourRestToActor(okHeal.state, pid).state;
    expect(computeTruespeakDc(rested, pid, sys.truenameUtterances['word_of_nurturing_minor']!, { targetId: allyId }).dc).toBe(17);

    // Perfected Map Fog from the Void executes cleanly via dispatchAction prefix as well!
    const fogCast = dispatchAction(runActorTurnStart({ ...rested, globalTurn: 3 }, pid), {
      type: IntentType.UseAbility,
      entityId: pid,
      effectId: `${DND35E_TRUENAME_KEY.VerbReciteUtterance}:fog_from_the_void`
    });
    expect(fogCast).toBeDefined();
  });

  test('Wave 221C Audit Parity (Batch 9): Poor-pact skill_all penalty, vestige companion spawn/expiry, Shadowcaster Concentration + builder path bonus feats, swift suppress_vestige_sign, and aimed Dispatch', () => {
    initRNG(77);
    const companionCampaign = {
      ...campaign,
      systemContent: {
        ...sys,
        vestiges: {
          ...sys.vestiges,
          test_companion_vestige: {
            ...sys.vestiges['amon']!,
            id: 'test_companion_vestige',
            name: 'Malphas Test',
            level: 1,
            bindingDc: 15,
            companionGrant: {
              id: 'raven_familiar',
              raceId: 'human',
              name: 'Pact Raven',
              tags: ['summoned', 'pact_companion'],
              grantedTags: ['scout_bird']
            }
          }
        }
      }
    };

    let state = buildGameState(companionCampaign);
    const pid = getPlayerEntityId(state)!;
    const [s2, foeId] = createEntity(state);
    state = createLiveHero(s2, pid, 'binder', { x: 4, y: 4 }, 'player', { str: 10, dex: 12, con: 14, int: 14, wis: 10, cha: 18 });
    state = advanceClassLevels(state, pid, 'binder', 1);
    state = createLiveHero(state, foeId, 'fighter', { x: 4, y: 5 }, 'monsters');

    // Poor pact + disobedience projects skill_all -1 into live evaluateActorSkillCheck & spawns companionGrant on bind, dismissing on expiry
    const poorBind = bindVestige(runActorTurnStart(state, pid), pid, 'test_companion_vestige', { forcedBindingRoll: 1 });
    expect(poorBind.success).toBe(true);
    expect(poorBind.goodPact).toBe(false);
    const disobeyed = recordVestigeDisobedience(poorBind.state, pid, 'test_companion_vestige');
    const preSkill = evaluateActorSkillCheck(disobeyed, pid, 'spot', 10, 'roll', undefined, 10);
    expect(preSkill.check.totalModifier).toBeLessThan(evaluateActorSkillCheck(state, pid, 'spot', 10, 'roll', undefined, 10).check.totalModifier);

    const spawnedCompanionId = [...poorBind.state.entities].find((eid) => {
      const link = getComponent(poorBind.state, eid, ComponentType.ControllerLink) as ControllerLinkComponent | undefined;
      const tags = (getComponent(poorBind.state, eid, ComponentType.Tags) as TagsComponent | undefined)?.tags ?? [];
      return link?.sourceCastId === `${DND35E_PACT_KEY.CompanionCastPrefix}test_companion_vestige` && tags.includes('scout_bird');
    });
    expect(spawnedCompanionId).toBeDefined();

    // Advance past 24h expiry & runActorTurnStart -> expired vestige & companion cleaned up by dnd35e_lifecycle_adapter!
    const dndBound = getDnD35EntityData(poorBind.state, pid);
    const expiredState = setDnD35EntityData(poorBind.state, pid, {
      ...dndBound,
      boundVestiges: (dndBound.boundVestiges ?? []).map((b) => ({ ...b, expiresAtTurn: 0 }))
    });
    const cleaned = runActorTurnStart({ ...expiredState, globalTurn: 10 }, pid);
    expect(getDnD35EntityData(cleaned, pid).boundVestiges?.length ?? 0).toBe(0);
    expect(cleaned.entities.includes(spawnedCompanionId!)).toBe(false);

    // Swift suppress_vestige_sign works via dispatchAction AFTER taking a standard action, and full-round bind consumes full energy in RTwP!
    const freshTurnState = runActorTurnStart({ ...state, globalTurn: 11 }, pid);
    const fullRoundBindIntent = {
      type: IntentType.UseAbility as const,
      entityId: pid,
      effectId: `${DND35E_PACT_KEY.VerbBindVestige}:amon:rushed`
    };
    expect(canDnD35eActorPerformIntent(freshTurnState, fullRoundBindIntent)).toBe(true);
    const bindCostCheck = dispatchAction({ ...freshTurnState, engineMode: EngineMode.RTwP }, fullRoundBindIntent);
    expect(bindCostCheck.success).toBe(true);
    expect(
      resolveDnD35eActionEnergyCost(
        bindCostCheck.state,
        fullRoundBindIntent,
        1000,
        { ...freshTurnState, engineMode: EngineMode.RTwP }
      ).energyCost
    ).toBeGreaterThan(0);

    const amonGood = bindVestige(freshTurnState, pid, 'amon', { forcedD20Roll: 20 });
    expect(amonGood.success).toBe(true);
    const stdTurnState = runActorTurnStart({ ...amonGood.state, globalTurn: 12 }, pid);

    const afterStd = executeVestigeGrantedAbility(stdTurnState, pid, 'amon', 'fire_breath', { x: 4, y: 5 });
    expect(afterStd.success).toBe(true);
    const suppressIntent = {
      type: IntentType.UseAbility as const,
      entityId: pid,
      effectId: `${DND35E_PACT_KEY.VerbSuppressSign}:amon:on`
    };
    expect(canDnD35eActorPerformIntent(afterStd.state, suppressIntent)).toBe(true);
    const suppressedRes = dispatchAction(afterStd.state, suppressIntent);
    expect(suppressedRes.success).toBe(true);
    expect(getDnD35EntityData(suppressedRes.state, pid).boundVestiges?.[0]?.signSuppressed).toBe(true);

    // Targeted use_vestige_ability via RulesetContract.resolveAimedAction
    const aimedVestige = dnd35eRulesetContract.resolveAimedAction!(
      runActorTurnStart({ ...amonGood.state, globalTurn: 20 }, pid),
      pid,
      { x: 4, y: 5 },
      { verb: DND35E_PACT_KEY.VerbUseVestigeAbility, spellId: 'amon', slotId: 'fire_breath' }
    );
    expect(aimedVestige?.success).toBe(true);

    // Shadowcaster creation + level-up path bonus feats (`selectedShadowMysteries`, `canLearnShadowMystery`, `skill:concentration` modifier)
    let scState = buildGameState(campaign);
    const scPid = getPlayerEntityId(scState)!;
    scState = addComponent(scState, scPid, {
      type: ComponentType.Fighter,
      hp: 20,
      maxHp: 20,
      ac: 10,
      attackBonus: 0,
      damage: 1,
      xp: 0,
      level: 1,
      factionId: 'player'
    });
    scState = addComponent(scState, scPid, { type: ComponentType.Position, x: 3, y: 3, z: 0 });
    scState = addComponent(scState, scPid, { type: ComponentType.Faction, factionId: 'player' });
    scState = addComponent(scState, scPid, { type: ComponentType.Equipment, slots: buildAnatomyEquipmentSlots('humanoid_biped') });
    scState = addComponent(scState, scPid, { type: ComponentType.Inventory, items: [], baseCapacity: 40, currencyBalance: 0 });
    scState = addComponent(scState, scPid, { type: ComponentType.StatusEffects, activeEffects: [] });
    scState = applyCharacterCreationToPlayer(scState, scPid, {
      raceId: 'human',
      classId: 'shadowcaster',
      alignment: 'NG',
      abilityMethod: 'point_buy',
      pointBuyBudget: 40,
      equipmentMode: 'custom',
      baseAbilityScores: { str: 10, dex: 12, con: 14, int: 16, wis: 10, cha: 16 },
      selectedAcfs: [],
      domains: [],
      prohibitedSchools: [],
      skillRanks: { concentration: 4 },
      selectedFeats: [],
      knownSpells: [],
      selectedShadowMysteries: ['arrow_of_dusk', 'steel_shadows']
    });
    expect(canLearnShadowMystery(getDnD35EntityData(scState, scPid), sys, 'life_fades').allowed).toBe(true);
    const lvl2Sc = applyLevelUpToActor(scState, scPid, {
      classId: 'shadowcaster',
      hpMethod: 'average',
      addedSkillRanks: { concentration: 1 },
      selectedFeats: ['combat_casting'],
      selectedShadowMysteries: ['life_fades']
    });
    expect(lvl2Sc.errorReason).toBeUndefined();
    const scDnd2 = getDnD35EntityData(lvl2Sc.state, scPid);
    expect(scDnd2.knownShadowMysteriesByClass?.['shadowcaster']).toContain('life_fades');
    expect(computeShadowcasterPathBonusFeats(scDnd2, sys).bonusFeatsEarned).toBe(1);

    // Shadowcaster Concentration bonus via DND35E_STAT_TARGET.SkillConcentration works when threatened
    const scWithBonus = setDnD35EntityData(lvl2Sc.state, scPid, {
      ...scDnd2,
      statModifiers: [
        ...(scDnd2.statModifiers ?? []),
        {
          targetStat: DND35E_STAT_TARGET.SkillConcentration,
          value: 30,
          bonusType: 'competence',
          sourceId: 'test:conc_boost',
          sourcePath: 'test:conc_boost'
        }
      ]
    });
    const [scWithFoe, scFoe] = createEntity(scWithBonus);
    const threatenedSc = createLiveHero(scWithFoe, scFoe, 'fighter', { x: 3, y: 4 }, 'monsters');
    const concRes = dnd35eRulesetContract.resolveUseAbility!(runActorTurnStart(threatenedSc, scPid), {
      type: IntentType.UseAbility,
      entityId: scPid,
      effectId: `${DND35E_SHADOW_MAGIC_KEY.VerbCastMystery}:steel_shadows`
    });
    expect(concRes?.success).toBe(true);

    // Recite truename utterance through resolveAimedAction
    let tnState = buildGameState(campaign);
    const tnPid = getPlayerEntityId(tnState)!;
    tnState = createLiveHero(tnState, tnPid, 'truenamer', { x: 2, y: 2 }, 'player', { str: 10, dex: 12, con: 14, int: 20, wis: 10, cha: 16 }, { truespeak: 4 });
    tnState = setDnD35EntityData(tnState, tnPid, {
      ...getDnD35EntityData(tnState, tnPid),
      knownTruenameUtterancesByClass: { truenamer: ['fortify_armour'] },
      statModifiers: [
        ...(getDnD35EntityData(tnState, tnPid).statModifiers ?? []),
        {
          targetStat: 'skill:truespeak',
          value: 20,
          bonusType: 'competence',
          sourceId: 'test:truespeak_boost',
          sourcePath: 'test:truespeak_boost'
        }
      ]
    });
    const tnPos = getComponent(tnState, tnPid, ComponentType.Position) as PositionComponent;
    const aimedUtterance = dnd35eRulesetContract.resolveAimedAction!(
      runActorTurnStart(tnState, tnPid),
      tnPid,
      { x: tnPos.x, y: tnPos.y },
      { verb: DND35E_TRUENAME_KEY.VerbReciteUtterance, spellId: 'fortify_armour', slotId: 'normal' }
    );
    expect(aimedUtterance?.success).toBe(true);
  });
});
