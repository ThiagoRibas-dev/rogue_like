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

const SPELLS_F05_01: Record<string, Spec> = {
  'spells:falsevision': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-01): FALSE VISION (docs/dnd35e/corpus/compendium/spells/F/False_Vision.md; Bard 5/Sor/Wiz 5 Illusion, Touch, 1 hour/level): creates illusionary screen deceiving scrying sensors regarding activities in area.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/false_vision.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:familialgeas': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f05-01): FAMILIAL GEAS (docs/dnd35e/corpus/compendium/spells/F/Familial Geas.md; Sor/Wiz 8 Enchantment, Close): binds bloodline descendants under hereditary geas/quest compulsion.',
      'Runtime check: no Tier 3 spell artifact exists; intergenerational lineage geas requires composite script.'
    ]
  },
  'spells:familiarityofplace': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FAMILIARITY OF PLACE (docs/dnd35e/corpus/compendium/spells/F/Familiarity of Place.md; Sor/Wiz 3 Divination, Personal): improves familiarity category of location for teleportation spells.',
      'Runtime check: no Tier 3 spell artifact exists; teleport familiarity elevation requires composite script.'
    ]
  },
  'spells:familiarityofplacegreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FAMILIARITY OF PLACE, GREATER (docs/dnd35e/corpus/compendium/spells/F/Familiarity of Place Greater.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: multiple structural omissions in compendium extraction prevent mechanical evaluation.'
    ]
  },
  'spells:familiarpocket': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FAMILIAR POCKET (docs/dnd35e/corpus/compendium/spells/F/Familiar Pocket.md; Sor/Wiz 2 Transmutation, Touch, 1 hour/level): creates extradimensional pocket inside garment sheltering familiar.',
      'Runtime check: no Tier 3 spell artifact exists; extradimensional garment pocket requires composite script.'
    ]
  },
  'spells:familiarrefuge': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-01): FAMILIAR REFUGE (docs/dnd35e/corpus/compendium/spells/F/Familiar Refuge.md; Sor/Wiz 7 Transmutation, Personal): teleports caster instantly to familiar location regardless of distance.',
      'Runtime check: no Tier 3 spell artifact exists; familiar beacon teleportation requires composition.'
    ]
  },
  'spells:fanfare': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FANFARE (docs/dnd35e/corpus/compendium/spells/F/Fanfare.md; Bard 6 Evocation [Sonic], 110-ft cone, Fortitude partial): blares deafening horn blast dealing 4d6 sonic, stunning and deafening.',
      'Runtime check: no Tier 3 spell artifact exists; cone sonic stun and deafness requires composite script.'
    ]
  },
  'spells:fangblade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-01): FANG BLADE (docs/dnd35e/corpus/compendium/spells/F/Fang Blade.md; Sor/Wiz 2 Transmutation, Touch, 1 round/level): transforms dagger into serrated fang dealing ongoing constitution damage from venom.',
      'Runtime check: no Tier 3 spell artifact exists; weapon venom transmutation requires composition.'
    ]
  },
  'spells:fangsofthevampireking': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FANGS OF THE VAMPIRE KING (docs/dnd35e/corpus/compendium/spells/F/Fangs of the Vampire King.md): source text contains replacement-character corruption (\\uFFFD).',
      'Source defect: replacement character corruption degrades source integrity.'
    ]
  },
  'spells:fangtrap': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FANG TRAP (docs/dnd35e/corpus/compendium/spells/F/Fang Trap.md; Drd 4 Conjuration, Close, Reflex half): conjures snapping jaws of force trapping and crushing intruders.',
      'Runtime check: no Tier 3 spell artifact exists; mechanical force jaw hazard requires composition.'
    ]
  },
  'spells:fantasticmachine': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f05-01): FANTASTIC MACHINE (docs/dnd35e/corpus/compendium/spells/F/Fantastic Machine.md; Sor/Wiz 6 Conjuration (Creation), Medium, 1 round/level): creates an intricate mechanical construct performing complex physical labor or combat maneuvers.',
      'Runtime check: no Tier 3 spell artifact exists; multi-function mechanical construct summon requires composite script.'
    ]
  },
  'spells:fantasticmachinegreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FANTASTIC MACHINE, GREATER (docs/dnd35e/corpus/compendium/spells/F/Fantastic Machine Greater.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: extraction missing description, range, and level.'
    ]
  },
  'spells:fargaze': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-01): FAR GAZE (docs/dnd35e/corpus/compendium/spells/F/Far Gaze.md; Shugenja 3 Divination, Touch, 1 min/level): projects vision through a reflective water surface to scry a distant locale.',
      'Runtime check: no Tier 3 spell artifact exists; water-reflective remote viewing requires composite script.'
    ]
  },
  'spells:farrealmvisitation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FAR REALM VISITATION (docs/dnd35e/corpus/compendium/spells/F/Far Realm Visitation.md; Sor/Wiz 3 Conjuration, Close, Will negates): exposes target mind to the Far Realm, causing confusion and madness.',
      'Runtime check: no Tier 3 spell artifact exists; alien madness and confusion mental shock requires composition.'
    ]
  },
  'spells:fasting': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FASTING (docs/dnd35e/corpus/compendium/spells/F/Fasting.md; Shugenja 1 Abjuration, Personal, 1 day/level): eliminates need for food or water and grants resistance against starvation.',
      'Runtime check: no Tier 3 spell artifact exists; metabolic nourishment elimination requires composite script.'
    ]
  },
  'spells:fatalflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FATAL FLAME (docs/dnd35e/corpus/compendium/spells/F/Fatal Flame.md; Sor/Wiz 2 Transmutation [Fire], Close, 1 round/level, Will negates): causes corpse of target slain while under spell to explode in 1d6 fire/CL burst.',
      'Runtime check: no Tier 3 spell artifact exists; death-triggered explosive corpse detonation requires composition.'
    ]
  },
  'spells:fatigue': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FATIGUE (docs/dnd35e/corpus/compendium/spells/F/Fatigue.md; Sor/Wiz 1 Necromancy, Touch, Fortitude negates): inflicts the fatigued condition upon touched living creature.',
      'Runtime check: no Tier 3 spell artifact exists; touch fatigued condition delivery requires composite script.'
    ]
  },
  'spells:favorablesacrifice': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FAVORABLE SACRIFICE (docs/dnd35e/corpus/compendium/spells/F/Favorable Sacrifice.md): source text contains replacement-character corruption (\\uFFFD).',
      'Source defect: replacement character corruption degrades source integrity.'
    ]
  },
  'spells:favorablewind': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FAVORABLE WIND (docs/dnd35e/corpus/compendium/spells/F/Favorable Wind.md; Drd 3/Sor/Wiz 3 Evocation [Air], 60 ft, 10 min/level): conjures a tailwind propelling vessels or dispersing clouds.',
      'Runtime check: no Tier 3 spell artifact exists; directional wind propulsion requires composite script.'
    ]
  },
  'spells:favoroftymora': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FAVOR OF TYMORA (docs/dnd35e/corpus/compendium/spells/F/Favor of Tymora.md; Clr 2 Evocation, Touch, 1 min/level): grants touched creature a luck reroll on any single d20 roll.',
      'Runtime check: no Tier 3 spell artifact exists; luck reroll reservation mechanism requires composition.'
    ]
  },
  'spells:favorofyathaghera': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f05-01): FAVOR OF YATHAGHERA (docs/dnd35e/corpus/compendium/spells/F/Favor of Yathaghera.md; Drd 4 Transmutation, Touch, 1 round/level): grants natural armor and bonuses on charge attacks.',
      'Runtime check: no Tier 3 spell artifact exists; charge enhancement and natural armor buff requires composition.'
    ]
  },
  'spells:fear': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FEAR (docs/dnd35e/corpus/compendium/spells/F/Fear.md; Bard 3/Sor/Wiz 4 Necromancy (Fear), 30-ft cone, 1 round/level, Will partial): subjects in cone become panicked for 1 round/level, or shaken for 1 round on save.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fear.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:fearsomegrapple': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FEARSOME GRAPPLE (docs/dnd35e/corpus/compendium/spells/F/Fearsome Grapple.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:feastofchampions': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FEAST OF CHAMPIONS (docs/dnd35e/corpus/compendium/spells/F/Feast of Champions.md; Eberron Campaign Setting 111): Level line is completely omitted from extraction header.',
      'Source defect: missing level line prevents determining class lists and spell slot level.'
    ]
  },
  'spells:feastofoblivion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f05-01): FEAST OF OBLIVION (docs/dnd35e/corpus/compendium/spells/F/Feast of Oblivion.md; Clr 7 Necromancy, Close): summons necrotic maw devouring target soul and healing caster.',
      'Runtime check: no Tier 3 spell artifact exists; soul devouring and vitality transfer requires composition.'
    ]
  },
  'spells:featherfall': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-01): FEATHER FALL (docs/dnd35e/corpus/compendium/spells/F/Feather_Fall.md; Bard 1/Sor/Wiz 1 Transmutation, Close, 1 imm, 1 round/level): negates falling damage for affected creatures falling through air.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/feather_fall.json (`feather_fall_immune`, ruleKey `immune_falling_damage`, grantedTag `feather_fall_active`). Live-pipeline test: `tests/dnd35e/combat/mechanics_3d.test.ts::applies 1d6 per 10 ft fall damage unless negated by Feather Fall override` lines 141-154 tests an actor falling 4 levels (20 ft) with feather_fall active, verifying complete negation of fall damage (Damage component undefined).'
    ]
  },
  'spells:featherfootfalls': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f05-01): FEATHER FOOTFALLS (docs/dnd35e/corpus/compendium/spells/F/Feather Footfalls.md; Assassin 1/Ranger 1 Transmutation, Personal, 10 min/level): silences footfalls granting +10 circumstance bonus on Move Silently.',
      'Runtime check: no Tier 3 spell artifact exists; footstep sound suppression buff requires composite script.'
    ]
  },
  'spells:feathers': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-01): FEATHERS (docs/dnd35e/corpus/compendium/spells/F/Feathers.md; Drd 4 Transmutation, Touch, 1 hour/level): transforms recipients into birds with 40-ft fly speed.',
      'Runtime check: no Tier 3 spell artifact exists; avian polymorph flight grant requires composition.'
    ]
  },
  'spells:featherweight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:inventory-capacity-and-pickup'],
    ev: [
      'First review (lane spells-f05-01): FEATHERWEIGHT (docs/dnd35e/corpus/compendium/spells/F/Featherweight.md; Sor/Wiz 1 Transmutation, Touch, 1 hour/level): reduces weight of target object by 90% without altering strength or bulk.',
      'Runtime check: no Tier 3 spell artifact exists; item mass reduction requires composite script.'
    ]
  },
  'spells:feeblemind': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FEEBLEMIND (docs/dnd35e/corpus/compendium/spells/F/Feeblemind.md; Sor/Wiz 5 Enchantment (Compulsion), Medium, Instantaneous, Will negates): reduces subject Intelligence and Charisma scores to 1, preventing spellcasting.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/feeblemind.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:feedingonflesh': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-01): FEEDING ON FLESH (docs/dnd35e/corpus/compendium/spells/F/Feeding on Flesh.md; Clr 3 Necromancy, Touch): empowers ghoul/undead feeding on flesh to gain temporary HP and attack bonuses.',
      'Runtime check: no Tier 3 spell artifact exists; corpse consumption vitality boost requires composite script.'
    ]
  },
  'spells:feedthemany': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FEED THE MANY (docs/dnd35e/corpus/compendium/spells/F/Feed the Many.md; Clr 2 Conjuration (Creation), Touch, Instantaneous): magically multiplies a meal to nourish up to 10 creatures per CL.',
      'Runtime check: no Tier 3 spell artifact exists; communal food multiplication requires composition.'
    ]
  },
  'spells:feigndeath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f05-01): FEIGN DEATH (docs/dnd35e/corpus/compendium/spells/F/Feign Death.md; Bard 3/Sor/Wiz 3 Necromancy, Touch, 1 hour/level): places willing subject into cataleptic state indistinguishable from death.',
      'Runtime check: no Tier 3 spell artifact exists; cataleptic suspended animation requires composition.'
    ]
  },
  'spells:feignlife': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-01): FEIGN LIFE (docs/dnd35e/corpus/compendium/spells/F/Feign Life.md; Clr 3/Sor/Wiz 3 Transmutation, Touch, 1 hour/level): causes an undead creature to appear alive to mundane and magical senses.',
      'Runtime check: no Tier 3 spell artifact exists; undead biological masquerade glamer requires composite script.'
    ]
  },
  'spells:feignundeath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-01): FEIGN UNDEATH (docs/dnd35e/corpus/compendium/spells/F/Feign Undeath.md; Clr 5/Sor/Wiz 5 Necromancy, Touch, 10 min/level): causes a living creature to register as undead to spells and detect abilities.',
      'Runtime check: no Tier 3 spell artifact exists; living creature undead aura disguise requires composite script.'
    ]
  },
  'spells:felinedistraction': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f05-01): FELINE DISTRACTION (docs/dnd35e/corpus/compendium/spells/F/Feline Distraction.md; Bard 2 Illusion, Close, 1 round/level): conjures illusionary darting mice and birds captivating felines.',
      'Runtime check: no Tier 3 spell artifact exists; species-specific fascination illusion requires composition.'
    ]
  },
  'spells:fellthegreatestfoe': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-01): FELL THE GREATEST FOE (docs/dnd35e/corpus/compendium/spells/F/Fell the Greatest Foe.md; Clr 3/Pal 2/Rgr 2 Transmutation, Touch, 1 round/level): grants +1d6 melee damage per size category target is larger than caster.',
      'Runtime check: no Tier 3 spell artifact exists; size-difference scaling damage bonus requires composite script.'
    ]
  },
  'spells:fengut': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f05-01): FENGUT (docs/dnd35e/corpus/compendium/spells/F/Fengut.md; Drd 1 Transmutation, Touch, 1 hour/level): renders target immune to ingested poisons and foodborne parasites.',
      'Runtime check: no Tier 3 spell artifact exists; digestive toxicity immunity requires composition.'
    ]
  },
  'spells:ferocityofsanguinerage': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-01): FEROCITY OF SANGUINE RAGE (docs/dnd35e/corpus/compendium/spells/F/Ferocity of Sanguine Rage.md; Sor/Wiz 7 Transmutation, Personal, 1 round/level): grants morale bonus on melee damage equal to CL/2 and true strike on one strike.',
      'Runtime check: no Tier 3 spell artifact exists; blood-rage damage bonus and strike discharge requires composite script.'
    ]
  },
  'spells:fertility': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:reproduction-and-fertility'],
    ev: [
      'First review (lane spells-f05-01): FERTILITY (docs/dnd35e/corpus/compendium/spells/F/Fertility.md; Clr 3/Drd 3 Transmutation, Touch, Instantaneous): enhances reproductive fertility of living subject.',
      'Runtime check: no Tier 3 spell artifact exists; biological reproduction fertility enhancement requires composite script.'
    ]
  },
  'spells:festivalfeast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-01): FESTIVAL FEAST (docs/dnd35e/corpus/compendium/spells/F/Festival Feast.md; Bard 4/Clr 4 Conjuration, Close, 1 hour): conjures magnificent festival banquet nourishing crowd and granting morale bonuses.',
      'Runtime check: no Tier 3 spell artifact exists; festival feast creation requires composition.'
    ]
  },
  'spells:fetchingcarpet': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-01): FETCHING CARPET (docs/dnd35e/corpus/compendium/spells/F/Fetching Carpet.md; Sor/Wiz 4 Conjuration, Close, 1 round/level): causes rug or carpet to slither and fetch distant objects.',
      'Runtime check: no Tier 3 spell artifact exists; animated textile object retrieval requires composition.'
    ]
  },
  'spells:fetidbreath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FETID BREATH (docs/dnd35e/corpus/compendium/spells/F/Fetid Breath.md; Sor/Wiz 1 Evocation, 15-ft cone, Fortitude negates): breathes nauseating cone of noxious gas sickening living creatures for 1d4 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; cone sickening breath weapon requires composite script.'
    ]
  },
  'spells:feverdream': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FEVER DREAM (docs/dnd35e/corpus/compendium/spells/F/Fever Dream.md; Bard 5/Sor/Wiz 5 Illusion, Medium, Will negates): plagues subject with waking hallucinations and delirium imposing penalties.',
      'Runtime check: no Tier 3 spell artifact exists; fever delirium hallucinatory debuff requires composition.'
    ]
  },
  'spells:feyring': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f05-01): FEY RING (docs/dnd35e/corpus/compendium/spells/F/Fey Ring.md; Drd 6 Conjuration (Summoning), Close, 1 hour/level): creates mushroom ring summoning helpful fey creatures to perform service.',
      'Runtime check: no Tier 3 spell artifact exists; mushroom ring fey summoning circle requires composite script.'
    ]
  },
  'spells:fieldofblurs': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-01): FIELD OF BLURS (docs/dnd35e/corpus/compendium/spells/F/Field of Blurs.md; Sor/Wiz 4 Illusion, Medium, 1 min/level): fills 20-ft radius area with shifting distortions granting concealment to all within.',
      'Runtime check: no Tier 3 spell artifact exists; localized concealment field requires composition.'
    ]
  },
  'spells:fieldofcaltrops': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-01): FIELD OF CALTROPS (docs/dnd35e/corpus/compendium/spells/F/Field of Caltrops.md; Sor/Wiz 3 Conjuration (Creation), Medium, 1 round/level): coats ground in sharp caltrops impeding movement and piercing feet.',
      'Runtime check: no Tier 3 spell artifact exists; caltrop terrain hazard generation requires composition.'
    ]
  },
  'spells:fieldofghouls': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f05-01): FIELD OF GHOULS (docs/dnd35e/corpus/compendium/spells/F/Field of Ghouls.md; Clr 7/Sor/Wiz 7 Necromancy [Evil], 30 ft, Instantaneous): transforms dying creatures in area into ghouls under caster control.',
      'Runtime check: no Tier 3 spell artifact exists; mass dying creature ghoul animation requires composite script.'
    ]
  },
  'spells:fieldoficyrazors': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-01): FIELD OF ICY RAZORS (docs/dnd35e/corpus/compendium/spells/F/Field of Icy Razors.md; Sor/Wiz 8 Evocation [Cold], Medium, Reflex partial): creates field of razor-sharp ice blades dealing slashing and cold damage.',
      'Runtime check: no Tier 3 spell artifact exists; slashing ice blade hazard requires composition.'
    ]
  },
  'spells:fieldofresistance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f05-01): FIELD OF RESISTANCE (docs/dnd35e/corpus/compendium/spells/F/Field of Resistance.md; Clr 5/Sor/Wiz 5 Abjuration, Close, 1 round/level): projects stationary 20-ft dome granting spell resistance to allies within.',
      'Runtime check: no Tier 3 spell artifact exists; stationary spell resistance field requires composition.'
    ]
  }
};

const SPELLS_F05_02: Record<string, Spec> = {
  'spells:fiendform': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIEND FORM (docs/dnd35e/corpus/compendium/spells/F/Fiend Form.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fiendishclarity': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIENDISH CLARITY (docs/dnd35e/corpus/compendium/spells/F/Fiendish Clarity.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fiendishquickening': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIENDISH QUICKENING (docs/dnd35e/corpus/compendium/spells/F/Fiendish Quickening.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fiercebloodoftheearth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIERCE BLOOD OF THE EARTH (docs/dnd35e/corpus/compendium/spells/F/Fierce Blood of the Earth.md; Drd 7 Transmutation [Earth], Medium): causes molten lava to burst from ground dealing fire and bludgeoning damage.',
      'Runtime check: no Tier 3 spell artifact exists; earth molten rupture eruption requires composite script.'
    ]
  },
  'spells:fierceprideofthebeastlands': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIERCE PRIDE OF THE BEASTLANDS (docs/dnd35e/corpus/compendium/spells/F/Fierce Pride of the Beastlands.md; Sanctified 8 Conjuration, Touch, 10 min/level): bestows divine feline traits granting morale bonuses and fear immunity.',
      'Runtime check: no Tier 3 spell artifact exists; sanctified feline beastland blessing requires composition.'
    ]
  },
  'spells:fierceshuriken': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIERCE SHURIKEN (docs/dnd35e/corpus/compendium/spells/F/Fierce Shuriken.md; Wu Jen 2 Transmutation [Metal], Touch, 1 round/level): enchants shuriken to burst into flames dealing extra fire damage on impact.',
      'Runtime check: no Tier 3 spell artifact exists; thrown shuriken fire enchantment requires composition.'
    ]
  },
  'spells:fieryaura': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIERY AURA (docs/dnd35e/corpus/compendium/spells/F/Fiery Aura.md; Sor/Wiz 4 Evocation [Fire], Personal, 1 round/level): envelops caster in fire aura dealing 2d6 fire damage to adjacent creatures.',
      'Runtime check: no Tier 3 spell artifact exists; personal proximity fire aura requires composition.'
    ]
  },
  'spells:fieryeyes': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIERY EYES (docs/dnd35e/corpus/compendium/spells/F/Fiery Eyes.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fieryvision': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-02): FIERY VISION (docs/dnd35e/corpus/compendium/spells/F/Fiery Vision.md; Wu Jen 6 Divination [Fire], Personal, 1 min/level): allows caster to see through flames, smoke, and magical fog unimpeded.',
      'Runtime check: no Tier 3 spell artifact exists; fire and smoke sensory penetration requires composite script.'
    ]
  },
  'spells:filter': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f05-02): FILTER (docs/dnd35e/corpus/compendium/spells/F/Filter.md; Sor/Wiz 2 Abjuration, Touch, 10 min/level): filters air around touched target, negating harmful airborne gases, vapors, and stenches.',
      'Runtime check: no Tier 3 spell artifact exists; inhaled toxin filtration ward requires composition.'
    ]
  },
  'spells:fimbulwinter': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIMBULWINTER (docs/dnd35e/corpus/compendium/spells/F/FIMBULWINTER.md): compendium extraction is completely corrupted by a Frostburn spell index dump displacing description, range (-), and level.',
      'Source defect: severe compendium extraction contamination precludes mechanical evaluation.'
    ]
  },
  'spells:finalrest': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:corpse-lifecycle'],
    ev: [
      'First review (lane spells-f05-02): FINAL REST (docs/dnd35e/corpus/compendium/spells/F/Final Rest.md; Clr 2/Pal 2 Necromancy, Close, Permanent): permanently protects corpse from being animated as undead.',
      'Runtime check: no Tier 3 spell artifact exists; permanent anti-animation corpse sanctification requires composite script.'
    ]
  },
  'spells:finalruin': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FINAL RUIN (docs/dnd35e/corpus/compendium/spells/F/Final Ruin.md; Sor/Wiz 9 Transmutation, Close, Fortitude half): disintegrates massive structures or deals 20d6 damage to construct or object.',
      'Runtime check: no Tier 3 spell artifact exists; high-magnitude structure demolition requires composite script.'
    ]
  },
  'spells:finalsweek': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FINALS WEEK (docs/dnd35e/corpus/compendium/spells/F/Finals Week.md; Bard 4 Enchantment, Close, 1 round/level, Will negates): overwhelms subjects with catastrophic academic stress, fatiguing and confusing.',
      'Runtime check: no Tier 3 spell artifact exists; stress-induced fatigue and confusion requires composite script.'
    ]
  },
  'spells:findgate': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIND GATE (docs/dnd35e/corpus/compendium/spells/F/Find Gate.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:findingthecenter': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FINDING THE CENTER (docs/dnd35e/corpus/compendium/spells/F/Finding the Center.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: extraction missing description, range, and level.'
    ]
  },
  'spells:findplanarpaths': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIND PLANAR PATHS (docs/dnd35e/corpus/compendium/spells/F/Find Planar Paths.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:findtemple': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-02): FIND TEMPLE (docs/dnd35e/corpus/compendium/spells/F/Find Temple.md; Clr 1 Divination, Personal, 10 min/level): intuitively detects direction to nearest temple or shrine of caster deity.',
      'Runtime check: no Tier 3 spell artifact exists; deity consecrated site tracking requires composite script.'
    ]
  },
  'spells:findthegap': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIND THE GAP (docs/dnd35e/corpus/compendium/spells/F/Find the Gap.md): source text contains replacement-character corruption (\\uFFFD).',
      'Source defect: replacement character corruption degrades source integrity.'
    ]
  },
  'spells:findthepath': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-02): FIND THE PATH (docs/dnd35e/corpus/compendium/spells/F/Find_the_Path.md; Bard 6/Clr 6 Divination, Personal, 10 min/level): perceives most direct physical route to a specified destination, automatically avoiding traps and dead ends.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/find_the_path.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:findtraps': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f05-02): FIND TRAPS (docs/dnd35e/corpus/compendium/spells/F/Find Traps.md; Clr 2 Divination, Personal, 1 min/level): grants trapfinding ability to cleric and +1 insight bonus per 2 CL on Search checks.',
      'Runtime check: no Tier 3 spell artifact exists; temporary rogue trapfinding ability grant requires composite script.'
    ]
  },
  'spells:finetuning': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f05-02): FINE-TUNING (docs/dnd35e/corpus/compendium/spells/F/Fine Tuning.md; Bard 1 Transmutation, Touch, 1 min/level): grants +2 competence bonus on Perform checks made with touched instrument.',
      'Runtime check: no Tier 3 spell artifact exists; musical instrument competence buff requires composite script.'
    ]
  },
  'spells:fingerofagony': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FINGER OF AGONY (docs/dnd35e/corpus/compendium/spells/F/Finger of Agony.md; Sor/Wiz 4 Necromancy, Close, 3 rounds, Fortitude partial): wracks target with severe internal agony dealing 3d6 damage and nauseating.',
      'Runtime check: no Tier 3 spell artifact exists; repeating round-by-round agony damage requires composite script.'
    ]
  },
  'spells:fingerofdeath': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FINGER OF DEATH (docs/dnd35e/corpus/compendium/spells/F/Finger_of_Death.md; Drd 8/Sor/Wiz 7 Necromancy [Death], Close, Instantaneous, Fortitude partial): slays subject instantly on failed save, or deals 3d6 + 1/CL on successful save.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/finger_of_death.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:fingerofexpulsion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FINGER OF EXPULSION (docs/dnd35e/corpus/compendium/spells/F/Finger of Expulsion.md; Sor/Wiz 8 Abjuration, Close, Will negates): banishes extraplanar creature back to native plane.',
      'Runtime check: no Tier 3 spell artifact exists; targeted extraplanar banishment requires composite script.'
    ]
  },
  'spells:finstofeet': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-02): FINS TO FEET (docs/dnd35e/corpus/compendium/spells/F/Fins to Feet.md; Drd 3/Sor/Wiz 3 Transmutation, Touch, 1 hour/level): transforms aquatic tail or fins into humanoid legs granting 30-ft land speed.',
      'Runtime check: no Tier 3 spell artifact exists; aquatic tail to terrestrial leg transmutation requires composition.'
    ]
  },
  'spells:fireandair': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIRE AND AIR (docs/dnd35e/corpus/compendium/spells/F/Fire and Air.md; Shugenja 3 Evocation, Medium, Reflex half): conjures whirlwind of fire dealing combined fire and bludgeoning damage.',
      'Runtime check: no Tier 3 spell artifact exists; elemental whirlwind combining fire and wind requires composition.'
    ]
  },
  'spells:fireandblood': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE AND BLOOD (docs/dnd35e/corpus/compendium/spells/F/Fire and Blood.md; Sor/Wiz 5 Evocation [Fire], Personal, 1 round/level): caster blood boils, dealing fire damage to any melee weapon striking caster.',
      'Runtime check: no Tier 3 spell artifact exists; reactive boiling blood fire retribution requires composition.'
    ]
  },
  'spells:fireandbrimstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIRE AND BRIMSTONE (docs/dnd35e/corpus/compendium/spells/F/Fire and Brimstone.md; Clr 6 Evocation [Fire, Good], Medium, Reflex half): rains sulfurous fire dealing 1d6/CL holy fire damage in 20-ft burst.',
      'Runtime check: no Tier 3 spell artifact exists; sanctified sulfurous burst requires composition.'
    ]
  },
  'spells:fireandwater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE AND WATER (docs/dnd35e/corpus/compendium/spells/F/Fire and Water.md; Shugenja 4 Evocation, Close): conjures scalding steam dealing fire damage and obscuring vision.',
      'Runtime check: no Tier 3 spell artifact exists; superheated steam hazard requires composite script.'
    ]
  },
  'spells:fireball': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIREBALL (docs/dnd35e/corpus/compendium/spells/F/Fireball.md; Sor/Wiz 3 Evocation [Fire], Long, 20-ft radius spread, Instantaneous, Reflex half): unleashes explosive burst of fiery blast dealing 1d6 fire damage per caster level (max 10d6).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fireball.json (`spell:fireball`). Live-pipeline tests: `tests/combat/friendly_fire_spoc.test.ts::2. D&D 3.5e fireball area-effect FriendlyFirePolicy evaluation` lines 300-332 explicitly executes live executeDnD35eSpellCast for fireball under AoE and Never friendly-fire policies, proving damage application, AoE target enumeration, Reflex saving throw resolution, and Judicious Spell metamagic filtering; `tests/dnd35e/combat/incursion_tactical_enhancements.test.ts::4. Reactive Counterspell Opportunity Interrupt` lines 388-416 tests fireball counterspelling and spell cast interception.'
    ]
  },
  'spells:fireballlesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIREBALL, LESSER (docs/dnd35e/corpus/compendium/spells/F/Fireball Lesser.md; Sor/Wiz 1 Evocation [Fire], Medium, 10-ft radius, Reflex half): smaller explosive burst dealing 1d6 fire per 2 CL (max 5d6).',
      'Runtime check: no Tier 3 spell artifact exists; reduced-scale fireball variant requires composition.'
    ]
  },
  'spells:firebolt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIREBOLT (docs/dnd35e/corpus/compendium/spells/F/Firebolt.md; Sor/Wiz 0 Evocation [Fire], Close): fires ranged touch ray dealing 1d4 fire damage.',
      'Runtime check: no Tier 3 spell artifact exists; cantrip fire ray requires composition.'
    ]
  },
  'spells:firebrand': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIREBRAND (docs/dnd35e/corpus/compendium/spells/F/Firebrand.md; Sor/Wiz 5 Evocation [Fire], Medium, Reflex half): strikes up to one 5-ft burst per CL with fireballs dealing 1d6 fire/CL (max 15d6).',
      'Runtime check: no Tier 3 spell artifact exists; distributed multi-burst fireball requires composition.'
    ]
  },
  'spells:firebreath': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIRE BREATH (docs/dnd35e/corpus/compendium/spells/F/Fire Breath.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fireburst': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIREBURST (docs/dnd35e/corpus/compendium/spells/F/Fireburst.md; Sor/Wiz 2 Evocation [Fire], 10-ft radius around caster, Reflex half): unleashes blast of fire dealing 1d8 fire/CL (max 5d8).',
      'Runtime check: no Tier 3 spell artifact exists; self-centered fire burst requires composition.'
    ]
  },
  'spells:fireburstgreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIREBURST, GREATER (docs/dnd35e/corpus/compendium/spells/F/Fireburst Greater.md; Sor/Wiz 5 Evocation [Fire], 15-ft radius around caster, Reflex half): deals 1d8 fire/CL (max 15d8) in burst around caster.',
      'Runtime check: no Tier 3 spell artifact exists; greater self-centered fire burst requires composition.'
    ]
  },
  'spells:firedance': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIRE DANCE (docs/dnd35e/corpus/compendium/spells/F/Fire Dance.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fireeyes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-02): FIRE EYES (docs/dnd35e/corpus/compendium/spells/F/Fire Eyes.md; Drd 1 Transmutation [Fire], Touch, 10 min/level): grants touched creature ability to see normally through fire, smoke, and steam.',
      'Runtime check: no Tier 3 spell artifact exists; thermal vision penetration buff requires composition.'
    ]
  },
  'spells:firegolem': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f05-02): FIRE GOLEM (docs/dnd35e/corpus/compendium/spells/F/Fire Golem.md; Sor/Wiz 8 Conjuration (Creation), Close, 1 round/level): conjures a burning fire golem construct to attack foes.',
      'Runtime check: no Tier 3 spell artifact exists; animated fire golem construct summon requires composite script.'
    ]
  },
  'spells:fireintheblood': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE IN THE BLOOD (docs/dnd35e/corpus/compendium/spells/F/Fire in the Blood.md; Sor/Wiz 5 Transmutation [Fire], Personal, 1 min/level): whenever caster takes slashing or piercing damage, boiling blood deals 1d8 fire to adjacent foes.',
      'Runtime check: no Tier 3 spell artifact exists; reactive bleeding fire retribution requires composition.'
    ]
  },
  'spells:fireorblesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE ORB, LESSER (docs/dnd35e/corpus/compendium/spells/F/Fire Orb Lesser.md; Sor/Wiz 1 Conjuration (Creation) [Fire], Close): fires ranged touch orb dealing 1d8 + 1d8/2 CL (max 5d8) fire damage.',
      'Runtime check: no Tier 3 spell artifact exists; conjuration fire orb ranged touch attack requires composite script.'
    ]
  },
  'spells:fireseeds': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIRE SEEDS (docs/dnd35e/corpus/compendium/spells/F/Fire_Seeds.md; Drd 6/Fire 6 Conjuration (Creation) [Fire], Touch, 10 min/level): turns acorns into splash fire grenades dealing 1d6/CL fire, or berries into command-detonated bombs.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fire_seeds.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:fireshield': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE SHIELD (docs/dnd35e/corpus/compendium/spells/F/Fire_Shield.md; Sor/Wiz 4/Fire 5 Evocation [Fire or Cold], Personal, 1 round/level): wreathes caster in warm or chill flames, dealing 1d6 + 1/CL retaliatory damage to melee attackers and halving cold/fire damage.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fire_shield.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:fireshieldlegions': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-02): FIRE SHIELD, LEGION’S (docs/dnd35e/corpus/compendium/spells/F/FIRE_SHIELD_LEGIONS.md; Miniatures Handbook): extraction lacks Duration, Saving Throw, Spell Resistance, and description body.',
      'Source defect: partial compendium extraction missing multiple structural fields.'
    ]
  },
  'spells:fireshieldmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE SHIELD, MASS (docs/dnd35e/corpus/compendium/spells/F/Fire Shield Mass.md; Sor/Wiz 6 Evocation, Close, 1 round/level): confers fire shield benefits upon multiple allies within range.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target fire shield requires composition.'
    ]
  },
  'spells:fireshuriken': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE SHURIKEN (docs/dnd35e/corpus/compendium/spells/F/Fire Shuriken.md; Wu Jen 2 Evocation [Fire], Touch): creates fiery magical shuriken dealing 3d6 fire damage on successful ranged attacks.',
      'Runtime check: no Tier 3 spell artifact exists; conjured fire shuriken projectiles require composition.'
    ]
  },
  'spells:firesofpurity': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRES OF PURITY (docs/dnd35e/corpus/compendium/spells/F/Fires of Purity.md; Clr 6 Evocation [Fire], Touch, 1 round/level): envelops touched ally in pure flame, granting cold immunity and +1d6 fire on attacks.',
      'Runtime check: no Tier 3 spell artifact exists; sacred flame shroud buff requires composite script.'
    ]
  },
  'spells:firespiders': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-02): FIRE SPIDERS (docs/dnd35e/corpus/compendium/spells/F/Fire Spiders.md; Sor/Wiz 6 Conjuration (Creation) [Fire], Close, 1 round/level): conjures swarms of flaming spiders swarming and burning targets.',
      'Runtime check: no Tier 3 spell artifact exists; flaming swarm hazard requires composition.'
    ]
  },
  'spells:firestorm': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-02): FIRE STORM (docs/dnd35e/corpus/compendium/spells/F/Fire_Storm.md; Clr 8/Drd 7/Fire 8 Evocation [Fire], Medium, 1d6 fire/CL (max 20d6), Reflex half): fills contiguous 10-ft cubes with a raging storm of divine fire.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fire_storm.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  }
};

emitLane('spells-f05-01', SPELLS_F05_01);
emitLane('spells-f05-02', SPELLS_F05_02);
