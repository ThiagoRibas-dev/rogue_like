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

const SPELLS_F06_01: Record<string, Spec> = {
  'spells:fortifyfamiliar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FORTIFY FAMILIAR (docs/dnd35e/corpus/compendium/spells/F/Fortify Familiar.md; Sor/Wiz 4 Transmutation, Touch, 1 hour/level): grants familiar +2 natural armor bonus, DR 2/magic, and 25% fortification against critical hits and sneak attacks.',
      'Runtime check: no Tier 3 spell artifact exists; companion fortification and natural armor bonus bundle require composite script.'
    ]
  },
  'spells:fortifymetalorstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-01): FORTIFY METAL OR STONE (docs/dnd35e/corpus/compendium/spells/F/Fortify Metal or Stone.md; Cleric 8/Earth 8 Transmutation, Touch, Permanent): hardens and strengthens metal or stone structures, doubling object hardness and hit points.',
      'Runtime check: no Tier 3 spell artifact exists; object structural integrity modification requires composite script.'
    ]
  },
  'spells:fortunatefate': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FORTUNATE FATE (docs/dnd35e/corpus/compendium/spells/F/Fortunate Fate.md; Cleric 7 Evocation, Touch, 1 hour/level or until discharged): wards creature with contingency heal spell triggered upon suffering lethal damage.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fortunate_fate.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/magic/spells_track_6_1_6_2.test.ts lines 718-739 (executeDnD35eSpellCast for fortunate_fate, active effect with contingency trigger on lethal damage threshold) and tests/dnd35e/combat/reactive_interception.test.tsx lines 270-308.'
    ]
  },
  'spells:foundationofstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f06-01): FOUNDATION OF STONE (docs/dnd35e/corpus/compendium/spells/F/Foundation of Stone.md; Cleric 1/Druid 1 Transmutation [Earth], Close, 1 round/level): grants +2 AC bonus and +4 resistance bonus against bull rush, overrun, and trip attacks while standing on stone or earth.',
      'Runtime check: no Tier 3 spell artifact exists; terrain-anchored maneuver defense requires composite script.'
    ]
  },
  'spells:foxscunning': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-01): FOX\'S CUNNING (docs/dnd35e/corpus/compendium/spells/F/FOX\'S CUNNING.md; Bard 2/Sor/Wiz 2 Transmutation, Touch, 1 min./level): grants target +4 enhancement bonus to Intelligence.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/foxs_cunning.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:foxscunningmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-01): FOX\'S CUNNING, MASS (docs/dnd35e/corpus/compendium/spells/F/FOX\'S CUNNING, MASS.md; Bard 6/Sor/Wiz 6 Transmutation, Close, 1 min./level): multi-target enhancement bonus to Intelligence across one subject/level.',
      'Runtime check: no Tier 3 spell artifact exists; mass ability enhancement requires composite script.'
    ]
  },
  'spells:fracture': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FRACTURE (docs/dnd35e/corpus/compendium/spells/F/Fracture.md; Sor/Wiz 4 Transmutation, Touch, Instantaneous): weakens object or construct, reducing hardness and damage reduction by 10.',
      'Runtime check: no Tier 3 spell artifact exists; hardness and DR reduction requires composite script.'
    ]
  },
  'spells:frameteleport': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'SOURCE DEFECT: Frame Teleport (docs/dnd35e/corpus/compendium/spells/F/Frame Teleport.md; Wyrms of the North: Felgolos) carries a Range field of \'-\' and omits standard medium/long range parameters.',
      'MECHANICS STATUS: unparseable range specification blocks authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: authoritative errata or source extraction for Frame Teleport specifying valid range parameters.'
    ]
  },
  'spells:freedom': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FREEDOM (docs/dnd35e/corpus/compendium/spells/F/Freedom.md; Sor/Wiz 9 Abjuration, Close, Instantaneous): dispels imprisonment, maze, paralysis, petrification, sleep, slow, and stun effects.',
      'Runtime check: no Tier 3 spell artifact exists; universal status condition dispelling requires composite script.'
    ]
  },
  'spells:freedomofbreath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-01): FREEDOM OF BREATH (docs/dnd35e/corpus/compendium/spells/F/Freedom of Breath.md; Druid 2/Ranger 2 Abjuration, Touch, 2 hours/level): grants immunity to suffocation, drowning, and inhaled cloud/gas poisons.',
      'Runtime check: no Tier 3 spell artifact exists; environmental suffocation immunity requires composite script.'
    ]
  },
  'spells:freedomofmovement': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FREEDOM OF MOVEMENT (docs/dnd35e/corpus/compendium/spells/F/Freedom of Movement.md; Cleric 4/Druid 4/Ranger 4 Abjuration, Personal or Touch, 10 min./level): enables creature to move and attack normally despite magic impeding movement.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/freedom_of_movement.json exists in repo. Runtime check: trait:freedom_of_movement verified in tests/dnd35e/morality_vows/vows_sanctified_invariants.test.tsx line 257 via VoP, but no spellcasting execution tests exist for executeDnD35eSpellCast; remains declared-only.'
    ]
  },
  'spells:freedomofpassage': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FREEDOM OF PASSAGE (docs/dnd35e/corpus/compendium/spells/F/Freedom of Passage.md; Bard 2/Sor/Wiz 2 Abjuration, Touch, 1 round/level): frees target from physical bonds, grapples, and difficult terrain hindrances.',
      'Runtime check: no Tier 3 spell artifact exists; tactile liberation requires composite script.'
    ]
  },
  'spells:freeze': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FREEZE (docs/dnd35e/corpus/compendium/spells/F/Freeze.md; Druid 6 Evocation [Cold], Close, 1 round/level): encases target in solid ice (hardness 0, 15 hp), dealing 2d6 cold damage per round.',
      'Runtime check: no Tier 3 spell artifact exists; ice entombment mechanics require composite script.'
    ]
  },
  'spells:freezearmor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FREEZE ARMOR (docs/dnd35e/corpus/compendium/spells/F/Freeze Armor.md; Druid 2 Transmutation [Cold], Close, 7 rounds): chills metal armor to subzero temperature, dealing progressive cold damage to wearer.',
      'Runtime check: no Tier 3 spell artifact exists; equipment chilling hazard requires composite script.'
    ]
  },
  'spells:freezingcloud': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FREEZING CLOUD (docs/dnd35e/corpus/compendium/spells/F/Freezing Cloud.md; Sor/Wiz 6 Conjuration (Creation) [Cold], Medium, 1 round/level): stationary fog dealing 1d6 cold damage per round and obscuring sight.',
      'Runtime check: no Tier 3 spell artifact exists; freezing fog field requires composite script.'
    ]
  },
  'spells:freezingfog': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FREEZING FOG (docs/dnd35e/corpus/compendium/spells/F/Freezing Fog.md; Sor/Wiz 5 Conjuration (Creation) [Cold], Medium, 1 min./level): icy fog cloud with grease-like slippery footing, dealing 1d6 cold damage and slowing movement.',
      'Runtime check: no Tier 3 spell artifact exists; hybrid grease-fog zone requires composite script.'
    ]
  },
  'spells:freezingglance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FREEZING GLANCE (docs/dnd35e/corpus/compendium/spells/F/Freezing Glance.md; Sor/Wiz 6 Transmutation [Cold], Close, 1 round/level): grants gaze attack freezing creatures solid for 1 minute per level.',
      'Runtime check: no Tier 3 spell artifact exists; active gaze petrification requires composite script.'
    ]
  },
  'spells:frenzy': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-01): FRENZY (docs/dnd35e/corpus/compendium/spells/F/Frenzy.md; Bard 2 Enchantment (Compulsion) [Mind-Affecting], Close, 1 round/level): incites combat frenzy in allies granting +2 morale bonus to Str and Con, and -2 AC penalty.',
      'Runtime check: no Tier 3 spell artifact exists; barbaric frenzy buff bundle requires composite script.'
    ]
  },
  'spells:friendlyface': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Friendly Face (docs/dnd35e/corpus/compendium/spells/F/Friendly Face.md; Races of Destiny) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Friendly Face from Races of Destiny 166.'
    ]
  },
  'spells:friendlyfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-01): FRIENDLY FIRE (docs/dnd35e/corpus/compendium/spells/F/Friendly Fire.md; Exemplars of Evil 27; Sor/Wiz 4 Abjuration, Personal, 1 round/level): redirects incoming ranged projectile attacks to another target within 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; projectile redirection reaction requires composite script.'
    ]
  },
  'spells:friendsight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-01): FRIENDSIGHT (docs/dnd35e/corpus/compendium/spells/F/Friendsight.md; Magic of Faer\u00fbn; Divination 1, Touch, 10 min./level): links senses to perceive sensory input from an ally.',
      'Runtime check: no Tier 3 spell artifact exists; shared sensorium requires composite script.'
    ]
  },
  'spells:friendtofoe': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FRIEND TO FOE (docs/dnd35e/corpus/compendium/spells/F/Friend to Foe.md; PHB II 113; Illusion (Phantasm) [Mind-Affecting], Medium, 1 round/level): causes subjects to perceive their allies as monstrous foes.',
      'Runtime check: no Tier 3 spell artifact exists; hostile sensory phantasm requires composite script.'
    ]
  },
  'spells:frostarmor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-01): FROST ARMOR (docs/dnd35e/corpus/compendium/spells/F/Frost Armor.md; Sor/Wiz 2 Conjuration (Creation) [Cold], Personal, 1 hour/level): coats caster in rime granting +4 armor bonus (+5 in cold environments).',
      'Runtime check: no Tier 3 spell artifact exists; conditional climate armor bonus requires composite script.'
    ]
  },
  'spells:frostbite': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FROSTBITE (docs/dnd35e/corpus/compendium/spells/F/Frostbite.md; Frostburn 95; Druid 1 Transmutation [Cold], Touch, Instantaneous): deals 1d6 + 1/level nonlethal cold damage and inflicts fatigued condition.',
      'Runtime check: no Tier 3 spell artifact exists; nonlethal frost and fatigue delivery requires composite script.'
    ]
  },
  'spells:frostbreathfrostfingers': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROST BREATH / FROST FINGERS (docs/dnd35e/corpus/compendium/spells/F/Frost Breath _ Frost Fingers.md; Frostburn/Savage Species; Sor/Wiz 2 Evocation [Cold], 30-ft cone): cone of freezing air dealing 1d4 cold damage per 2 levels (Reflex half).',
      'Runtime check: no Tier 3 spell artifact exists; cold breath cone requires composite script.'
    ]
  },
  'spells:frostburn': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'SOURCE DEFECT: Frostburn (docs/dnd35e/corpus/compendium/spells/F/Frostburn.md; Frostburn 95) carries a Range field of \'-\' and omits standard touch range specification.',
      'MECHANICS STATUS: unparseable range specification blocks authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: authoritative errata or source extraction for Frostburn specifying valid range parameters.'
    ]
  },
  'spells:frostburnlesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROSTBURN, LESSER (docs/dnd35e/corpus/compendium/spells/F/Frostburn, Lesser.md; Frostburn 95; Cleric 2 Necromancy [Cold], Touch, Instantaneous): deals 1d12 + 1/level frostburn damage via touch.',
      'Runtime check: no Tier 3 spell artifact exists; frostburn damage type requires composite script.'
    ]
  },
  'spells:frostburnmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROSTBURN, MASS (docs/dnd35e/corpus/compendium/spells/F/Frostburn, Mass.md; Frostburn 95; Cleric 6 Necromancy [Cold], Close, Instantaneous): deals 3d12 + 1/level frostburn damage across multiple targets.',
      'Runtime check: no Tier 3 spell artifact exists; mass frostburn damage requires composite script.'
    ]
  },
  'spells:frostfell': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROSTFELL (docs/dnd35e/corpus/compendium/spells/F/Frostfell.md; Frostburn 95; Druid 9/Sor/Wiz 9 Transmutation [Cold], Long, 1 hour/level): plunges immense area into extreme cold, dealing 1d6 cold/level and turning failed Fortitude saves to ice.',
      'Runtime check: no Tier 3 spell artifact exists; environmental freeze cataclysm requires composite script.'
    ]
  },
  'spells:frostfellslide': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f06-01): FROSTFELL SLIDE (docs/dnd35e/corpus/compendium/spells/F/Frostfell Slide.md; Frostburn 96; Druid 4 Transmutation [Cold], Personal, 1 round/level): allows effortless sliding locomotion across ice and snow surfaces.',
      'Runtime check: no Tier 3 spell artifact exists; ice skating movement modifier requires composite script.'
    ]
  },
  'spells:frostnova': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROST NOVA (docs/dnd35e/corpus/compendium/spells/F/Frost Nova.md; Frostburn 96; Sor/Wiz 7 Evocation [Cold], 20-ft radius burst): radial blast of cold dealing 1d6 cold damage per level.',
      'Runtime check: no Tier 3 spell artifact exists; cold nova burst requires composite script.'
    ]
  },
  'spells:frostvortex': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROST VORTEX (docs/dnd35e/corpus/compendium/spells/F/Frost Vortex.md; Frostburn 96; Sor/Wiz 6 Evocation [Cold], Medium, 1 round/level): vortex of freezing wind dealing cold damage and buffeting creatures.',
      'Runtime check: no Tier 3 spell artifact exists; stationary freezing vortex requires composite script.'
    ]
  },
  'spells:frostweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROST WEAPON (docs/dnd35e/corpus/compendium/spells/F/Frost Weapon.md; Frostburn 96; Sor/Wiz 2 Transmutation [Cold], Touch, 1 min./level): enchants weapon with frost quality dealing extra 1d6 cold damage on hits.',
      'Runtime check: no Tier 3 spell artifact exists; temporary weapon elemental enhancement requires composite script.'
    ]
  },
  'spells:frozenarmor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROZEN ARMOR (docs/dnd35e/corpus/compendium/spells/F/Frozen Armor.md; Frostburn 97; Cleric 3 Transmutation [Cold], Touch, 1 min./level): coats armor in magical ice granting DR 5/magic and cold resistance 10.',
      'Runtime check: no Tier 3 spell artifact exists; defensive ice coating requires composite script.'
    ]
  },
  'spells:frozenmoment': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-01): FROZEN MOMENT (docs/dnd35e/corpus/compendium/spells/F/Frozen Moment.md; Frostburn 97; Sor/Wiz 7 Transmutation, Close, 1 round/level): suspends projectiles and moving objects in midair within target volume.',
      'Runtime check: no Tier 3 spell artifact exists; projectile stasis zone requires composite script.'
    ]
  },
  'spells:frozenorb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FROZEN ORB (docs/dnd35e/corpus/compendium/spells/F/Frozen Orb.md; Frostburn 97; Sor/Wiz 6 Evocation [Cold], Medium, Instantaneous): freezing globe dealing 1d6/level cold damage and freezing surrounding bodies of water.',
      'Runtime check: no Tier 3 spell artifact exists; freezing burst requires composite script.'
    ]
  },
  'spells:frozentracks': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-01): FROZEN TRACKS (docs/dnd35e/corpus/compendium/spells/F/Frozen Tracks.md; Frostburn 98; Ranger 1 Transmutation [Cold], Personal, 1 hour/level): conceals footprints and scent across snow and ice terrains.',
      'Runtime check: no Tier 3 spell artifact exists; terrain scent concealment requires composite script.'
    ]
  },
  'spells:fuguefugueoftvashprull': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): FUGUE / FUGUE OF TVASH PRULL (docs/dnd35e/corpus/compendium/spells/F/Fugue _ Fugue of Tvash Prull.md; Spell Compendium 100; Bard 4 Evocation [Sonic], Medium, Concentration up to 1 round/level): haunting musical performance forcing d100 random compulsion reactions each round.',
      'Runtime check: no Tier 3 spell artifact exists; musical compulsion table requires composite script.'
    ]
  },
  'spells:furyoftheriver': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): FURY OF THE RIVER (docs/dnd35e/corpus/compendium/spells/F/Fury of the River.md; Sandstorm 116; Druid 6 Conjuration (Creation) [Water], Long, Instantaneous): surging deluge washing creatures away and inflicting bludgeoning damage.',
      'Runtime check: no Tier 3 spell artifact exists; aquatic flash flood requires composite script.'
    ]
  },
  'spells:fusearms': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-01): FUSE ARMS (docs/dnd35e/corpus/compendium/spells/F/Fuse Arms.md; Spell Compendium 100; Sor/Wiz 2 Transmutation, Touch, 10 min./level): merges multiple limbs into single stronger pair, granting +4 Str bonus per pair fused.',
      'Runtime check: no Tier 3 spell artifact exists; anatomical limb consolidation requires composite script.'
    ]
  },
  'spells:fusesand': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'SOURCE DEFECT: Fuse Sand (docs/dnd35e/corpus/compendium/spells/F/Fuse Sand.md; Sandstorm) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Fuse Sand from Sandstorm 116.'
    ]
  },
  'spells:gaijinflames': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-01): GAIJIN FLAMES (docs/dnd35e/corpus/compendium/spells/G/Gaijin Flames.md; Oriental Adventures; Sor/Wiz 3 Evocation [Fire], Medium, Instantaneous): burst of magical fire inflicting fire damage on targets in area.',
      'Runtime check: no Tier 3 spell artifact exists; fire burst requires composite script.'
    ]
  },
  'spells:gaseousform': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f06-01): GASEOUS FORM (docs/dnd35e/corpus/compendium/spells/G/Gaseous Form.md; Bard 3/Sor/Wiz 3 Transmutation, Touch, 2 min./level): transforms subject into insubstantial vapor with DR 10/magic and fly speed 10 ft.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/gaseous_form.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:gasp': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): GASP (docs/dnd35e/corpus/compendium/spells/G/Gasp.md; Frostburn 98; Sor/Wiz 1 Necromancy, Close, Instantaneous): expels air from subject\'s lungs, leaving target fatigued or exhausted.',
      'Runtime check: no Tier 3 spell artifact exists; breath deprivation condition requires composite script.'
    ]
  },
  'spells:gate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f06-01): GATE (docs/dnd35e/corpus/compendium/spells/G/Gate.md; Cleric 9/Sor/Wiz 9 Conjuration (Creation/Calling), Medium, Instantaneous or Concentration): opens interdimensional portal for planar travel or calls extraplanar entity.',
      'Runtime check: no Tier 3 spell artifact exists; planar portal and entity calling requires composite script.'
    ]
  },
  'spells:gatevariant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Gate variant (docs/dnd35e/corpus/compendium/spells/G/Gate variant.md; Warcraft 157) has corrupted body describing \'Gather the clouds\', empty Spell Resistance line, and \'No description available.\'',
      'MECHANICS STATUS: corrupted header and mismatching body text block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: authentic extraction of Gate variant from Warcraft RPG source.'
    ]
  },
  'spells:gatheringswirl': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f06-01): GATHERING SWIRL (docs/dnd35e/corpus/compendium/spells/G/Gathering Swirl.md; Sandstorm 116; Druid 2/Sor/Wiz 2 Transmutation [Air, Earth], Close, Instantaneous): swirling dust blast blinding targets and pushing them backward.',
      'Runtime check: no Tier 3 spell artifact exists; abrasive dust gust requires composite script.'
    ]
  },
  'spells:gatorswarm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-01): GATORSWARM (docs/dnd35e/corpus/compendium/spells/G/Gatorswarm.md; Dragon Magazine 350; Druid 7 Conjuration (Summoning), Medium, 1 round/level): summons swarm of alligators under caster command.',
      'Runtime check: no Tier 3 spell artifact exists; specialized creature swarm spawner requires composite script.'
    ]
  },
  'spells:gazescreen': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-01): GAZE SCREEN (docs/dnd35e/corpus/compendium/spells/G/Gaze Screen.md; Spell Compendium 100; Cleric 1/Sor/Wiz 1 Abjuration, Touch, 10 min./level): grants 50% chance to avoid gaze attacks without averting eyes.',
      'Runtime check: no Tier 3 spell artifact exists; gaze attack evasion deflection requires composite script.'
    ]
  },
  'spells:geaslesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-01): GEAS, LESSER (docs/dnd35e/corpus/compendium/spells/G/GEAS, LESSER.md; Bard 3/Sor/Wiz 4 Enchantment (Compulsion) [Mind-Affecting], Close, 1 day/level or until discharged): compels creature of 7 HD or less to perform service or follow directions.',
      'Runtime check: no Tier 3 spell artifact exists; HD-capped behavioral compulsion requires composite script.'
    ]
  }
};

const SPELLS_F06_02: Record<string, Spec> = {
  'spells:geasmasslesser': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'SOURCE DEFECT: Geas, Mass Lesser (docs/dnd35e/corpus/compendium/spells/G/Geas, Mass Lesser.md; Dragon Magazine) is missing the Level stat block field.',
      'MECHANICS STATUS: absent class level matrix blocks spellbook progression and slot allocation.',
      'DATA NEEDED TO UNBLOCK: authoritative Level line extraction for Geas, Mass Lesser.'
    ]
  },
  'spells:geasquest': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GEAS/QUEST (docs/dnd35e/corpus/compendium/spells/G/Geas_Quest.md; Cleric 6/Sor/Wiz 6 Enchantment (Compulsion) [Language-Dependent, Mind-Affecting], Close, Until completed or discharged): binds target to fulfill quest under penalty of accumulating ability score penalties.',
      'Runtime check: no Tier 3 spell artifact exists; long-term behavioral quest compulsion requires composite script.'
    ]
  },
  'spells:gelidblood': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GELID BLOOD (docs/dnd35e/corpus/compendium/spells/G/Gelid Blood.md; Frostburn 98; Sor/Wiz 5 Transmutation [Cold], Medium, 1 round/level): freezes victim\'s bloodstream, dealing cold damage and inflicting cumulative paralysis.',
      'Runtime check: no Tier 3 spell artifact exists; internal cold blood freezing requires composite script.'
    ]
  },
  'spells:gembomb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GEMBOMB (docs/dnd35e/corpus/compendium/spells/G/Gembomb.md; Magic of Faer\u00fbn 95; Sor/Wiz 4 Evocation [Force], Touch, 1 round/level or until discharged): enchants gem to detonate into shrapnel dealing force damage upon impact.',
      'Runtime check: no Tier 3 spell artifact exists; thrown gem explosive force bomb requires composite script.'
    ]
  },
  'spells:gemfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GEMFIRE (docs/dnd35e/corpus/compendium/spells/G/Gemfire.md; Magic of Faer\u00fbn 96; Sor/Wiz 6 Evocation [Fire], Close, Instantaneous): ignites gems carried by targets to explode with searing heat.',
      'Runtime check: no Tier 3 spell artifact exists; inventory item detonator requires composite script.'
    ]
  },
  'spells:gemjump': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f06-02): GEMJUMP (docs/dnd35e/corpus/compendium/spells/G/Gemjump.md; Spell Compendium 101; Sor/Wiz 7 Transmutation (Teleportation), Touch, Permanent until discharged): teleports caster instantaneously to location of specially attuned gem.',
      'Runtime check: no Tier 3 spell artifact exists; anchored gem recall teleportation requires composite script.'
    ]
  },
  'spells:gemtracer': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-02): GEM TRACER (docs/dnd35e/corpus/compendium/spells/G/Gem Tracer.md; Magic of Faer\u00fbn 96; Sor/Wiz 3 Divination, Touch, Permanent): attunes gem so caster can determine its direction and distance indefinitely.',
      'Runtime check: no Tier 3 spell artifact exists; beacon tracking divinatory link requires composite script.'
    ]
  },
  'spells:generalofundeath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GENERAL OF UNDEATH (docs/dnd35e/corpus/compendium/spells/G/General of Undeath.md; Spell Compendium 102; Cleric 8 Necromancy [Evil], Personal, 1 day/level): increases maximum HD of undead controlled by animate dead by 5 times caster level.',
      'Runtime check: no Tier 3 spell artifact exists; minion HD capacity expansion requires composite script.'
    ]
  },
  'spells:genesis': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GENESIS (docs/dnd35e/corpus/compendium/spells/G/Genesis.md; Epic/Player\'s Guide to Faer\u00fbn; Sor/Wiz 9 Conjuration (Creation), Touch, Instantaneous): creates a fledgling demiplane within the Ethereal Plane.',
      'Runtime check: no Tier 3 spell artifact exists; demiplane world-generation requires composite script.'
    ]
  },
  'spells:geniusloci': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GENIUS LOCI (docs/dnd35e/corpus/compendium/spells/G/Genius Loci.md; Complete Arcane 108; Druid 9/Sor/Wiz 9 Conjuration (Creation), Touch, Permanent): binds guardian spirit of a site to protect the locale.',
      'Runtime check: no Tier 3 spell artifact exists; regional guardian animus bonding requires composite script.'
    ]
  },
  'spells:gentlebreath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GENTLE BREATH (docs/dnd35e/corpus/compendium/spells/G/Gentle Breath.md; Spell Compendium 102; Cleric 2 Transmutation, Touch, 1 min./level): stabilizes dying creatures and delays onset of suffocation.',
      'Runtime check: no Tier 3 spell artifact exists; stabilization maintenance requires composite script.'
    ]
  },
  'spells:gentlerepose': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GENTLE REPOSE (docs/dnd35e/corpus/compendium/spells/G/Gentle Repose.md; Cleric 2/Sor/Wiz 3 Necromancy, Touch, 1 day/level): preserves dead corpse from decomposition and extends resurrection time window.',
      'Runtime check: no Tier 3 spell artifact exists; corpse preservation timer requires composite script.'
    ]
  },
  'spells:getaway': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f06-02): GETAWAY (docs/dnd35e/corpus/compendium/spells/G/Getaway.md; Dragon Magazine 350; Bard 2 Conjuration (Teleportation), Touch, 1 hour/level): creates escape teleportation contingency returning party to designated safe spot.',
      'Runtime check: no Tier 3 spell artifact exists; group teleport contingency requires composite script.'
    ]
  },
  'spells:geyser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-02): GEYSER (docs/dnd35e/corpus/compendium/spells/G/Geyser.md; Sandstorm 116; Druid 4 Conjuration (Creation) [Water], Medium, Concentration up to 1 round/level): creates violent spout of boiling water dealing fire and bludgeoning damage and tossing targets.',
      'Runtime check: no Tier 3 spell artifact exists; boiling geyser fountain zone requires composite script.'
    ]
  },
  'spells:ghostbells': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-02): GHOST BELLS (docs/dnd35e/corpus/compendium/spells/G/Ghost Bells.md; Magic of Faer\u00fbn 97; Bard 2 Illusion (Glamer), Close, 1 hour/level): hangs invisible chime network alerting caster when intruders enter designated area.',
      'Runtime check: no Tier 3 spell artifact exists; ethereal chime perimeter ward requires composite script.'
    ]
  },
  'spells:ghostcompanion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GHOST COMPANION (docs/dnd35e/corpus/compendium/spells/G/Ghost Companion.md; Ghostwalk 53; Sor/Wiz 3 Transmutation, Touch, 1 hour/level): grants animal companion or familiar incorporeal ghost qualities.',
      'Runtime check: no Tier 3 spell artifact exists; companion ghost template overlay requires composite script.'
    ]
  },
  'spells:ghostdancer': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOST DANCER (docs/dnd35e/corpus/compendium/spells/G/Ghost Dancer.md; Dragon Magazine 312; Bard 3 Illusion (Figment), Medium, Concentration + 2 rounds): phantasmal dancing figure fascinating and distracting onlookers.',
      'Runtime check: no Tier 3 spell artifact exists; figment fascination requires composite script.'
    ]
  },
  'spells:ghostfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GHOSTFIRE (docs/dnd35e/corpus/compendium/spells/G/Ghostfire.md; Ghostwalk 53; Sor/Wiz 4 Evocation [Force], Medium, Instantaneous): jet of translucent ethereal flame dealing force damage and damaging incorporeal creatures.',
      'Runtime check: no Tier 3 spell artifact exists; force flame blast requires composite script.'
    ]
  },
  'spells:ghostform': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f06-02): GHOSTFORM (docs/dnd35e/corpus/compendium/spells/G/Ghostform.md; Spell Compendium 103; Sor/Wiz 8 Transmutation, Personal, 1 round/level): transforms caster into incorporeal form with fly speed, immunity to nonmagical weapons, and wall-phasing.',
      'Runtime check: no Tier 3 spell artifact exists; incorporeal form bundle requires composite script.'
    ]
  },
  'spells:ghostharp': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GHOSTHARP (docs/dnd35e/corpus/compendium/spells/G/Ghostharp.md; Magic of Faer\u00fbn 97; Bard 0 Transmutation, Touch, 1 hour/level): causes stringed instrument to play calm background melodies autonomously.',
      'Runtime check: no Tier 3 spell artifact exists; automated instrument performance requires composite script.'
    ]
  },
  'spells:ghostlantern': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-02): GHOST LANTERN (docs/dnd35e/corpus/compendium/spells/G/Ghost Lantern.md; Spell Compendium 103; Sor/Wiz 3 Conjuration (Creation) [Light], Touch, 1 hour/level): summons spectral lantern visible exclusively to caster and designated companions.',
      'Runtime check: no Tier 3 spell artifact exists; selective visibility illumination requires composite script.'
    ]
  },
  'spells:ghostlight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOST LIGHT (docs/dnd35e/corpus/compendium/spells/G/Ghost Light.md; Spell Compendium 103; Bard 1/Sor/Wiz 1 Evocation [Light], Close, 1 min./level): creates eerie greenish radiance causing shaken condition on subjects.',
      'Runtime check: no Tier 3 spell artifact exists; fear radiance requires composite script.'
    ]
  },
  'spells:ghostlock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-02): GHOST LOCK (docs/dnd35e/corpus/compendium/spells/G/Ghost Lock.md; Ghostwalk 54; Sor/Wiz 2 Abjuration, Touch, Permanent): wards portal or door against traversal by incorporeal and ethereal beings.',
      'Runtime check: no Tier 3 spell artifact exists; incorporeal barrier ward requires composite script.'
    ]
  },
  'spells:ghostlyreload': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy'],
    ev: [
      'First review (lane spells-f06-02): GHOSTLY RELOAD (docs/dnd35e/corpus/compendium/spells/G/Ghostly Reload.md; Races of the Dragon 113; Sor/Wiz 1 Transmutation, Personal, 10 min./level): invisible spectral force automatically reloads crossbows as a free action.',
      'Runtime check: no Tier 3 spell artifact exists; automated reload action economy modifier requires composite script.'
    ]
  },
  'spells:ghostlytail': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'SOURCE DEFECT: Ghostly Tail (docs/dnd35e/corpus/compendium/spells/G/Ghostly Tail.md; Races of the Dragon) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Ghostly Tail from Races of the Dragon 113.'
    ]
  },
  'spells:ghostpipes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GHOST PIPES (docs/dnd35e/corpus/compendium/spells/G/Ghost Pipes.md; Spell Compendium 104; Bard 1/Sor/Wiz 1 Transmutation, Touch, Permanent): enchants musical instrument to play without a musician.',
      'Runtime check: no Tier 3 spell artifact exists; autonomous instrument performance requires composite script.'
    ]
  },
  'spells:ghostsound': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-02): GHOST SOUND (docs/dnd35e/corpus/compendium/spells/G/Ghost Sound.md; Bard 0/Sor/Wiz 0 Illusion (Figment), Close, 1 round/level): creates illusory phantom noises equivalent to up to four humanoids per level.',
      'Runtime check: no Tier 3 spell artifact exists; phantom acoustics requires composite script.'
    ]
  },
  'spells:ghoststorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOST STORM (docs/dnd35e/corpus/compendium/spells/G/Ghost Storm.md; Spell Compendium 104; Cleric 8 Conjuration (Summoning), Medium, 1 round/level): vortex of spectral apparitions dealing damage and causing fear.',
      'Runtime check: no Tier 3 spell artifact exists; spectral swarm storm requires composite script.'
    ]
  },
  'spells:ghosttoucharmor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-02): GHOST TOUCH ARMOR (docs/dnd35e/corpus/compendium/spells/G/Ghost Touch Armor.md; Spell Compendium 104; Cleric 3/Sor/Wiz 3 Transmutation, Touch, 1 min./level): confers ghost touch property upon suit of armor, counting armor AC against incorporeal touch attacks.',
      'Runtime check: no Tier 3 spell artifact exists; ghost touch armor property infusion requires composite script.'
    ]
  },
  'spells:ghosttouchweaponlibrismortis': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-02): GHOST TOUCH WEAPON (LIBRIS MORTIS) (docs/dnd35e/corpus/compendium/spells/G/Ghost Touch Weapon (Libris Mortis).md; Libris Mortis; Sor/Wiz 2 Transmutation, Touch, 1 min./level): imbues weapon with ghost touch property to strike incorporeal targets with full effect.',
      'Runtime check: no Tier 3 spell artifact exists; ghost touch weapon property infusion requires composite script.'
    ]
  },
  'spells:ghosttouchweaponspellcompendium': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-02): GHOST TOUCH WEAPON (SPELL COMPENDIUM) (docs/dnd35e/corpus/compendium/spells/G/Ghost Touch Weapon (Spell Compendium).md; Spell Compendium 104; Cleric 2/Sor/Wiz 2 Transmutation, Touch, 1 min./level): confers ghost touch enhancement upon weapon to harm incorporeal foes.',
      'Runtime check: no Tier 3 spell artifact exists; ghost touch weapon property infusion requires composite script.'
    ]
  },
  'spells:ghosttrap': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-02): GHOST TRAP (docs/dnd35e/corpus/compendium/spells/G/GHOST TRAP.md; Spell Compendium 104; Cleric 6/Sor/Wiz 6 Abjuration, Personal, 1 min./level): 5-ft/level field forcing incorporeal and ethereal creatures to turn corporeal and vulnerable.',
      'Runtime check: no Tier 3 spell artifact exists; corporealization zone aura requires composite script.'
    ]
  },
  'spells:ghostvenom': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOST VENOM (docs/dnd35e/corpus/compendium/spells/G/Ghost Venom.md; Ghostwalk 54; Sor/Wiz 8 Necromancy [Ectomancy], Personal, 1 round/level): coats attacks in ghostly venom delivering ectoplasmic paralysis.',
      'Runtime check: no Tier 3 spell artifact exists; spectral venom attack enhancement requires composite script.'
    ]
  },
  'spells:ghoulgauntlet': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'SOURCE DEFECT: Ghoul Gauntlet (docs/dnd35e/corpus/compendium/spells/G/Ghoul Gauntlet.md; Spell Compendium) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Ghoul Gauntlet from Spell Compendium 105.'
    ]
  },
  'spells:ghoulgesture': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOUL GESTURE (docs/dnd35e/corpus/compendium/spells/G/Ghoul Gesture.md; Spell Compendium 104; Sor/Wiz 3 Necromancy, Close, Instantaneous): ray of sickly greenish energy paralyzes or sickens target.',
      'Runtime check: no Tier 3 spell artifact exists; ghoul ray affliction requires composite script.'
    ]
  },
  'spells:ghoulglyph': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOUL GLYPH (docs/dnd35e/corpus/compendium/spells/G/Ghoul Glyph.md; Spell Compendium 105; Cleric 2/Sor/Wiz 2 Necromancy, Touch, Permanent until discharged): glyph paralyzes victim for 1d6+2 rounds upon ward breach.',
      'Runtime check: no Tier 3 spell artifact exists; paralyzing glyph trap requires composite script.'
    ]
  },
  'spells:ghoullight': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Ghoul Light (docs/dnd35e/corpus/compendium/spells/G/Ghoul Light.md; Spell Compendium) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Ghoul Light from Spell Compendium 105.'
    ]
  },
  'spells:ghoultouch': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GHOUL TOUCH (docs/dnd35e/corpus/compendium/spells/G/Ghoul Touch.md; Sor/Wiz 2 Necromancy, Touch, 1d6+2 rounds): touch attack paralyzes subject and causes target to emit sickening carrion stench.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/ghoul_touch.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:ghoultouchvariant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'SOURCE DEFECT: Ghoul Touch variant (docs/dnd35e/corpus/compendium/spells/G/Ghoul Touch variant.md) is missing the Level stat block field, specifies Range \'-\', and lists School Unknown.',
      'MECHANICS STATUS: missing level, unknown school, and invalid range dash block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: authoritative extraction for Ghoul Touch variant.'
    ]
  },
  'spells:giantsize': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f06-02): GIANT SIZE (docs/dnd35e/corpus/compendium/spells/G/Giant Size.md; Complete Arcane 109; Wu Jen 7 (Wood), Personal, 1 min./level): increases caster size up to Colossal with massive bonuses to Strength and Constitution.',
      'Runtime check: no Tier 3 spell artifact exists; massive size-category escalation requires composite script.'
    ]
  },
  'spells:giantvermin': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-02): GIANT VERMIN (docs/dnd35e/corpus/compendium/spells/G/Giant Vermin.md; Cleric 4/Druid 4 Transmutation, Close, 1 min./level): enlarges ordinary centipedes, scorpions, or spiders into giant vermin under caster command.',
      'Runtime check: no Tier 3 spell artifact exists; vermin enlargement transformation requires composite script.'
    ]
  },
  'spells:giftofasecondchance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-02): GIFT OF A SECOND CHANCE (docs/dnd35e/corpus/compendium/spells/G/Gift of a Second Chance.md; Book of Exalted Deeds 99; Sanctified 4, Touch, 24 hours or until discharged): allows subject to immediately reroll a failed saving throw.',
      'Runtime check: no Tier 3 spell artifact exists; saving throw reroll reaction requires composite script.'
    ]
  },
  'spells:giftofthekansen': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-02): GIFT OF THE KANSEN (docs/dnd35e/corpus/compendium/spells/G/Gift of the Kansen.md; Rokugan: Magic of Rokugan; Maho 4 Necromancy [Evil], Touch, Instantaneous): blood sacrifice rite granting temporary profane power.',
      'Runtime check: no Tier 3 spell artifact exists; maho blood sacrifice empowerment requires composite script.'
    ]
  },
  'spells:glacialglobeofinvulnerability': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-02): GLACIAL GLOBE OF INVULNERABILITY (docs/dnd35e/corpus/compendium/spells/G/Glacial Globe of Invulnerability.md; Frostburn 98; Sor/Wiz 7 Abjuration [Cold], Personal, 1 round/level): mobile sphere preventing entry of 4th-level spells and cold damage.',
      'Runtime check: no Tier 3 spell artifact exists; glacial abjuration globe requires composite script.'
    ]
  },
  'spells:glacialspike': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-02): GLACIAL SPIKE (docs/dnd35e/corpus/compendium/spells/G/Glacial Spike.md; Frostburn 99; Sor/Wiz 4 Conjuration (Creation) [Cold], Medium, Instantaneous): fires massive icicle delivering piercing and cold damage and pinning target to ground.',
      'Runtime check: no Tier 3 spell artifact exists; ice projectile impalement requires composite script.'
    ]
  },
  'spells:glacialward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GLACIAL WARD (docs/dnd35e/corpus/compendium/spells/G/Glacial Ward.md; Frostburn 99; Sor/Wiz 5 Abjuration [Cold], Touch, 1 hour/level): absorbs up to 10 points of cold damage per level before discharging.',
      'Runtime check: no Tier 3 spell artifact exists; cold absorption buffer requires composite script.'
    ]
  },
  'spells:glacialwardgreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GLACIAL WARD, GREATER (docs/dnd35e/corpus/compendium/spells/G/Glacial Ward, Greater.md; Frostburn 99; Sor/Wiz 7 Abjuration [Cold], Touch, 1 hour/level): absorbs up to 15 cold damage/level and retaliates with freezing burst.',
      'Runtime check: no Tier 3 spell artifact exists; retaliatory cold buffer requires composite script.'
    ]
  },
  'spells:glacier': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-02): GLACIER (docs/dnd35e/corpus/compendium/spells/G/Glacier.md; Frostburn 99; Druid 9 Conjuration (Creation) [Cold], Long, Instantaneous): creates colossal advancing wall of crushing glacial ice.',
      'Runtime check: no Tier 3 spell artifact exists; glacier barrier creation requires composite script.'
    ]
  },
  'spells:glamourcostume': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-02): GLAMOUR COSTUME (docs/dnd35e/corpus/compendium/spells/G/Glamour Costume.md; Dragon Magazine 350; Cleric 1/Sor/Wiz 1 Illusion (Glamer), Personal, 10 min./level): alters visual appearance and texture of attire and armor.',
      'Runtime check: no Tier 3 spell artifact exists; glamer illusion guise requires composite script.'
    ]
  },
  'spells:glassstorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-02): GLASS STORM (docs/dnd35e/corpus/compendium/spells/G/Glass Storm.md; Sandstorm 116; Druid 6/Sor/Wiz 6 Conjuration (Creation) [Earth], Medium, Instantaneous): storm of razor-edged glass slivers dealing 1d6 slashing damage per level.',
      'Runtime check: no Tier 3 spell artifact exists; lacerating glass storm requires composite script.'
    ]
  }
};

emitLane('spells-f06-01', SPELLS_F06_01);
emitLane('spells-f06-02', SPELLS_F06_02);
