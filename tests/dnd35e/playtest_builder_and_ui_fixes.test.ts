import { describe, expect, test } from 'bun:test';
import { initRNG } from '../../src/core/rng.ts';
import { buildCreationDraftPrerequisiteContext } from '../../src/rulesets/dnd35e/builder/builder_draft_prereq_context.ts';
import { hasRaceRacialHitDice } from '../../src/rulesets/dnd35e/builder/builder_ecl.ts';
import {
  collectActorProficiencies,
  isActorProficientWithItem
} from '../../src/rulesets/dnd35e/builder/builder_prereq_proficiencies.ts';
import type { CharacterCreationDraft } from '../../src/rulesets/dnd35e/character_builder.ts';
import { evaluatePrerequisiteAST } from '../../src/rulesets/dnd35e/prerequisites.ts';
import { getDnD35ItemsRegistry } from '../../src/rulesets/dnd35e/srd_registry.ts';
import { getDnD35SystemContent } from '../../src/rulesets/dnd35e/types/dnd35e_system.types.ts';
import { projectCharacterSheetData } from '../../src/rulesets/dnd35e/ui/dnd35e_ui_char_sheet.ts';
import {
  formatDnD35eClassFeatureLabel,
  formatDnD35eDomainLabel,
  formatDnD35eFeatLabel
} from '../../src/rulesets/dnd35e/ui/dnd35e_label_formatter.ts';
import { createLiveDnD35eActor } from '../_helpers/dnd35e_live.ts';
import { buildOpenArenaState, loadCampaignFromDisk } from '../_helpers/fixtures.ts';

const campaign = loadCampaignFromDisk('dnd35e-crypt');
const sys = getDnD35SystemContent(campaign)!;

function buildFighterDraft(overrides?: Partial<CharacterCreationDraft>): CharacterCreationDraft {
  return {
    characterName: 'Sir Aldric',
    raceId: 'human',
    classId: 'fighter',
    alignment: 'LG',
    abilityMethod: 'point_buy',
    pointBuyBudget: 32,
    baseAbilityScores: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 },
    selectedAcfs: [],
    domains: [],
    prohibitedSchools: [],
    skillRanks: { climb: 4, jump: 4 },
    selectedFeats: ['weapon_focus:longsword', 'toughness'],
    knownSpells: [],
    equipmentMode: 'custom',
    customEquipmentItems: [],
    ...overrides
  };
}

describe('Playtest Stabilization — Builder RHD, Psionic Prereqs, Gear Shop Proficiency & Label Formatting', () => {
  test('Racial Hit Dice gating: Human has no RHD while monstrous races with racial HD report true', () => {
    const human = sys.races['human'];
    expect(human).toBeDefined();
    expect(hasRaceRacialHitDice(human)).toBe(false);

    const raceWithRhd = Object.values(sys.races).find(
      (race) => (race.rhdProgression?.baseHdCount ?? 0) > 0 || (race.rhdProgression?.tiers.length ?? 0) > 0
    );
    expect(raceWithRhd).toBeDefined();
    expect(hasRaceRacialHitDice(raceWithRhd)).toBe(true);
    expect(hasRaceRacialHitDice(undefined)).toBe(false);
  });

  test('Psionic & Metapsionic feats require is_psionic_creature / min_manifester_level; Wild Talent unlocks psionic feats', () => {
    const fighterDraft = buildFighterDraft({ selectedFeats: [] });
    const baseCtx = buildCreationDraftPrerequisiteContext(fighterDraft, sys, []);

    const psionicBody = sys.feats['psionic_body']!;
    const quickenPower = sys.feats['quicken_power']!;
    const wildTalent = sys.feats['wild_talent']!;

    expect(psionicBody.prerequisites).toBeDefined();
    expect(quickenPower.prerequisites).toBeDefined();

    expect(baseCtx.isPsionicCreature).toBe(false);
    expect(evaluatePrerequisiteAST(psionicBody.prerequisites!, baseCtx)).toBe(false);
    expect(evaluatePrerequisiteAST(quickenPower.prerequisites!, baseCtx)).toBe(false);

    // Wild Talent remains available to non-psionic characters and unlocks psionic feats in chained slots.
    const wildTalentEligible =
      !wildTalent.prerequisites || evaluatePrerequisiteAST(wildTalent.prerequisites, baseCtx);
    expect(wildTalentEligible).toBe(true);

    const chainedCtx = buildCreationDraftPrerequisiteContext(fighterDraft, sys, ['wild_talent']);
    expect(chainedCtx.isPsionicCreature).toBe(true);
    expect(evaluatePrerequisiteAST(psionicBody.prerequisites!, chainedCtx)).toBe(true);
    // Metapsionic feats still require manifesting (ML >= 1), not merely Wild Talent.
    expect(evaluatePrerequisiteAST(quickenPower.prerequisites!, chainedCtx)).toBe(false);

    // Soulknife gains Wild Talent / trait:naturally_psionic at Level 1 -> psionic creature, but ML 0.
    const soulknifeDraft = buildFighterDraft({
      characterName: 'Vaelis',
      classId: 'soulknife',
      baseAbilityScores: { str: 14, dex: 14, con: 12, int: 10, wis: 12, cha: 10 },
      selectedFeats: []
    });
    const soulknifeCtx = buildCreationDraftPrerequisiteContext(soulknifeDraft, sys, []);
    expect(soulknifeCtx.isPsionicCreature).toBe(true);
    expect(evaluatePrerequisiteAST(psionicBody.prerequisites!, soulknifeCtx)).toBe(true);
    expect(evaluatePrerequisiteAST(quickenPower.prerequisites!, soulknifeCtx)).toBe(false);

    // A manifesting character (ML >= 1) satisfies metapsionic feats too.
    const manifesterCtx = { ...soulknifeCtx, manifesterLevel: 1 };
    expect(evaluatePrerequisiteAST(quickenPower.prerequisites!, manifesterCtx)).toBe(true);

    // Every one of the 20 backfilled psionic/metapsionic feats must reject a non-psionic Human Fighter.
    const backfilledPsionicFeatIds = [
      'greater_psionic_endowment',
      'psicrystal_containment',
      'psionic_affinity',
      'psionic_body',
      'psionic_charge',
      'psionic_endowment',
      'psionic_hole',
      'psionic_mastery',
      'psionic_meditation',
      'psionic_weapon',
      'psithief',
      'psychic_luck',
      'psychic_renewal',
      'quicken_power',
      'split_psionic_ray',
      'stygian_power',
      'thri_kreen_carapace',
      'transdimensional_power',
      'twin_power',
      'unconditional_power'
    ];
    for (const featId of backfilledPsionicFeatIds) {
      const def = sys.feats[featId];
      expect(def).toBeDefined();
      expect(def!.prerequisites).toBeDefined();
      expect(evaluatePrerequisiteAST(def!.prerequisites!, baseCtx)).toBe(false);
    }
  });

  test('Gear Shop proficiency inherits cleanly across baseItemId chains (Longsword, Masterwork, Cold Iron)', () => {
    const itemsRegistry = getDnD35ItemsRegistry(campaign);
    // Also check WeakMap memoization returns identical registry reference for same campaign.
    expect(getDnD35ItemsRegistry(campaign)).toBe(itemsRegistry);

    const wizardWithLongswordProf = collectActorProficiencies(
      [
        {
          trackId: 'wizard',
          levels: 1,
          hitDieSides: 4,
          babCurve: 'half',
          fortCurve: 'poor',
          refCurve: 'poor',
          willCurve: 'good',
          skillPointsPerLevel: 2,
          trackCategory: 'class'
        }
      ],
      sys.classes,
      'human',
      ['martial_weapon_proficiency:longsword'],
      [],
      [],
      undefined,
      sys
    );

    const longsword = itemsRegistry['longsword']!;
    const masterworkLongsword = itemsRegistry['masterwork_longsword']!;
    const coldIronLongsword = itemsRegistry['cold_iron_longsword']!;
    const greataxe = itemsRegistry['greataxe']!;

    expect(longsword).toBeDefined();
    expect(masterworkLongsword).toBeDefined();
    expect(coldIronLongsword).toBeDefined();
    expect(greataxe).toBeDefined();

    expect(isActorProficientWithItem(longsword, itemsRegistry, wizardWithLongswordProf)).toBe(true);
    expect(isActorProficientWithItem(masterworkLongsword, itemsRegistry, wizardWithLongswordProf)).toBe(true);
    expect(isActorProficientWithItem(coldIronLongsword, itemsRegistry, wizardWithLongswordProf)).toBe(true);
    expect(isActorProficientWithItem(greataxe, itemsRegistry, wizardWithLongswordProf)).toBe(false);

    // Order-independent multi-hop baseItemId inheritance in collectActorProficiencies.
    const variantChainRegistry = {
      ...itemsRegistry,
      zz_magic_longsword: { ...coldIronLongsword, id: 'zz_magic_longsword', baseItemId: 'cold_iron_longsword' }
    };
    const chainSys = { ...sys, items: variantChainRegistry };
    const chainProfs = collectActorProficiencies(
      [
        {
          trackId: 'wizard',
          levels: 1,
          hitDieSides: 4,
          babCurve: 'half',
          fortCurve: 'poor',
          refCurve: 'poor',
          willCurve: 'good',
          skillPointsPerLevel: 2,
          trackCategory: 'class'
        }
      ],
      chainSys.classes,
      'human',
      ['martial_weapon_proficiency:longsword'],
      [],
      [],
      undefined,
      chainSys
    );
    expect(chainProfs.proficientWeaponIds).toContain('zz_magic_longsword');

    // Tower shields use armorCategory: 'tower_shield' and require 'tower' shield proficiency.
    const towerShield = itemsRegistry['tower_shield']!;
    expect(towerShield).toBeDefined();
    expect(isActorProficientWithItem(towerShield, itemsRegistry, wizardWithLongswordProf)).toBe(false);
    expect(
      isActorProficientWithItem(towerShield, itemsRegistry, {
        ...wizardWithLongswordProf,
        proficientShieldCategories: ['shield']
      })
    ).toBe(false);
    expect(
      isActorProficientWithItem(towerShield, itemsRegistry, {
        ...wizardWithLongswordProf,
        proficientShieldCategories: ['tower']
      })
    ).toBe(true);
  });

  test('Progress & Features and character sheet format parameterized feats, domains, and features without raw slugs', () => {
    initRNG(7101);
    expect(formatDnD35eFeatLabel('martial_weapon_proficiency:longsword', sys).name).toBe(
      'Martial Weapon Proficiency (Longsword)'
    );
    expect(formatDnD35eFeatLabel('weapon_focus:longsword', sys).name).toBe('Weapon Focus (Longsword)');
    expect(formatDnD35eDomainLabel('war', sys)).toBe('Domain: War');
    expect(formatDnD35eClassFeatureLabel('turn_undead', sys, ['cleric']).name).not.toContain('_');

    const { state: s0 } = buildOpenArenaState(campaign, { playerX: 5, playerY: 5 });
    const { state, entityId } = createLiveDnD35eActor(
      s0,
      buildFighterDraft({
        raceId: 'elf',
        classId: 'cleric',
        deityId: 'corellon_larethian',
        domains: ['war', 'good'],
        selectedFeats: ['weapon_focus:longsword']
      }),
      { isPlayer: true }
    );

    const sheet = projectCharacterSheetData({ state, entityId });
    expect(sheet.levelSummary).toBe('Cleric 1');
    expect(sheet.raceName).toBe('ELF');
    const entries = sheet.featureEntries ?? [];
    const featNames = entries.map((f) => f.name);
    expect(featNames).toContain('Weapon Focus (Longsword)');
    expect(featNames).toContain('Domain: War');

    for (const feature of entries) {
      expect(feature.name).not.toMatch(/^[a-z0-9_]+:[a-z0-9_]+$/);
      expect(feature.name).not.toContain('_');
    }
  });
});
