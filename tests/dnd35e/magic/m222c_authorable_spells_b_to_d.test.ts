import { describe, expect, test } from 'bun:test';
import { addComponent, getComponent, queryEntities } from '../../../src/core/ecs/ecs_core.ts';
import { evaluateDnD35eEntityDAG } from '../../../src/rulesets/dnd35e/cartridge/dnd35e_dag_adapter.ts';
import { resolveEffectiveDamageReduction } from '../../../src/rulesets/dnd35e/combat/damage_vitality.ts';
import { executeDnD35eSpellCast } from '../../../src/rulesets/dnd35e/magic/spell_cast_resolver.ts';
import { resolveActorEffectiveSensoryProfile } from '../../../src/rulesets/dnd35e/spatial/sense_resolver.ts';
import { getDnD35EntityData } from '../../../src/rulesets/dnd35e/srd_registry.ts';
import {
  ComponentType,
  type EquipmentComponent,
  type FieldComponent,
  type FighterComponent,
  type ItemComponent,
  type PositionComponent,
  type StatusEffectsComponent
} from '../../../src/types/components.types.ts';
import { buildAuthorableSpellArena, runAuthorableSpellBatch } from './_helpers/m222c_spell_arena.ts';

const AUTHORABLE_SPELLS_B_TO_D: ReadonlyArray<string> = [
  'babau_slime', 'backlash', 'baleful_transposition', 'ball_of_fangs', 'balor_nimbus',
  'banish_the_air', 'barrier_of_deflection', 'bat_accident', 'battle_fright', 'battle_fury',
  'battle_tentacles', 'battlefield_fortification', 'battlefield_illumination',
  'battlemagic_perception', 'beastmask', 'befoul_water', 'belker_claws', 'benign_transposition',
  'bestow_curse', 'big_sky', 'blacklight', 'blade_of_blood', 'blade_thirst', 'blades_of_fire',
  'bladeweave', 'blast_of_air', 'blast_of_flame', 'blazing_star', 'bleed', 'bleeding',
  'bless_water', 'bless_weapon', 'bless_weapon_swift', 'blessed_aim',
  'blessing_of_mizu_no_kami', 'blessing_of_the_righteous', 'blessings_of_isora', 'blight_fire',
  'blinding_spittle', 'blindscorch', 'blindsight', 'blistering_radiance', 'blood_blister',
  'bloodbriars', 'bloodfreeze_arrow', 'bloodlust', 'blunt_natural_weapons', 'bo_of_water',
  'body_ward', 'boiling_blood', 'bone_chill', 'bone_rot', 'bone_soften', 'bone_spear',
  'bone_spurs', 'boneblast', 'boneharden', 'bonerattle', 'breath_weapon_admixture',
  'breath_weapon_substitution', 'brumal_stiffening', 'bulls_strength_mass', 'burrow',
  'burrow_mass', 'cacophonic_burst', 'calders_starry_sky', 'call_of_honor', 'camouflage',
  'cats_grace_mass', 'caustic_bile', 'celestial_blood', 'circle_of_cold', 'clarity_of_purpose',
  'cold_orb_lesser', 'column_of_ice', 'condemnation', 'cone_of_dimness', 'crack_ice',
  'create_bad_corpse_dust', 'create_barrier_of_naach_tith', 'crown_of_clarity',
  'crushing_despair', 'daze_animal', 'daze_monster', 'death_coil', 'demonflesh',
  'detect_tighmaevril', 'dimension_hop', 'dimension_leap', 'dimension_shuffle',
  'dimension_step', 'dissonant_chord', 'divine_agility'
];

const ARENA = buildAuthorableSpellArena();

describe('Wave 222C-1: Exhaustive Authorable Spells Batch B-D (93 Spells)', () => {
  test('half 1 of B-D spells (47 spells) cast cleanly through live executeDnD35eSpellCast', () => {
    runAuthorableSpellBatch(ARENA, AUTHORABLE_SPELLS_B_TO_D.slice(0, 47));
  }, 15_000);

  test('half 2 of B-D spells (46 spells) cast cleanly through live executeDnD35eSpellCast', () => {
    runAuthorableSpellBatch(ARENA, AUTHORABLE_SPELLS_B_TO_D.slice(47));
  }, 15_000);

  test('live mechanical verification for representative B-D spells (buffs, burrow, transposition, fields, orbs)', () => {
    const wizId = ARENA.castersByClass['wizard']!;
    const clrId = ARENA.castersByClass['cleric']!;
    const drdId = ARENA.castersByClass['druid']!;

    const agBefore = evaluateDnD35eEntityDAG(ARENA.state, clrId)!;
    const agRes = executeDnD35eSpellCast(ARENA.state, clrId, { x: 5, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'divine_agility',
      bypassSlotSpend: true
    });
    expect(agRes.success).toBe(true);
    const agDag = evaluateDnD35eEntityDAG(agRes.state, clrId)!;
    expect(agDag.dagResult.abilityBreakdowns!.dex.effectiveScore).toBe(
      agBefore.dagResult.abilityBreakdowns!.dex.effectiveScore + 10
    );

    const burRes = executeDnD35eSpellCast(ARENA.state, drdId, { x: 6, y: 5, z: 0 }, {
      classId: 'druid',
      spellId: 'burrow',
      bypassSlotSpend: true
    });
    expect(burRes.success).toBe(true);
    const burDag = evaluateDnD35eEntityDAG(burRes.state, ARENA.allyId)!;
    expect(burDag.dagResult.derivedMovementSpeedsFt.burrow).toBe(30);

    const swapSetupState = addComponent(ARENA.state, wizId, { type: ComponentType.Position, x: 4, y: 4, z: 0 });
    const swapRes = executeDnD35eSpellCast(swapSetupState, wizId, { x: 6, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'benign_transposition',
      bypassSlotSpend: true
    });
    expect(swapRes.success).toBe(true);
    const wizPos = getComponent(swapRes.state, wizId, ComponentType.Position) as PositionComponent;
    const allyPos = getComponent(swapRes.state, ARENA.allyId, ComponentType.Position) as PositionComponent;
    expect(wizPos.x).toBe(6);
    expect(wizPos.y).toBe(5);
    expect(allyPos.x).toBe(4);
    expect(allyPos.y).toBe(4);

    const wizEquipForOrb = getComponent(ARENA.state, wizId, ComponentType.Equipment) as EquipmentComponent;
    const unarmoredForOrb = addComponent(ARENA.state, wizId, {
      ...wizEquipForOrb,
      slots: wizEquipForOrb.slots.map((s) => (s.id === 'torso_1' ? { ...s, equippedItem: null } : s))
    });
    const colRes = executeDnD35eSpellCast(unarmoredForOrb, wizId, { x: 5, y: 4, z: 0 }, {
      classId: 'wizard',
      spellId: 'cold_orb_lesser',
      bypassSlotSpend: true
    });
    expect(colRes.success).toBe(true);
    expect((getComponent(colRes.state, ARENA.enemyId, ComponentType.Fighter) as FighterComponent).hp).toBeLessThan(100);

    const blRes = executeDnD35eSpellCast(ARENA.state, wizId, { x: 5, y: 4, z: 0 }, {
      classId: 'wizard',
      spellId: 'blacklight',
      bypassSlotSpend: true
    });
    expect(blRes.success).toBe(true);
    expect(
      queryEntities(blRes.state, [ComponentType.Field]).some(
        (fid) => (getComponent(blRes.state, fid, ComponentType.Field) as FieldComponent).spellId === 'blacklight'
      )
    ).toBe(true);

    const camoRes = executeDnD35eSpellCast(ARENA.state, drdId, { x: 5, y: 5, z: 0 }, {
      classId: 'druid',
      spellId: 'camouflage',
      bypassSlotSpend: true
    });
    expect(camoRes.success).toBe(true);
    const camoEffects = (getComponent(camoRes.state, drdId, ComponentType.StatusEffects) as StatusEffectsComponent).activeEffects;
    expect(camoEffects.some((e) => e.effectId.includes('camouflage'))).toBe(true);

    const bsRes = executeDnD35eSpellCast(ARENA.state, wizId, { x: 6, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'blindsight',
      bypassSlotSpend: true
    });
    expect(bsRes.success).toBe(true);
    expect(resolveActorEffectiveSensoryProfile(bsRes.state, ARENA.allyId).blindsightRangeFt).toBe(30);

    const bofRes = executeDnD35eSpellCast(ARENA.state, wizId, { x: 5, y: 5, z: 0 }, {
      classId: 'wizard',
      spellId: 'blades_of_fire',
      bypassSlotSpend: true
    });
    expect(bofRes.success).toBe(true);
    const wizEquip = getComponent(bofRes.state, wizId, ComponentType.Equipment) as EquipmentComponent;
    const mainHandId = wizEquip.slots.find((s) => s.id === 'hand_1')?.equippedItem ?? undefined;
    expect(mainHandId).toBeDefined();
    const wepItem = getComponent(bofRes.state, mainHandId!, ComponentType.Item) as ItemComponent | undefined;
    expect(
      wepItem?.itemOverlays?.some(
        (o) => o.triggerDescriptor?.damageDice === '1d8' && o.triggerDescriptor?.damageType === 'fire'
      )
    ).toBe(true);

    const cbRes = executeDnD35eSpellCast(ARENA.state, clrId, { x: 6, y: 5, z: 0 }, {
      classId: 'cleric',
      spellId: 'celestial_blood',
      bypassSlotSpend: true
    });
    expect(cbRes.success).toBe(true);
    const cbDr = resolveEffectiveDamageReduction(getDnD35EntityData(cbRes.state, ARENA.allyId));
    expect(cbDr?.amount).toBe(10);
    expect(cbDr?.bypassTags).toContain('evil');
  });
});
