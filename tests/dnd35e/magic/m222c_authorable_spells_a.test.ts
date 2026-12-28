import { describe, expect, test } from 'bun:test';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveEffectiveDamageReduction } from '../../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveActorEffectiveSensoryProfile } from '../../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import { ComponentType, type FighterComponent, type FieldComponent } from '../../../src/types/components.types.ts';
import { getComponent, queryEntities } from '../../../src/core/ecs/ecs_core.ts';
import { initRNG } from '../../../src/core/rng.ts';
import { buildAuthorableSpellArena, runAuthorableSpellBatch } from './_helpers/m222c_spell_arena.ts';

const AUTHORABLE_SPELLS_A: ReadonlyArray<string> = [
  'abolish_shadows', 'accelerated_movement', 'accuracy', 'aching_dread', 'acid_orb_lesser',
  'acid_rain', 'acid_storm', 'adept_spirit', 'adoration_of_the_frightful', 'adrenaline_surge',
  'aerial_alacrity', 'affect_normal_fires', 'aging_touch', 'aid_legions', 'aid_mass',
  'air_breathing', 'airbubble', 'algid_enhancement', 'align_weapon', 'align_weapon_mass',
  'allegro', 'allied_footsteps', 'alter_self', 'amplify_damage', 'analyze_dweomer',
  'anamensis', 'anarchic_water', 'ancestral_vengeance', 'ancient_knowledge', 'ancient_wisdom',
  'anger_of_the_noonday_sun', 'angry_ache', 'animal_form', 'animal_spirit', 'animal_spirit_mass',
  'animalistic_power', 'animalistic_power_mass', 'anti_ectoplasm_shell', 'anticold_sphere',
  'antidragon_aura', 'antidragon_aura_greater', 'antifire_sphere', 'antiplant_shell',
  'anvil_of_the_kami', 'apparition', 'appear_as_wizard', 'appear_behind', 'appraising_touch',
  'arc_of_lightning', 'arcane_lock', 'arcane_lock_improved', 'arcane_mark', 'arcane_sensitivity',
  'arcane_sight', 'arcane_sight_greater', 'arcane_spellsurge', 'arctic_haze', 'armor_lock',
  'armor_of_darkness', 'armor_piercing_missile', 'armored_vermin', 'arrow_mind',
  'aspect_of_the_deity', 'aspect_of_the_deity_lesser', 'aspect_of_the_icy_hunter',
  'aspect_of_the_platinum_dragon', 'attraction', 'attune_form', 'augment_familiar',
  'augment_truefriend', 'aura_against_flame', 'aura_of_cold_greater',
  'aura_of_cold_lesser', 'aura_of_evasion', 'aura_of_glory', 'aura_of_power', 'aura_of_vitality',
  'avoid_planar_effects', 'awaken_sin', 'awaken_the_mind', 'awaken_the_spirit'
];

const ARENA = buildAuthorableSpellArena();

describe('Wave 222C-1: Exhaustive Authorable Spells Batch A (82 Spells)', () => {
  test('half 1 of A spells (41 spells) cast cleanly through live executeDnD35eSpellCast', () => {
    runAuthorableSpellBatch(ARENA, AUTHORABLE_SPELLS_A.slice(0, 41));
  }, 15_000);

  test('half 2 of A spells (41 spells) cast cleanly through live executeDnD35eSpellCast', () => {
    runAuthorableSpellBatch(ARENA, AUTHORABLE_SPELLS_A.slice(41));
  }, 15_000);

  test('live mechanical verification for representative A spells (stat buffs, temp HP, damage, fields)', () => {
    initRNG(22205);
    const wizId = ARENA.castersByClass['wizard']!;
    const clrId = ARENA.castersByClass['cleric']!;

    const orbRes = executeDnD35eSpellCast(ARENA.state, wizId, { x: 5, y: 4, z: 0 }, {
      classId: 'wizard',
      spellId: 'acid_orb_lesser',
      bypassSlotSpend: true
    });
    expect(orbRes.success).toBe(true);
    const enemyAfterOrb = getComponent(orbRes.state, ARENA.enemyId, ComponentType.Fighter) as FighterComponent;
    expect(enemyAfterOrb.hp).toBeLessThan(100);

    const allegroRes = executeDnD35eSpellCast(ARENA.state, ARENA.castersByClass['bard']!, { x: 5, y: 5, z: 0 }, {
      classId: 'bard',
      spellId: 'allegro',
      bypassSlotSpend: true
    });
    expect(allegroRes.success).toBe(true);
    const allegroDag = evaluateDnD35eEntityDAG(allegroRes.state, ARENA.castersByClass['bard']!)!;
    expect(allegroDag.dagResult.speed).toBeGreaterThanOrEqual(60);

    const apBefore = evaluateDnD35eEntityDAG(ARENA.state, clrId)!;
    const apRes = executeDnD35eSpellCast(ARENA.state, clrId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'animalistic_power',
      bypassSlotSpend: true
    });
    expect(apRes.success).toBe(true);
    const apDag = evaluateDnD35eEntityDAG(apRes.state, clrId)!;
    expect(apDag.dagResult.abilityBreakdowns!.str.effectiveScore).toBe(
      apBefore.dagResult.abilityBreakdowns!.str.effectiveScore + 2
    );
    expect(apDag.dagResult.abilityBreakdowns!.dex.effectiveScore).toBe(
      apBefore.dagResult.abilityBreakdowns!.dex.effectiveScore + 2
    );
    expect(apDag.dagResult.abilityBreakdowns!.con.effectiveScore).toBe(
      apBefore.dagResult.abilityBreakdowns!.con.effectiveScore + 2
    );

    const platRes = executeDnD35eSpellCast(ARENA.state, wizId, { x: 5, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'aspect_of_the_platinum_dragon',
      bypassSlotSpend: true,
      isSpellLikeAbility: true,
      casterLevelOverride: 17
    });
    expect(platRes.success).toBe(true);
    expect(getDnD35EntityData(platRes.state, wizId).tempHp).toBe(110);

    const hazeRes = executeDnD35eSpellCast(ARENA.state, ARENA.castersByClass['druid']!, { x: 5, y: 4, z: 0 }, {
      classId: 'druid',
      spellId: 'arctic_haze',
      bypassSlotSpend: true
    });
    expect(hazeRes.success).toBe(true);
    const fieldIds = queryEntities(hazeRes.state, [ComponentType.Field]);
    expect(
      fieldIds.some((fid) => (getComponent(hazeRes.state, fid, ComponentType.Field) as FieldComponent).spellId === 'arctic_haze')
    ).toBe(true);

    const deityRes = executeDnD35eSpellCast(ARENA.state, clrId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'aspect_of_the_deity',
      bypassSlotSpend: true
    });
    expect(deityRes.success).toBe(true);
    expect(resolveActorEffectiveSensoryProfile(deityRes.state, clrId).darkvisionRangeFt).toBeGreaterThanOrEqual(60);
    const deityDr = resolveEffectiveDamageReduction(getDnD35EntityData(deityRes.state, clrId));
    expect(deityDr?.amount).toBe(10);
    expect(deityDr?.bypassTags).toContain('magic');

    const auraRes = executeDnD35eSpellCast(ARENA.state, wizId, { x: 5, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'antidragon_aura_greater',
      bypassSlotSpend: true
    });
    expect(auraRes.success).toBe(true);
    expect(evaluateDnD35eEntityDAG(auraRes.state, wizId)!.dndData.immunities).toContain('mind_affecting');
  });
});
