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

const SPELLS_F07_03: Record<string, Spec> = {
  'spells:holystar': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:reactions-auras'],
    ev: [
      'First review (lane spells-f07-03): HOLY STAR (docs/dnd35e/corpus/compendium/spells/H/Holy Star.md; Spell Compendium 115; Cleric 7 Abjuration/Evocation, 0 ft, 3 rounds): creates shoulder-mounted energy mote with three toggleable free-action modes: Spell Turning (1d4+3 levels), Protection (+6 circumstance AC), and Fire Bolt (90-ft ranged touch 1d6/2 levels max 10d6 fire). Note: source file dumps description text inside the Duration line.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/holy_star.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/magic/spells_track_6_1_6_2.test.ts lines 341-425 (executeDnD35eSpellCast for holy_star, stance group toggling across cover/turning/fire_bolt modes, spell turning reflection, and fire_bolt aimed ranged touch attack).'
    ]
  },
  'spells:holystorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HOLY STORM (docs/dnd35e/corpus/compendium/spells/H/Holy Storm.md; Spell Compendium 115; Cleric 3/Paladin 3 Conjuration (Creation) [Good, Water], Cylinder 20-ft radius, 1 round/level): sanctified rain inflicting 2d6 damage/round on evil creatures (4d6 on evil outsiders) and penalizing Listen/Spot/ranged attacks.',
      'Runtime check: no Tier 3 spell artifact exists; alignment-filtered rain zone requires composite script.'
    ]
  },
  'spells:holysword': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:reactions-auras'],
    ev: [
      'First review (lane spells-f07-03): HOLY SWORD (docs/dnd35e/corpus/compendium/spells/H/Holy Sword.md; Paladin 4 Evocation [Good], Touch, 1 round/level): channels holy power into melee weapon, making it a +5 holy weapon (+2d6 vs evil) that projects magic circle against evil.',
      'Runtime check: no Tier 3 spell artifact exists; temporary +5 holy weapon enhancement with aura requires composite script.'
    ]
  },
  'spells:holytransformation': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Holy Transformation (docs/dnd35e/corpus/compendium/spells/H/Holy Transformation.md; Spell Compendium 116) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Spell Compendium 116 extraction for Holy Transformation.'
    ]
  },
  'spells:holytransformationlesser': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'spatial:movement-reach'],
    ev: [
      'SOURCE DEFECT: Holy Transformation, Lesser (docs/dnd35e/corpus/compendium/spells/H/Holy Transformation Lesser.md; Spell Compendium 116) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/lesser_holy_transformation.json exists in repo, but canonical source file stat block is malformed and lacks a live-pipeline execution test; remains source-blocked until canonical Markdown is repaired.'
    ]
  },
  'spells:holyword': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HOLY WORD (docs/dnd35e/corpus/compendium/spells/H/Holy Word.md; Cleric 7/Good 7 Evocation [Good, Sonic], 40-ft radius spread, Instantaneous): non-good creatures suffer tiered HD-relative effects (<=CL deafened, <=CL-1 blinded, <=CL-5 paralyzed, <=CL-10 killed) and extraplanar non-good creatures are banished.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/holy_word.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/character_builder/core_rules_metamagic_tricks.test.ts lines 306-331 (executeDnD35eSpellCast for holy_word verifying HD-tiered deafened, blinded, paralyzed, and instant death thresholds while sparing good allies).'
    ]
  },
  'spells:honorableweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HONORABLE WEAPON (docs/dnd35e/corpus/compendium/spells/H/Honorable Weapon.md; Oriental Adventures; Shugenja 1 Transmutation, Touch, 1 min./level): imbues weapon with honor quality to bypass damage reduction of Shadowlands creatures.',
      'Runtime check: no Tier 3 spell artifact exists; Shadowlands DR bypass weapon buff requires composite script.'
    ]
  },
  'spells:hoodofthecobra': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HOOD OF THE COBRA (docs/dnd35e/corpus/compendium/spells/H/Hood of the Cobra.md; Serpent Kingdoms / Oriental Adventures; Illusion (Phantasm) [Fear, Mind-Affecting], Medium, Concentration): phantasmal cobra hood intimidates and shakes/frightens victim.',
      'Runtime check: no Tier 3 spell artifact exists; phantasmal cobra fear requires composite script.'
    ]
  },
  'spells:horridsickness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HORRID SICKNESS (docs/dnd35e/corpus/compendium/spells/H/Horrid Sickness.md; Complete Mage 107; Necromancy 4, Close, 1 round/level): wave of nausea sickens or nauseates targets across area.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target nausea wave requires composite script.'
    ]
  },
  'spells:horridwilting': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HORRID WILTING (docs/dnd35e/corpus/compendium/spells/H/Horrid Wilting.md; Sor/Wiz 8/Water 8 Necromancy, Long, Instantaneous): evaporates moisture from living targets within 30 ft of each other, dealing 1d6/level damage (max 20d6; 1d8/level to water elementals and plants).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/horrid_wilting.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:horrorofthespokenname': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HORROR OF THE SPOKEN NAME (docs/dnd35e/corpus/compendium/spells/H/Horror of the Spoken Name.md; Tome of Magic; Truename/Enchantment 3, Close, 1d4 rounds): speaks target\'s truename to inflict frightened or shaken condition.',
      'Runtime check: no Tier 3 spell artifact exists; truename fear utterance requires composite script.'
    ]
  },
  'spells:houndofdoom': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-03): HOUND OF DOOM (docs/dnd35e/corpus/compendium/spells/H/Hound of Doom.md; Complete Warrior 117; Hexblade 3 Illusion (Shadow), Close, 1 min./level): shapes shadow stuff into dire wolf companion scaling with caster level.',
      'Runtime check: no Tier 3 spell artifact exists; shadow hound companion summoning requires composite script.'
    ]
  },
  'spells:howlingchain': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HOWLING CHAIN (docs/dnd35e/corpus/compendium/spells/H/Howling Chain.md; Spell Compendium 116; Sor/Wiz 6 Evocation [Force, Sonic], Medium, 1 round/level): creates 15-ft reach force chain making autonomous trip and damage attacks each round.',
      'Runtime check: no Tier 3 spell artifact exists; autonomous tripping force chain requires composite script.'
    ]
  },
  'spells:howlofpandemonium': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HOWL OF PANDEMONIUM (docs/dnd35e/corpus/compendium/spells/H/Howl of Pandemonium.md; Planar Handbook / Spell Compendium; Bard 5/Sor/Wiz 6 Evocation [Chaotic, Sonic], 30-ft cone, Instantaneous): screaming planar wind deafens and confuses creatures in cone.',
      'Runtime check: no Tier 3 spell artifact exists; planar sonic confusion cone requires composite script.'
    ]
  },
  'spells:humanoidessence': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Humanoid Essence (docs/dnd35e/corpus/compendium/spells/H/Humanoid Essence.md; Races of Eberron 186) is missing the Level stat block field, specifies Range \'-\', and lists Duration Instantaneous.',
      'MECHANICS STATUS: absent level and invalid range dash block implementation.',
      'DATA NEEDED TO UNBLOCK: Races of Eberron 186 stat block extraction for Humanoid Essence.'
    ]
  },
  'spells:humanoidessencegreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Humanoid Essence, Greater (docs/dnd35e/corpus/compendium/spells/H/Humanoid Essence Greater.md; Races of Eberron 186) is missing the Level stat block field, specifies Range \'-\', and lists Duration Instantaneous.',
      'MECHANICS STATUS: absent level and invalid range dash block implementation.',
      'DATA NEEDED TO UNBLOCK: Races of Eberron 186 stat block extraction for Humanoid Essence, Greater.'
    ]
  },
  'spells:humanoidessencelesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HUMANOID ESSENCE, LESSER (docs/dnd35e/corpus/compendium/spells/H/Humanoid Essence, Lesser.md; Races of Eberron 186; Artificer 2/Cleric 2 Transmutation, Touch, 1 round/level): allows construct to receive full healing from Conjuration (Healing) spells.',
      'Runtime check: no Tier 3 spell artifact exists; construct positive-energy healing receptivity requires composite script.'
    ]
  },
  'spells:hungrygizzard': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HUNGRY GIZZARD (docs/dnd35e/corpus/compendium/spells/H/Hungry Gizzard.md; Dragon Magazine 326; Druid 4/Sor/Wiz 4 Conjuration (Creation), Medium, 1 round/level): conjures giant avian gizzard that engulfs and grinds target with bludgeoning and acid damage.',
      'Runtime check: no Tier 3 spell artifact exists; engulfing gizzard hazard requires composite script.'
    ]
  },
  'spells:hunterseye': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'SOURCE DEFECT: HUNTER\'S EYE (docs/dnd35e/corpus/compendium/spells/H/HUNTERS EYE.md; PHB II) contains replacement-character corruption (\uFFFD) in description text and unspecified Saving Throw/Spell Resistance.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Hunter\'s Eye from PHB II 114.'
    ]
  },
  'spells:huntersofhades': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-03): HUNTERS OF HADES (docs/dnd35e/corpus/compendium/spells/H/Hunters of Hades.md; Dragon Magazine 324; Cleric 5/Sor/Wiz 5 Conjuration (Summoning) [Evil], Medium, 1 round/level): summons pack of fiendish hell hounds to track and attack foes.',
      'Runtime check: no Tier 3 spell artifact exists; fiendish pack summoning requires composite script.'
    ]
  },
  'spells:hurl': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f07-03): HURL (docs/dnd35e/corpus/compendium/spells/H/Hurl.md; Complete Warrior / Spell Compendium; Paladin 2/Ranger 2 Transmutation, Touch, Instantaneous): immediately returns thrown weapon to wielder\'s hand.',
      'Runtime check: no Tier 3 spell artifact exists; thrown weapon instant return requires composite script.'
    ]
  },
  'spells:hurriedsteps': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'SOURCE DEFECT: Hurried Steps (docs/dnd35e/corpus/compendium/spells/H/Hurried Steps.md; Magic of Rokugan) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Hurried Steps.'
    ]
  },
  'spells:hurtlingstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): HURTLING STONE (docs/dnd35e/corpus/compendium/spells/H/Hurtling Stone.md; Kalamar: Player\'s Guide; Druid 2/Sor/Wiz 2 Conjuration (Creation) [Earth], Medium, Instantaneous): launches 50-lb stone projectile dealing bludgeoning damage.',
      'Runtime check: no Tier 3 spell artifact exists; boulder projectile requires composite script.'
    ]
  },
  'spells:hydra': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f07-03): HYDRA (docs/dnd35e/corpus/compendium/spells/H/Hydra.md; Dragon Magazine 326; Sor/Wiz 5 Conjuration (Creation), Close, 1 round/level): conjures three draconic heads from floor making bite attacks against adjacent foes.',
      'Runtime check: no Tier 3 spell artifact exists; stationary multi-head bite hazard requires composite script.'
    ]
  },
  'spells:hydrate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HYDRATE (docs/dnd35e/corpus/compendium/spells/H/Hydrate.md; Sandstorm 117; Cleric 2/Druid 2/Ranger 2 Conjuration (Healing) [Water], Touch, Instantaneous): cures dehydration nonlethal damage and removes dehydration-induced fatigue/exhaustion.',
      'Runtime check: no Tier 3 spell artifact exists; rehydration healing requires composite script.'
    ]
  },
  'spells:hymnofpraise': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'divine:turning-domain-powers'],
    ev: [
      'First review (lane spells-f07-03): HYMN OF PRAISE (docs/dnd35e/corpus/compendium/spells/H/Hymn of Praise.md; Spell Compendium 117; Bard 3 Evocation [Good, Sonic], Sphere 30-ft radius, 1 round/level): grants +2 sacred bonus on caster level and turning checks to good divine spellcasters in area.',
      'Runtime check: no Tier 3 spell artifact exists; alignment-filtered divine caster level aura requires composite script.'
    ]
  },
  'spells:hypnoticpattern': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HYPNOTIC PATTERN (docs/dnd35e/corpus/compendium/spells/H/Hypnotic Pattern.md; Bard 2/Sor/Wiz 2 Illusion (Pattern) [Mind-Affecting], Medium, Concentration + 2 rounds): twisting pattern fascinates 2d4 + caster level HD of creatures.',
      'Runtime check: no Tier 3 spell artifact exists; HD-pool fascination pattern requires composite script.'
    ]
  },
  'spells:hypnotism': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HYPNOTISM (docs/dnd35e/corpus/compendium/spells/H/Hypnotism.md; Bard 1/Sor/Wiz 1 Enchantment (Compulsion) [Mind-Affecting], Close, 2d4 rounds): fascinates 2d4 HD of creatures and makes them more susceptible to requests.',
      'Runtime check: no Tier 3 spell artifact exists; HD-capped fascination and attitude shift require composite script.'
    ]
  },
  'spells:hypothermia': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): HYPOTHERMIA (docs/dnd35e/corpus/compendium/spells/H/Hypothermia.md; Frostburn 97 / Spell Compendium 117; Cleric 4/Druid 3 Necromancy [Cold], Close, Instantaneous): inflicts 1d6 cold damage/level (max 10d6) and fatigues target.',
      'Runtime check: no Tier 3 spell artifact exists; cold damage and fatigue affliction require composite script.'
    ]
  },
  'spells:iceassassin': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-03): ICE ASSASSIN (docs/dnd35e/corpus/compendium/spells/I/Ice Assassin.md; Frostburn 97; Sor/Wiz 9 Illusion (Shadow) [Cold], Touch, Instantaneous): creates near-perfect living ice duplicate of a creature driven to slay its original.',
      'Runtime check: no Tier 3 spell artifact exists; nemesis clone generation requires composite script.'
    ]
  },
  'spells:iceaxe': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICE AXE (docs/dnd35e/corpus/compendium/spells/I/Ice Axe.md; Spell Compendium 118; Cleric 3 Evocation [Cold], 0 ft, 1 round/level): conjures weightless battleaxe of ice making melee touch attacks dealing 2d12 + 1/2 levels cold damage.',
      'Runtime check: no Tier 3 spell artifact exists; conjured touch-attack cold weapon requires composite script.'
    ]
  },
  'spells:iceberg': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICEBERG (docs/dnd35e/corpus/compendium/spells/I/Iceberg.md; Frostburn 98; Druid 9 Conjuration (Creation) [Cold], Medium, Instantaneous): drops massive block of ice crushing and burying targets for 20d6 bludgeoning damage.',
      'Runtime check: no Tier 3 spell artifact exists; falling iceberg crushing hazard requires composite script.'
    ]
  },
  'spells:iceblast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICE BLAST (docs/dnd35e/corpus/compendium/spells/I/Ice Blast.md; Oriental Adventures; Wu Jen 2 (Water), 20-ft cone, Instantaneous): cone of frost dealing 1d6 cold damage per 2 levels and causing numbness.',
      'Runtime check: no Tier 3 spell artifact exists; frost cone requires composite script.'
    ]
  },
  'spells:iceburst': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICE BURST (docs/dnd35e/corpus/compendium/spells/I/Ice Burst.md; Magic of Faer\u00fbn; Sor/Wiz 3 Evocation [Cold], Long, Instantaneous): 30-ft burst of ice chunks dealing 1d4 bludgeoning and 1d4 cold damage per level (max 10d4 each).',
      'Runtime check: no Tier 3 spell artifact exists; dual bludgeoning/cold burst requires composite script.'
    ]
  },
  'spells:icecastle': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Ice Castle (docs/dnd35e/corpus/compendium/spells/I/Ice Castle.md; Frostburn 98) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Ice Castle from Frostburn 98.'
    ]
  },
  'spells:icecloud': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICE CLOUD (docs/dnd35e/corpus/compendium/spells/I/Ice Cloud.md; Dragon Magazine 314; Druid 4/Sor/Wiz 4 Transmutation [Cold], Medium, 1 round/level): crystallizes existing fog or cloud into needlelike ice crystals dealing cold and piercing damage.',
      'Runtime check: no Tier 3 spell artifact exists; fog crystallization transformation requires composite script.'
    ]
  },
  'spells:icedarts': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICE DARTS (docs/dnd35e/corpus/compendium/spells/I/Ice Darts.md; Frostburn 98; Sor/Wiz 2 Conjuration (Creation) [Cold], Close, Instantaneous): shoots icicle darts delivering 1d4 piercing and 1d4 cold damage each.',
      'Runtime check: no Tier 3 spell artifact exists; multi-dart icicle attack requires composite script.'
    ]
  },
  'spells:icedragon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-03): ICE DRAGON (docs/dnd35e/corpus/compendium/spells/I/Ice Dragon.md; Dragon Magazine; Sor/Wiz 7 Conjuration (Creation) [Cold], Medium, 1 hour/level): animates ice into dragon-shaped construct servants.',
      'Runtime check: no Tier 3 spell artifact exists; ice construct spawner requires composite script.'
    ]
  },
  'spells:icegauntlet': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'SOURCE DEFECT: Ice Gauntlet (docs/dnd35e/corpus/compendium/spells/I/Ice Gauntlet.md; Spell Compendium 118) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Ice Gauntlet.'
    ]
  },
  'spells:iceknife': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f07-03): ICE KNIFE (docs/dnd35e/corpus/compendium/spells/I/Ice Knife.md; Spell Compendium 118; Sor/Wiz 2/Wu Jen 2 Conjuration (Creation) [Cold], Long, Instantaneous): launches shard of ice dealing 2d8 cold damage plus 2 Dexterity damage on hit, or 1d8 cold splash on miss.',
      'Runtime check: no Tier 3 spell artifact exists; projectile with miss splash and Dexterity damage requires composite script.'
    ]
  },
  'spells:icelance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): ICE LANCE (docs/dnd35e/corpus/compendium/spells/I/Ice Lance.md; Spell Compendium 118; Druid 3/Sor/Wiz 3 Conjuration (Creation) [Cold], Medium, Instantaneous): hurls lance of ice dealing 3d6 piercing and 3d6 cold damage and stunning target for 1d4 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; stunning ice lance attack requires composite script.'
    ]
  },
  'spells:icemelt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f07-03): ICE MELT (docs/dnd35e/corpus/compendium/spells/I/Ice Melt.md; Dragon Magazine; Druid 1/Sor/Wiz 1 Transmutation [Fire], Close, Instantaneous): vaporizes solid nonmagical ice within area.',
      'Runtime check: no Tier 3 spell artifact exists; environmental ice melting requires composite script.'
    ]
  },
  'spells:icepatch': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'SOURCE DEFECT: Ice Patch (docs/dnd35e/corpus/compendium/spells/I/Ice Patch.md) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: sourced extraction for Ice Patch.'
    ]
  },
  'spells:icerift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-03): ICE RIFT (docs/dnd35e/corpus/compendium/spells/I/Ice Rift.md; Frostburn 99; Cleric 6/Druid 5 Evocation [Cold], Medium, Instantaneous): opens fissure across icy terrain dealing damage and trapping creatures.',
      'Runtime check: no Tier 3 spell artifact exists; glacial fissure terrain hazard requires composite script.'
    ]
  },
  'spells:iceshape': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f07-03): ICE SHAPE (docs/dnd35e/corpus/compendium/spells/I/Ice Shape.md; Frostburn 99; Cleric 2/Druid 2/Sor/Wiz 2 Transmutation [Cold], Touch, Instantaneous): molds existing ice volume into any desired shape like stone shape.',
      'Runtime check: no Tier 3 spell artifact exists; ice sculpting transformation requires composite script.'
    ]
  },
  'spells:iceshield': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f07-03): ICE SHIELD (docs/dnd35e/corpus/compendium/spells/I/Ice Shield.md; Frostburn 99; Cleric 4/Druid 3/Sor/Wiz 4 Abjuration [Cold], Touch, 1 min./level): grants warded creature DR 15/magic, absorbing up to 10 points/level before shattering.',
      'Runtime check: no Tier 3 spell artifact exists; ablative DR buffer requires composite script.'
    ]
  },
  'spells:iceship': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Ice Ship (docs/dnd35e/corpus/compendium/spells/I/Ice Ship.md; Frostburn 99) contains blank Spell Resistance and replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding and missing header value block authoritative parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Ice Ship from Frostburn 99.'
    ]
  },
  'spells:iceskate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f07-03): ICE SKATE (docs/dnd35e/corpus/compendium/spells/I/Ice Skate.md; Frostburn 99; Druid 1/Ranger 1/Sor/Wiz 1 Transmutation [Cold], Touch, 10 min./level): allows subject to glide across icy surfaces with +30 ft enhancement bonus to speed.',
      'Runtime check: no Tier 3 spell artifact exists; ice surface speed enhancement requires composite script.'
    ]
  },
  'spells:iceslick': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-03): ICE SLICK (docs/dnd35e/corpus/compendium/spells/I/Ice Slick.md; Frostburn 100; Cleric 1/Druid 1/Ranger 1 Conjuration (Creation) [Cold], Close, 1 min./level): coats 20-ft square in slippery ice (Balance DC 10).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/ice_slick.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/magic/spells_track_6_3_6_4.test.ts lines 481-498 (executeDnD35eSpellCast for ice_slick creating frozen_surface field with slipperyBalanceDc 10 and resolveSlipperyFloorStepHazard knocking target prone).'
    ]
  },
  'spells:icestorm': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f07-03): ICE STORM (docs/dnd35e/corpus/compendium/spells/I/Ice Storm.md; Druid 4/Sor/Wiz 4/Water 5 Evocation [Cold], Long, 1 full round): hailstones pound 20-ft cylinder dealing 3d6 bludgeoning and 2d6 cold damage, -4 Listen penalty, and halving land movement.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/ice_storm.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  }
};

const SPELLS_F07_04: Record<string, Spec> = {
  'spells:icetoflesh': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): ICE TO FLESH (docs/dnd35e/corpus/compendium/spells/I/Ice to Flesh.md; Frostburn 100; Cleric 6/Druid 6/Sor/Wiz 6 Transmutation, Medium, Instantaneous): restores creature frozen into solid ice back to living flesh.',
      'Runtime check: no Tier 3 spell artifact exists; ice-petrification reversal requires composite script.'
    ]
  },
  'spells:icetrap': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Ice Trap (docs/dnd35e/corpus/compendium/spells/I/Ice Trap.md) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: sourced extraction for Ice Trap.'
    ]
  },
  'spells:iceweb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): ICE WEB (docs/dnd35e/corpus/compendium/spells/I/Ice Web.md; Frostburn 100; Sor/Wiz 4 Evocation [Cold], Medium, 1 min./level): creates layered coldfire web entangling targets and dealing 1d6 cold damage per round.',
      'Runtime check: no Tier 3 spell artifact exists; freezing entangling web zone requires composite script.'
    ]
  },
  'spells:icicle': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:physical-trap-triggering', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): ICICLE (docs/dnd35e/corpus/compendium/spells/I/Icicle.md; Frostburn 100; Druid 2/Sor/Wiz 2 Conjuration (Creation) [Cold], Medium, 10 min./level or until discharged): creates hanging icicle trap on overhang dropping for 4d6 piercing and 2d6 cold damage when walked beneath.',
      'Runtime check: no Tier 3 spell artifact exists; overhead proximity icicle hazard requires composite script.'
    ]
  },
  'spells:iconicmanifestation': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Iconic Manifestation (docs/dnd35e/corpus/compendium/spells/I/Iconic Manifestation.md; Complete Champion) carries blank Spell Resistance and "No description available." with description text dumped inside the Duration header.',
      'MECHANICS STATUS: malformed stat block and missing description section block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: clean extraction of Iconic Manifestation.'
    ]
  },
  'spells:icyclaw': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): ICY CLAW (docs/dnd35e/corpus/compendium/spells/I/Icy Claw.md; Dragon Magic 69; Sor/Wiz 4 Evocation [Cold], Medium, 1 round/level): conjures draconic vapor claw that attacks and grapples foes while dealing cold damage.',
      'Runtime check: no Tier 3 spell artifact exists; autonomous grappling frost claw requires composite script.'
    ]
  },
  'spells:icyhands': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): ICY HANDS (docs/dnd35e/corpus/compendium/spells/I/Icy Hands.md; Kalamar: Player\'s Guide; Sor/Wiz 1 Evocation [Cold], 15-ft cone, Instantaneous): cold variant of burning hands dealing 1d4 cold damage/level (max 5d4).',
      'Runtime check: no Tier 3 spell artifact exists; cold cone blast requires composite script.'
    ]
  },
  'spells:icysphere': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): ICY SPHERE (docs/dnd35e/corpus/compendium/spells/I/Icy Sphere.md; Dragon Magazine; Sor/Wiz 3 Evocation [Cold], Medium, Instantaneous): launches globe of frozen energy bursting for cold damage.',
      'Runtime check: no Tier 3 spell artifact exists; frozen energy orb burst requires composite script.'
    ]
  },
  'spells:identify': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f07-04): IDENTIFY (docs/dnd35e/corpus/compendium/spells/I/Identify.md; Bard 1/Magic 2/Sor/Wiz 1 Divination, Touch, Instantaneous): determines all magical properties and activation methods of a single magic item.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/identify.json exists in repo. Runtime check: inline spell fixture tested for getSpellLevelForClass in tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts line 1332, but no live-pipeline spellcasting execution tests exist; remains declared-only.'
    ]
  },
  'spells:identifyspirit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-04): IDENTIFY SPIRIT (docs/dnd35e/corpus/compendium/spells/I/Identify Spirit.md; Magic of Rokugan; Shugenja 2 Divination, Close, Instantaneous): reveals true nature, rank, and disposition of nearby spirit or kami.',
      'Runtime check: no Tier 3 spell artifact exists; spirit lore divination requires composite script.'
    ]
  },
  'spells:identifyspoor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f07-04): IDENTIFY SPOOR (docs/dnd35e/corpus/compendium/spells/I/Identify Spoor.md; Kalamar: Player\'s Guide; Druid 1/Ranger 1 Divination, Touch, Instantaneous): examines animal tracks or droppings to reveal species, count, age of tracks, and health.',
      'Runtime check: no Tier 3 spell artifact exists; forensic tracking divination requires composite script.'
    ]
  },
  'spells:identifytransgressor': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Identify Transgressor (docs/dnd35e/corpus/compendium/spells/I/Identify Transgressor.md; Book of Exalted Deeds) has Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing spell mechanics text blocks implementation.',
      'DATA NEEDED TO UNBLOCK: Book of Exalted Deeds extraction for Identify Transgressor.'
    ]
  },
  'spells:identifywithflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-04): IDENTIFY WITH FLAME (docs/dnd35e/corpus/compendium/spells/I/Identify with Flame.md; Kalamar: Player\'s Guide; Cleric 2/Sor/Wiz 2 Divination [Fire], Close, Concentration): causes open flame to change color when creature matching specified alignment or race approaches.',
      'Runtime check: no Tier 3 spell artifact exists; indicator flame detection requires composite script.'
    ]
  },
  'spells:igiveyoumyname': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-04): I GIVE YOU MY NAME (docs/dnd35e/corpus/compendium/spells/I/I Give You My Name.md; Oriental Adventures; Maho 8 Conjuration (Calling) [Evil], Close, Instantaneous): sacrifices human soul to call and bind a named oni from Jigoku.',
      'Runtime check: no Tier 3 spell artifact exists; maho oni planar calling requires composite script.'
    ]
  },
  'spells:illusionpurge': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Illusion Purge (docs/dnd35e/corpus/compendium/spells/I/Illusion Purge.md; Races of Eberron 186) has Duration Instantaneous, blank Spell Resistance, and "No description available." with zero effect text.',
      'MECHANICS STATUS: missing spell mechanics text blocks implementation.',
      'DATA NEEDED TO UNBLOCK: Races of Eberron 186 extraction for Illusion Purge.'
    ]
  },
  'spells:illusionshadow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-04): ILLUSION: SHADOW (docs/dnd35e/corpus/compendium/spells/I/Illusion Shadow.md; Warcraft RPG; Sor/Wiz 4 Illusion (Shadow), Close, 1 round/level): functions like summon monster using partially real shadow-stuff creatures.',
      'Runtime check: no Tier 3 spell artifact exists; quasi-real shadow summon requires composite script.'
    ]
  },
  'spells:illusorypit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): ILLUSORY PIT (docs/dnd35e/corpus/compendium/spells/I/Illusory Pit.md; Spell Compendium 119; Sor/Wiz 6 Illusion (Figment), Medium, Concentration + 1 round): creates illusion of bottomless pit causing creatures failing Will saves to fall prone and cower/stun.',
      'Runtime check: no Tier 3 spell artifact exists; illusory pit stun zone requires composite script.'
    ]
  },
  'spells:illusoryscript': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): ILLUSORY SCRIPT (docs/dnd35e/corpus/compendium/spells/I/Illusory Script.md; Bard 3/Sor/Wiz 3 Illusion (Phantasm) [Mind-Affecting], Touch, 1 day/level): conceals written message intelligible only to designated readers and inflicts suggestion on unauthorized readers.',
      'Runtime check: no Tier 3 spell artifact exists; warded document suggestion requires composite script.'
    ]
  },
  'spells:illusorytalent': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f07-04): ILLUSORY TALENT (docs/dnd35e/corpus/compendium/spells/I/Illusory Talent.md; Kalamar: Player\'s Guide; Bard 1 Illusion (Glamer), Personal, 10 min./level): masks performance errors, granting +5 illusion bonus on Perform checks.',
      'Runtime check: no Tier 3 spell artifact exists; perform glamer bonus requires composite script.'
    ]
  },
  'spells:illusorywall': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-04): ILLUSORY WALL (docs/dnd35e/corpus/compendium/spells/I/Illusory Wall.md; Sor/Wiz 4 Illusion (Figment), Close, Permanent): creates visual illusion of a 1-ft-by-10-ft-by-10-ft wall, floor, or ceiling permeable to physical touch.',
      'Runtime check: no Tier 3 spell artifact exists; permeable visual barrier requires composite script.'
    ]
  },
  'spells:imageofthesorcererking': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMAGE OF THE SORCERER-KING (docs/dnd35e/corpus/compendium/spells/I/Image of the Sorcerer-King.md; Dark Sun 3.5; Templar 2 Illusion [Fear, Mind-Affecting], Touch, 1 round/level): terrifying vision of sorcerer-king frightens touched enemy.',
      'Runtime check: no Tier 3 spell artifact exists; sigil touch fear requires composite script.'
    ]
  },
  'spells:imaginarychains': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:inventory-capacity-and-pickup', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f07-04): IMAGINARY CHAINS (docs/dnd35e/corpus/compendium/spells/I/Imaginary Chains.md; Kalamar: Player\'s Guide; Bard 2/Sor/Wiz 2 Illusion (Phantasm) [Mind-Affecting], Medium, 1 min./level): convinces subjects their carried gear weighs double normal weight.',
      'Runtime check: no Tier 3 spell artifact exists; perceived encumbrance doubling requires composite script.'
    ]
  },
  'spells:imbuefamiliarwithspellability': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-04): IMBUE FAMILIAR WITH SPELL ABILITY (docs/dnd35e/corpus/compendium/spells/I/Imbue Familiar with Spell Ability.md; Spell Compendium 119; Sor/Wiz 6 Universal, Touch, Permanent until discharged): transfers prepared or known spells to caster\'s familiar for independent casting.',
      'Runtime check: no Tier 3 spell artifact exists; familiar spell slot delegation requires composite script.'
    ]
  },
  'spells:imbuewithbloodability': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f07-04): IMBUE WITH BLOOD ABILITY (docs/dnd35e/corpus/compendium/spells/I/Imbue with Blood Ability.md; Birthright; Cleric 4/Sor/Wiz 4 Transmutation, Touch, 1 hour/level): temporarily confers a scion bloodline ability upon subject.',
      'Runtime check: no Tier 3 spell artifact exists; bloodline ability transfer requires composite script.'
    ]
  },
  'spells:imbuewithspellability': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: IMBUE WITH SPELL ABILITY (docs/dnd35e/corpus/compendium/spells/I/IMBUE WITH SPELL ABILITY.md; PHB 243) contains replacement-character corruption (\uFFFD) in the HD table inside the description.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/imbue_with_spell_ability.json exists in repo (no live-pipeline execution tests), and canonical Markdown file has encoding corruption; remains source-blocked until canonical Markdown is cleaned.'
    ]
  },
  'spells:immediateassistance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f07-04): IMMEDIATE ASSISTANCE (docs/dnd35e/corpus/compendium/spells/I/Immediate Assistance.md; Complete Mage 108; Bard 1/Sor/Wiz 2 Transmutation, Close, Immediate/Instantaneous): grants ally within range an immediate reroll on a failed skill check or ability check.',
      'Runtime check: no Tier 3 spell artifact exists; immediate check reroll reaction requires composite script.'
    ]
  },
  'spells:immersemind': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-04): IMMERSE MIND (docs/dnd35e/corpus/compendium/spells/I/Immerse Mind.md; Kalamar: Player\'s Guide; Sor/Wiz 5 Divination [Mind-Affecting], Touch, Concentration): immerses caster\'s mind into touched creature\'s or corpse\'s memories.',
      'Runtime check: no Tier 3 spell artifact exists; memory reading divination requires composite script.'
    ]
  },
  'spells:immolatethewicked': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'divine:turning-domain-powers', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): IMMOLATE THE WICKED (docs/dnd35e/corpus/compendium/spells/I/Immolate the Wicked.md; Dragon Magazine 346; Cleric 4 Evocation [Fire, Good], Personal, 1 min./level): wreathes turned undead in holy fire dealing 2d6 fire and 2d6 sacred damage per round.',
      'Runtime check: no Tier 3 spell artifact exists; turning-rider immolation requires composite script.'
    ]
  },
  'spells:immolation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f07-04): IMMOLATION (docs/dnd35e/corpus/compendium/spells/I/Immolation.md; Kalamar: Player\'s Guide; Sor/Wiz 5 Evocation [Fire], Personal, 1 round/level): wreathes caster in blue-green flames granting cold resistance and scorching adjacent creatures.',
      'Runtime check: no Tier 3 spell artifact exists; flame aura shield requires composite script.'
    ]
  },
  'spells:immortalsteel': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f07-04): IMMORTAL STEEL (docs/dnd35e/corpus/compendium/spells/I/Immortal Steel.md; Kalamar: Player\'s Guide; Sor/Wiz 2 Transmutation, Touch, 10 min./level): temporarily upgrades mundane weapon to masterwork quality and doubles its hardness.',
      'Runtime check: no Tier 3 spell artifact exists; temporary masterwork weapon upgrade requires composite script.'
    ]
  },
  'spells:impassion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f07-04): IMPASSION (docs/dnd35e/corpus/compendium/spells/I/Impassion.md; Planar Handbook; Bard 2 Enchantment (Compulsion) [Mind-Affecting], Medium, 1 round/level): instills passionate emotion granting +2 morale bonus on attacks and saves.',
      'Runtime check: no Tier 3 spell artifact exists; emotion morale buff requires composite script.'
    ]
  },
  'spells:impede': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPEDE (docs/dnd35e/corpus/compendium/spells/I/Impede.md; Complete Divine / Spell Compendium; Cleric 2/Sor/Wiz 2 Enchantment [Mind-Affecting], Medium, 1 min./level): mentales clamp halves subject\'s movement speeds and penalizes Dexterity-based checks.',
      'Runtime check: no Tier 3 spell artifact exists; mental movement slowing requires composite script.'
    ]
  },
  'spells:impedesunsbrilliance': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'SOURCE DEFECT: IMPEDE SUN\'S BRILLIANCE (docs/dnd35e/corpus/compendium/spells/I/IMPEDE SUN\'S BRILLIANCE.md; Sandstorm 117) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Impede Sun\'s Brilliance from Sandstorm 117.'
    ]
  },
  'spells:impedingstones': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPEDING STONES (docs/dnd35e/corpus/compendium/spells/I/Impeding Stones.md; Cityscape 66; Druid 1/Ranger 1/Sor/Wiz 1 Transmutation [Earth], Medium, 1 min./level): 40-ft radius stone or pavement shudders, knocking creatures prone or imposing Balance/attack penalties.',
      'Runtime check: no Tier 3 spell artifact exists; cobblestone tremor field requires composite script.'
    ]
  },
  'spells:imperiousglare': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPERIOUS GLARE (docs/dnd35e/corpus/compendium/spells/I/Imperious Glare.md; Spell Compendium 119; Sor/Wiz 6 Necromancy [Fear, Mind-Affecting], Personal, 1 round/level): grants gaze attack causing targets within 30 ft to cower in fear.',
      'Runtime check: no Tier 3 spell artifact exists; cowering gaze aura requires composite script.'
    ]
  },
  'spells:implacablepursuer': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f07-04): IMPLACABLE PURSUER (docs/dnd35e/corpus/compendium/spells/I/Implacable Pursuer.md; Spell Compendium 120; Blackguard 4/Ranger 4 Divination, Long, 1 hour/level): locks onto quarry to track their exact direction and distance anywhere on the same plane.',
      'Runtime check: no Tier 3 spell artifact exists; planar quarry telemetry requires composite script.'
    ]
  },
  'spells:implore': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f07-04): IMPLORE (docs/dnd35e/corpus/compendium/spells/I/Implore.md; Dragon Magazine 336; Sor/Wiz 9 Conjuration (Calling), Close, Instantaneous): functions as greater planar binding for up to 24 HD of extraplanar creatures.',
      'Runtime check: no Tier 3 spell artifact exists; 24-HD planar binding requires composite script.'
    ]
  },
  'spells:implosion': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPLOSION (docs/dnd35e/corpus/compendium/spells/I/Implosion.md; Cleric 9/Destruction 9 Evocation, Close, Concentration up to 4 rounds): creates destructive resonance collapsing one corporeal creature per round of concentration (Fortitude negates).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/implosion.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:importunekamii': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f07-04): IMPORTUNE KAMI I (docs/dnd35e/corpus/compendium/spells/I/Importune Kami I.md; Magic of Rokugan; Shugenja 1 Universal, Touch, 1 round/level): petitions elemental spirit inside Fine object to cast a 0-level spell on caster\'s behalf.',
      'Runtime check: no Tier 3 spell artifact exists; kami delegated spellcasting requires composite script.'
    ]
  },
  'spells:importunekamiii': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami II (docs/dnd35e/corpus/compendium/spells/I/Importune Kami II.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami II.'
    ]
  },
  'spells:importunekamiiii': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami III (docs/dnd35e/corpus/compendium/spells/I/Importune Kami III.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami III.'
    ]
  },
  'spells:importunekamiiv': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami IV (docs/dnd35e/corpus/compendium/spells/I/Importune Kami IV.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami IV.'
    ]
  },
  'spells:importunekamiix': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami IX (docs/dnd35e/corpus/compendium/spells/I/Importune Kami IX.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami IX.'
    ]
  },
  'spells:importunekamiv': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami V (docs/dnd35e/corpus/compendium/spells/I/Importune Kami V.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami V.'
    ]
  },
  'spells:importunekamivi': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami VI (docs/dnd35e/corpus/compendium/spells/I/Importune Kami VI.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami VI.'
    ]
  },
  'spells:importunekamivii': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami VII (docs/dnd35e/corpus/compendium/spells/I/Importune Kami VII.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami VII.'
    ]
  },
  'spells:importunekamiviii': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Importune Kami VIII (docs/dnd35e/corpus/compendium/spells/I/Importune Kami VIII.md; Magic of Rokugan) is missing Level, specifies Range \'-\', Duration Instantaneous, blank Spell Resistance, and "No description available."',
      'MECHANICS STATUS: missing stat block fields and description text block implementation.',
      'DATA NEEDED TO UNBLOCK: Magic of Rokugan extraction for Importune Kami VIII.'
    ]
  },
  'spells:impotentpossessor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPOTENT POSSESSOR (docs/dnd35e/corpus/compendium/spells/I/Impotent Possessor.md; Book of Vile Darkness 98; Cleric 5/Sor/Wiz 5 Abjuration, Close, 10 min./level): blocks possessing fiend or magic jar entity from controlling host\'s body.',
      'Runtime check: no Tier 3 spell artifact exists; possession suppression ward requires composite script.'
    ]
  },
  'spells:imprisonment': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPRISONMENT (docs/dnd35e/corpus/compendium/spells/I/Imprisonment.md; Sor/Wiz 9 Abjuration, Touch, Instantaneous): entombs touched target deep beneath the earth in suspended animation until freed by freedom spell.',
      'Runtime check: no Tier 3 spell artifact exists; subterranean entombment stasis requires composite script.'
    ]
  },
  'spells:imprisonmind': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f07-04): IMPRISON MIND (docs/dnd35e/corpus/compendium/spells/I/Imprison Mind.md; Ghostwalk / Book of Vile Darkness; Cleric 7/Sor/Wiz 7 Abjuration, Close, 10 min./level): traps possessing entity or soul inside its current vessel, preventing exit or magic jar transfer.',
      'Runtime check: no Tier 3 spell artifact exists; soul vessel lock requires composite script.'
    ]
  }
};

emitLane('spells-f07-03', SPELLS_F07_03);
emitLane('spells-f07-04', SPELLS_F07_04);
