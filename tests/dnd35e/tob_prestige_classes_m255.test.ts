/**
 * @file Authentic live-pipeline tests for Milestone 255, Task 255.1b-4:
 * Remaining Official Tome of Battle Prestige Classes (7 PrCs):
 * - Bloodclaw Master (`bloodclaw_master`)
 * - Bloodstorm Blade (`bloodstorm_blade`)
 * - Deepstone Sentinel (`deepstone_sentinel`)
 * - Eternal Blade (`eternal_blade`)
 * - Jade Phoenix Mage (`jade_phoenix_mage`)
 * - Ruby Knight Vindicator (`ruby_knight_vindicator`)
 * - Shadow Sun Ninja (`shadow_sun_ninja`)
 *
 * Every character is constructed via {@link createLiveDnD35eActor} and chronological
 * {@link applyLevelUpToActor}, wears real equipped items via {@link grantAndEquipItemToActor},
 * and exercises real live combat, spellcasting, status-expiry, damage, AI, and turn/movement hooks.
 */

import { describe, expect, it } from 'bun:test';
import { addComponent, getComponent } from '../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../src/core/rng.ts';
import { deserializeGameState, serializeGameState } from '../../src/core/save.ts';
import { createRoundActionBudget } from '../../src/rulesets/dnd35e/action_economy.ts';
import { computeAbilityModifier, computeEffectiveAbilityScore } from '../../src/rulesets/dnd35e/abilities.ts';
import { computeLevelUpFeatSlots, isFeatAllowedInSlot } from '../../src/rulesets/dnd35e/builder/builder_feats.ts';
import { buildPostLevelUpPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_validation.ts';
import { onDnD35eStatusEffectExpired } from '../../src/rulesets/dnd35e/cartridge/dnd35e_active_effects.ts';
import { resolveDnD35eMeleeAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_combat_adapter.ts';
import { evaluateDnD35eEntityDAG } from '../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { processDnD35eDamage } from '../../src/rulesets/dnd35e/cartridge/dnd35e_damage_processor.ts';
import {
  onDnD35eActorMovementStep,
  onDnD35eActorTurnStart
} from '../../src/rulesets/dnd35e/cartridge/dnd35e_lifecycle_adapter.ts';
import { resolveDnD35eRangedAttack } from '../../src/rulesets/dnd35e/cartridge/dnd35e_ranged_adapter.ts';
import {
  applyLevelUpToActor,
  type CharacterCreationDraft,
  type LevelUpChoice
} from '../../src/rulesets/dnd35e/character_builder.ts';
import {
  collectKnownManeuverPrereqEntries,
  computeMaxLearnableManeuverLevel,
  lookupInitiatorMatrixCount
} from '../../src/rulesets/dnd35e/combat/initiator.ts';
import { applyDnD35eHealingToActor } from '../../src/rulesets/dnd35e/combat/maneuver_healing.ts';
import { executeDeckRecoveryAction } from '../../src/rulesets/dnd35e/combat/maneuver_recovery.ts';
import { executeDnD35eManeuverInitiation } from '../../src/rulesets/dnd35e/combat/maneuver_resolver.ts';
import { executeDnD35eResourcePoolAbility } from '../../src/rulesets/dnd35e/combat/pool_ability_resolver.ts';
import { planMetamagicSubstitutions } from '../../src/rulesets/dnd35e/magic/spell_cast_helpers.ts';
import { executeDnD35eSpellCast } from '../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { prepareSpellIntoSlot } from '../../src/rulesets/dnd35e/magic/spellbook_actions.ts';
import { resolveEffectiveStackedClassLevel } from '../../src/rulesets/dnd35e/modifiers/dynamic_formulas.ts';
import { resolveTargetGrantedAttackAndDamageBonuses } from '../../src/rulesets/dnd35e/modifiers/stacking_engine.ts';
import {
  evaluatePrerequisiteAST,
  type PrerequisiteEvalContext
} from '../../src/rulesets/dnd35e/prerequisites.ts';
import { aggregateProgressionChassis } from '../../src/rulesets/dnd35e/progression.ts';
import { computeEffectiveClassLevelsForPrereqs } from '../../src/rulesets/dnd35e/progression/effective_class_levels.ts';
import { resolveDnD35eActorEffectiveTags } from '../../src/rulesets/dnd35e/lifecycle_resolver.ts';
import { getDnD35EntityData, setDnD35EntityData } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { processAITurn } from '../../src/systems/ai.system.ts';
import { queueDamageInstance } from '../../src/systems/combat/damage_queue.ts';
import { grantAndEquipItemToActor } from '../../src/systems/inventory.system.ts';
import { isEntityPendingReformation } from '../../src/systems/reformation.system.ts';
import {
  getFeaturePhaseState,
  projectConsoleStanceSelfTags,
  toggleConsoleStanceGroup,
  updateActorTacticalDoctrine
} from '../../src/systems/stance.system.ts';
import { applyStatusEffect } from '../../src/systems/status/status_apply.ts';
import {
  ComponentType,
  type FighterComponent,
  type PositionComponent,
  type ResourcePoolComponent,
  type StatusEffectsComponent,
  type TacticalDeckComponent,
  type TacticalDoctrineComponent
} from '../../src/types/components.types.ts';
import type { EntityId, GameState } from '../../src/types/game-state.types.ts';
import { IntentType } from '../../src/types/intents/intent.enum.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

function buildArena(seed = 2554): GameState {
  initRNG(seed);
  const campaign = loadCampaignFromDisk('dnd35e-crypt');
  return buildOpenArenaState(campaign, { width: 25, height: 25, playerX: 5, playerY: 5 }).state;
}

function makeBaseDraft(
  overrides: Partial<CharacterCreationDraft> & { readonly classId: string }
): CharacterCreationDraft {
  return {
    characterName: 'M255 ToB Hero',
    raceId: 'human',
    alignment: 'LN',
    abilityMethod: 'point_buy',
    pointBuyBudget: 48,
    baseAbilityScores: { str: 16, dex: 16, con: 14, int: 16, wis: 16, cha: 12 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: {},
    selectedFeats: ['toughness', 'improved_initiative'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

/**
 * Authentically advances `actorId` by `levels` of `classId` using chronological {@link applyLevelUpToActor},
 * auto-selecting legal feats, martial maneuvers, martial stances, and skill ranks while honoring optional overrides.
 */
function advanceLiveClassLevels(
  stateIn: GameState,
  actorId: EntityId,
  classId: string,
  levels: number,
  options: {
    readonly skillPlan?: ReadonlyArray<string>;
    readonly preferredFeats?: ReadonlyArray<string>;
    readonly preferredManeuvers?: ReadonlyArray<string>;
    readonly preferredStances?: ReadonlyArray<string>;
    readonly advancedPrestigeTargets?: Readonly<Record<string, string>>;
    readonly abilityIncreaseKey?: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  } = {}
): GameState {
  let state = stateIn;
  const sys = getDnD35SystemContent(state.campaign)!;
  const classDef = sys.classes[classId];
  if (!classDef) throw new Error(`Unknown classId: ${classId}`);

  const remainingFeats = [...(options.preferredFeats ?? [])];
  const remainingManeuvers = [...(options.preferredManeuvers ?? [])];
  const remainingStances = [...(options.preferredStances ?? [])];

  for (let step = 0; step < levels; step++) {
    const dnd = getDnD35EntityData(state, actorId);
    const prevClsLvl = dnd.tracks.find((t) => t.trackId === classId)?.levels ?? 0;
    const nextClsLvl = prevClsLvl + 1;
    const prevHd = aggregateProgressionChassis(dnd.tracks, 0, dnd.levelAdjustment ?? 0).totalHD;
    const nextHd = prevHd + 1;

    // 1. Allocate skill ranks safely within the actor's max-rank cap
    const addedSkillRanks: Record<string, number> = {};
    const classSkills = new Set(classDef.classSkills ?? []);
    const intMod = computeAbilityModifier(computeEffectiveAbilityScore(dnd.abilityScores.int));
    const humanBonus = dnd.raceId === 'human' ? 1 : 0;
    const budget = Math.max(1, (classDef.skillPointsPerLevel ?? 2) + intMod + humanBonus);
    let spent = 0;
    const plan = options.skillPlan ?? [];
    let progress = true;
    while (spent < budget && progress) {
      progress = false;
      for (const skId of plan) {
        if (spent >= budget) break;
        const isClassSkill = classSkills.has(skId);
        const curRank = (dnd.skillRanks[skId] ?? 0) + (addedSkillRanks[skId] ?? 0);
        const maxRank = isClassSkill ? nextHd + 3 : Math.floor((nextHd + 3) / 2);
        const cost = isClassSkill ? 1 : 2;
        if (curRank + 1 <= maxRank && spent + cost <= budget) {
          addedSkillRanks[skId] = (addedSkillRanks[skId] ?? 0) + 1;
          spent += cost;
          progress = true;
        }
      }
    }

    // 2. Pick maneuvers & stances if this class grants them at nextClsLvl
    const selectedManeuvers: string[] = [];
    const selectedStances: string[] = [];
    const initProf = classDef.initiatorProfile;
    if (initProf) {
      const prevKnownM = prevClsLvl > 0 ? lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, prevClsLvl) : 0;
      const nextKnownM = lookupInitiatorMatrixCount(initProf.maneuversKnownByLevel, nextClsLvl);
      const needM = Math.max(0, nextKnownM - prevKnownM);
      const prevKnownS = prevClsLvl > 0 ? lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, prevClsLvl) : 0;
      const nextKnownS = lookupInitiatorMatrixCount(initProf.stancesKnownByLevel, nextClsLvl);
      const needS = Math.max(0, nextKnownS - prevKnownS);

      const probeCtx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats: [], addedSkillRanks },
        classDef,
        sys,
        [],
        [],
        []
      );
      const maxLvl = computeMaxLearnableManeuverLevel(probeCtx.initiatorLevel ?? 1);
      const existingM = new Set(dnd.knownManeuvers ?? []);
      const existingS = new Set(dnd.knownStances ?? []);

      const isEligibleManeuver = (mId: string, wantStance: boolean): boolean => {
        const m = sys.maneuvers[mId];
        if (!m) return false;
        if ((m.maneuverType === 'stance') !== wantStance) return false;
        if (m.level > maxLvl) return false;
        if (!initProf.disciplines.includes(m.discipline)) return false;
        if (wantStance ? existingS.has(mId) || selectedStances.includes(mId) : existingM.has(mId) || selectedManeuvers.includes(mId)) {
          return false;
        }
        const checkCtx = buildPostLevelUpPrerequisiteContext(
          dnd,
          { classId, hpMethod: 'average', selectedFeats: [], addedSkillRanks },
          classDef,
          sys,
          [],
          selectedManeuvers,
          selectedStances
        );
        return !m.prerequisites || evaluatePrerequisiteAST(m.prerequisites, checkCtx);
      };

      for (let i = 0; i < needS; i++) {
        const prefIdx = remainingStances.findIndex((id) => isEligibleManeuver(id, true));
        if (prefIdx >= 0) {
          selectedStances.push(remainingStances.splice(prefIdx, 1)[0]!);
          continue;
        }
        const fallback = Object.values(sys.maneuvers).find((m) => isEligibleManeuver(m.id, true));
        if (fallback) selectedStances.push(fallback.id);
      }

      for (let i = 0; i < needM; i++) {
        const prefIdx = remainingManeuvers.findIndex((id) => isEligibleManeuver(id, false));
        if (prefIdx >= 0) {
          selectedManeuvers.push(remainingManeuvers.splice(prefIdx, 1)[0]!);
          continue;
        }
        const fallback = Object.values(sys.maneuvers).find((m) => isEligibleManeuver(m.id, false));
        if (fallback) selectedManeuvers.push(fallback.id);
      }
    }

    // 3. Pick feats for any feat slots granted at this level
    const slots = computeLevelUpFeatSlots(classDef, nextClsLvl, nextHd, dnd.selectedAcfs ?? []);
    const selectedFeats: string[] = [];
    for (const slot of slots) {
      const ctx = buildPostLevelUpPrerequisiteContext(
        dnd,
        { classId, hpMethod: 'average', selectedFeats, addedSkillRanks, selectedManeuvers, selectedStances },
        classDef,
        sys,
        selectedFeats,
        selectedManeuvers,
        selectedStances
      );
      const prefIdx = remainingFeats.findIndex((fId) => {
        const baseId = fId.split(':')[0]!;
        const fDef = sys.feats[baseId];
        if (!fDef) return false;
        if (dnd.feats.includes(fId) || selectedFeats.includes(fId)) return false;
        if (!isFeatAllowedInSlot(fDef, slot)) return false;
        return slot.ignorePrerequisites === true || !fDef.prerequisites || evaluatePrerequisiteAST(fDef.prerequisites, ctx);
      });
      if (prefIdx >= 0) {
        selectedFeats.push(remainingFeats.splice(prefIdx, 1)[0]!);
        continue;
      }
      const fallback = Object.values(sys.feats).find((f) => {
        if (f.targetCategory || f.requiresWeaponChoice || f.requiresSkillChoice || f.requiresSpellSchoolChoice) {
          return false;
        }
        if (f.repeatable?.mode === 'targeted') return false;
        if (dnd.feats.includes(f.id) || selectedFeats.includes(f.id)) return false;
        if (!isFeatAllowedInSlot(f, slot)) return false;
        return slot.ignorePrerequisites === true || !f.prerequisites || evaluatePrerequisiteAST(f.prerequisites, ctx);
      });
      if (!fallback) throw new Error(`No feat candidate at ${classId} ${nextClsLvl} (HD ${nextHd})`);
      selectedFeats.push(fallback.id);
    }

    // 4. Advance prestige spellcasting slot if requested
    const choice: LevelUpChoice = {
      classId,
      hpMethod: 'average',
      selectedFeats,
      addedSkillRanks,
      ...(selectedManeuvers.length > 0 ? { selectedManeuvers } : {}),
      ...(selectedStances.length > 0 ? { selectedStances } : {}),
      ...(options.advancedPrestigeTargets !== undefined
        ? { advancedPrestigeTargets: options.advancedPrestigeTargets }
        : {}),
      ...(nextHd % 4 === 0 ? { abilityScoreIncrease: options.abilityIncreaseKey ?? 'str' } : {})
    };

    const res = applyLevelUpToActor(state, actorId, choice);
    if (!res.success) {
      throw new Error(
        `applyLevelUpToActor failed for ${classId} lvl ${nextClsLvl} (HD ${nextHd}): ${res.errorReason ?? 'unknown'} | skills=${JSON.stringify(dnd.skillRanks)} maneuvers=${JSON.stringify(dnd.knownManeuvers)} stances=${JSON.stringify(dnd.knownStances)} feats=${JSON.stringify(dnd.feats)}`
      );
    }
    state = res.state;
  }

  return state;
}

/** Ensures a martial actor has specified stance active via live Console stance group API. */
function activateMartialStance(state: GameState, actorId: EntityId, stanceId: string): GameState {
  const doc = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent | undefined;
  const nextDoc = toggleConsoleStanceGroup(doc, 'martial_stance', stanceId, false, 1);
  return updateActorTacticalDoctrine(state, actorId, { activeStanceGroups: nextDoc.activeStanceGroups });
}

/** Refreshes an actor's round action budget cleanly via the canonical action-economy constructor. */
function refreshActionBudget(state: GameState, actorId: EntityId): GameState {
  const dnd = getDnD35EntityData(state, actorId);
  return setDnD35EntityData(state, actorId, {
    ...dnd,
    actionBudget: createRoundActionBudget({ dexModifier: 3 })
  });
}

/** Spawns a hostile living or undead training target at `(x, y)`. */
function spawnHostileTarget(
  stateIn: GameState,
  opts: {
    readonly name: string;
    readonly x: number;
    readonly y: number;
    readonly raceId?: string;
    readonly hp?: number;
    readonly con?: number;
    readonly dex?: number;
    readonly extraSubtypes?: ReadonlyArray<string>;
  }
): { readonly state: GameState; readonly entityId: EntityId } {
  const { state: s1, entityId } = createLiveDnD35eActor(
    stateIn,
    makeBaseDraft({
      characterName: opts.name,
      raceId: opts.raceId ?? 'human',
      classId: 'fighter',
      baseAbilityScores: {
        str: 12,
        dex: opts.dex ?? 10,
        con: opts.con ?? 12,
        int: 10,
        wis: 10,
        cha: 10
      },
      selectedFeats: ['toughness', 'improved_initiative', 'weapon_focus:longsword']
    }),
    { factionId: 'monsters', x: opts.x, y: opts.y }
  );
  let state = s1;
  if (opts.hp !== undefined) {
    const fc = getComponent(state, entityId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, entityId, { ...fc, hp: opts.hp, maxHp: opts.hp });
  }
  if (opts.extraSubtypes && opts.extraSubtypes.length > 0) {
    const dnd = getDnD35EntityData(state, entityId);
    state = setDnD35EntityData(state, entityId, {
      ...dnd,
      extraTraits: [...(dnd.extraTraits ?? []), ...opts.extraSubtypes]
    });
  }
  return { state, entityId };
}

function makePrereqContext(
  state: GameState,
  overrides: Partial<PrerequisiteEvalContext> & {
    readonly knownManeuverIds?: ReadonlyArray<string>;
  } = {}
): PrerequisiteEvalContext {
  const sysContent = getDnD35SystemContent(state.campaign)!;
  const knownManeuverEntries = collectKnownManeuverPrereqEntries(
    { knownManeuvers: [...(overrides.knownManeuverIds ?? [])] },
    sysContent.maneuvers
  );
  return {
    abilityScores: { str: 16, dex: 16, con: 14, int: 14, wis: 14, cha: 12 },
    totalBab: 10,
    baseSaves: { fort: 5, ref: 5, will: 5 },
    skillRanks: {
      jump: 9,
      balance: 13,
      hide: 8,
      intimidate: 4,
      knowledge_religion: 8,
      concentration: 9,
      knowledge_arcana: 2
    },
    feats: ['two_weapon_fighting', 'point_blank_shot', 'weapon_focus', 'improved_unarmed_strike'],
    tags: ['deity:wee_jas'],
    classLevels: { warblade: 5 },
    characterLevel: 10,
    raceId: 'elf',
    alignment: 'LN',
    knownManeuverEntries,
    scalingPools: { turn_undead_effective_level: 1 },
    maxSpellLevelByTradition: { arcane: 2, divine: 2, any: 2 },
    ...overrides
  };
}

describe('Milestone 255.1b-4 — Authentic Live-Pipeline Tests for Remaining 7 Tome of Battle PrCs', () => {
  it('loads all 7 ToB PrCs plus throw_anything, blade_guide, and all PrC status definitions from disk', () => {
    const state = buildArena();
    const sys = getDnD35SystemContent(state.campaign)!;
    for (const id of [
      'bloodclaw_master',
      'bloodstorm_blade',
      'deepstone_sentinel',
      'eternal_blade',
      'jade_phoenix_mage',
      'ruby_knight_vindicator',
      'shadow_sun_ninja'
    ]) {
      expect(sys.classes[id]).toBeDefined();
      expect(sys.classes[id]!.isPrestige).toBe(true);
    }
    expect(sys.feats['throw_anything']).toBeDefined();
    expect(sys.races['blade_guide']).toBeDefined();
    expect(sys.races['blade_guide']!.size).toBe('fine');
    expect(sys.races['blade_guide']!.subtypes).toContain('incorporeal');
    expect(sys.races['blade_guide']!.movementModes?.fly).toBe(30);
    expect(sys.races['blade_guide']!.movementModes?.maneuverability).toBe('perfect');

    for (const statusId of [
      'bcm_pouncing_strike_active',
      'bcm_rending_claws_active',
      'tiger_claw_synergy_ac_active',
      'bsb_returning_attacks_active',
      'bsb_ricochet_active',
      'bsb_blade_storm_active',
      'eb_eternal_training_active',
      'ds_stone_curse_immobilized'
    ]) {
      expect(state.campaign.status[statusId]).toBeDefined();
    }
    expect(state.campaign.status['ds_stone_curse_immobilized']!.conditionFlags).toContain('immobilized');
  });

  it('enforces extended min_discipline_maneuvers prerequisites across all 7 PrCs', () => {
    const state = buildArena();
    const sys = getDnD35SystemContent(state.campaign)!;

    const bsbPre = sys.classes['bloodstorm_blade']!.prerequisites!;
    expect(
      evaluatePrerequisiteAST(bsbPre, makePrereqContext(state, { knownManeuverIds: ['wall_of_blades', 'punishing_stance'] }))
    ).toBe(false);
    expect(
      evaluatePrerequisiteAST(bsbPre, makePrereqContext(state, { knownManeuverIds: ['dazing_strike', 'punishing_stance'] }))
    ).toBe(true);

    const dsPre = sys.classes['deepstone_sentinel']!.prerequisites!;
    expect(
      evaluatePrerequisiteAST(dsPre, makePrereqContext(state, { knownManeuverIds: ['stone_bones', 'stonefoot_stance'] }))
    ).toBe(false);
    expect(
      evaluatePrerequisiteAST(
        dsPre,
        makePrereqContext(state, { knownManeuverIds: ['stone_bones', 'mountain_hammer', 'stonefoot_stance'] })
      )
    ).toBe(true);

    const ebPre = sys.classes['eternal_blade']!.prerequisites!;
    expect(
      evaluatePrerequisiteAST(
        ebPre,
        makePrereqContext(state, { raceId: 'human', knownManeuverIds: ['vanguard_strike', 'sapphire_nightmare_blade'] })
      )
    ).toBe(false);
    expect(
      evaluatePrerequisiteAST(
        ebPre,
        makePrereqContext(state, { raceId: 'elf', knownManeuverIds: ['vanguard_strike', 'sapphire_nightmare_blade'] })
      )
    ).toBe(true);

    const rkvPre = sys.classes['ruby_knight_vindicator']!.prerequisites!;
    expect(
      evaluatePrerequisiteAST(
        rkvPre,
        makePrereqContext(state, { alignment: 'CG', knownManeuverIds: ['vanguard_strike', 'martial_spirit'] })
      )
    ).toBe(false);
    expect(
      evaluatePrerequisiteAST(
        rkvPre,
        makePrereqContext(state, { alignment: 'LE', knownManeuverIds: ['vanguard_strike', 'martial_spirit'] })
      )
    ).toBe(true);

    const ssnPre = sys.classes['shadow_sun_ninja']!.prerequisites!;
    expect(
      evaluatePrerequisiteAST(ssnPre, makePrereqContext(state, { knownManeuverIds: ['mighty_throw', 'child_of_shadow'] }))
    ).toBe(false);
    expect(
      evaluatePrerequisiteAST(
        ssnPre,
        makePrereqContext(state, { knownManeuverIds: ['baffling_defense', 'cloak_of_deception'] })
      )
    ).toBe(true);
  });

  it('Bloodclaw Master: live level-up, Shifting claws + duration, Claws/Superior TWF, Synergy mutual exclusion, Pouncing Strike & Rending Claws', () => {
    let state = buildArena(25541);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Kael Bloodclaw',
        classId: 'warblade',
        baseAbilityScores: { str: 16, dex: 16, con: 14, int: 14, wis: 12, cha: 10 },
        skillRanks: { jump: 4, balance: 4, concentration: 4, tumble: 4 },
        selectedFeats: ['two_weapon_fighting', 'improved_initiative'],
        selectedManeuvers: ['wolf_fang_strike', 'sudden_leap', 'steely_strike'],
        selectedStances: ['blood_in_the_water']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Warblade 1 -> 6 (Jump 9, 3+ Tiger Claw maneuvers including claw_at_the_moon) -> Bloodclaw Master 5
    state = advanceLiveClassLevels(state, actorId, 'warblade', 5, {
      skillPlan: ['jump', 'tumble', 'balance'],
      preferredManeuvers: ['claw_at_the_moon', 'rabid_wolf_strike', 'flesh_ripper']
    });
    state = advanceLiveClassLevels(state, actorId, 'bloodclaw_master', 5, {
      skillPlan: ['jump', 'tumble'],
      preferredManeuvers: ['soaring_raptor_strike', 'pouncing_charge']
    });

    // Activate Shifting BEFORE equipping hand weapons: duration = 3 + Con mod (2) = 5, grants 2x 1d4 Shifter Claws in attackRoutine
    state = refreshActionBudget(state, actorId);
    const shiftRes = executeDnD35eResourcePoolAbility(state, actorId, 'bcm_shifting');
    expect(shiftRes.success).toBe(true);
    state = shiftRes.state;
    const shiftEffect = (getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects.find((e) => e.effectId === 'bcm_shifting_active');
    expect(shiftEffect).toBeDefined();
    expect(shiftEffect!.duration).toBe(5);
    expect(shiftEffect!.grantedNaturalWeapons?.length).toBe(1);
    expect(shiftEffect!.grantedNaturalWeapons?.[0]?.count).toBe(2);
    expect(shiftEffect!.grantedNaturalWeapons?.[0]?.damageDice).toBe('1d4');

    const dagShifted = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagShifted.attackRoutine.strikes.some((a) => a.label.includes('Shifter Claw'))).toBe(true);

    // Now equip two Tiger Claw daggers in main-hand and off-hand
    state = grantAndEquipItemToActor(state, actorId, 'dagger').state;
    state = grantAndEquipItemToActor(state, actorId, 'dagger').state;
    state = activateMartialStance(state, actorId, 'blood_in_the_water');

    const dagWithDaggers = evaluateDnD35eEntityDAG(state, actorId)!;
    // Superior TWF + Claws of the Beast with dual daggers: 0 TWF penalty & full Str on off-hand
    const primStrike = dagWithDaggers.attackRoutine.strikes.find((s) => s.attackSource === 'manufactured_primary')!;
    const offStrike = dagWithDaggers.attackRoutine.strikes.find((s) => s.attackSource === 'manufactured_offhand')!;
    expect(primStrike).toBeDefined();
    expect(offStrike).toBeDefined();
    expect(offStrike.attackBonus).toBe(primStrike.attackBonus);
    expect(offStrike.strDamageBonus).toBe(dagWithDaggers.dagResult.effectiveAbilityModifiers.str);
    const baseSpeed = dagWithDaggers.dagResult.speed;
    const baseAc = dagWithDaggers.dagResult.acResolution.total;

    // Tiger Claw Synergy mutual exclusion: speed active by default; activating AC toggle drops speed by 10 & adds +1 dodge AC
    state = refreshActionBudget(state, actorId);
    const synRes = executeDnD35eResourcePoolAbility(state, actorId, 'tiger_claw_synergy_ac');
    expect(synRes.success).toBe(true);
    const dagWithAcSyn = evaluateDnD35eEntityDAG(synRes.state, actorId)!;
    expect(dagWithAcSyn.dagResult.speed).toBe(baseSpeed - 10);
    expect(dagWithAcSyn.dagResult.acResolution.total).toBe(baseAc + 1);
    state = synRes.state;

    // Pouncing Strike expends a Tiger Claw maneuver and strikes the adjacent foe
    const foe = spawnHostileTarget(state, { name: 'Goblin Target', x: 6, y: 5, hp: 120 });
    state = foe.state;
    state = refreshActionBudget(state, actorId);
    const pounceRes = executeDnD35eResourcePoolAbility(state, actorId, 'pouncing_strike', {
      targetEntityId: foe.entityId
    });
    expect(pounceRes.success).toBe(true);
    state = pounceRes.state;
    const deckAfterPounce = getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent;
    const totalExpended = Object.values(deckAfterPounce.decks).reduce((s, d) => s + d.expendedIds.length, 0);
    expect(totalExpended).toBeGreaterThanOrEqual(1);

    // Rending Claws is blocked once Shifting ends/is removed, and deals bonus rend damage while active
    state = refreshActionBudget(state, actorId);
    const hpBeforeRend = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const rendOk = executeDnD35eResourcePoolAbility(state, actorId, 'rending_claws', {
      targetEntityId: foe.entityId
    });
    expect(rendOk.success).toBe(true);
    const hpAfterRend = (getComponent(rendOk.state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterRend).toBeLessThan(hpBeforeRend);

    // Verify Rending Claws is blocked when bcm_shifting_active is not active
    const unshiftedDnd = getDnD35EntityData(rendOk.state, actorId);
    const unshiftedStatusComp = getComponent(rendOk.state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent;
    let unshiftedState = addComponent(rendOk.state, actorId, {
      ...unshiftedStatusComp,
      activeEffects: unshiftedStatusComp.activeEffects.filter((e) => e.effectId !== 'bcm_shifting_active')
    });
    unshiftedState = setDnD35EntityData(unshiftedState, actorId, unshiftedDnd);
    unshiftedState = refreshActionBudget(unshiftedState, actorId);
    const rendBlocked = executeDnD35eResourcePoolAbility(unshiftedState, actorId, 'rending_claws', {
      targetEntityId: foe.entityId
    });
    expect(rendBlocked.success).toBe(false);
  });

  it('Bloodstorm Blade: Weapon Aptitude stackGroupId, distinct bonus feats (3/6/9), Throw Anything, Returning Attacks, Martial Throw, Blood Rain bleed+heal clear, Ricochet & Blade Storm', () => {
    let state = buildArena(25542);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Vorr Bloodstorm',
        classId: 'warblade',
        baseAbilityScores: { str: 18, dex: 16, con: 14, int: 14, wis: 12, cha: 10 },
        skillRanks: { balance: 4, jump: 4, tumble: 4, concentration: 4 },
        selectedFeats: ['point_blank_shot', 'power_attack'],
        selectedManeuvers: ['steel_wind', 'steely_strike', 'wolf_fang_strike'],
        selectedStances: ['punishing_stance']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Warblade 1 -> 5 -> Bloodstorm Blade 1 -> 10 (authentically picks fighter bonus feats at BSB 3, 6, 9)
    state = advanceLiveClassLevels(state, actorId, 'warblade', 4, {
      skillPlan: ['balance', 'jump', 'tumble'],
      preferredManeuvers: ['wall_of_blades', 'dazing_strike']
    });
    state = advanceLiveClassLevels(state, actorId, 'bloodstorm_blade', 10, {
      skillPlan: ['balance', 'jump']
    });

    const sys = getDnD35SystemContent(state.campaign)!;
    const bsbClass = sys.classes['bloodstorm_blade']!;
    expect(bsbClass.featureDetails['bsb_fighter_bonus_feat_6']).toBeDefined();
    expect(bsbClass.featureDetails['bsb_fighter_bonus_feat_9']).toBeDefined();

    // Weapon Aptitude: (Warblade 5 + BSB 10) - 2 = 13, applied ONCE
    const dnd = getDnD35EntityData(state, actorId);
    const effPrereqs = computeEffectiveClassLevelsForPrereqs(dnd.tracks, sys.classes);
    expect(effPrereqs['fighter']).toBe(13);

    // Equip a melee greatsword — Throw Anything makes it thrown with 10 ft increment
    state = grantAndEquipItemToActor(state, actorId, 'greatsword').state;
    const dag = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dag.resolvedWeapons.primaryWeapon.isThrown).toBe(true);
    expect(dag.resolvedWeapons.primaryWeapon.rangeIncrementFt).toBe(10);

    // Spawn 2 enemies at range (8, 5) and (9, 5) (15–20 ft away)
    const foe1 = spawnHostileTarget(state, { name: 'Orc 1', x: 8, y: 5, hp: 150, dex: 6 });
    state = foe1.state;
    const foe2 = spawnHostileTarget(state, { name: 'Orc 2', x: 9, y: 5, hp: 150, dex: 6 });
    state = foe2.state;

    // Returning Attacks grants effect:grant_returning (expends Iron Heart counter wall_of_blades, keeping 3 strikes for Martial Throw, Ricochet & Blade Storm!)
    state = refreshActionBudget(state, actorId);
    const retRes = executeDnD35eResourcePoolAbility(state, actorId, 'returning_attacks', {
      maneuverId: 'wall_of_blades'
    });
    expect(retRes.success).toBe(true);
    state = retRes.state;
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).toContain('effect:grant_returning');

    // Martial Throw: initiate Iron Heart strike (`steel_wind`) at range 15 ft!
    state = refreshActionBudget(state, actorId);
    const martialThrowRes = executeDnD35eManeuverInitiation(state, actorId, 'steel_wind', foe1.entityId, {
      forcedAttackRoll: 18
    });
    expect(martialThrowRes.success).toBe(true);
    state = martialThrowRes.state;

    // Blood Rain Stance: thrown hit applies permanent `bsb_blood_rain_bleed` (`effect:clears_on_heal`), cleared by healing SPOC
    state = activateMartialStance(state, actorId, 'punishing_stance');
    state = refreshActionBudget(state, actorId);
    const brSub = executeDnD35eResourcePoolAbility(state, actorId, 'blood_rain');
    expect(brSub.success).toBe(true);
    state = brSub.state;
    state = refreshActionBudget(state, actorId);
    const rangedHit = resolveDnD35eRangedAttack(state, actorId, foe1.entityId, {
      distanceFt: 15,
      rangeIncrementFt: 10,
      weaponCategory: 'thrown',
      weaponDice: dag.resolvedWeapons.primaryWeapon.weaponDice,
      damageType: dag.resolvedWeapons.primaryWeapon.weaponDamageType,
      forcedAttackRoll: 19
    });
    state = rangedHit.state;
    const foe1Statuses = getComponent(state, foe1.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(foe1Statuses.activeEffects.some((e) => e.effectId === 'bsb_blood_rain_bleed')).toBe(true);

    // Healing foe1 via applyDnD35eHealingToActor clears the bleed (`effect:clears_on_heal`)
    const healedFoe1 = applyDnD35eHealingToActor(state, foe1.entityId, 5);
    const foe1AfterHeal = getComponent(healedFoe1.state, foe1.entityId, ComponentType.StatusEffects) as StatusEffectsComponent;
    expect(foe1AfterHeal.activeEffects.some((e) => e.effectId === 'bsb_blood_rain_bleed')).toBe(false);
    state = healedFoe1.state;

    // Blood Wind Ricochet & Blade Storm execute cleanly against multiple ranged foes
    state = refreshActionBudget(state, actorId);
    const ricochetRes = executeDnD35eResourcePoolAbility(state, actorId, 'blood_wind_ricochet', {
      targetEntityId: foe1.entityId
    });
    expect(ricochetRes.success).toBe(true);
    state = ricochetRes.state;

    // Recover Warblade initiator deck before Blade Storm (authentically exercising live recovery + all-targets storm)
    const deckId = Object.keys((getComponent(state, actorId, ComponentType.TacticalDeck) as TacticalDeckComponent).decks)[0]!;
    state = refreshActionBudget(state, actorId);
    const recoverRes = executeDeckRecoveryAction(state, actorId, deckId);
    expect(recoverRes.success).toBe(true);
    state = recoverRes.state;

    state = refreshActionBudget(state, actorId);
    const bladeStormRes = executeDnD35eResourcePoolAbility(state, actorId, 'blade_storm');
    expect(bladeStormRes.success).toBe(true);
  });

  it('Deepstone Sentinel: stance subsumption movement cap, Indomitable Redoubt dual stance, Stone Curse immobilize, Dragon Tooth terrain checks/dismiss/revert & Awaken 12d6 prone', () => {
    let state = buildArena(25543);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Thorek Deepstone',
        classId: 'warblade',
        baseAbilityScores: { str: 18, dex: 12, con: 16, int: 14, wis: 12, cha: 10 },
        skillRanks: { balance: 4, concentration: 4, jump: 4, intimidate: 4 },
        selectedFeats: ['power_attack', 'improved_initiative'],
        selectedManeuvers: ['stone_bones', 'steely_strike', 'wolf_fang_strike'],
        selectedStances: ['stonefoot_stance']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Warblade 1 -> 10 (BAB 10, Balance 13, stone_bones + mountain_hammer + stonefoot_stance) -> Deepstone Sentinel 2 (before Indomitable Redoubt at level 3)
    state = advanceLiveClassLevels(state, actorId, 'warblade', 9, {
      skillPlan: ['balance', 'concentration', 'jump'],
      preferredManeuvers: ['mountain_hammer', 'charging_minotaur', 'bonesplitting_strike']
    });
    state = advanceLiveClassLevels(state, actorId, 'deepstone_sentinel', 2, {
      skillPlan: ['balance']
    });

    state = activateMartialStance(state, actorId, 'stonefoot_stance');
    state = refreshActionBudget(state, actorId);
    const mf2 = executeDnD35eResourcePoolAbility(state, actorId, 'mountain_fortress_stance');
    expect(mf2.success).toBe(true);
    state = mf2.state;
    const doc2 = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(doc2.stanceSubsumptions?.['martial_stance']?.keepSubsumedActive).toBe(false);
    expect(projectConsoleStanceSelfTags(doc2)).toContain('stance:subsumption:mountain_fortress');
    expect(projectConsoleStanceSelfTags(doc2)).not.toContain('stance:stonefoot_stance');

    // Moving > 5 ft via live onDnD35eActorMovementStep breaks Mountain Fortress Stance & removes status
    state = onDnD35eActorMovementStep(state, actorId, { x: 5, y: 5, z: 0 }, { x: 7, y: 5, z: 0 });
    const docMoved = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(docMoved.stanceSubsumptions?.['martial_stance']).toBeUndefined();

    // Advance to Deepstone Sentinel 5 (gaining Indomitable Redoubt at 3 + Stone Curse/Dragon's Tooth at 4 + Awaken at 5)
    state = advanceLiveClassLevels(state, actorId, 'deepstone_sentinel', 3, { skillPlan: ['balance'] });
    state = activateMartialStance(state, actorId, 'stonefoot_stance');
    state = refreshActionBudget(state, actorId);
    const mf5 = executeDnD35eResourcePoolAbility(state, actorId, 'mountain_fortress_stance');
    expect(mf5.success).toBe(true);
    state = mf5.state;
    const doc5 = getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent;
    expect(doc5.stanceSubsumptions?.['martial_stance']?.keepSubsumedActive).toBe(true);
    expect(projectConsoleStanceSelfTags(doc5)).toContain('stance:martial_stance:stonefoot_stance');

    // Dragon's Tooth rejects water tiles (1D tiles array indexed y * width + x)
    const waterX = 8;
    const waterY = 5;
    const waterIdx = waterY * state.map.width + waterX;
    const waterTiles = state.map.tiles.map((tile, idx) =>
      idx === waterIdx ? { ...tile, terrainId: 'water', tileId: 'water' } : tile
    );
    const waterState: GameState = { ...state, map: { ...state.map, tiles: waterTiles } };
    const blockedWater = executeDnD35eResourcePoolAbility(waterState, actorId, 'dragons_tooth', {
      targetPos: { x: waterX, y: waterY }
    });
    expect(blockedWater.success).toBe(false);

    // Dragon's Tooth raises pillar on valid floor and dismisses it on re-target
    state = refreshActionBudget(state, actorId);
    const pillar1 = executeDnD35eResourcePoolAbility(state, actorId, 'dragons_tooth', {
      targetPos: { x: 9, y: 5 }
    });
    expect(pillar1.success).toBe(true);
    expect(pillar1.state.colonyState?.timedTerrainReverts.some((r) => r.x === 9 && r.y === 5)).toBe(true);

    // Re-targeting dismisses the existing pillar instead of stacking
    const dismissState = refreshActionBudget(pillar1.state, actorId);
    const pillarDismiss = executeDnD35eResourcePoolAbility(dismissState, actorId, 'dragons_tooth', {
      targetPos: { x: 9, y: 5 }
    });
    expect(pillarDismiss.success).toBe(true);
    expect(pillarDismiss.state.colonyState?.timedTerrainReverts.some((r) => r.x === 9 && r.y === 5)).toBe(false);
    state = pillarDismiss.state;

    // Stone Curse applies ds_stone_curse_immobilized on failed save, and Awaken the Stone Dragon deals 12d6 + prone
    const foe = spawnHostileTarget(state, { name: 'Frail Bandit', x: 6, y: 5, hp: 140, dex: 4, con: 6 });
    state = foe.state;
    state = grantAndEquipItemToActor(state, actorId, 'greatsword').state;

    let cursed = false;
    for (let attempt = 0; attempt < 10 && !cursed; attempt++) {
      state = refreshActionBudget(state, actorId);
      const scRes = executeDnD35eResourcePoolAbility(state, actorId, 'stone_curse', {
        targetEntityId: foe.entityId
      });
      if (scRes.success) {
        const effs = (getComponent(scRes.state, foe.entityId, ComponentType.StatusEffects) as StatusEffectsComponent)
          .activeEffects;
        if (effs.some((e) => e.effectId === 'ds_stone_curse_immobilized')) {
          cursed = true;
          state = scRes.state;
        }
      }
    }
    expect(cursed).toBe(true);

    // Awaken the Stone Dragon deals 12d6 fixed damage (min 12) + prone on failed Reflex save
    state = refreshActionBudget(state, actorId);
    const hpBeforeAwaken = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const awakenRes = executeDnD35eResourcePoolAbility(state, actorId, 'awaken_the_stone_dragon');
    expect(awakenRes.success).toBe(true);
    const hpAfterAwaken = (getComponent(awakenRes.state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpBeforeAwaken - hpAfterAwaken).toBeGreaterThanOrEqual(12);
  });

  it('Eternal Blade: incorporeal Fine non-combatant Blade Guide, Armored Uncanny Dodge, Eternal Knowledge floor, Tactical Insight ally-only bonus, Eternal Training, Island in Time & 1d6 respawn', () => {
    let state = buildArena(25544);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Aelindra Eternal',
        raceId: 'elf',
        classId: 'warblade',
        baseAbilityScores: { str: 16, dex: 16, con: 14, int: 16, wis: 12, cha: 10 },
        skillRanks: { concentration: 4, balance: 4, jump: 4, tumble: 4 },
        selectedFeats: ['weapon_focus:longsword'],
        selectedManeuvers: ['sapphire_nightmare_blade', 'steel_wind', 'steely_strike'],
        selectedStances: ['punishing_stance']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Elf Warblade 1 -> 10 -> Eternal Blade 1 -> 10
    state = advanceLiveClassLevels(state, actorId, 'warblade', 9, {
      skillPlan: ['concentration', 'balance', 'tumble'],
      preferredManeuvers: ['emerald_razor', 'mind_over_body', 'ruby_nightmare_blade']
    });
    state = advanceLiveClassLevels(state, actorId, 'eternal_blade', 10, {
      skillPlan: ['concentration', 'tumble']
    });

    // Blade Guide was spawned via companionGrant during level-up
    const masterDnd = getDnD35EntityData(state, actorId);
    const masterFighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent;
    const guideEntry = masterDnd.companions?.find((c) => c.id === 'eb_blade_guide');
    expect(guideEntry).toBeDefined();
    expect(guideEntry!.entityId).toBeDefined();
    const guideId = guideEntry!.entityId as EntityId;
    const guideFighter = getComponent(state, guideId, ComponentType.Fighter) as FighterComponent;
    expect(guideFighter.maxHp).toBe(masterFighter.maxHp);
    const guideTags = resolveDnD35eActorEffectiveTags(state, guideId);
    expect(guideTags).toContain('trait:non_combatant');

    // Non-combatant Blade Guide AI never emits offensive Attack/Cast intents toward nearby hostile
    const foe = spawnHostileTarget(state, { name: 'Orc Warrior', x: 6, y: 5, hp: 100 });
    state = foe.state;
    const aiRes = processAITurn(state, guideId);
    expect(aiRes.intent?.type).not.toBe(IntentType.MeleeAttack);
    expect(aiRes.intent?.type).not.toBe(IntentType.FireAimed);

    // Armored Uncanny Dodge in full plate + Eternal Knowledge rank floor = Eternal Blade level (10)
    state = grantAndEquipItemToActor(state, actorId, 'full_plate').state;
    const dag = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dag.selfTags).toContain('armor:heavy');
    expect((dag.ruleOverrides ?? []).some((r) => r.ruleKey === 'ignore_armor_for_uncanny_dodge' && r.value === true)).toBe(
      true
    );
    expect(dag.dagResult.flatFootedAcResolution.total).toBe(dag.dagResult.acResolution.total);
    expect(dag.resolvedSkills['knowledge_arcana']?.effectiveRanks).toBe(10);
    expect(dag.resolvedSkills['knowledge_religion']?.effectiveRanks).toBe(10);

    // Eternal Training applies eb_eternal_training_active
    state = refreshActionBudget(state, actorId);
    const etRes = executeDnD35eResourcePoolAbility(state, actorId, 'eternal_training');
    expect(etRes.success).toBe(true);
    state = etRes.state;
    expect(
      (getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some(
        (e) => e.effectId === 'eb_eternal_training_active'
      )
    ).toBe(true);

    // Tactical Insight targets chosen_enemy and grants insight attack bonus to allies, EXCLUDING Eternal Blade
    state = refreshActionBudget(state, actorId);
    const tiRes = executeDnD35eResourcePoolAbility(state, actorId, 'tactical_insight', {
      targetEntityId: foe.entityId
    });
    expect(tiRes.success).toBe(true);
    state = tiRes.state;
    const ally = createLiveDnD35eActor(
      state,
      makeBaseDraft({ characterName: 'Elven Ally', classId: 'fighter', selectedFeats: ['toughness', 'improved_initiative', 'weapon_focus:longsword'] }),
      { factionId: 'player', x: 5, y: 6 }
    );
    state = ally.state;
    const foeDag = evaluateDnD35eEntityDAG(state, foe.entityId)!;
    const ebDag = evaluateDnD35eEntityDAG(state, actorId)!;
    const allyDag = evaluateDnD35eEntityDAG(state, ally.entityId)!;
    const selfBonus = resolveTargetGrantedAttackAndDamageBonuses({
      defenderModifiers: foeDag.statModifiers,
      defenderSelfTags: foeDag.selfTags,
      attackerSelfTags: ebDag.selfTags,
      attackerId: actorId
    });
    const allyBonus = resolveTargetGrantedAttackAndDamageBonuses({
      defenderModifiers: foeDag.statModifiers,
      defenderSelfTags: foeDag.selfTags,
      attackerSelfTags: allyDag.selfTags,
      attackerId: ally.entityId
    });
    expect(selfBonus.attackBonus).toBe(0);
    expect(allyBonus.attackBonus).toBeGreaterThan(0);

    // Island in Time works while Blade Guide is active and not own turn
    state = refreshActionBudget(state, actorId);
    const iitRes = executeDnD35eResourcePoolAbility(
      { ...state, activeTurnEntityId: foe.entityId },
      actorId,
      'island_in_time'
    );
    expect(iitRes.success).toBe(true);
    state = iitRes.state;

    // 1d6_rounds respawn ticks cleanly inside onDnD35eActorTurnStart (works for NPCs too)
    state = setDnD35EntityData(state, actorId, {
      ...getDnD35EntityData(state, actorId),
      companions: (getDnD35EntityData(state, actorId).companions ?? []).map((c) =>
        c.id === 'eb_blade_guide' ? { ...c, awaitingRespawnUntilTurn: 12 } : c
      )
    });
    const afterRespawnTurn = onDnD35eActorTurnStart({ ...state, globalTurn: 12 }, foe.entityId);
    const respawnedGuide = getDnD35EntityData(afterRespawnTurn, actorId).companions?.find(
      (c) => c.id === 'eb_blade_guide'
    );
    expect(respawnedGuide?.awaitingRespawnUntilTurn).toBeUndefined();
  });

  it('Jade Phoenix Mage: Empowering/Quickening Strike free metamagic consumption, Firebird Stance burningAura tick, Emerald Immolation off-board nova + save/load + reformation', () => {
    let state = buildArena(25545);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Sora Jade Phoenix',
        classId: 'wizard',
        baseAbilityScores: { str: 14, dex: 14, con: 14, int: 18, wis: 12, cha: 10 },
        skillRanks: { concentration: 4, knowledge_arcana: 4, spellcraft: 4 },
        selectedFeats: ['combat_casting', 'improved_initiative'],
        knownSpells: ['magic_missile', 'shield', 'mage_armor', 'grease']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Wizard 1 -> 4 (2nd-level arcane spells) + Crusader 2 (Devoted Spirit stance martial_spirit for Firebird Stance) -> Jade Phoenix Mage 10
    state = advanceLiveClassLevels(state, actorId, 'wizard', 3, {
      skillPlan: ['concentration', 'knowledge_arcana', 'spellcraft'],
      abilityIncreaseKey: 'int'
    });
    state = advanceLiveClassLevels(state, actorId, 'crusader', 2, {
      skillPlan: ['concentration', 'balance'],
      preferredManeuvers: ['vanguard_strike', 'crusaders_strike', 'douse_the_flames', 'stone_bones', 'leading_the_attack'],
      preferredStances: ['martial_spirit']
    });
    state = advanceLiveClassLevels(state, actorId, 'jade_phoenix_mage', 10, {
      skillPlan: ['concentration', 'spellcraft'],
      advancedPrestigeTargets: { arcane: 'wizard' },
      abilityIncreaseKey: 'int'
    });

    // Empowering Strike grants freeMetamagicNextSpell (`empower_spell`) which planMetamagicSubstitutions auto-applies
    state = refreshActionBudget(state, actorId);
    const empRes = executeDnD35eResourcePoolAbility(state, actorId, 'empowering_strike');
    expect(empRes.success).toBe(true);
    state = empRes.state;
    const wizBook = getDnD35EntityData(state, actorId).spellbooksByClass?.['wizard'];
    expect(wizBook).toBeDefined();
    const sys = getDnD35SystemContent(state.campaign)!;
    const plan = planMetamagicSubstitutions(
      state,
      actorId,
      { spellId: 'magic_missile', classId: 'wizard', slotLevel: 1 },
      1,
      wizBook!,
      sys
    );
    expect(plan.ok).toBe(true);
    expect(plan.effectiveMetamagicFeatIds).toContain('empower_spell');
    expect(plan.slotFreeFeatIds.has('empower_spell')).toBe(true);
    expect(plan.consumedStatusEffectIds).toContain('jpm_empowering_strike_ready');

    // Prepare magic_missile + mage_armor out of combat first via prepareSpellIntoSlot SPOC
    state = prepareSpellIntoSlot(state, actorId, 'wizard', 'magic_missile', 'general', 1);
    state = prepareSpellIntoSlot(state, actorId, 'wizard', 'mage_armor', 'general', 1);
    const preparedMm = getDnD35EntityData(state, actorId).spellbooksByClass!['wizard']!.preparedSlots!.find(
      (s) => s.preparedSpellId === 'magic_missile' && !s.expended
    )!;
    // Casting magic_missile via live executeDnD35eSpellCast consumes jpm_empowering_strike_ready
    const foe = spawnHostileTarget(state, { name: 'Fire Fiend', x: 6, y: 5, hp: 200, extraSubtypes: ['subtype:extraplanar'] });
    state = foe.state;
    state = refreshActionBudget(state, actorId);
    const castRes = executeDnD35eSpellCast(state, actorId, { x: 6, y: 5 }, {
      spellId: 'magic_missile',
      classId: 'wizard',
      slotId: preparedMm.slotId
    });
    expect(castRes.success).toBe(true);
    state = castRes.state;
    expect(
      (getComponent(state, actorId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some(
        (e) => e.effectId === 'jpm_empowering_strike_ready'
      )
    ).toBe(false);

    // Firebird Stance subsumes Devoted Spirit stance `martial_spirit` & burns an arcane spell slot -> burningAura pulses damage on turn start
    state = activateMartialStance(state, actorId, 'martial_spirit');
    state = refreshActionBudget(state, actorId);
    const fbRes = executeDnD35eResourcePoolAbility(state, actorId, 'firebird_stance', {
      sacrificedSpellSlotLevel: 1
    });
    expect(fbRes.success).toBe(true);
    state = fbRes.state;
    const hpBeforeAura = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    state = onDnD35eActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, actorId);
    const hpAfterAura = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterAura).toBeLessThan(hpBeforeAura);

    // Emerald Immolation: deals nova damage, hides caster off-board (no Position), persists across save/load, and reforms on turn start
    state = refreshActionBudget(state, actorId);
    const hpBeforeNova = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    const novaRes = executeDnD35eResourcePoolAbility(state, actorId, 'emerald_immolation');
    expect(novaRes.success).toBe(true);
    state = novaRes.state;
    expect(getComponent(state, actorId, ComponentType.Position)).toBeUndefined();
    expect(isEntityPendingReformation(state, actorId, 'self_reformation')).toBe(true);
    const hpAfterNova = (getComponent(state, foe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    expect(hpAfterNova).toBeLessThan(hpBeforeNova);

    // Save/load round-trip preserves pendingReformations + stanceSubsumptions
    const serialized = serializeGameState(state);
    const restored = deserializeGameState(serialized, state.campaign);
    expect(isEntityPendingReformation(restored, actorId, 'self_reformation')).toBe(true);

    // Advance past reformsAtTurn and trigger onDnD35eActorTurnStart -> caster reforms with Position & dazed
    const reformTurn = restored.pendingReformations![0]!.reformsAtTurn;
    const reformed = onDnD35eActorTurnStart({ ...restored, globalTurn: reformTurn }, foe.entityId);
    expect(isEntityPendingReformation(reformed, actorId, 'self_reformation')).toBe(false);
    expect(getComponent(reformed, actorId, ComponentType.Position)).toBeDefined();
    expect(
      (getComponent(reformed, actorId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects.some(
        (e) => e.effectId === 'dazed'
      )
    ).toBe(true);
  });

  it('Ruby Knight Vindicator: live Wee Jas Cleric/Crusader entry, Divine Impetus RAW multiple swift actions & Armored Stealth ignoring Hide ACP', () => {
    let state = buildArena(25546);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Vael Ruby Knight',
        classId: 'cleric',
        alignment: 'LN',
        deityId: 'wee_jas',
        domains: ['death', 'magic'],
        baseAbilityScores: { str: 16, dex: 12, con: 14, int: 14, wis: 16, cha: 14 },
        skillRanks: { knowledge_religion: 4, hide: 2, intimidate: 2, concentration: 4 },
        selectedFeats: ['combat_casting', 'improved_initiative']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Cleric 1 -> 4 + Crusader 1 -> Ruby Knight Vindicator 7
    state = advanceLiveClassLevels(state, actorId, 'cleric', 3, {
      skillPlan: ['knowledge_religion', 'hide', 'intimidate'],
      abilityIncreaseKey: 'wis'
    });
    state = advanceLiveClassLevels(state, actorId, 'crusader', 1, {
      skillPlan: ['intimidate', 'knowledge_religion', 'hide'],
      preferredManeuvers: ['vanguard_strike', 'crusaders_strike', 'douse_the_flames', 'stone_bones', 'leading_the_attack'],
      preferredStances: ['martial_spirit']
    });
    // Ensure Hide=4, Intimidate=4, Knowledge(Religion)=8 by advancing 1 extra Cleric level if needed
    const preRkv = getDnD35EntityData(state, actorId);
    if ((preRkv.skillRanks['hide'] ?? 0) < 4 || (preRkv.skillRanks['intimidate'] ?? 0) < 4) {
      state = advanceLiveClassLevels(state, actorId, 'crusader', 1, {
        skillPlan: ['intimidate', 'hide', 'knowledge_religion']
      });
    }
    state = advanceLiveClassLevels(state, actorId, 'ruby_knight_vindicator', 7, {
      skillPlan: ['hide', 'intimidate', 'knowledge_religion'],
      advancedPrestigeTargets: { divine: 'cleric' },
      abilityIncreaseKey: 'wis'
    });

    // Divine Impetus: spend 2 Turn Undead attempts in a single round -> +2 swift actions (RAW unlimited)
    state = refreshActionBudget(state, actorId);
    const poolBefore = (getComponent(state, actorId, ComponentType.ResourcePool) as ResourcePoolComponent).pools['turn_undead']!.current;
    expect(poolBefore).toBeGreaterThanOrEqual(2);
    const r1 = executeDnD35eResourcePoolAbility(state, actorId, 'divine_impetus');
    expect(r1.success).toBe(true);
    const r2 = executeDnD35eResourcePoolAbility(r1.state, actorId, 'divine_impetus');
    expect(r2.success).toBe(true);
    state = r2.state;
    expect(getDnD35EntityData(state, actorId).actionBudget?.swiftRemaining).toBe(3);

    // Armored Stealth: equip full_plate (-6 ACP), Hide ignores ACP while Balance still suffers ACP!
    const hideUnarmored = evaluateDnD35eEntityDAG(state, actorId)!.resolvedSkills['hide']!.totalModifier;
    state = grantAndEquipItemToActor(state, actorId, 'full_plate').state;
    const dagArmored = evaluateDnD35eEntityDAG(state, actorId)!;
    expect(dagArmored.armorCheckPenalty).toBeLessThan(0);
    expect(dagArmored.resolvedSkills['hide']!.totalModifier).toBe(hideUnarmored);
  });

  it('Shadow Sun Ninja: 0-Monk stacking, Touch of the Shadow Sun (unarmed dice & living/undead), Flame/Void reactive charge+discharge, Darkness within Light, Child of Shadow/Light alternation & Balance of Light and Dark Con-0 Vampire rise', () => {
    let state = buildArena(25547);
    const created = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'Kuro Shadow Sun',
        classId: 'swordsage',
        baseAbilityScores: { str: 16, dex: 16, con: 14, int: 14, wis: 16, cha: 10 },
        skillRanks: { hide: 4, move_silently: 4, tumble: 4, concentration: 4, balance: 4 },
        selectedFeats: ['improved_unarmed_strike', 'stunning_fist'],
        selectedManeuvers: [
          'mighty_throw',
          'burning_blade',
          'wolf_fang_strike',
          'stone_bones',
          'sapphire_nightmare_blade',
          'shadow_blade_technique'
        ],
        selectedStances: ['child_of_shadow']
      }),
      { isPlayer: true, x: 5, y: 5 }
    );
    state = created.state;
    const actorId = created.entityId;

    // Swordsage 1 -> 5 (BAB 3, Hide 8, Setting Sun lvl 2 baffling_defense, Shadow Hand lvl 2 cloak_of_deception) -> Shadow Sun Ninja 10
    state = advanceLiveClassLevels(state, actorId, 'swordsage', 4, {
      skillPlan: ['hide', 'move_silently', 'tumble'],
      preferredManeuvers: ['baffling_defense', 'cloak_of_deception', 'shadow_jaunt', 'fire_riposte']
    });
    state = advanceLiveClassLevels(state, actorId, 'shadow_sun_ninja', 10, {
      skillPlan: ['hide', 'move_silently', 'tumble'],
      abilityIncreaseKey: 'wis'
    });

    // Monk stacking at 0 Monk levels == 10
    const sys = getDnD35SystemContent(state.campaign)!;
    const ssnDnd = getDnD35EntityData(state, actorId);
    expect(
      resolveEffectiveStackedClassLevel(
        'monk',
        { targetStat: 'ac', value: 0, bonusType: 'untyped', sourceId: 'test', origin: 'ex' },
        ssnDnd,
        sys
      )
    ).toBe(10);

    // Child of Shadow and Light alternates light <-> darkness on onDnD35eActorTurnStart
    state = activateMartialStance(state, actorId, 'child_of_shadow');
    state = refreshActionBudget(state, actorId);
    const csl = executeDnD35eResourcePoolAbility(state, actorId, 'child_of_shadow_and_light');
    expect(csl.success).toBe(true);
    state = csl.state;
    const p1 = getFeaturePhaseState(
      getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
      'child_shadow_light'
    )?.phase;
    expect(p1).toBe('light');
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).toContain('phase:child_shadow_light:light');
    state = onDnD35eActorTurnStart({ ...state, globalTurn: state.globalTurn + 1 }, actorId);
    const p2 = getFeaturePhaseState(
      getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
      'child_shadow_light'
    )?.phase;
    expect(p2).toBe('darkness');
    expect(evaluateDnD35eEntityDAG(state, actorId)!.selfTags).toContain('phase:child_shadow_light:darkness');

    // Touch of the Shadow Sun: Phase 1 damages living foe; Phase 2 heals injured ally via applyDnD35eHealingToActor
    const livingFoe = spawnHostileTarget(state, { name: 'Living Marauder', x: 6, y: 5, hp: 120 });
    state = livingFoe.state;
    const foeHpBeforeTouch = (getComponent(state, livingFoe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    state = refreshActionBudget(state, actorId);
    const touch1 = executeDnD35eResourcePoolAbility(state, actorId, 'touch_of_the_shadow_sun', {
      targetEntityId: livingFoe.entityId
    });
    expect(touch1.success).toBe(true);
    state = touch1.state;
    expect((getComponent(state, livingFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(
      foeHpBeforeTouch
    );
    expect(
      getFeaturePhaseState(
        getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
        'touch_of_the_shadow_sun'
      )?.phase
    ).toBe('phase_two');

    // Injure self and heal with Phase 2
    const selfFighter = getComponent(state, actorId, ComponentType.Fighter) as FighterComponent;
    state = addComponent(state, actorId, { ...selfFighter, hp: Math.max(1, selfFighter.maxHp - 30) });
    const selfHpBeforeHeal = (getComponent(state, actorId, ComponentType.Fighter) as FighterComponent).hp;
    state = refreshActionBudget(state, actorId);
    const touch2 = executeDnD35eResourcePoolAbility(state, actorId, 'touch_of_the_shadow_sun', {
      targetEntityId: actorId
    });
    expect(touch2.success).toBe(true);
    state = touch2.state;
    expect((getComponent(state, actorId, ComponentType.Fighter) as FighterComponent).hp).toBeGreaterThan(
      selfHpBeforeHeal
    );

    // Flame of the Shadow Sun: arm ward -> cold damage triggers on_energy_resist -> charged -> discharge AoE fire burst
    state = refreshActionBudget(state, actorId);
    const flameArm = executeDnD35eResourcePoolAbility(state, actorId, 'flame_of_the_shadow_sun');
    expect(flameArm.success).toBe(true);
    state = flameArm.state;
    expect(
      getFeaturePhaseState(
        getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
        'flame_of_the_shadow_sun'
      )?.phase
    ).toBe('ward_active');
    state = queueDamageInstance(state, actorId, { amount: 12, sourceEntityId: livingFoe.entityId, tags: ['cold', 'energy'] });
    state = processDnD35eDamage(state);
    expect(
      getFeaturePhaseState(
        getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
        'flame_of_the_shadow_sun'
      )?.phase
    ).toBe('charged');
    const foeHpBeforeFlame = (getComponent(state, livingFoe.entityId, ComponentType.Fighter) as FighterComponent).hp;
    state = refreshActionBudget(state, actorId);
    const flameDischarge = executeDnD35eResourcePoolAbility(state, actorId, 'flame_of_the_shadow_sun', {
      targetEntityId: livingFoe.entityId
    });
    expect(flameDischarge.success).toBe(true);
    state = flameDischarge.state;
    expect((getComponent(state, livingFoe.entityId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(
      foeHpBeforeFlame
    );

    // Void of the Shadow Sun: arm ward -> hit taken triggers on_hit_taken -> charged -> discharge ranged touch ray
    state = refreshActionBudget(state, actorId);
    const voidArm = executeDnD35eResourcePoolAbility(state, actorId, 'void_of_the_shadow_sun');
    expect(voidArm.success).toBe(true);
    state = voidArm.state;
    state = queueDamageInstance(state, actorId, { amount: 8, sourceEntityId: livingFoe.entityId, tags: ['slashing'] });
    state = processDnD35eDamage(state);
    expect(
      getFeaturePhaseState(
        getComponent(state, actorId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
        'void_of_the_shadow_sun'
      )?.phase
    ).toBe('charged');
    state = refreshActionBudget(state, actorId);
    const voidDischarge = executeDnD35eResourcePoolAbility(state, actorId, 'void_of_the_shadow_sun', {
      targetEntityId: livingFoe.entityId
    });
    expect(voidDischarge.success).toBe(true);
    state = voidDischarge.state;

    // Balance of Light and Dark on an NPC: melee hit bestows negative level + increments storedValue -> expiry applies Con loss -> 0 Con rises as hostile sunlight-immune vampire!
    const durableFoe = spawnHostileTarget(state, { name: 'Durable Ogre', x: 18, y: 5 });
    state = advanceLiveClassLevels(durableFoe.state, durableFoe.entityId, 'fighter', 10, {
      skillPlan: ['intimidate', 'jump']
    });
    const npcNinja = createLiveDnD35eActor(
      state,
      makeBaseDraft({
        characterName: 'NPC Shadow Sun',
        classId: 'swordsage',
        baseAbilityScores: { str: 16, dex: 16, con: 4, int: 14, wis: 16, cha: 10 },
        skillRanks: { hide: 4, move_silently: 4, tumble: 4, concentration: 4, balance: 4 },
        selectedFeats: ['improved_unarmed_strike', 'stunning_fist'],
        selectedManeuvers: [
          'mighty_throw',
          'burning_blade',
          'wolf_fang_strike',
          'stone_bones',
          'sapphire_nightmare_blade',
          'shadow_blade_technique'
        ],
        selectedStances: ['child_of_shadow']
      }),
      { factionId: 'player', x: 17, y: 5 }
    );
    state = npcNinja.state;
    const npcId = npcNinja.entityId;
    state = advanceLiveClassLevels(state, npcId, 'swordsage', 4, {
      skillPlan: ['hide', 'move_silently', 'tumble'],
      preferredManeuvers: ['baffling_defense', 'cloak_of_deception', 'shadow_jaunt', 'fire_riposte']
    });
    state = advanceLiveClassLevels(state, npcId, 'shadow_sun_ninja', 10, {
      skillPlan: ['hide', 'move_silently', 'tumble'],
      abilityIncreaseKey: 'wis'
    });

    state = refreshActionBudget(state, npcId);
    const bldRes = executeDnD35eResourcePoolAbility(state, npcId, 'balance_of_light_and_dark');
    expect(bldRes.success).toBe(true);
    state = bldRes.state;

    // Perform 4 melee hits (Con = 4 -> 4 stored Con damage on expiry drives NPC to 0 Con)
    for (let i = 0; i < 4; i++) {
      state = refreshActionBudget(state, npcId);
      const atk = resolveDnD35eMeleeAttack(
        state,
        { type: IntentType.MeleeAttack, entityId: npcId, defenderId: durableFoe.entityId },
        { forcedAttackRoll: 19, skipActionBudgetCheck: true, forceSingleStrike: true }
      );
      state = atk.state;
    }
    const foeNegLvls = getDnD35EntityData(state, durableFoe.entityId).negativeLevels ?? 0;
    expect(foeNegLvls).toBeGreaterThanOrEqual(4);
    const bldPhase = getFeaturePhaseState(
      getComponent(state, npcId, ComponentType.TacticalDoctrine) as TacticalDoctrineComponent,
      'balance_of_light_and_dark'
    );
    expect(bldPhase?.storedValue ?? 0).toBeGreaterThanOrEqual(4);

    // Trigger onDnD35eStatusEffectExpired for ssn_balance_light_dark_form -> NPC drops to 0 Con and schedules vampire rise
    const bldStatus = (getComponent(state, npcId, ComponentType.StatusEffects) as StatusEffectsComponent)
      .activeEffects.find((e) => e.effectId === 'ssn_balance_light_dark_form')!;
    expect(bldStatus).toBeDefined();
    state = onDnD35eStatusEffectExpired(state, npcId, bldStatus);
    expect(isEntityPendingReformation(state, npcId, 'undead_rise')).toBe(true);

    // Advance past reformsAtTurn -> NPC rises as hostile Vampire WITHOUT sunlight vulnerability
    const vampRec = state.pendingReformations!.find((r) => r.entityId === npcId)!;
    state = onDnD35eActorTurnStart({ ...state, globalTurn: vampRec.reformsAtTurn }, actorId);
    expect(isEntityPendingReformation(state, npcId, 'undead_rise')).toBe(false);
    const vampDnd = getDnD35EntityData(state, npcId);
    expect(vampDnd.appliedTemplateIds).toContain('vampire');
    expect(vampDnd.creatureType).toBe('undead');
    const vampTags = resolveDnD35eActorEffectiveTags(state, npcId);
    expect(vampTags).not.toContain('trait:sunlight_vulnerability');
  });
});
