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

const SPELLS_F04_03: Record<string, Spec> = {
  'spells:essenceofearth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates'],
    ev: [
      'First review (lane spells-f04-03): ESSENCE OF EARTH (docs/dnd35e/corpus/compendium/spells/E/Essence of Earth.md; Shugenja 7 Transmutation [Earth], Personal, 1 min/level): transforms caster into an incarnation of earth kami.',
      'Runtime check: no Tier 3 spell artifact exists; earth incarnation template overlay requires composite script.'
    ]
  },
  'spells:essenceofearthii': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): ESSENCE OF EARTH II (docs/dnd35e/corpus/compendium/spells/E/Essence of Earth II.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: multiple structural omissions in compendium extraction prevent mechanical evaluation.'
    ]
  },
  'spells:essenceofthedragon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:statblock-hydration'],
    ev: [
      'First review (lane spells-f04-03): ESSENCE OF THE DRAGON (docs/dnd35e/corpus/compendium/spells/E/Essence of the Dragon.md; Sorcerer 2 Transmutation, Touch, 1 min/level): confers the dragon type and immunities (sleep, paralysis, darkvision) upon target.',
      'Runtime check: no Tier 3 spell artifact exists; temporary creature type alteration and dragon immunities require composite script.'
    ]
  },
  'spells:essenceoftheraptor': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): ESSENCE OF THE RAPTOR (docs/dnd35e/corpus/compendium/spells/E/Essence of the Raptor.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:essenceofthevoid': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): ESSENCE OF THE VOID (docs/dnd35e/corpus/compendium/spells/E/Essence of the Void.md; Void 5 Transmutation, Medium, 1 round/level, Will negates): immobilizes target in material world by gripping essence in the Void.',
      'Runtime check: no Tier 3 spell artifact exists; void immobilization condition requires composition.'
    ]
  },
  'spells:essentialock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): ESSENTIA LOCK (docs/dnd35e/corpus/compendium/spells/E/Essentia Lock.md; Clr 4/Incarnum 4/Sor/Wiz 4 Necromancy, Medium, 1 round/level, Will negates): freezes target essentia allocation in place.',
      'Runtime check: no Tier 3 spell artifact exists; incarnum essentia locking requires composite script.'
    ]
  },
  'spells:estannasstew': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-03): ESTANNA’S STEW (docs/dnd35e/corpus/compendium/spells/E/ESTANNA’S STEW.md; Clr 2/Drd 2/Pal 2 Conjuration (Creation), Touch, 1 hour): conjures stew restoring 1d6+1 HP per bowl consumed.',
      'Runtime check: no Tier 3 spell artifact exists; conjured consumable sustenance and healing requires composition.'
    ]
  },
  'spells:eternaldarkness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-03): ETERNAL DARKNESS (docs/dnd35e/corpus/compendium/spells/E/Eternal Darkness.md; Maho-Tsukai 3 Necromancy, Close, 1 hour/level): protects target undead creature from sunlight and turning.',
      'Runtime check: no Tier 3 spell artifact exists; sunlight vulnerability suppression requires composite script.'
    ]
  },
  'spells:eternalrepose': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:corpse-lifecycle'],
    ev: [
      'First review (lane spells-f04-03): ETERNAL REPOSE (docs/dnd35e/corpus/compendium/spells/E/Eternal Repose.md; Clr 8/Sor/Wiz 8 Necromancy, Touch, Permanent): encases corpse within indestructible amber shell, freezing time for resurrection limits.',
      'Runtime check: no Tier 3 spell artifact exists; permanent corpse preservation and stasis requires composite script.'
    ]
  },
  'spells:eternalslumber': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): ETERNAL SLUMBER (docs/dnd35e/corpus/compendium/spells/E/Eternal Slumber.md; Clr 7 Necromancy, Close, Will negates): permanently destroys undead creatures in area without physically damaging their remains.',
      'Runtime check: no Tier 3 spell artifact exists; non-destructive undead destruction requires composite script.'
    ]
  },
  'spells:eternityoftorture': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): ETERNITY OF TORTURE (docs/dnd35e/corpus/compendium/spells/E/Eternity of Torture.md; Pain 9 Necromancy, Close, Permanent, Fortitude negates): warps body and wracks subject forever with agonizing pain, rendering helpless.',
      'Runtime check: no Tier 3 spell artifact exists; permanent helplessness pain curse requires composite script.'
    ]
  },
  'spells:etherblast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): ETHER BLAST (docs/dnd35e/corpus/compendium/spells/E/Ether Blast.md; Clr 4 Evocation, Close, Reflex half): detonates an ether cyclone on Ethereal Plane dealing 1d6/CL damage to ethereal and material creatures.',
      'Runtime check: no Tier 3 spell artifact exists; trans-planar detonation requires composition.'
    ]
  },
  'spells:etherealbreath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:special-attacks-breath'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL BREATH (docs/dnd35e/corpus/compendium/spells/E/Ethereal Breath.md; Sor/Wiz 5 Transmutation, Personal, 1 round): modifies breath weapon to manifest on the Ethereal Plane.',
      'Runtime check: no Tier 3 spell artifact exists; breath weapon planar translation requires composition.'
    ]
  },
  'spells:etherealchamberchamber': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL CHAMBER / CHAMBER (docs/dnd35e/corpus/compendium/spells/E/Ethereal Chamber Chamber.md; Sor/Wiz 2 Abjuration, Close, 1 round/level, Reflex negates): traps creature in transparent ethereal glass chamber.',
      'Runtime check: no Tier 3 spell artifact exists; ethereal chamber containment requires composite script.'
    ]
  },
  'spells:etherealflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL FLAME (docs/dnd35e/corpus/compendium/spells/E/Ethereal Flame.md; Clr 4/Sor/Wiz 4 Evocation, Long, Reflex half): blasts spectral flame damaging creatures on both Material and Ethereal planes.',
      'Runtime check: no Tier 3 spell artifact exists; cross-plane spectral burst requires composition.'
    ]
  },
  'spells:etherealjaunt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL JAUNT (docs/dnd35e/corpus/compendium/spells/E/Ethereal Jaunt.md; Clr 7/Sor/Wiz 7 Transmutation, Personal, 1 round/level): shifts caster to Ethereal Plane for duration.',
      'Runtime check: no Tier 3 spell artifact exists; personal ethereal plane transit requires composite script.'
    ]
  },
  'spells:etherealjauntvariant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL JAUNT VARIANT (docs/dnd35e/corpus/compendium/spells/E/Ethereal Jaunt variant.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: incomplete variant extraction.'
    ]
  },
  'spells:ethereallock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL LOCK (docs/dnd35e/corpus/compendium/spells/E/Ethereal Lock.md; Sor/Wiz 4 Abjuration, Close, 1 hour/level): prevents ethereal creatures from manifesting on the Material Plane in warded area.',
      'Runtime check: no Tier 3 spell artifact exists; planar border warding requires composite script.'
    ]
  },
  'spells:etherealmount': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): ETHEREAL MOUNT (docs/dnd35e/corpus/compendium/spells/E/Ethereal Mount.md; Manual of the Planes 35): Level line is completely omitted from extraction header.',
      'Source defect: missing level line prevents determining spell slot level and class lists.'
    ]
  },
  'spells:etherealness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): ETHEREALNESS (docs/dnd35e/corpus/compendium/spells/E/Etherealness.md; Clr 9/Sor/Wiz 9 Transmutation, Touch, 1 min/level): shifts caster and one touched creature per 3 CL to Ethereal Plane.',
      'Runtime check: no Tier 3 spell artifact exists; party ethereal transit requires composition.'
    ]
  },
  'spells:etherealnessswift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): ETHEREALNESS, SWIFT (docs/dnd35e/corpus/compendium/spells/E/Etherealness Swift.md; Clr 5/Sor/Wiz 5 Transmutation, Close, 1 swift, 1 round): shifts target creature to Ethereal Plane for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; swift action short-duration ethereal transit requires composition.'
    ]
  },
  'spells:etherealnessvariant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): ETHEREALNESS VARIANT (docs/dnd35e/corpus/compendium/spells/E/Etherealness variant.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: incomplete variant extraction.'
    ]
  },
  'spells:evacuationrune': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): EVACUATION RUNE (docs/dnd35e/corpus/compendium/spells/E/Evacuation Rune.md; Bard 5/Sor/Wiz 5 Transmutation, Touch, 24 hours): scribes rune that teleports creature touching it back to designated sanctuary.',
      'Runtime check: no Tier 3 spell artifact exists; rune-triggered contingency teleport requires composition.'
    ]
  },
  'spells:evardsblacktentacles': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:combat-maneuvers', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-03): EVARD\'S BLACK TENTACLES (docs/dnd35e/corpus/compendium/spells/E/Evards_Black_Tentacles.md; Sor/Wiz 4 Conjuration (Creation), Medium, 20-ft radius, 1 round/level): conjures field of rubbery tentacles grappling foes (+8 bonus, CL check) and dealing 1d6+4 bludgeoning per round.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/evards_black_tentacles.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:evardsmenacingtentacles': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-03): EVARD’S MENACING TENTACLES (docs/dnd35e/corpus/compendium/spells/E/Evard’s Menacing Tentacles.md; Drd 3/Sor/Wiz 3 Transmutation, Personal, 1 round/level): two black tentacles sprout from shoulders granting 10-ft reach attacks dealing 1d8+Str damage.',
      'Runtime check: no Tier 3 spell artifact exists; tentacle natural weapon appendage grant requires composition.'
    ]
  },
  'spells:everarmed': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f04-03): EVER ARMED (docs/dnd35e/corpus/compendium/spells/E/Ever Armed.md; Bard 3/Vigilante 3 Conjuration (Creation), Personal, 10 min/level): conjures a balanced +1 rapier and dueling cloak into caster hands.',
      'Runtime check: no Tier 3 spell artifact exists; conjured rapier and cloak equipment generation requires composite script.'
    ]
  },
  'spells:everburningrage': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVERBURNING RAGE (docs/dnd35e/corpus/compendium/spells/E/Everburning Rage.md; Shugenja 8 Evocation [Fire], Medium, 1 round/level, Fortitude partial): summons fire spirits inflicting 1d6 fire/CL each round to target.',
      'Runtime check: no Tier 3 spell artifact exists; repeating round-by-round elemental torment requires composition.'
    ]
  },
  'spells:everchanginglights': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-03): EVERCHANGING LIGHTS (docs/dnd35e/corpus/compendium/spells/E/Everchanging Lights.md; Bard 1 Evocation [Light], 5 feet, 1 min/level): creates swirling balls of light providing concealment and blinding attackers.',
      'Runtime check: no Tier 3 spell artifact exists; mobile illumination and dazzle aura requires composition.'
    ]
  },
  'spells:evergreen': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-03): EVERGREEN (docs/dnd35e/corpus/compendium/spells/E/Evergreen.md; Drd 2 Transmutation, Medium, 1 hour/level): imbues plant life with magical heat and restores vitality to cold-damaged foliage.',
      'Runtime check: no Tier 3 spell artifact exists; environmental plant temperature preservation requires composite script.'
    ]
  },
  'spells:everlastingterror': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVERLASTING TERROR (docs/dnd35e/corpus/compendium/spells/E/Everlasting Terror.md; Sor/Wiz 5 Enchantment (Fear), Long, Permanent, Will negates): inflicts permanent shaken/panicked terror upon target.',
      'Runtime check: no Tier 3 spell artifact exists; permanent fear curse requires composite script.'
    ]
  },
  'spells:everybodyclap': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVERYBODY CLAP (docs/dnd35e/corpus/compendium/spells/E/Everybody Clap.md; Bard 2/Basiran Dancer 2 Enchantment (Compulsion), 10 ft + 5 ft/CL, Will negates): compels spectators to drop items and applaud.',
      'Runtime check: no Tier 3 spell artifact exists; mass item-dropping applause compulsion requires composition.'
    ]
  },
  'spells:everybodydance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVERYBODY DANCE (docs/dnd35e/corpus/compendium/spells/E/Everybody Dance.md; Bard 5/Basiran Dancer 4 Enchantment (Compulsion), 20 ft + 10 ft/CL, Will negates): compels creatures in area to join into rhythmic dance, preventing attacks.',
      'Runtime check: no Tier 3 spell artifact exists; mass dancing compulsion requires composition.'
    ]
  },
  'spells:evileye': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVIL EYE (docs/dnd35e/corpus/compendium/spells/E/Evil Eye.md; Sor/Wiz 2 Necromancy, Close, Will negates): curses target with bad luck, imposing a -4 luck penalty on attacks, saves, and checks.',
      'Runtime check: no Tier 3 spell artifact exists; luck penalty gaze curse requires composite script.'
    ]
  },
  'spells:evilglare': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVIL GLARE (docs/dnd35e/corpus/compendium/spells/E/Evil Glare.md; Clr 7/Sor/Wiz 7 Necromancy [Evil], 30 ft, 1 round/level, Will negates): gaze paralyzes with fear for 1d8 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; fear paralysis gaze aura requires composition.'
    ]
  },
  'spells:evilward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EVIL WARD (docs/dnd35e/corpus/compendium/spells/E/Evil Ward.md; Shugenja 1 (Fire) Abjuration, Touch, 1 hour/level): writes kanji ward repelling evil creatures from touched object.',
      'Runtime check: no Tier 3 spell artifact exists; warding inscription against evil requires composition.'
    ]
  },
  'spells:evilweather': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EVIL WEATHER (docs/dnd35e/corpus/compendium/spells/E/Evil Weather.md; Corrupt 8 Conjuration, Personal, 1 hour/level): calls down rains of blood, acid, violet rain, or green fog across miles.',
      'Runtime check: no Tier 3 spell artifact exists; corrupt macro-weather storm requires composition.'
    ]
  },
  'spells:evocation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-03): EVOCATION (docs/dnd35e/corpus/compendium/spells/E/Evocation.md; Sor/Wiz 9 Evocation [Darkness], Touch, 1 min/level): creates a sphere of supernatural absolute darkness up to 5 ft/CL.',
      'Runtime check: no Tier 3 spell artifact exists; total darkness emanation requires composition.'
    ]
  },
  'spells:exactingshot': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-03): EXACTING SHOT (docs/dnd35e/corpus/compendium/spells/E/Exacting Shot.md; Rgr 2 Transmutation, Touch, 1 min/level): automatically confirms critical threats against favored enemies.',
      'Runtime check: no Tier 3 spell artifact exists; auto-confirm critical threat against favored enemy requires composite script.'
    ]
  },
  'spells:exalt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EXALT (docs/dnd35e/corpus/compendium/spells/E/Exalt.md; Clr 7/Drd 7 Transmutation, Touch, 1 round/level): opens planar tap granting +2 CL and metamagic reductions to aligned spells.',
      'Runtime check: no Tier 3 spell artifact exists; planar wellspring CL and metamagic boost requires composition.'
    ]
  },
  'spells:exaltedfury': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-03): EXALTED FURY (docs/dnd35e/corpus/compendium/spells/E/Exalted Fury.md; Sanctified 9 Evocation, 40 ft, Instantaneous): speaks Word of Creation annihilating evil creatures with sacred damage equal to caster maximum HP.',
      'Runtime check: no Tier 3 spell artifact exists; sacrificial sacred blast requires composite script.'
    ]
  },
  'spells:exaltedraiment': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f04-03): EXALTED RAIMENT (docs/dnd35e/corpus/compendium/spells/E/Exalted Raiment.md; Sanctified 6 Abjuration, Touch, 1 min/level): imbues priestly robes with +1 sacred AC per 3 CL, DR 10/evil, and spell resistance.',
      'Runtime check: no Tier 3 spell artifact exists; sacred robe DR and SR buff requires composite script.'
    ]
  },
  'spells:exation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EXATION (docs/dnd35e/corpus/compendium/spells/E/Exation.md; Sor/Wiz 7 Necromancy, Close): offers ritual sacrifice to trapped outsider to improve planar binding bargain.',
      'Runtime check: no Tier 3 spell artifact exists; planar binding sacrifice modifier requires composition.'
    ]
  },
  'spells:excavate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EXCAVATE (docs/dnd35e/corpus/compendium/spells/E/Excavate.md; Sor/Wiz 8 Transmutation [Earth], Close, Instantaneous): excavates up to 10-ft cube per CL of stone and earth.',
      'Runtime check: no Tier 3 spell artifact exists; large volume stone excavation requires composition.'
    ]
  },
  'spells:exciteemotions': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EXCITE EMOTIONS (docs/dnd35e/corpus/compendium/spells/E/Excite Emotions.md; Templar 2 Enchantment, Medium, Will negates): agitates creatures in area into chaotic emotional disturbance.',
      'Runtime check: no Tier 3 spell artifact exists; crowd emotional agitation requires composition.'
    ]
  },
  'spells:execration': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-03): EXECRATION (docs/dnd35e/corpus/compendium/spells/E/Execration.md; Clr 2/Blackguard 2 Necromancy, Touch, Will negates): inflicts -4 penalty on saving throws against divine spells.',
      'Runtime check: no Tier 3 spell artifact exists; divine save penalty curse requires composite script.'
    ]
  },
  'spells:exile': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): EXILE (docs/dnd35e/corpus/compendium/spells/E/Exile.md; Clr 2/Sor/Wiz 2 Abjuration, Close, 1 round/level, Will negates): forces target to flee until at least 300 feet away from caster.',
      'Runtime check: no Tier 3 spell artifact exists; distance-retreat compulsion requires composition.'
    ]
  },
  'spells:exorcism': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EXORCISM (docs/dnd35e/corpus/compendium/spells/E/Exorcism.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:expeditiousexcavation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EXPEDITIOUS EXCAVATION (docs/dnd35e/corpus/compendium/spells/E/Expeditious Excavation.md; Sor/Wiz 7 Transmutation, Close, Instantaneous): quickly digs trenches and tunnels through earth.',
      'Runtime check: no Tier 3 spell artifact exists; rapid trench excavation requires composition.'
    ]
  },
  'spells:expeditiousretreat': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-03): EXPEDITIOUS RETREAT (docs/dnd35e/corpus/compendium/spells/E/Expeditious_Retreat.md; Bard 1/Sor/Wiz 1 Transmutation, Personal, 1 min/level): increases base land speed by +30 feet as an enhancement bonus.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/expeditious_retreat.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:expeditiousretreatswift': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-03): EXPEDITIOUS RETREAT, SWIFT (docs/dnd35e/corpus/compendium/spells/E/Expeditious Retreat Swift.md; Brd 1): Range is reported as "Not specified in source." in compendium extraction.',
      'Source defect: omitted range specification prevents mechanical evaluation.'
    ]
  }
};

const SPELLS_F04_04: Record<string, Spec> = {
  'spells:expelfromlair': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EXPEL FROM LAIR (docs/dnd35e/corpus/compendium/spells/E/Expel from Lair.md; Sor/Wiz 7 Abjuration, Close, Will negates): banishes or forces creatures out of their recognized lair.',
      'Runtime check: no Tier 3 spell artifact exists; lair expulsion abjuration requires composite script.'
    ]
  },
  'spells:explosivecascade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EXPLOSIVE CASCADE (docs/dnd35e/corpus/compendium/spells/E/Explosive Cascade.md; Sor/Wiz 4 Evocation [Fire], Close, Reflex half): bounces fire pellets between creatures dealing 1d6/CL fire damage.',
      'Runtime check: no Tier 3 spell artifact exists; bouncing projectile cascade requires composition.'
    ]
  },
  'spells:explosivepinecone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EXPLOSIVE PINECONE (docs/dnd35e/corpus/compendium/spells/E/Explosive Pinecone.md; Drd 3 Transmutation, Touch, Reflex half): transforms pinecone into an explosive grenade dealing piercing and fire damage.',
      'Runtime check: no Tier 3 spell artifact exists; natural shrapnel grenade requires composition.'
    ]
  },
  'spells:explosiverunefield': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EXPLOSIVE RUNE FIELD (docs/dnd35e/corpus/compendium/spells/E/Explosive Rune Field.md; Sor/Wiz 5 Abjuration [Force], Close): lays down a grid of invisible runes detonating for 4d6 force damage when stepped on.',
      'Runtime check: no Tier 3 spell artifact exists; minefield force rune hazard requires composite script.'
    ]
  },
  'spells:explosiverunes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EXPLOSIVE RUNES (docs/dnd35e/corpus/compendium/spells/E/Explosive Runes.md; Sor/Wiz 3 Abjuration [Force], Touch, Permanent): scribes runes that detonate for 6d6 force damage when read by unauthorized creature.',
      'Runtime check: no Tier 3 spell artifact exists; read-triggered explosive trap rune requires composition.'
    ]
  },
  'spells:exposetaint': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EXPOSE TAINT (docs/dnd35e/corpus/compendium/spells/E/Expose Taint.md; Clr 2/Pal 2 Divination, 60 ft cone): detects taint and corruption levels in creatures or objects.',
      'Runtime check: no Tier 3 spell artifact exists; taint sensory cone requires composite script.'
    ]
  },
  'spells:exposethedead': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EXPOSE THE DEAD (docs/dnd35e/corpus/compendium/spells/E/Expose the Dead.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:expungethesupernatural': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel'],
    ev: [
      'First review (lane spells-f04-04): EXPUNGE THE SUPERNATURAL (docs/dnd35e/corpus/compendium/spells/E/Expunge the Supernatural.md; Clr 8/Sor/Wiz 8 Abjuration, Close, 1 round/level, Will negates): suppresses one chosen supernatural ability of the subject.',
      'Runtime check: no Tier 3 spell artifact exists; targeted supernatural ability suppression requires composite script.'
    ]
  },
  'spells:extendshifting': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EXTEND SHIFTING (docs/dnd35e/corpus/compendium/spells/E/Extend Shifting.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:extendtentacles': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EXTEND TENTACLES (docs/dnd35e/corpus/compendium/spells/E/Extend Tentacles.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:extraability': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EXTRA ABILITY (docs/dnd35e/corpus/compendium/spells/E/Extra Ability.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:extraabilitygreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EXTRA ABILITY, GREATER (docs/dnd35e/corpus/compendium/spells/E/Extra Ability Greater.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: multiple structural omissions in compendium extraction prevent mechanical evaluation.'
    ]
  },
  'spells:extractdrug': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EXTRACT DRUG (docs/dnd35e/corpus/compendium/spells/E/Extract Drug.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:extractgift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f04-04): EXTRACT GIFT (docs/dnd35e/corpus/compendium/spells/E/Extract Gift.md; Clr 5/Sor/Wiz 5 Transmutation, Close, Permanent): siphons permanent enhancement bonus to ability score or skill from bound fiend.',
      'Runtime check: no Tier 3 spell artifact exists; permanent ability transfer ritual requires composite script.'
    ]
  },
  'spells:extractwaterelemental': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-04): EXTRACT WATER ELEMENTAL (docs/dnd35e/corpus/compendium/spells/E/Extract Water Elemental.md; Drd 6/Sor/Wiz 6 Conjuration, Close, Fortitude half): rips body moisture dealing 1d6/CL damage and summons water elemental from the fluid.',
      'Runtime check: no Tier 3 spell artifact exists; fluid extraction and elemental manifestation requires composition.'
    ]
  },
  'spells:extradimensionalawareness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EXTRADIMENSIONAL AWARENESS (docs/dnd35e/corpus/compendium/spells/E/Extradimensional Awareness.md; Clr 2/Sor/Wiz 3 Divination, Medium, 1 min/level): detects extradimensional spaces, bags of holding, and ethereal travel within area.',
      'Runtime check: no Tier 3 spell artifact exists; extradimensional space sensor requires composition.'
    ]
  },
  'spells:extrudewormswarm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f04-04): EXTRUDE WORMSWARM (docs/dnd35e/corpus/compendium/spells/E/Extrude Wormswarm.md; Kyuss 7 Conjuration (Summoning), 5 ft, 1 round/level): summons swarm of Kyuss green spawn worms burrowing into targets.',
      'Runtime check: no Tier 3 spell artifact exists; Kyuss worm swarm conjuration requires composition.'
    ]
  },
  'spells:eyebite': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EYEBITE (docs/dnd35e/corpus/compendium/spells/E/Eyebite.md; Bard 6/Sor/Wiz 6 Necromancy [Evil], Close, 1 round/level, Fortitude negates): gaze panics, sickens, or renders targets comatose depending on HD.',
      'Runtime check: no Tier 3 spell artifact exists; HD-threshold gaze debuff requires composition.'
    ]
  },
  'spells:eyeoflightanddarkness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-04): EYE OF LIGHT AND DARKNESS (docs/dnd35e/corpus/compendium/spells/E/Eye of Light and Darkness.md; Clr 8/Sor/Wiz 8 Abjuration, Touch, Permanent): creates stone sigil warding against and weakening Mythos entities.',
      'Runtime check: no Tier 3 spell artifact exists; Mythos warding sigil requires composite script.'
    ]
  },
  'spells:eyeofnature': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EYE OF NATURE (docs/dnd35e/corpus/compendium/spells/E/Eye of Nature.md; Drd 2 Divination, Long, 1 min/level): perceives sensory information through the senses of an animal within range.',
      'Runtime check: no Tier 3 spell artifact exists; animal sensory perception link requires composition.'
    ]
  },
  'spells:eyeofpower': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EYE OF POWER (docs/dnd35e/corpus/compendium/spells/E/Eye of Power.md; Sor/Wiz 9 Divination, Unlimited, 1 min/level): creates floating eye sensor capable of channeling spells up to 3rd level.',
      'Runtime check: no Tier 3 spell artifact exists; remote spell-channeling sensor requires composite script.'
    ]
  },
  'spells:eyeofstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EYE OF STONE (docs/dnd35e/corpus/compendium/spells/E/Eye of Stone.md; Sor/Wiz 6 Divination, Personal, 1 round/level): creates invisible sensor moving through solid stone providing visual feed.',
      'Runtime check: no Tier 3 spell artifact exists; subterranean stone sensor requires composition.'
    ]
  },
  'spells:eyeofthebeholder': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EYE OF THE BEHOLDER (docs/dnd35e/corpus/compendium/spells/E/Eye of the Beholder.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:eyeofthehurricane': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-04): EYE OF THE HURRICANE (docs/dnd35e/corpus/compendium/spells/E/Eye of the Hurricane.md; Drd 4 Evocation [Air], 40 feet, 1 round/level): creates calm pocket around caster surrounded by hurricane winds.',
      'Runtime check: no Tier 3 spell artifact exists; storm eye mobile protective envelope requires composition.'
    ]
  },
  'spells:eyeofthestorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-04): EYE OF THE STORM (docs/dnd35e/corpus/compendium/spells/E/Eye of the Storm.md; Clr 3/Drd 3 Abjuration, 30 feet, 1 hour/level): protects all allies within area from natural and magical storm effects.',
      'Runtime check: no Tier 3 spell artifact exists; storm immunity aura requires composite script.'
    ]
  },
  'spells:eyesoftheavoral': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f04-04): EYES OF THE AVORAL (docs/dnd35e/corpus/compendium/spells/E/Eyes of the Avoral.md; Sor/Wiz 1 / Sanctified 1 Transmutation, Touch, 10 min/level): grants touched subject +8 racial bonus on Spot checks.',
      'Runtime check: no Tier 3 spell artifact exists; racial skill bonus buff requires composition.'
    ]
  },
  'spells:eyesoftheking': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EYES OF THE KING (docs/dnd35e/corpus/compendium/spells/E/Eyes of the King.md; Sor/Wiz 7 Divination, Unlimited, 1 hour/level): summons 4 magical eyes that scatter and spy across entire realm.',
      'Runtime check: no Tier 3 spell artifact exists; realm-wide multi-sensor scrying requires composite script.'
    ]
  },
  'spells:eyesoftheoracle': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy'],
    ev: [
      'First review (lane spells-f04-04): EYES OF THE ORACLE (docs/dnd35e/corpus/compendium/spells/E/Eyes of the Oracle.md; Sor/Wiz 6 Divination, Personal, 1 round/level): grants ready action advantage allowing immediate reaction.',
      'Runtime check: no Tier 3 spell artifact exists; readied action timing advantage requires composition.'
    ]
  },
  'spells:eyesofthesun': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-04): EYES OF THE SUN (docs/dnd35e/corpus/compendium/spells/E/Eyes of the Sun.md; Drd 8 Evocation [Light], Medium, 1 round/level): fires searing beams of sunlight from eyes dealing 1d6/CL damage.',
      'Runtime check: no Tier 3 spell artifact exists; recurring ocular solar ray attacks require composition.'
    ]
  },
  'spells:eyesoftheundead': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): EYES OF THE UNDEAD (docs/dnd35e/corpus/compendium/spells/E/Eyes of the Undead.md): description reports "No description available." and target line is corrupted with 0.',
      'Source defect: missing description and corrupted target field prevent mechanical verification.'
    ]
  },
  'spells:eyesofthezombie': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): EYES OF THE ZOMBIE (docs/dnd35e/corpus/compendium/spells/E/Eyes of the Zombie.md; Clr 3/Sor/Wiz 3 Necromancy, Personal, 1 hour/level): replaces caster eyes with zombie eyes to see through minion.',
      'Runtime check: no Tier 3 spell artifact exists; undead minion visual link requires composite script.'
    ]
  },
  'spells:eyesopen': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EYES OPEN (docs/dnd35e/corpus/compendium/spells/E/Eyes Open.md; Sor/Wiz 0 Abjuration, Close, 1 hour): grants +4 resistance bonus on saves against magical or non-magical sleep.',
      'Runtime check: no Tier 3 spell artifact exists; sleep save resistance bonus requires composition.'
    ]
  },
  'spells:eyesshallnotsee': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): EYES SHALL NOT SEE (docs/dnd35e/corpus/compendium/spells/E/Eyes Shall Not See.md; Shugenja 2 Illusion, Medium, Will negates): selectively blinds target creature to one designated individual.',
      'Runtime check: no Tier 3 spell artifact exists; selective invisibility/blindness glamer requires composite script.'
    ]
  },
  'spells:fabricate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:crafting-economy'],
    ev: [
      'First review (lane spells-f04-04): FABRICATE (docs/dnd35e/corpus/compendium/spells/E/Fabricate.md; Sor/Wiz 5 Transmutation, Close, Instantaneous): transforms raw materials into finished items of the same material requiring Craft check.',
      'Runtime check: no Tier 3 spell artifact exists; instant crafting material conversion requires composite script.'
    ]
  },
  'spells:facet': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): FACET (docs/dnd35e/corpus/compendium/spells/F/Facet.md; Birthright Core Everything 32): Level line is completely omitted from extraction header.',
      'Source defect: missing level line prevents determining class lists and spell slot level.'
    ]
  },
  'spells:facingyourdevils': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): FACING YOUR DEVILS (docs/dnd35e/corpus/compendium/spells/F/Facing Your Devils.md; Shugenja 6 (Air) Enchantment, Medium, Will negates): forces target to face illusionary embodiments of personal failings.',
      'Runtime check: no Tier 3 spell artifact exists; hallucinatory psychological confrontation requires composition.'
    ]
  },
  'spells:factionpress': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): FACTION PRESS (docs/dnd35e/corpus/compendium/spells/F/Faction Press.md; Bard 2/Clr 2/Sor/Wiz 2 Illusion, Touch, 1 day/level): imprints encoded messages onto pamphlets or documents.',
      'Runtime check: no Tier 3 spell artifact exists; secret text communication network requires composite script.'
    ]
  },
  'spells:faeriefire': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-04): FAERIE FIRE (docs/dnd35e/corpus/compendium/spells/F/Faerie_Fire.md; Drd 1 Evocation [Light], Long, 1 min/level): pale glow outlines subjects, shedding candle light and negating concealment from darkness, blur, or invisibility.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/faerie_fire.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:faerinaalshymn': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): FAERINAAL’S HYMN (docs/dnd35e/corpus/compendium/spells/F/FAERINAAL’S HYMN.md; Bard 2 Enchantment, Close, Will negates): clouds minds of evil creatures causing them to forgo attacks.',
      'Runtime check: no Tier 3 spell artifact exists; moral pacifism compulsion requires composite script.'
    ]
  },
  'spells:faithhealing': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'divine:religious-class-patron-enforcement'],
    ev: [
      'First review (lane spells-f04-04): FAITH HEALING (docs/dnd35e/corpus/compendium/spells/F/Faith Healing.md; Clr 1/Pal 1 Conjuration (Healing), Touch): heals 8 + 1/CL (max +5) hit points if target shares caster deity; fails if deity differs.',
      'Runtime check: no Tier 3 spell artifact exists; patron-deity-contingent healing requires composite script.'
    ]
  },
  'spells:faithhealingwand': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): FAITH HEALING WAND (docs/dnd35e/corpus/compendium/spells/F/Faith Healing Wand.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: incomplete wand item extraction.'
    ]
  },
  'spells:faithshield': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-04): FAITH SHIELD (docs/dnd35e/corpus/compendium/spells/F/Faith Shield.md; Clr 1 Abjuration, Touch, 1 min/level): creates invisible protective aura granting faith bonus to AC.',
      'Runtime check: no Tier 3 spell artifact exists; faith armor bonus shield requires composition.'
    ]
  },
  'spells:fallensoul': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): FALLEN SOUL (docs/dnd35e/corpus/compendium/spells/F/Fallen Soul.md; Clr 5 Necromancy [Evil], Touch, Permanent): imbues target soul with taint of evil potentially condemning it to the Lower Planes upon death.',
      'Runtime check: no Tier 3 spell artifact exists; soul corruption curse requires composite script.'
    ]
  },
  'spells:fallingfeathers': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-04): FALLING FEATHERS (docs/dnd35e/corpus/compendium/spells/F/Falling Feathers.md; Sor/Wiz 2 Conjuration, Medium, 1 round/level): creates snowfall of feathers obscuring vision and softening falls.',
      'Runtime check: no Tier 3 spell artifact exists; feather precipitation concealment and descent cushion requires composition.'
    ]
  },
  'spells:falsebravado': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-04): FALSE BRAVADO (docs/dnd35e/corpus/compendium/spells/F/False Bravado.md; Drd 3 Enchantment, Close, Will negates): induces reckless overconfidence, causing target to ignore defensive caution and rush into danger.',
      'Runtime check: no Tier 3 spell artifact exists; overconfidence compulsion requires composition.'
    ]
  },
  'spells:falsegravity': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-04): FALSE GRAVITY (docs/dnd35e/corpus/compendium/spells/E/False Gravity.md; Sor/Wiz 3 Transmutation, Touch, 1 min/level): redirects personal gravity allowing caster to traverse walls and ceilings at normal speed.',
      'Runtime check: no Tier 3 spell artifact exists; surface gravity orientation requires composite script.'
    ]
  },
  'spells:falselie': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f04-04): FALSE LIE (docs/dnd35e/corpus/compendium/spells/F/False Lie.md; Bard 2 Illusion, Close, 1 min/level): gives subject a shifty demeanor causing truthful statements to be perceived as obvious fabrications.',
      'Runtime check: no Tier 3 spell artifact exists; deceptive demeanor glamer requires composition.'
    ]
  },
  'spells:falselife': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-04): FALSE LIFE (docs/dnd35e/corpus/compendium/spells/F/False Life.md; Sor/Wiz 2 Necromancy, Personal, 1 hour/level): harnesses unlife to grant 1d10 + 1/CL (max 1d10+10) temporary hit points.',
      'Runtime check: no Tier 3 spell artifact exists; necromantic temporary HP pool requires composite script.'
    ]
  },
  'spells:falsepeacebond': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): FALSE PEACEBOND (docs/dnd35e/corpus/compendium/spells/F/False Peacebond.md; Cityscape 66): compendium extraction is severely corrupted with extraction bleed containing text of False Sending and False Strike.',
      'Source defect: text contamination from adjacent compendium entries precludes mechanical verification.'
    ]
  },
  'spells:falsetongue': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-04): FALSE TONGUE (docs/dnd35e/corpus/compendium/spells/F/False Tongue.md; Bard 3/Shugenja 3 Illusion (Glamer), Personal, 10 min/level): masks spoken words so onlookers hear an innocent message while intended recipients hear actual words.',
      'Runtime check: no Tier 3 spell artifact exists; dual-auditory speech glamer requires composition.'
    ]
  }
};

emitLane('spells-f04-03', SPELLS_F04_03);
emitLane('spells-f04-04', SPELLS_F04_04);
