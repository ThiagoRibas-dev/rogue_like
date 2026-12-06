import fs from 'fs';

interface InputRow {
  entryId: string;
  title: string;
  sourcePath: string;
  sourceBlob: string;
  sourceQuality: string;
  limitations: string[];
  gameArtifacts: Array<{ artifactId: string; artifactPath: string; matchKind: string }>;
}

interface Spec {
  readiness:
    | 'verified-implemented'
    | 'declared-only'
    | 'authorable-now'
    | 'composition-required'
    | 'cartridge-primitive-missing'
    | 'console-primitive-missing'
    | 'source-blocked'
    | 'reference-only';
  fams: string[];
  gaps?: string[];
  ev: string[];
  conf?: 'high' | 'medium' | 'low';
}

const familyFps = JSON.parse(
  fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')
) as Record<string, string>;

const inv = JSON.parse(
  fs.readFileSync('docs/dnd35e/corpus/catalogue/audit/inventory.json', 'utf8')
) as { runtimeFingerprint: string };

const validGapIds = new Set<string>([
  ...fs
    .readFileSync('docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { gapId: string }).gapId),
  ...fs
    .readFileSync('docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { gapId: string }).gapId)
]);

function buildFp(fams: string[]): string {
  if (fams.length === 0) return inv.runtimeFingerprint;
  const fps = Array.from(
    new Set(
      fams.map((f) => {
        const fp = familyFps[f];
        if (!fp) throw new Error(`Unknown mechanicFamily: ${f}`);
        return fp;
      })
    )
  ).sort();
  return fps.join(',');
}

function emitLane(lane: string, specs: Record<string, Spec>): void {
  const inputs = fs
    .readFileSync(`.staging/lanes/${lane}.input.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as InputRow);

  if (Object.keys(specs).length !== inputs.length) {
    throw new Error(`${lane}: spec count ${Object.keys(specs).length} !== input count ${inputs.length}`);
  }

  const outLines: string[] = [];
  for (const inp of inputs) {
    const spec = specs[inp.entryId];
    if (!spec) throw new Error(`${lane}: missing spec for ${inp.entryId}`);
    const gaps = spec.gaps ?? [];
    for (const g of gaps) {
      if (!validGapIds.has(g)) throw new Error(`${lane}/${inp.entryId}: unknown gapId ${g}`);
    }
    const row = {
      entryId: inp.entryId,
      mechanicFamilies: spec.fams,
      readiness: spec.readiness,
      reviewedSourceBlob: inp.sourceBlob,
      reviewedRuntimeFingerprint: buildFp(spec.fams),
      primitiveGapIds: gaps,
      evidence: spec.ev,
      confidence: spec.conf ?? 'high',
      reviewStatus: 'complete'
    };
    outLines.push(JSON.stringify(row));
  }

  const outPath = `docs/dnd35e/corpus/catalogue/audit/lane-patches/${lane}.jsonl`;
  fs.writeFileSync(outPath, outLines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${lane}.jsonl (${outLines.length} rows)`);
}

const SPELLS_F07_01: Record<string, Spec> = {
  'spells:harmonicvoid': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel'],
    ev: [
      'First review (lane spells-f07-01): HARMONIC VOID (docs/dnd35e/corpus/compendium/spells/H/Harmonic Void.md; Dragon Magazine 335; Bard 5 Evocation [Sonic], Personal, 1 round/level): discordant aura forcing Concentration checks to cast spells and negating sonic effects.',
      'Runtime check: no Tier 3 spell artifact exists; discordant concentration disruption aura requires composite script.'
    ]
  },
  'spells:harmonizegreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy'],
    ev: [
      'First review (lane spells-f07-01): HARMONIZE, GREATER (docs/dnd35e/corpus/compendium/spells/H/Harmonize, Greater.md; Races of Stone 162; Bard 4 Transmutation, Personal, 1 min./level): allows bardic music activation as a move action and maintenance as a free action.',
      'Runtime check: no Tier 3 spell artifact exists; bardic music action economy shift requires composite script.'
    ]
  },
  'spells:harmonizeracesofstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy'],
    ev: [
      'First review (lane spells-f07-01): HARMONIZE (RACES OF STONE) (docs/dnd35e/corpus/compendium/spells/H/Harmonize (Races of Stone).md; Races of Stone 162; Bard 2 Transmutation, Personal, 1 min./level): allows starting bardic music as a move action.',
      'Runtime check: no Tier 3 spell artifact exists; bardic performance action economy reduction requires composite script.'
    ]
  },
  'spells:harmonizesongandsilence': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f07-01): HARMONIZE (SONG AND SILENCE) (docs/dnd35e/corpus/compendium/spells/H/Harmonize (Song and Silence).md; Song and Silence; Bard 2 Transmutation, Close, Concentration): enables two to four bards to pool Perform checks into a joint performance.',
      'Runtime check: no Tier 3 spell artifact exists; multi-bard cooperative perform pooling requires composite script.'
    ]
  },
  'spells:harvestofdeath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HARVEST OF DEATH (docs/dnd35e/corpus/compendium/spells/H/Harvest of Death.md; Magic of Rokugan; Maho 5 Necromancy, Medium, Instantaneous): curdles blood of living targets in area, dealing negative energy damage.',
      'Runtime check: no Tier 3 spell artifact exists; maho blood-curdling blast requires composite script.'
    ]
  },
  'spells:harvestofjade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HARVEST OF JADE (docs/dnd35e/corpus/compendium/spells/H/Harvest of Jade.md; Magic of Rokugan; Shugenja 3 Conjuration (Healing), Touch, 1 hour/level): imbues jade talisman with stored healing released on touch.',
      'Runtime check: no Tier 3 spell artifact exists; jade healing talisman requires composite script.'
    ]
  },
  'spells:haste': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:full-attack-routines', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f07-01): HASTE (docs/dnd35e/corpus/compendium/spells/H/Haste.md; Bard 3/Sor/Wiz 3 Transmutation, Close, 1 round/level): grants extra attack on full attack (`extra_full_bab_attacks` haste bonus), +1 attack, +1 dodge AC and Reflex saves, and +30 ft movement speed.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/haste.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts lines 761-771 (haste spell bundle emitting extra_full_bab_attacks haste modifier and dodge save modifier), tests/core/unified_round_clock.test.ts lines 126-215 (hasted movement energy cost and active effect round duration ticking), and tests/combat/durability_spellbooks_ecology.test.ts lines 299-352.'
    ]
  },
  'spells:hastemass': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Haste, Mass (docs/dnd35e/corpus/compendium/spells/H/Haste, Mass.md) lists School Unknown, blank Spell Resistance, and "No description available." with description text unparsed inside the Duration line.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Haste, Mass.'
    ]
  },
  'spells:hastenrecovery': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HASTEN RECOVERY (docs/dnd35e/corpus/compendium/spells/H/Hasten Recovery.md; Kalamar: Player\'s Guide; Cleric 1 Conjuration (Healing), Touch, 1 hour/level): accelerates subject\'s natural recovery rate for nonlethal damage.',
      'Runtime check: no Tier 3 spell artifact exists; nonlethal recovery acceleration requires composite script.'
    ]
  },
  'spells:hastentheend': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HASTEN THE END (docs/dnd35e/corpus/compendium/spells/H/Hasten the End.md; Dragon Magazine 350; Sor/Wiz 7 Necromancy, Close, 1 round/level): rapidly ages target each round, inflicting progressive physical ability penalties.',
      'Runtime check: no Tier 3 spell artifact exists; rapid aging affliction requires composite script.'
    ]
  },
  'spells:hasteswift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy', 'combat:full-attack-routines'],
    ev: [
      'First review (lane spells-f07-01): HASTE, SWIFT (docs/dnd35e/corpus/compendium/spells/H/Haste, Swift.md; Spell Compendium 111; Ranger 2 Transmutation, Swift/Personal, 1d4 rounds): personal swift-action haste effect.',
      'Runtime check: no Tier 3 spell artifact exists; swift self-haste variant requires composite script.'
    ]
  },
  'spells:hauntingtune': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HAUNTING TUNE (docs/dnd35e/corpus/compendium/spells/H/Haunting Tune.md; Complete Adventurer / Spell Compendium 111; Bard 3 Enchantment [Mind-Affecting, Sonic], Medium, 10 min./level): melancholic melody inflicts shaken condition on listeners.',
      'Runtime check: no Tier 3 spell artifact exists; sonic fear performance requires composite script.'
    ]
  },
  'spells:hauntshift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f07-01): HAUNT SHIFT (docs/dnd35e/corpus/compendium/spells/H/Haunt Shift.md; Libris Mortis 66; Cleric 5/Sor/Wiz 5 Necromancy, Medium, Instantaneous): translates corporeal or incorporeal undead into haunting presences bound to objects or locations.',
      'Runtime check: no Tier 3 spell artifact exists; undead haunt binding requires composite script.'
    ]
  },
  'spells:hawkeye': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'SOURCE DEFECT: Hawkeye (docs/dnd35e/corpus/compendium/spells/H/Hawkeye.md; Complete Divine / Spell Compendium) carries blank Spell Resistance and "No description available." with effect text fused into the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Hawkeye.'
    ]
  },
  'spells:hazeofsmolderingstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HAZE OF SMOLDERING STONE (docs/dnd35e/corpus/compendium/spells/H/Haze of Smoldering Stone.md; Dragon Magic 68; Sor/Wiz 6/Druid 7 Evocation [Fire], 60-ft cone, Instantaneous): volcanic rock cone dealing 4d6 bludgeoning and 8d6 fire damage (escalating to 5d6/10d6 if cast on consecutive turns).',
      'Runtime check: no Tier 3 spell artifact exists; consecutive-cast escalating cone blast requires composite script.'
    ]
  },
  'spells:heal': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEAL (docs/dnd35e/corpus/compendium/spells/H/Heal.md; Cleric 6/Druid 7 Conjuration (Healing), Touch, Instantaneous): channels positive energy curing 10 hp/level (max 150) and removing ability damage, blinded, confused, dazed, dazzled, deafened, diseased, exhausted, fatigued, feeblemind, insanity, nauseated, sickened, stunned, and poisoned conditions.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/heal.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:healanimalcompanion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-01): HEAL ANIMAL COMPANION (docs/dnd35e/corpus/compendium/spells/H/Heal Animal Companion.md; Spell Compendium 111; Druid 5/Ranger 3 Conjuration (Healing), Touch, Instantaneous): functions like heal specifically targeting caster\'s animal companion.',
      'Runtime check: no Tier 3 spell artifact exists; companion-targeted heal requires composite script.'
    ]
  },
  'spells:healinghand': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING HAND (docs/dnd35e/corpus/compendium/spells/H/Healing Hand.md; Kalamar: Player\'s Guide; Cleric 4 Conjuration (Healing), Personal, 1 round/level): empowers touch to deliver continuous positive energy healing each round.',
      'Runtime check: no Tier 3 spell artifact exists; multi-round healing touch buff requires composite script.'
    ]
  },
  'spells:healinglorecall': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'SOURCE DEFECT: Healing Lorecall (docs/dnd35e/corpus/compendium/spells/H/Healing Lorecall.md; Complete Adventurer / Spell Compendium 112) carries blank Spell Resistance and "No description available." with description text concatenated onto the Duration line.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Healing Lorecall.'
    ]
  },
  'spells:healingrain': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING RAIN (docs/dnd35e/corpus/compendium/spells/H/Healing Rain.md; Rokugan; Shugenja 8 (Water), Medium, 1 round/level): positive energy rain healing living allies and damaging undead within area each round.',
      'Runtime check: no Tier 3 spell artifact exists; positive energy precipitation field requires composite script.'
    ]
  },
  'spells:healingspirit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING SPIRIT (docs/dnd35e/corpus/compendium/spells/H/Healing Spirit.md; PHB II 114; Cleric 4/Druid 4 Conjuration (Healing), Medium, 1 round/2 levels): mobile ball of light curing 1d8+1/level hp per round to designated allies.',
      'Runtime check: no Tier 3 spell artifact exists; mobile healing orb entity requires composite script.'
    ]
  },
  'spells:healingsting': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING STING (docs/dnd35e/corpus/compendium/spells/H/Healing Sting.md; Spell Compendium 112; Druid 3 Necromancy, Touch, Instantaneous): inflicts 1d6+1/level negative energy damage to living target and heals caster an equal amount.',
      'Runtime check: no Tier 3 spell artifact exists; vampiric life-transfer touch requires composite script.'
    ]
  },
  'spells:healingsurf': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING SURF (docs/dnd35e/corpus/compendium/spells/H/Healing Surf.md; Dragon Magazine 314; Druid 3 Conjuration (Healing) [Water], Medium, Instantaneous): channels ocean surf to wash over and heal companions.',
      'Runtime check: no Tier 3 spell artifact exists; aquatic wave healing requires composite script.'
    ]
  },
  'spells:healingtouchbookofexalteddeeds': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING TOUCH (BOOK OF EXALTED DEEDS) (docs/dnd35e/corpus/compendium/spells/H/Healing Touch (Book of Exalted Deeds).md; Book of Exalted Deeds 100; Sor/Wiz 3 Necromancy, Touch, Instantaneous): transfers up to 1d6 hp per 2 caster levels from caster to subject.',
      'Runtime check: no Tier 3 spell artifact exists; sacrificial hit point transfer requires composite script.'
    ]
  },
  'spells:healingtouchcallofcthulhu': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING TOUCH (CALL OF CTHULHU) (docs/dnd35e/corpus/compendium/spells/H/Healing Touch (Call of Cthulhu).md; Call of Cthulhu d20; Touch, Instantaneous): restores 1d8 + 1/level hit points to touched subject.',
      'Runtime check: no Tier 3 spell artifact exists; cthulhu healing touch variant requires composite script.'
    ]
  },
  'spells:healingward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALING WARD (docs/dnd35e/corpus/compendium/spells/H/Healing Ward.md; Warcraft RPG; Healer 4 Conjuration (Healing), Close, 1 round/level): plants magical totem radiating healing energy to nearby allies each round.',
      'Runtime check: no Tier 3 spell artifact exists; stationary healing totem requires composite script.'
    ]
  },
  'spells:healmass': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEAL, MASS (docs/dnd35e/corpus/compendium/spells/H/Heal, Mass.md; Cleric 9/Healing 9 Conjuration (Healing), Close, Instantaneous): functions like heal across multiple creatures (curing 10 hp/level up to 250 hp).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/heal_mass.json exists in repo (unmatched by filename punctuation in input, verified directly in repo). Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:healmount': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-01): HEAL MOUNT (docs/dnd35e/corpus/compendium/spells/H/Heal Mount.md; Paladin 3 Conjuration (Healing), Touch, Instantaneous): functions like heal specifically targeting the paladin\'s special mount.',
      'Runtime check: no Tier 3 spell artifact exists; special mount heal requires composite script.'
    ]
  },
  'spells:healthfulrest': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALTHFUL REST (docs/dnd35e/corpus/compendium/spells/H/Healthful Rest.md; Spell Compendium 112; Bard 1/Cleric 1/Druid 1 Conjuration (Healing), Close, 24 hours): doubles natural healing rate of hit points and ability damage for subjects.',
      'Runtime check: no Tier 3 spell artifact exists; rest recovery multiplier requires composite script.'
    ]
  },
  'spells:healthfulslumber': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEALTHFUL SLUMBER (docs/dnd35e/corpus/compendium/spells/H/Healthful Slumber.md; Song and Silence; Bard 2/Cleric 1/Druid 1 Conjuration (Healing), Close, 1 day): doubles natural healing rate during overnight sleep.',
      'Runtime check: no Tier 3 spell artifact exists; sleep recovery multiplier requires composite script.'
    ]
  },
  'spells:heartache': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEARTACHE (docs/dnd35e/corpus/compendium/spells/H/Heartache.md; Book of Vile Darkness 97; Cleric 1 Enchantment [Evil, Mind-Affecting], Close, 1 round): overwhelms subject with sorrow, rendering target helpless for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; sorrow helplessness condition requires composite script.'
    ]
  },
  'spells:heartandsoul': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEART AND SOUL (docs/dnd35e/corpus/compendium/spells/H/Heart and Soul.md; Dragon Magazine 324; Sor/Wiz 9 Enchantment (Compulsion) [Mind-Affecting], Close, Permanent): absolute enslavement compulsion binding target until dispelled.',
      'Runtime check: no Tier 3 spell artifact exists; permanent thrall domination requires composite script.'
    ]
  },
  'spells:heartclutch': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEARTCLUTCH (docs/dnd35e/corpus/compendium/spells/H/Heartclutch.md; Book of Vile Darkness 97; Cleric 5 Necromancy [Death, Evil], Close, Instantaneous): rips beating heart from victim\'s chest, causing instant death on failed Fortitude save.',
      'Runtime check: no Tier 3 spell artifact exists; cardiac extraction death effect requires composite script.'
    ]
  },
  'spells:heartfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-01): HEARTFIRE (docs/dnd35e/corpus/compendium/spells/H/Heartfire.md; Spell Compendium 112; Bard 2/Cleric 2/Druid 2 Evocation [Fire, Light], Medium, 1 round/level): outlines subjects in red fire like faerie fire and deals 1d4 fire damage per round.',
      'Runtime check: no Tier 3 spell artifact exists; burning faerie fire burst requires composite script.'
    ]
  },
  'spells:heartfreeze': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEARTFREEZE (docs/dnd35e/corpus/compendium/spells/H/Heartfreeze.md; Frostburn 97; Cleric 6/Druid 6/Sor/Wiz 6 Necromancy [Cold, Death], Close, Instantaneous): freezes target heart solid, causing exhaustion and cardiac arrest within 1d3 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; delayed cardiac freeze death effect requires composite script.'
    ]
  },
  'spells:heartofair': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Heart of Air (docs/dnd35e/corpus/compendium/spells/H/Heart of Air.md; Complete Mage 106) has Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing spell mechanics text blocks implementation.',
      'DATA NEEDED TO UNBLOCK: Complete Mage 106 extraction for Heart of Air.'
    ]
  },
  'spells:heartofearth': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Heart of Earth (docs/dnd35e/corpus/compendium/spells/H/Heart of Earth.md; Complete Mage 106) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Heart of Earth from Complete Mage 106.'
    ]
  },
  'spells:heartoffire': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Heart of Fire (docs/dnd35e/corpus/compendium/spells/H/Heart of Fire.md; Complete Mage 107) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Heart of Fire from Complete Mage 107.'
    ]
  },
  'spells:heartofthedamned': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f07-01): HEART OF THE DAMNED (docs/dnd35e/corpus/compendium/spells/H/Heart of the Damned.md; Dragon Magazine 315; Cleric 3 Necromancy [Evil], Touch, 10 min./HD): functions like death knell but draws power from undead or fresh corpses.',
      'Runtime check: no Tier 3 spell artifact exists; corpse/undead death knell empowerment requires composite script.'
    ]
  },
  'spells:heartofthewaterdragon': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Heart of the Water Dragon (docs/dnd35e/corpus/compendium/spells/H/Heart of the Water Dragon.md; Magic of Rokugan) carries blank Spell Resistance and "No description available." with description text fused into the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Heart of the Water Dragon.'
    ]
  },
  'spells:heartofwater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Heart of Water (docs/dnd35e/corpus/compendium/spells/H/Heart of Water.md; Complete Mage 107) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Heart of Water from Complete Mage 107.'
    ]
  },
  'spells:heartripper': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEARTRIPPER (docs/dnd35e/corpus/compendium/spells/H/Heartripper.md; Spell Compendium 112; Assassin 4/Sor/Wiz 4 Necromancy [Death], Close, Instantaneous): tears heart from living target of up to caster level HD, killing instantly on failed Fortitude save.',
      'Runtime check: no Tier 3 spell artifact exists; HD-gated instant death heart tear requires composite script.'
    ]
  },
  'spells:heartsease': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f07-01): HEART\'S EASE (docs/dnd35e/corpus/compendium/spells/H/Heart\'s Ease.md; Book of Exalted Deeds 100; Cleric 3/Paladin 3 Abjuration, Close, Instantaneous): removes fear, despair, confusion, insanity, and wisdom damage.',
      'Runtime check: no Tier 3 spell artifact exists; emotional condition cleansing requires composite script.'
    ]
  },
  'spells:heartseeker': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f07-01): HEARTSEEKER (docs/dnd35e/corpus/compendium/spells/H/Heartseeker.md; Oriental Adventures; Shugenja 6 Transmutation, Touch, 1 round/level): imbues piercing weapon with vorpal-like heart-piercing critical lethality.',
      'Runtime check: no Tier 3 spell artifact exists; lethal critical piercing weapon enchantment requires composite script.'
    ]
  },
  'spells:heartseekermissile': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f07-01): HEARTSEEKER MISSILE (docs/dnd35e/corpus/compendium/spells/H/Heartseeker Missile.md; Dragon Magazine 335; Sor/Wiz 2 Transmutation, Touch, 1 min./level): enchants projectile ammunition to home in on target\'s torso, granting attack and critical confirmation bonuses.',
      'Runtime check: no Tier 3 spell artifact exists; homing projectile enhancement requires composite script.'
    ]
  },
  'spells:heatdrain': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEAT DRAIN (docs/dnd35e/corpus/compendium/spells/H/Heat Drain.md; Libris Mortis / Spell Compendium 112; Cleric 8/Druid 8 Necromancy [Cold], 20-ft radius burst, Instantaneous): drains body heat from living creatures in area for 1d6 cold damage/level and heals caster.',
      'Runtime check: no Tier 3 spell artifact exists; thermal life drain burst requires composite script.'
    ]
  },
  'spells:heatlash': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-01): HEAT LASH (docs/dnd35e/corpus/compendium/spells/H/Heat Lash.md; Sandstorm 117; Druid 3/Sor/Wiz 3 Evocation [Fire], Close, Instantaneous): whip of searing heat dealing fire damage and inflicting heat exhaustion/fatigue.',
      'Runtime check: no Tier 3 spell artifact exists; thermal whip blast requires composite script.'
    ]
  },
  'spells:heatleechdragonmagazine312': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEAT LEECH (DRAGON MAGAZINE 312) (docs/dnd35e/corpus/compendium/spells/H/Heat Leech (Dragon Magazine 312).md; Dragon Magazine 312; Necromancy [Cold], Close, Instantaneous): siphons heat from creatures in area, dealing cold damage and granting temporary hp.',
      'Runtime check: no Tier 3 spell artifact exists; area heat siphon requires composite script.'
    ]
  },
  'spells:heatleechfrostburn': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-01): HEAT LEECH (FROSTBURN) (docs/dnd35e/corpus/compendium/spells/H/Heat Leech (Frostburn).md; Frostburn 97; Sor/Wiz 6 Necromancy [Cold], Touch, 1 round/level): implants sphere of cold inside target dealing ongoing cold damage each round.',
      'Runtime check: no Tier 3 spell artifact exists; implanted cold drain seed requires composite script.'
    ]
  },
  'spells:heatmetal': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f07-01): HEAT METAL (docs/dnd35e/corpus/compendium/spells/H/Heat Metal.md; Druid 2/Sun 2 Transmutation [Fire], Close, 7 rounds): heats metal equipment across 7-round temperature curve (warm, hot 1d4, searing 2d4, hot 1d4, warm).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/heat_metal.json exists in repo. Runtime check: referenced as a Sun domain spell ID in tests/dnd35e/magic/spellbook_slots.test.ts line 307, but no live-pipeline spellcasting execution tests exist; remains declared-only.'
    ]
  }
};

const SPELLS_F07_02: Record<string, Spec> = {
  'spells:heatstroke': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HEATSTROKE (docs/dnd35e/corpus/compendium/spells/H/Heatstroke.md; Sandstorm 117; Druid 3/Sor/Wiz 3 Transmutation [Fire], Medium, Instantaneous): induces immediate heatstroke, dealing nonlethal damage and causing exhaustion.',
      'Runtime check: no Tier 3 spell artifact exists; thermal exhaustion affliction requires composite script.'
    ]
  },
  'spells:heatwater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-02): HEAT WATER (docs/dnd35e/corpus/compendium/spells/H/Heat Water.md; Dragon Magazine 335; Druid 1/Sor/Wiz 1 Transmutation [Fire], Close, Concentration): brings volume of liquid water to a boil, scalding submerged creatures.',
      'Runtime check: no Tier 3 spell artifact exists; fluid heating hazard requires composite script.'
    ]
  },
  'spells:heavenlyhost': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-02): HEAVENLY HOST (docs/dnd35e/corpus/compendium/spells/H/Heavenly Host.md; Book of Exalted Deeds 101; Cleric 9/Sanctified 9 Conjuration (Summoning) [Good], Medium, 1 min./level): summons host of archons to fight alongside caster.',
      'Runtime check: no Tier 3 spell artifact exists; celestial host summoning requires composite script.'
    ]
  },
  'spells:heavenlylightning': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-02): HEAVENLY LIGHTNING (docs/dnd35e/corpus/compendium/spells/H/Heavenly Lightning.md; Book of Exalted Deeds 101; Sanctified 5 Evocation [Good], Medium, Instantaneous): chain of radiant lightning arcing across evil targets dealing sacred damage.',
      'Runtime check: no Tier 3 spell artifact exists; sacred chain lightning requires composite script.'
    ]
  },
  'spells:heavenlylightningstorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-02): HEAVENLY LIGHTNING STORM (docs/dnd35e/corpus/compendium/spells/H/Heavenly Lightning Storm.md; Book of Exalted Deeds 101; Sanctified 7 Evocation [Good], Long, Instantaneous): greater chain of sacred lightning striking multiple evil targets for 1d6/level damage.',
      'Runtime check: no Tier 3 spell artifact exists; greater sacred chain lightning requires composite script.'
    ]
  },
  'spells:heavenstrumpet': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HEAVEN\'S TRUMPET (docs/dnd35e/corpus/compendium/spells/H/Heaven\'s Trumpet.md; Book of Exalted Deeds 101; Bard 6/Sanctified 6 Evocation [Good, Sonic], 120-ft cone, Instantaneous): clarion trumpet blast paralyzing foes in cone for 1d4 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; sanctified sonic paralysis cone requires composite script.'
    ]
  },
  'spells:heightenvenom': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Heighten Venom (docs/dnd35e/corpus/compendium/spells/H/Heighten Venom.md; Dragon Magazine 304) carries blank Spell Resistance and "No description available." with description text fused into the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Heighten Venom.'
    ]
  },
  'spells:hellfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-02): HELLFIRE (docs/dnd35e/corpus/compendium/spells/H/Hellfire.md; Book of Vile Darkness 97 / Diabolic 4 Evocation [Evil], Small burst, Instantaneous): diabolic baatorian blast dealing 3d6 unholy/diabolic damage bypassing standard fire resistance.',
      'Runtime check: no Tier 3 spell artifact exists; diabolic hellfire burst requires composite script.'
    ]
  },
  'spells:hellfirestorm': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Hellfire Storm (docs/dnd35e/corpus/compendium/spells/H/Hellfire Storm.md; Book of Vile Darkness 97) is missing the Level stat block field and reports "No description available." with zero effect text.',
      'MECHANICS STATUS: missing level and missing description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Book of Vile Darkness 97 extraction for Hellfire Storm.'
    ]
  },
  'spells:hellishhorde': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-02): HELLISH HORDE (docs/dnd35e/corpus/compendium/spells/H/Hellish Horde.md; Spell Compendium 113; Summoner/Cleric 9 Conjuration (Summoning) [Evil, Lawful], Medium, 1 min./level): summons legion of baatezu devils under caster command.',
      'Runtime check: no Tier 3 spell artifact exists; infernal devil horde summoning requires composite script.'
    ]
  },
  'spells:helpinghand': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HELPING HAND (docs/dnd35e/corpus/compendium/spells/H/Helping Hand.md; Cleric 3 Evocation, 5 miles, 1 hour/level): ghostly hand locates designated subject within 5 miles and guides them back to caster.',
      'Runtime check: no Tier 3 spell artifact exists; long-range homing guide requires composite script.'
    ]
  },
  'spells:hemorrhage': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-02): HEMORRHAGE (docs/dnd35e/corpus/compendium/spells/H/Hemorrhage.md; Ghostwalk 54; Cleric 4/Sor/Wiz 4 Necromancy, Touch, 1 round/level): inflicts profuse bleeding wound dealing ongoing blood-loss damage and resisting magical healing.',
      'Runtime check: no Tier 3 spell artifact exists; anti-healing bleed wound requires composite script.'
    ]
  },
  'spells:heraldscall': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: HERALD\'S CALL (docs/dnd35e/corpus/compendium/spells/H/HERALD\'S CALL.md) is missing Level, lists School Unknown and Range \'-\', and its Target/Effect/Area and Description fields are contaminated with Complete Adventurer bard spell index entries (Iron Silence, Sonic Weapon, Allegro, Dirge of Discord).',
      'MECHANICS STATUS: severe table contamination and missing stat block fields block implementation.',
      'DATA NEEDED TO UNBLOCK: clean Spell Compendium / Complete Adventurer extraction for Herald\'s Call.'
    ]
  },
  'spells:hernestalk': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f07-02): HERNE STALK (docs/dnd35e/corpus/compendium/spells/H/Herne Stalk.md; Dragon Magazine 326; Druid 2/Ranger 2 Transmutation, Personal, 10 min./level): elongates legs like a wading bird, permitting normal movement through shallow bogs and marshes.',
      'Runtime check: no Tier 3 spell artifact exists; marsh wading locomotion modifier requires composite script.'
    ]
  },
  'spells:heroesfeast': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f07-02): HEROES\' FEAST (docs/dnd35e/corpus/compendium/spells/H/Heroes\' Feast.md; Bard 6/Cleric 6 Conjuration [Creation], Close, 1 hour plus 12 hours): conjures banquet curing diseases/sickness and granting 1d8+caster level/2 temporary hp, +1 morale bonus on attack rolls and Will saves, and immunity to poison and fear for 12 hours.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/heroes_feast.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:heroics': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'progression:class-levels'],
    ev: [
      'First review (lane spells-f07-02): HEROICS (docs/dnd35e/corpus/compendium/spells/H/Heroics.md; Spell Compendium 113; Sor/Wiz 2 Transmutation, Touch, 10 min./level): temporarily grants subject one fighter bonus feat for which they meet the prerequisites.',
      'Runtime check: no Tier 3 spell artifact exists; temporary dynamic feat grant requires composite script.'
    ]
  },
  'spells:heroism': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f07-02): HEROISM (docs/dnd35e/corpus/compendium/spells/H/Heroism.md; Bard 2/Sor/Wiz 3 Enchantment (Compulsion) [Mind-Affecting], Touch, 10 min./level): grants +2 morale bonus on attack rolls, saves, and skill checks.',
      'Runtime check: no Tier 3 spell artifact exists; morale bonus bundle requires composite script.'
    ]
  },
  'spells:heroismgreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f07-02): HEROISM, GREATER (docs/dnd35e/corpus/compendium/spells/H/Heroism, Greater.md; Bard 5/Sor/Wiz 6 Enchantment (Compulsion) [Mind-Affecting], Touch, 1 min./level): grants +4 morale bonus on attack rolls, saves, and skill checks, immunity to fear, and temporary hp equal to caster level (max 20).',
      'Runtime check: no Tier 3 spell artifact exists; greater heroism buff bundle requires composite script.'
    ]
  },
  'spells:hesitate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HESITATE (docs/dnd35e/corpus/compendium/spells/H/Hesitate.md; PHB II 114; Bard 3/Cleric 3/Sor/Wiz 3 Enchantment (Compulsion) [Mind-Affecting], Close, Immediate/1 round/level): immediate-action compulsion forcing target to pass a Will save at start of turn or lose standard action.',
      'Runtime check: no Tier 3 spell artifact exists; immediate action-denial compulsion requires composite script.'
    ]
  },
  'spells:hibernalhealing': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-02): HIBERNAL HEALING (docs/dnd35e/corpus/compendium/spells/H/Hibernal Healing.md; Frostburn 97; Druid 4 Conjuration (Healing) [Cold], Personal, Instantaneous): absorbs surrounding snow and ice to cure 10 points of damage per caster level.',
      'Runtime check: no Tier 3 spell artifact exists; frost-environment self-heal requires composite script.'
    ]
  },
  'spells:hibernate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HIBERNATE (docs/dnd35e/corpus/compendium/spells/H/Hibernate.md; Frostburn 97; Druid 1/Ranger 1 Transmutation, Touch, 1 day/level): places willing subject into suspended animation slowing metabolism and freezing needs.',
      'Runtime check: no Tier 3 spell artifact exists; metabolic hibernation state requires composite script.'
    ]
  },
  'spells:hiddenhand': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f07-02): HIDDEN HAND (docs/dnd35e/corpus/compendium/spells/H/Hidden Hand.md; Kalamar: Player\'s Guide; Sor/Wiz 2 Transmutation, Close, 1 round/level): allows telekinetic manipulation and sleight of hand at a distance.',
      'Runtime check: no Tier 3 spell artifact exists; ranged tactile manipulation requires composite script.'
    ]
  },
  'spells:hiddensymbol': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDDEN SYMBOL (docs/dnd35e/corpus/compendium/spells/H/Hidden Symbol.md; Kalamar: Player\'s Guide; Cleric 1 Transmutation, Touch, Permanent): conceals holy symbol within mundane item until spoken command word reveals it.',
      'Runtime check: no Tier 3 spell artifact exists; disguised focus item requires composite script.'
    ]
  },
  'spells:hiddentruename': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f07-02): HIDDEN TRUENAME (docs/dnd35e/corpus/compendium/spells/H/Hidden Truename.md; Tome of Magic; Bard 2/Cleric 2/Sor/Wiz 2 Abjuration, Personal, 24 hours): obscures subject\'s personal truename, increasing Truespeak DCs against them by +4.',
      'Runtime check: no Tier 3 spell artifact exists; truename DC ward requires composite script.'
    ]
  },
  'spells:hiddenward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDDEN WARD (docs/dnd35e/corpus/compendium/spells/H/Hidden Ward.md; Tome of Magic / Magic of Faer\u00fbn; Abjuration 2, Touch, 24 hours): masks magical auras of abjuration wards and glyphs from detect magic and search checks.',
      'Runtime check: no Tier 3 spell artifact exists; glyph aura masking requires composite script.'
    ]
  },
  'spells:hidefromanimalsinvisibilitytoanimals': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDE FROM ANIMALS / INVISIBILITY TO ANIMALS (docs/dnd35e/corpus/compendium/spells/H/Hide from Animals _ Invisibility to Animals.md; Druid 1/Ranger 1 Abjuration, Touch, 10 min./level): renders warded creatures undetectable to animals by sight, hearing, or scent.',
      'Runtime check: no Tier 3 spell artifact exists; creature-type selective invisibility requires composite script.'
    ]
  },
  'spells:hidefromdragons': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDE FROM DRAGONS (docs/dnd35e/corpus/compendium/spells/H/Hide from Dragons.md; Spell Compendium 114; Bard 5/Sor/Wiz 7 Abjuration, Touch, 10 min./level): renders warded subjects completely undetectable to dragons, bypassing blindsense.',
      'Runtime check: no Tier 3 spell artifact exists; dragon sensory stealth ward requires composite script.'
    ]
  },
  'spells:hidefromtheeye': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'SOURCE DEFECT: Hide from the Eye (docs/dnd35e/corpus/compendium/spells/H/Hide from the Eye.md; Warcraft RPG) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Hide from the Eye.'
    ]
  },
  'spells:hidefromundeadinvisibilitytoundead': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDE FROM UNDEAD / INVISIBILITY TO UNDEAD (docs/dnd35e/corpus/compendium/spells/H/Hide from Undead _ Invisibility to Undead.md; Cleric 1 Abjuration, Touch, 10 min./level): renders subjects undetectable to undead creatures (intelligent undead get a Will save).',
      'Runtime check: no Tier 3 spell artifact exists; undead sensory concealment requires composite script.'
    ]
  },
  'spells:hidelife': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Hide Life (docs/dnd35e/corpus/compendium/spells/H/Hide Life.md; Tome and Blood 91) carries blank Spell Resistance and "No description available." with description text concatenated onto the Duration line.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Hide Life.'
    ]
  },
  'spells:hidetaint': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDE TAINT (docs/dnd35e/corpus/compendium/spells/H/Hide Taint.md; Oriental Adventures / Heroes of Horror; Maho 2 Illusion (Glamer), Touch, 1 hour/level): masks physical and divinatory signs of Shadowlands taint or corruption.',
      'Runtime check: no Tier 3 spell artifact exists; taint aura concealment requires composite script.'
    ]
  },
  'spells:hidethepath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HIDE THE PATH (docs/dnd35e/corpus/compendium/spells/H/Hide the Path.md; Spell Compendium 114; Cleric 5/Druid 5/Sor/Wiz 6 Abjuration, Close, 1 day/level): wards area against divination spells such as find the path and locate object.',
      'Runtime check: no Tier 3 spell artifact exists; anti-divination site ward requires composite script.'
    ]
  },
  'spells:hindsight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HINDSIGHT (docs/dnd35e/corpus/compendium/spells/H/Hindsight.md; Spell Compendium 114; Bard 6/Sor/Wiz 9 Divination, 60-ft radius, Instantaneous): allows caster to see and hear historical events that transpired in the area over past days, weeks, or years.',
      'Runtime check: no Tier 3 spell artifact exists; postcognitive chronological vision requires composite script.'
    ]
  },
  'spells:hissofsleep': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HISS OF SLEEP (docs/dnd35e/corpus/compendium/spells/H/Hiss of Sleep.md; Serpent Kingdoms 156 / Spell Compendium 114; Sor/Wiz 7 Enchantment (Compulsion) [Mind-Affecting], Close, 1 round/level): induces comatose slumber in up to one target/level regardless of HD.',
      'Runtime check: no Tier 3 spell artifact exists; uncapped multi-target sleep compulsion requires composite script.'
    ]
  },
  'spells:historicvision': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-02): HISTORIC VISION (docs/dnd35e/corpus/compendium/spells/H/Historic Vision.md; Kalamar: Player\'s Guide; Divination 2, Touch, Instantaneous): reveals chronological age and recent ownership history of touched object or creature.',
      'Runtime check: no Tier 3 spell artifact exists; object provenance divination requires composite script.'
    ]
  },
  'spells:hoardgullet': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:inventory-capacity-and-pickup'],
    ev: [
      'First review (lane spells-f07-02): HOARD GULLET (docs/dnd35e/corpus/compendium/spells/H/Hoard Gullet.md; Dragon Magic 68; Sor/Wiz 1 Transmutation, Personal, 1 hour/level): grants extradimensional second stomach capable of holding 100 lb./level of swallowed items.',
      'Runtime check: no Tier 3 spell artifact exists; internal extradimensional storage container requires composite script.'
    ]
  },
  'spells:hoardlife': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'SOURCE DEFECT: Hoard Life (docs/dnd35e/corpus/compendium/spells/H/Hoard Life.md; Races of the Dragon 113) contains blank Spell Resistance and replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding and missing header value block authoritative parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Hoard Life from Races of the Dragon 113.'
    ]
  },
  'spells:holdanimal': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HOLD ANIMAL (docs/dnd35e/corpus/compendium/spells/H/Hold Animal.md; Animal 2/Druid 2/Ranger 2 Enchantment (Compulsion) [Mind-Affecting], Medium, 1 round/level): paralyzes one target animal (new Will save each round).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/hold_animal.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:holdmonster': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'SOURCE DEFECT: Hold Monster (docs/dnd35e/corpus/compendium/spells/H/Hold Monster.md; PHB 241) has corrupted stat block fields: Range is \'-\' (instead of Medium), Duration is \'Instantaneous\' (instead of 1 round/level), Saving Throw is \'None\' (instead of Will negates; see text), and Spell Resistance is blank.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/hold_monster.json exists in repo, but canonical source file stat block is corrupted; remains source-blocked until canonical Markdown stat block is repaired.'
    ]
  },
  'spells:holdmonstermass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HOLD MONSTER, MASS (docs/dnd35e/corpus/compendium/spells/H/Hold Monster, Mass.md; Sor/Wiz 9 Enchantment (Compulsion) [Mind-Affecting], Medium, 1 round/level): paralyzes multiple living creatures within 30 ft of each other.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target recurring-save paralysis requires composite script.'
    ]
  },
  'spells:holdperson': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f07-02): HOLD PERSON (docs/dnd35e/corpus/compendium/spells/H/Hold Person.md; Bard 2/Cleric 2/Sor/Wiz 3 Enchantment (Compulsion) [Mind-Affecting], Medium, 1 round/level): paralyzes one humanoid subject.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/hold_person.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/magic/spells_track_6_1_6_2.test.ts lines 145-195 (executeDnD35eSpellCast for hold_person, spell turning interception, and turning resonance) and tests/dnd35e/combat/reactive_and_spell_audit_regressions.test.ts lines 584-615.'
    ]
  },
  'spells:holdpersonmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HOLD PERSON, MASS (docs/dnd35e/corpus/compendium/spells/H/Hold Person, Mass.md; Sor/Wiz 7 Enchantment (Compulsion) [Mind-Affecting], Medium, 1 round/level): paralyzes multiple humanoid targets within 30 ft of each other.',
      'Runtime check: no Tier 3 spell artifact exists; multi-humanoid paralysis requires composite script.'
    ]
  },
  'spells:holdpersonorghost': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'SOURCE DEFECT: Hold Person or Ghost (docs/dnd35e/corpus/compendium/spells/H/Hold Person or Ghost.md; Ghostwalk 54) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: absent level, invalid range dash, and missing description block implementation.',
      'DATA NEEDED TO UNBLOCK: Ghostwalk 54 extraction for Hold Person or Ghost.'
    ]
  },
  'spells:holdportal': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:crossing-entities'],
    ev: [
      'First review (lane spells-f07-02): HOLD PORTAL (docs/dnd35e/corpus/compendium/spells/H/Hold Portal.md; Sor/Wiz 1 Abjuration, Medium, 1 min./level): magically holds door, gate, or shutter closed, adding +5 to break DC.',
      'Runtime check: no Tier 3 spell artifact exists; door lock DC reinforcement requires composite script.'
    ]
  },
  'spells:holyaura': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f07-02): HOLY AURA (docs/dnd35e/corpus/compendium/spells/H/Holy Aura.md; Cleric 8/Good 8 Abjuration [Good], 20-ft radius, 1 round/level): grants +4 deflection AC, +4 resistance on saves, SR 25 vs evil spells, and blinds evil melee attackers on hit.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/holy_aura.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:holyfire': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'SOURCE DEFECT: Holy Fire (docs/dnd35e/corpus/compendium/spells/H/Holy Fire.md; Dragon Magazine 350) carries blank Spell Resistance and "No description available." with description text fused into the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Holy Fire.'
    ]
  },
  'spells:holyfireshield': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Holy Fire Shield (docs/dnd35e/corpus/compendium/spells/H/Holy Fire Shield.md) lists School Unknown, Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: sourced extraction for Holy Fire Shield.'
    ]
  },
  'spells:holymount': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions', 'creatures:templates'],
    ev: [
      'First review (lane spells-f07-02): HOLY MOUNT (docs/dnd35e/corpus/compendium/spells/H/Holy Mount.md; Dragon Magazine 326; Paladin 2 Transmutation [Good], Touch, 1 min./level): temporarily bestows celestial template qualities upon paladin\'s mount.',
      'Runtime check: no Tier 3 spell artifact exists; temporary celestial mount overlay requires composite script.'
    ]
  },
  'spells:holysmite': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-02): HOLY SMITE (docs/dnd35e/corpus/compendium/spells/H/Holy Smite.md; Good 4 Evocation [Good], Medium, Instantaneous): 20-ft radius burst dealing 1d8 damage per 2 caster levels (max 5d8) to evil creatures ( or 1d6/level to evil outsiders) and blinding them for 1 round.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/holy_smite.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:holyspurs': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-02): HOLY SPURS (docs/dnd35e/corpus/compendium/spells/H/Holy Spurs.md; Complete Divine / Spell Compendium 115; Paladin 2 Transmutation, Close, 1 round): boosts special mount\'s land speed by +40 ft for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; mount sprint speed boost requires composite script.'
    ]
  }
};

emitLane('spells-f07-01', SPELLS_F07_01);
emitLane('spells-f07-02', SPELLS_F07_02);
