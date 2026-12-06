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

const SPELLS_F06_03: Record<string, Spec> = {
  'spells:glazelock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GLAZE LOCK (docs/dnd35e/corpus/compendium/spells/G/Glaze Lock.md; Frostburn 100; Sor/Wiz 2 Transmutation [Cold], Touch, Permanent): seals lock, hinge, or mechanism in magical ice requiring Strength check or heat to break.',
      'Runtime check: no Tier 3 spell artifact exists; mechanical ice freeze locking requires composite script.'
    ]
  },
  'spells:glibness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:opposed-checks'],
    ev: [
      'First review (lane spells-f06-03): GLIBNESS (docs/dnd35e/corpus/compendium/spells/G/Glibness.md; Bard 3 Transmutation, Personal, 1 hour/level): grants +30 competence bonus on Bluff checks and deceives magical truth detection.',
      'Runtime check: no Tier 3 spell artifact exists; massive bluff skill boost and divination deceit require composite script.'
    ]
  },
  'spells:glibtongue': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GLIB TONGUE (docs/dnd35e/corpus/compendium/spells/G/Glib Tongue.md; Dragon Magazine 335; Cleric 2/Sor/Wiz 2 Divination, Touch, 10 min./level): confers persuasive eloquence and conversational charm on subject.',
      'Runtime check: no Tier 3 spell artifact exists; speech enhancement requires composite script.'
    ]
  },
  'spells:glimpseofeternity': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-03): GLIMPSE OF ETERNITY (docs/dnd35e/corpus/compendium/spells/G/Glimpse of Eternity.md; Dragon Magazine 336; Cleric 8/Sor/Wiz 8 Divination, Close, 1 round/level): reveals overwhelming cosmic vista, inflicting confusion and panic upon targets.',
      'Runtime check: no Tier 3 spell artifact exists; cosmic revelation confusion condition requires composite script.'
    ]
  },
  'spells:glimpseofthefuture': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-03): GLIMPSE OF THE FUTURE (docs/dnd35e/corpus/compendium/spells/G/Glimpse of the Future.md; Kalamar: Player\'s Guide; Cleric 5 Divination, Personal, 1 hour or until discharged): grants insight bonus on single saving throw or skill check.',
      'Runtime check: no Tier 3 spell artifact exists; discharged insight bonus requires composite script.'
    ]
  },
  'spells:glimpseoftheprophecy': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-03): GLIMPSE OF THE PROPHECY (docs/dnd35e/corpus/compendium/spells/G/Glimpse of the Prophecy.md; Magic of Eberron 97; Sor/Wiz 8 Divination, Personal, 1 hour/level or until discharged): prophetic attunement granting insight AC and saving throw bonus or discharged attack bonus.',
      'Runtime check: no Tier 3 spell artifact exists; prophetic insight buff bundle requires composite script.'
    ]
  },
  'spells:glimpseoftruth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-03): GLIMPSE OF TRUTH (docs/dnd35e/corpus/compendium/spells/G/Glimpse of Truth.md; Dragon Magazine 335; Cleric 4 Divination, Close, Instantaneous): pierces illusions and magical deception, revealing true visual reality for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; brief true seeing burst requires composite script.'
    ]
  },
  'spells:glitterdust': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:conditions', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-03): GLITTERDUST (docs/dnd35e/corpus/compendium/spells/G/Glitterdust.md; Bard 2/Sor/Wiz 2 Conjuration (Creation), Medium, 1 round/level): golden particles blind creatures in area and visibly outline invisible objects/creatures.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/glitterdust.json exists in repo.',
      'Live-pipeline verified in tests/ui/active_buffs_duration_ui.test.ts lines 363-394 (applyResolvedSpellEffectsToTarget applying blinded condition, active effect projection Glitterdust debuff with 3 rounds duration, and inspect tooltip Glitterdust (3r)).'
    ]
  },
  'spells:glitteringrazors': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GLITTERING RAZORS (docs/dnd35e/corpus/compendium/spells/G/Glittering Razors.md; Frostburn 100; Sor/Wiz 3 Evocation [Cold], Medium, Instantaneous): shower of razor-sharp ice slivers dealing 1d6 slashing and 1d6 cold per 2 levels.',
      'Runtime check: no Tier 3 spell artifact exists; dual-type ice razor burst requires composite script.'
    ]
  },
  'spells:globeofinvulnerability': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-03): GLOBE OF INVULNERABILITY (docs/dnd35e/corpus/compendium/spells/G/GLOBE OF INVULNERABILITY.md; Sor/Wiz 6 Abjuration, 10-ft radius sphere, 1 round/level): prevents entry of 4th-level or lower spell effects.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/globe_of_invulnerability.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:globeofinvulnerabilitylesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-03): GLOBE OF INVULNERABILITY, LESSER (docs/dnd35e/corpus/compendium/spells/G/GLOBE OF INVULNERABILITY, LESSER.md; Sor/Wiz 4 Abjuration, 10-ft radius sphere, 1 round/level): mobile sphere neutralizing spell effects of 3rd level or lower.',
      'Runtime check: no Tier 3 spell artifact exists; abjuration suppression globe requires composite script.'
    ]
  },
  'spells:globeofradiantinvulnerabilitylesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-03): GLOBE OF RADIANT INVULNERABILITY, LESSER (docs/dnd35e/corpus/compendium/spells/G/Globe of Radiant Invulnerability Lesser.md; Dragon Magazine 350; Cleric 5 Abjuration [Good, Light], 10-ft radius sphere, 1 round/level): glowing sphere warding against 3rd-level spells and illuminating dark environments.',
      'Runtime check: no Tier 3 spell artifact exists; radiant abjuration sphere requires composite script.'
    ]
  },
  'spells:globularhoard': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GLOBULAR HOARD (docs/dnd35e/corpus/compendium/spells/G/Globular Hoard.md; Dragon Magazine 335; Sor/Wiz 5 Transmutation, Close, 1 hour/level): compresses and seals wealth into floating orb.',
      'Runtime check: no Tier 3 spell artifact exists; floating containment sphere requires composite script.'
    ]
  },
  'spells:gloomcloud': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-03): GLOOMCLOUD (docs/dnd35e/corpus/compendium/spells/G/Gloomcloud.md; Dark Sun 3.5 157; Wizard 4 Conjuration, Close, 1 min./level): cloud hovers over target head obscuring vision and giving penalties on attack rolls and saves.',
      'Runtime check: no Tier 3 spell artifact exists; hovering gloom debuff requires composite script.'
    ]
  },
  'spells:gloriousapparel': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GLORIOUS APPAREL (docs/dnd35e/corpus/compendium/spells/G/Glorious Apparel.md; Dragon Magazine 335; Bard 2 Illusion, Touch, 1 hour/level): causes clothing to radiate impressive regal beauty and prestige.',
      'Runtime check: no Tier 3 spell artifact exists; cosmetic status glamor requires composite script.'
    ]
  },
  'spells:gloriousmasteroftheelements': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GLORIOUS MASTER OF THE ELEMENTS (docs/dnd35e/corpus/compendium/spells/G/Glorious Master of the Elements.md; Dragon Magazine 314; Sor/Wiz 7 Evocation, Personal, 1 round/level): channels fire, cold, acid, or electricity elemental attacks at will.',
      'Runtime check: no Tier 3 spell artifact exists; multimodal elemental blast channeling requires composite script.'
    ]
  },
  'spells:gloriousraiment': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-03): GLORIOUS RAIMENT (docs/dnd35e/corpus/compendium/spells/G/GLORIOUS RAIMENT.md; Book of Exalted Deeds 100; Sanctified 6, Personal, 1 hour/level): bestows celestial garb granting DR 10/evil and spell resistance 20.',
      'Runtime check: no Tier 3 spell artifact exists; sanctified mantle defense bundle requires composite script.'
    ]
  },
  'spells:gloryofthemartyr': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GLORY OF THE MARTYR (docs/dnd35e/corpus/compendium/spells/G/Glory of the Martyr.md; Magic of Faer\u00fbn 98; Paladin 4 Abjuration [Good], Close, 1 hour/level): multi-target shield other sharing damage with up to one target per level.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target damage redirection network requires composite script.'
    ]
  },
  'spells:glossolalia': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-03): GLOSSOLALIA (docs/dnd35e/corpus/compendium/spells/G/Glossolalia.md; Spell Compendium 106; Bard 2 Evocation [Sonic, Mind-Affecting], 60-ft cone, 1 round/level): chaotic babble dazes and confuses creatures failing Will saves.',
      'Runtime check: no Tier 3 spell artifact exists; auditory daze cone requires composite script.'
    ]
  },
  'spells:glyphofturning': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Glyph of Turning (docs/dnd35e/corpus/compendium/spells/G/Glyph of Turning.md; Dragon Magazine 311) is missing the Level stat block field and specifies Range \'-\'.',
      'MECHANICS STATUS: absent class level matrix and invalid range dash block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: authoritative extraction for Glyph of Turning.'
    ]
  },
  'spells:glyphofwarding': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GLYPH OF WARDING (docs/dnd35e/corpus/compendium/spells/G/Glyph of Warding.md; Cleric 3 Abjuration, Touch, Permanent until discharged): inscriber glyph triggering blast glyph (energy damage) or spell glyph discharging stored spell.',
      'Runtime check: no Tier 3 spell artifact exists; trigger glyph warding mechanics require composite script.'
    ]
  },
  'spells:glyphofwardinggreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GLYPH OF WARDING, GREATER (docs/dnd35e/corpus/compendium/spells/G/Glyph of Warding, Greater.md; Cleric 6 Abjuration, Touch, Permanent until discharged): advanced glyph holding up to 6th-level spell or dealing 10d8 blast damage.',
      'Runtime check: no Tier 3 spell artifact exists; advanced glyph trap requires composite script.'
    ]
  },
  'spells:gnomeblight': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'SOURCE DEFECT: Gnome Blight (docs/dnd35e/corpus/compendium/spells/G/Gnome Blight.md; Races of Stone) contains replacement-character corruption (\uFFFD) in description text.',
      'MECHANICS STATUS: corrupted encoding blocks authoritative text parsing.',
      'DATA NEEDED TO UNBLOCK: clean ASCII extraction of Gnome Blight from Races of Stone.'
    ]
  },
  'spells:goldenbarding': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GOLDEN BARDING (docs/dnd35e/corpus/compendium/spells/G/Golden Barding.md; Complete Divine 163; Paladin 1 Conjuration (Creation) [Good], Touch, 1 hour/level): summons glowing golden armor granting mount +4 armor bonus.',
      'Runtime check: no Tier 3 spell artifact exists; special mount barding creation requires composite script.'
    ]
  },
  'spells:goldfinder': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-03): GOLD FINDER (docs/dnd35e/corpus/compendium/spells/G/Gold Finder.md; Dragon Magazine 335; Cleric 1/Sor/Wiz 1 Divination, Personal, 1 min./level): detects presence and direction of gold within 60 ft.',
      'Runtime check: no Tier 3 spell artifact exists; precious metal detection radar requires composite script.'
    ]
  },
  'spells:goldfinger': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GOLDFINGER (docs/dnd35e/corpus/compendium/spells/G/Goldfinger.md; Dragon Magazine 335; Cleric 3/Sor/Wiz 3 Transmutation, Touch, 1 hour/level): transmutes base metal or stone temporarily into solid gold.',
      'Runtime check: no Tier 3 spell artifact exists; temporary precious metal transmutation requires composite script.'
    ]
  },
  'spells:golemimmunity': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f06-03): GOLEM IMMUNITY (docs/dnd35e/corpus/compendium/spells/G/Golem Immunity.md; Dragon Magazine 335; Sor/Wiz 8 Abjuration, Touch, 1 round/level): confers magic immunity resembling a golem, ignoring most magical spells and effects.',
      'Runtime check: no Tier 3 spell artifact exists; construct magic immunity mantle requires composite script.'
    ]
  },
  'spells:golemstrike': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GOLEM STRIKE (docs/dnd35e/corpus/compendium/spells/G/Golem Strike.md; Spell Compendium 106; Sor/Wiz 1 Divination, Swift/Personal, 1 round): allows sneak attacks to deal damage against constructs for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; precision damage construct bypass requires composite script.'
    ]
  },
  'spells:goodberry': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GOODBERRY (docs/dnd35e/corpus/compendium/spells/G/Goodberry.md; Druid 1 Transmutation, Touch, 1 day/level): enchants 2d4 freshly picked berries each curing 1 hp of damage and nourishing for 1 day.',
      'Runtime check: no Tier 3 spell artifact exists; enchanted consumable healing berries require composite script.'
    ]
  },
  'spells:goodhope': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-03): GOOD HOPE (docs/dnd35e/corpus/compendium/spells/G/GOOD HOPE.md; Bard 3 Enchantment (Compulsion) [Mind-Affecting], Medium, 1 min./level): grants subjects +2 morale bonus on attack rolls, damage rolls, saving throws, and checks.',
      'Runtime check: no Tier 3 spell artifact exists; comprehensive morale enhancement bundle requires composite script.'
    ]
  },
  'spells:goodhopeemotionhope': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-03): GOOD HOPE / EMOTION (HOPE) (docs/dnd35e/corpus/compendium/spells/G/Good Hope _ Emotion (hope).md; Bard 3 Enchantment [Mind-Affecting], Medium, 1 min./level): morale blessing granting +2 bonus on attack rolls, saves, and damage.',
      'Runtime check: no Tier 3 spell artifact exists; emotion hope buff variant requires composite script.'
    ]
  },
  'spells:goodluck': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-03): GOOD LUCK (docs/dnd35e/corpus/compendium/spells/G/Good Luck.md; Dragon Magazine 335; Cleric 2/Luck 2 Evocation, Touch, 1 min./level or until discharged): bestows luck reroll or bonus on a single roll.',
      'Runtime check: no Tier 3 spell artifact exists; luck reroll mechanic requires composite script.'
    ]
  },
  'spells:grace': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-03): GRACE (docs/dnd35e/corpus/compendium/spells/G/Grace.md; Dragon Magazine 315 / Spell Compendium 107; Bard 2/Cleric 3 Transmutation, Swift/Personal, 1 round/level): grants +2 enhancement bonus to Dexterity and emanates silvery light.',
      'Runtime check: no Tier 3 spell artifact exists; swift dexterity enhancement and emanation require composite script.'
    ]
  },
  'spells:gracesbysaints': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f06-03): GRACES BY SAINTS (docs/dnd35e/corpus/compendium/spells/G/Graces by Saints.md; Dragon Magazine 350; Cleric 4 Transmutation, Touch, 1 round/level): imparts saintly virtues granting bonuses to Charisma and defenses.',
      'Runtime check: no Tier 3 spell artifact exists; saintly virtue buff requires composite script.'
    ]
  },
  'spells:graftflesh': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GRAFT FLESH (docs/dnd35e/corpus/compendium/spells/G/Graft Flesh.md; Libris Mortis 66; Sor/Wiz 5 Necromancy [Evil], Touch, Instantaneous): attaches an undead or fiendish flesh graft onto a willing subject.',
      'Runtime check: no Tier 3 spell artifact exists; flesh grafting surgical procedure requires composite script.'
    ]
  },
  'spells:graspingwall': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-03): GRASPING WALL (docs/dnd35e/corpus/compendium/spells/G/Grasping Wall.md; Dungeonscape 108; Sor/Wiz 4 Conjuration (Creation), Medium, 1 min./level): animated hands erupt from surface to entangle and pull climbers.',
      'Runtime check: no Tier 3 spell artifact exists; wall entangling hazard requires composite script.'
    ]
  },
  'spells:graspofcthulhu': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f06-03): GRASP OF CTHULHU (docs/dnd35e/corpus/compendium/spells/G/Grasp of Cthulhu.md; Dragon Magazine 324; Cleric 8/Sor/Wiz 8 Transmutation [Evil], Touch, 1 round/level): transforms arms into writhing tentacles with improved grab and constriction.',
      'Runtime check: no Tier 3 spell artifact exists; eldritch tentacle metamorphosis requires composite script.'
    ]
  },
  'spells:gravestrike': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GRAVE STRIKE (docs/dnd35e/corpus/compendium/spells/G/Grave Strike.md; Spell Compendium 107; Cleric 1/Paladin 1 Divination, Swift/Personal, 1 round): enables sneak attacks and critical strikes to damage undead creatures.',
      'Runtime check: no Tier 3 spell artifact exists; undead precision damage bypass requires composite script.'
    ]
  },
  'spells:graybeckoning': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GRAY BECKONING (docs/dnd35e/corpus/compendium/spells/G/Gray Beckoning.md; Dragon Magazine 312; Cleric 4 Necromancy [Evil], Medium, 1 round/level): compels mindless undead in vicinity to swarm and attack targeted victim.',
      'Runtime check: no Tier 3 spell artifact exists; undead redirection beacon requires composite script.'
    ]
  },
  'spells:grayrift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GRAY RIFT (docs/dnd35e/corpus/compendium/spells/G/Gray Rift.md; Dragon Magazine 312; Sor/Wiz 6 Conjuration (Creation), Close, Instantaneous): tears tear into the Gray Waste draining energy and life force.',
      'Runtime check: no Tier 3 spell artifact exists; planar fissure damage requires composite script.'
    ]
  },
  'spells:grease': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-03): GREASE (docs/dnd35e/corpus/compendium/spells/G/Grease.md; Bard 1/Sor/Wiz 1 Conjuration (Creation), Close, 1 round/level): covers 10-ft square or object in slippery grease, forcing Reflex saves or Balance checks to avoid slipping prone.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/grease.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/magic/spells_track_6_3_6_4.test.ts lines 481-498 (spatial_field with slipperyBalanceDc === 15 and resolveSlipperyFloorStepHazard resolving slip and fall prone) and tests/combat/terrain_fields_hazards.test.ts line 439.'
    ]
  },
  'spells:greatelectricbolt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GREAT ELECTRIC BOLT (docs/dnd35e/corpus/compendium/spells/G/Great Electric Bolt.md; Complete Arcane / Oriental Adventures; Wu Jen 4 (Metal), Medium, Instantaneous): 50-ft stroke of lightning dealing 1d6 electricity damage per level.',
      'Runtime check: no Tier 3 spell artifact exists; lightning stroke line blast requires composite script.'
    ]
  },
  'spells:greaterspellname': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Greater (Spell Name) (docs/dnd35e/corpus/compendium/spells/G/Greater (Spell Name).md; Player\'s Handbook 3.5 237) is an index cross-reference heading rather than a playable spell stat block.',
      'MECHANICS STATUS: index typographical artifact carries no class level, casting time, or effect text.',
      'DATA NEEDED TO UNBLOCK: omit from playable catalog or replace with genuine spell extraction.'
    ]
  },
  'spells:greaterstatus': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-03): GREATER STATUS (docs/dnd35e/corpus/compendium/spells/G/GREATER STATUS.md; Book of Exalted Deeds 100 / Spell Compendium 207; Cleric 4 Divination, Touch, 1 hour/level): monitors allies\' condition and permits touch/short range spell delivery through status link.',
      'Runtime check: no Tier 3 spell artifact exists; telemetry monitoring and spell tether require composite script.'
    ]
  },
  'spells:greatwormoftheearth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-03): GREAT WORM OF THE EARTH (docs/dnd35e/corpus/compendium/spells/G/Great Worm of the Earth.md; Dragon Magazine 350; Druid 9 Conjuration (Creation) [Earth], Long, 1 round/level): summons colossal earth worm entity to crush foes and burrow.',
      'Runtime check: no Tier 3 spell artifact exists; colossal earth elemental spawner requires composite script.'
    ]
  },
  'spells:greed': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-03): GREED (docs/dnd35e/corpus/compendium/spells/G/Greed.md; Dragon Magazine 323; Sor/Wiz 3 Enchantment (Compulsion) [Mind-Affecting], Close, 1 round/level): compels victims to covet valuables and drop weapons to gather treasure.',
      'Runtime check: no Tier 3 spell artifact exists; avarice behavioral compulsion requires composite script.'
    ]
  },
  'spells:greenblockade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-03): GREEN BLOCKADE (docs/dnd35e/corpus/compendium/spells/G/Green Blockade.md; Dragon Magazine 326; Druid 2 Conjuration (Creation), Close, 1 min./level): erects dense barrier of tangled thorns blocking movement.',
      'Runtime check: no Tier 3 spell artifact exists; bramble barricade zone requires composite script.'
    ]
  },
  'spells:grimrevenge': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GRIM REVENGE (docs/dnd35e/corpus/compendium/spells/G/Grim Revenge.md; Book of Vile Darkness 96; Sor/Wiz 4 Necromancy [Evil], Medium, Instantaneous): tears off victim\'s hand, dealing damage and animating severed hand into crawling claw attacking owner.',
      'Runtime check: no Tier 3 spell artifact exists; severed limb animation affliction requires composite script.'
    ]
  },
  'spells:groundflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GROUNDFLAME (docs/dnd35e/corpus/compendium/spells/G/Groundflame.md; Dragon Magazine 350; Sor/Wiz 2 Evocation [Fire], Close, 1 round/level): ignites ground trail with burning flames dealing fire damage to crossers.',
      'Runtime check: no Tier 3 spell artifact exists; carpet flame zone requires composite script.'
    ]
  },
  'spells:grounding': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-03): GROUNDING (docs/dnd35e/corpus/compendium/spells/G/Grounding.md; Dragon Magazine 314; Cleric 2/Sor/Wiz 2 Abjuration [Earth], Touch, 10 min./level): grounds electrical attacks, providing electricity resistance 10.',
      'Runtime check: no Tier 3 spell artifact exists; electrical grounding resistance requires composite script.'
    ]
  }
};

const SPELLS_F06_04: Record<string, Spec> = {
  'spells:groundsmoke': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-04): GROUNDSMOKE (docs/dnd35e/corpus/compendium/spells/G/Groundsmoke.md; Dragon Magazine 314; Sor/Wiz 1 Conjuration (Creation), Close, 1 min./level): creates low-hanging smoke cloud providing total concealment at ground level.',
      'Runtime check: no Tier 3 spell artifact exists; low-altitude smoke fog zone requires composite script.'
    ]
  },
  'spells:guardianangel': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN ANGEL (docs/dnd35e/corpus/compendium/spells/G/Guardian Angel.md; Dragon Magazine 350; Cleric 2/Paladin 2 Abjuration, Touch, 1 hour/level or until discharged): wards subject against a fatal blow, instantly negating lethal damage.',
      'Runtime check: no Tier 3 spell artifact exists; death negation contingency ward requires composite script.'
    ]
  },
  'spells:guardianofair': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN OF AIR (docs/dnd35e/corpus/compendium/spells/G/Guardian of Air.md; Magic of Rokugan; Shugenja 6 (Air), Close, 1 round/level): summons aerial spirit entity to defend target and deflect attacks.',
      'Runtime check: no Tier 3 spell artifact exists; air spirit minion requires composite script.'
    ]
  },
  'spells:guardianofearth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN OF EARTH (docs/dnd35e/corpus/compendium/spells/G/Guardian of Earth.md; Magic of Rokugan; Shugenja 6 (Earth), Close, 1 round/level): summons earth spirit creating stone barrier and shielding caster.',
      'Runtime check: no Tier 3 spell artifact exists; earth spirit guardian requires composite script.'
    ]
  },
  'spells:guardianoffire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN OF FIRE (docs/dnd35e/corpus/compendium/spells/G/Guardian of Fire.md; Magic of Rokugan 36; Shugenja 7 (Fire), 10 feet, 1 round/level): calls fire spirit to incinerate oncoming assailants.',
      'Runtime check: no Tier 3 spell artifact exists; fire guardian spirit requires composite script.'
    ]
  },
  'spells:guardianofwater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN OF WATER (docs/dnd35e/corpus/compendium/spells/G/Guardian of Water.md; Magic of Rokugan; Shugenja 6 (Water), Close, 1 round/level): summons water spirit capable of healing and engulfing enemies.',
      'Runtime check: no Tier 3 spell artifact exists; water guardian entity requires composite script.'
    ]
  },
  'spells:guardianspirit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN SPIRIT (docs/dnd35e/corpus/compendium/spells/G/Guardian Spirit.md; Magic of Faer\u00fbn 98; Sor/Wiz 2 Abjuration, Personal, 1 hour/level): invisible spirit alerts caster to approaching threats and prevents surprise.',
      'Runtime check: no Tier 3 spell artifact exists; surprise prevention sentry requires composite script.'
    ]
  },
  'spells:guardianspiritmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-04): GUARDIAN SPIRIT, MASS (docs/dnd35e/corpus/compendium/spells/G/Guardian Spirit, Mass.md; Magic of Faer\u00fbn 98; Sor/Wiz 6 Abjuration, Close, 1 hour/level): links party with invisible warning spirits protecting against flat-footed condition.',
      'Runtime check: no Tier 3 spell artifact exists; party sentry network requires composite script.'
    ]
  },
  'spells:guardiantrumpet': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'SOURCE DEFECT: Guardian Trumpet (docs/dnd35e/corpus/compendium/spells/G/Guardian Trumpet.md; Dragon Magazine 311) is missing the Level stat block field and specifies Range \'-\'.',
      'MECHANICS STATUS: absent class level matrix and invalid range dash block authoritative implementation.',
      'DATA NEEDED TO UNBLOCK: authoritative extraction for Guardian Trumpet.'
    ]
  },
  'spells:guardsandwards': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-04): GUARDS AND WARDS (docs/dnd35e/corpus/compendium/spells/G/Guards and Wards.md; Sor/Wiz 6 Abjuration, 200 ft/level, 2 hours/level): fortifies entire stronghold with fog, locked doors, webs, confusion paths, and magic traps.',
      'Runtime check: no Tier 3 spell artifact exists; compound stronghold defense framework requires composite script.'
    ]
  },
  'spells:guidance': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-04): GUIDANCE (docs/dnd35e/corpus/compendium/spells/G/Guidance.md; Cleric 0/Druid 0 Divination, Touch, 1 min. or until discharged): grants +1 competence bonus on a single attack roll, saving throw, or skill check.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/guidance.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:guidanceoftheavatar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:opposed-checks'],
    ev: [
      'First review (lane spells-f06-04): GUIDANCE OF THE AVATAR (docs/dnd35e/corpus/compendium/spells/G/Guidance of the Avatar.md; Spell Compendium / Faiths & Pantheons; Cleric 2 Divination, Touch, 1 min. or until discharged): grants +20 competence bonus on a single skill check.',
      'Runtime check: no Tier 3 spell artifact exists; massive single-check competence bonus requires composite script.'
    ]
  },
  'spells:guidanceofthewind': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): GUIDANCE OF THE WIND (docs/dnd35e/corpus/compendium/spells/G/Guidance of the Wind.md; Complete Divine; Druid 2 Divination, Personal, 1 min. or until discharged): grants divine assistance guiding a missile projectile past obstacles.',
      'Runtime check: no Tier 3 spell artifact exists; missile flight guidance requires composite script.'
    ]
  },
  'spells:guidedarrow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-04): GUIDED ARROW (docs/dnd35e/corpus/compendium/spells/G/GUIDED ARROW.md; Spell Compendium 108; Ranger 1 Divination, Personal, 1 round): guided arrows ignore non-total cover and concealment.',
      'Runtime check: no Tier 3 spell artifact exists; projectile cover/concealment negation requires composite script.'
    ]
  },
  'spells:guidedshot': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): GUIDED SHOT (docs/dnd35e/corpus/compendium/spells/G/Guided Shot.md; Spell Compendium 108; Ranger 1/Sor/Wiz 1 Divination, Swift/Personal, 1 round): ranged attacks ignore distance penalties and cover less than total cover.',
      'Runtime check: no Tier 3 spell artifact exists; ranged penalty negation requires composite script.'
    ]
  },
  'spells:guidinglightminiatureshandbook': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): GUIDING LIGHT (MINIATURES HANDBOOK) (docs/dnd35e/corpus/compendium/spells/G/Guiding Light (Miniatures Handbook).md; Miniatures Handbook 36; Cleric 1 Evocation [Light], Close, 1 round/level): illuminates foes with light, conferring +2 bonus on ranged attack rolls against them.',
      'Runtime check: no Tier 3 spell artifact exists; illuminated ranged attack targeting requires composite script.'
    ]
  },
  'spells:guidinglightspellcompendium': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): GUIDING LIGHT (SPELL COMPENDIUM) (docs/dnd35e/corpus/compendium/spells/G/Guiding Light (Spell Compendium).md; Spell Compendium 108; Cleric 1 Evocation [Light], Close, 1 round/level): highlights creatures with light, canceling concealment and granting +2 on ranged attack rolls.',
      'Runtime check: no Tier 3 spell artifact exists; tactical target illumination requires composite script.'
    ]
  },
  'spells:guidingstar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-04): GUIDING STAR (docs/dnd35e/corpus/compendium/spells/G/Guiding Star.md; Spell Compendium 108; Ranger 2/Sor/Wiz 3 Divination, Personal, 2 hours/level): caster intuitively knows direction and distance to designated origin beacon.',
      'Runtime check: no Tier 3 spell artifact exists; navigational beacon tracking requires composite script.'
    ]
  },
  'spells:guiseofthespiritrealms': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f06-04): GUISE OF THE SPIRIT REALMS (docs/dnd35e/corpus/compendium/spells/G/Guise of the Spirit Realms.md; Dragon Magazine 350; Shugenja 3 Illusion (Glamer), Personal, 10 min./level): obscures spiritual essence and aligns aura with ethereal plane.',
      'Runtime check: no Tier 3 spell artifact exists; spirit aura cloaking requires composite script.'
    ]
  },
  'spells:gulletoffire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): GULLET OF FIRE (docs/dnd35e/corpus/compendium/spells/G/Gullet of Fire.md; Dragon Magazine 350; Sor/Wiz 4 Evocation [Fire], Personal, 1 round/level): allows caster to breathe cones of searing fire on subsequent rounds.',
      'Runtime check: no Tier 3 spell artifact exists; multi-round breath weapon buff requires composite script.'
    ]
  },
  'spells:gustofwind': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f06-04): GUST OF WIND (docs/dnd35e/corpus/compendium/spells/G/Gust of Wind.md; Druid 2/Sor/Wiz 2 Evocation [Air], 60-ft line, 1 round): powerful blast of wind knocking down small creatures and blowing away vapors.',
      'Runtime check: no Tier 3 spell artifact exists; wind line force dispersion requires composite script.'
    ]
  },
  'spells:gutsnake': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): GUTSNAKE (docs/dnd35e/corpus/compendium/spells/G/Gutsnake.md; Spell Compendium 108; Sor/Wiz 3 Conjuration (Creation), Personal, 1 round/level): 10-ft tentacle snake emerges from stomach striking and grappling foes.',
      'Runtime check: no Tier 3 spell artifact exists; visceral appendage weapon requires composite script.'
    ]
  },
  'spells:gutwrench': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): GUTWRENCH (docs/dnd35e/corpus/compendium/spells/G/Gutwrench.md; Book of Vile Darkness 97; Sor/Wiz 2 Necromancy [Evil], Close, Instantaneous): rips internal organs dealing 4d6 damage and granting caster temporary hit points.',
      'Runtime check: no Tier 3 spell artifact exists; organ rending and vitality absorption require composite script.'
    ]
  },
  'spells:haboob': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'SOURCE DEFECT: Haboob (docs/dnd35e/corpus/compendium/spells/H/Haboob.md; Sandstorm 117) is missing the Level stat block field.',
      'MECHANICS STATUS: absent class level matrix blocks spellbook integration and slot allocation.',
      'DATA NEEDED TO UNBLOCK: authoritative Level line extraction for Haboob.'
    ]
  },
  'spells:haelynsbow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): HAELYN\'S BOW (docs/dnd35e/corpus/compendium/spells/H/Haelyn\'s Bow.md; Birthright; Cleric 4 Evocation, Touch, 1 round/level): enchants longbow to fire glowing arrows of pure force.',
      'Runtime check: no Tier 3 spell artifact exists; radiant force missile enchantment requires composite script.'
    ]
  },
  'spells:hailofectoplasm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAIL OF ECTOPLASM (docs/dnd35e/corpus/compendium/spells/H/Hail of Ectoplasm.md; Ghostwalk 54; Sor/Wiz 4 Conjuration (Creation) [Ectomancy], Medium, Instantaneous): storm of hardened ectoplasmic hail dealing bludgeoning damage.',
      'Runtime check: no Tier 3 spell artifact exists; ectoplasmic barrage requires composite script.'
    ]
  },
  'spells:hailofstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAIL OF STONE (docs/dnd35e/corpus/compendium/spells/H/Hail of Stone.md; Spell Compendium 110; Sor/Wiz 1 Conjuration (Creation) [Earth], Medium, Instantaneous): raining stones deal 1d4 damage/level (max 5d4) with no saving throw.',
      'Runtime check: no Tier 3 spell artifact exists; unavoidable stone hail burst requires composite script.'
    ]
  },
  'spells:hailstones': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAILSTONES (docs/dnd35e/corpus/compendium/spells/H/Hailstones.md; Spell Compendium 110; Sor/Wiz 3 Evocation [Cold], Medium, Instantaneous): fires multiple frigid hailstone touch attacks dealing 5d6 cold damage each.',
      'Runtime check: no Tier 3 spell artifact exists; multi-projectile cold touch attack requires composite script.'
    ]
  },
  'spells:hallow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-04): HALLOW (docs/dnd35e/corpus/compendium/spells/H/Hallow.md; Cleric 5/Druid 5 Evocation [Good], Touch, 1 year): consecrates ground with permanent magic circle against evil and fixes an additional beneficial spell to the site.',
      'Runtime check: no Tier 3 spell artifact exists; consecrated site ward framework requires composite script.'
    ]
  },
  'spells:hallucinatoryterrain': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f06-04): HALLUCINATORY TERRAIN (docs/dnd35e/corpus/compendium/spells/H/Hallucinatory Terrain.md; Bard 4/Sor/Wiz 4 Illusion (Glamer), Long, 2 hours/level): disguises natural terrain features as other environment types.',
      'Runtime check: no Tier 3 spell artifact exists; regional environmental illusion requires composite script.'
    ]
  },
  'spells:haloofsand': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f06-04): HALO OF SAND (docs/dnd35e/corpus/compendium/spells/H/Halo of Sand.md; Sandstorm 117; Druid 2/Ranger 2 Abjuration [Earth], Personal, 10 min./level): swirling sand shield grants deflection bonus to AC from +1 to +4.',
      'Runtime check: no Tier 3 spell artifact exists; swirling sand deflection shield requires composite script.'
    ]
  },
  'spells:halt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HALT (docs/dnd35e/corpus/compendium/spells/H/Halt.md; PHB II 114; Sor/Wiz 3 Transmutation, Close, 1 round): immediately arrests movement of target creature for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; kinetic motion arrest condition requires composite script.'
    ]
  },
  'spells:haltdeathless': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HALT DEATHLESS (docs/dnd35e/corpus/compendium/spells/H/Halt Deathless.md; Book of Exalted Deeds 100; Sanctified 3, Touch, 1 round/level): immobilizes up to three deathless creatures.',
      'Runtime check: no Tier 3 spell artifact exists; deathless immobilization condition requires composite script.'
    ]
  },
  'spells:haltundead': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HALT UNDEAD (docs/dnd35e/corpus/compendium/spells/H/Halt Undead.md; Sor/Wiz 3 Necromancy, Medium, 1 round/level): immobilizes up to three undead creatures (non-intelligent get no save).',
      'Runtime check: no Tier 3 spell artifact exists; undead paralysis condition requires composite script.'
    ]
  },
  'spells:hamatulabarbs': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAMATULA BARBS (docs/dnd35e/corpus/compendium/spells/H/Hamatula Barbs.md; Spell Compendium 110; Cleric 3 Transmutation, Touch, 10 min./level): sprouts devilish thorns dealing 1d8 slashing damage to attackers striking with natural weapons or grappling.',
      'Runtime check: no Tier 3 spell artifact exists; retaliatory grapple thorns require composite script.'
    ]
  },
  'spells:hammerfist': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAMMERFIST (docs/dnd35e/corpus/compendium/spells/H/Hammerfist.md; Dragon Magazine 314; Cleric 1/Sor/Wiz 1 Transmutation, Touch, 1 round/level): hardens fists to stone dealing 1d8 lethal bludgeoning damage on unarmed strikes.',
      'Runtime check: no Tier 3 spell artifact exists; unarmed strike damage scaling requires composite script.'
    ]
  },
  'spells:hammerofrighteousness': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAMMER OF RIGHTEOUSNESS (docs/dnd35e/corpus/compendium/spells/H/Hammer of Righteousness.md; Book of Exalted Deeds 100; Sanctified 3, Medium, Instantaneous): warhammer of pure force dealing 1d6 force damage/level (1d8/level vs evil).',
      'Runtime check: no Tier 3 spell artifact exists; moral alignment scaling force projectile requires composite script.'
    ]
  },
  'spells:handclap': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HANDCLAP (docs/dnd35e/corpus/compendium/spells/H/Handclap.md; Dragon Magazine 317; Sor/Wiz 1 Evocation [Sonic], Close, Instantaneous): resonant acoustic boom deafens targets in area for 1d4 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; sonic deafening burst requires composite script.'
    ]
  },
  'spells:handfang': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HANDFANG (docs/dnd35e/corpus/compendium/spells/H/Handfang.md; Serpent Kingdoms 156; Druid 1 Transmutation, Touch, 1 round/level): creates biting fang maw on palm delivering 1d8 damage plus venom.',
      'Runtime check: no Tier 3 spell artifact exists; palm natural weapon and venom delivery require composite script.'
    ]
  },
  'spells:handfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HANDFIRE (docs/dnd35e/corpus/compendium/spells/H/Handfire.md; Magic of Faer\u00fbn 99; Cleric 1 Evocation, Touch, Instantaneous): blue flames on hand deal fire damage to foes or heal damage on willing subjects.',
      'Runtime check: no Tier 3 spell artifact exists; bivalent healing/harming touch requires composite script.'
    ]
  },
  'spells:handofdivinity': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f06-04): HAND OF DIVINITY (docs/dnd35e/corpus/compendium/spells/H/Hand of Divinity.md; Magic of Faer\u00fbn 99; Cleric 2 Evocation, Touch, 1 min./level): grants +2 sacred or profane bonus on all saving throws to worshipper of same deity.',
      'Runtime check: no Tier 3 spell artifact exists; patron-aligned saving throw bonus requires composite script.'
    ]
  },
  'spells:handofthefaithfulhandoftorm': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HAND OF THE FAITHFUL / HAND OF TORM (docs/dnd35e/corpus/compendium/spells/H/Hand of the Faithful _ Hand of Torm.md; Magic of Faer\u00fbn 99; Cleric 5 Evocation [Force], Touch, 1 hour/level): creates stationary 10-ft radius force ward stunning enemies while permitting passage to allies and deity faithful.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/hand_of_the_faithful.json exists in repo.',
      'Live-pipeline verified in tests/dnd35e/magic/spells_track_6_1_6_2.test.ts lines 688-715 (executeDnD35eSpellCast for hand_of_the_faithful, turn start triggers inside 10-ft ward, stunning enemies while sparing allies/deity worshippers).'
    ]
  },
  'spells:handofthesorcererking': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HAND OF THE SORCERER-KING (docs/dnd35e/corpus/compendium/spells/H/Hand of the Sorcerer-King.md; Dark Sun 3.5; Wizard 6 Necromancy [Evil], Touch, 1 round/level): skeletal hand grabs throat, choking victim and draining life force.',
      'Runtime check: no Tier 3 spell artifact exists; necromantic strangulation requires composite script.'
    ]
  },
  'spells:handsofcolubra': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:conditions'],
    ev: [
      'First review (lane spells-f06-04): HANDS OF COLUBRA (docs/dnd35e/corpus/compendium/spells/H/Hands of Colubra.md; Serpent Kingdoms 156; Sor/Wiz 4 Transmutation, Personal, 1 round/level): hands transform into serpents granting two bite attacks delivering poison.',
      'Runtime check: no Tier 3 spell artifact exists; serpent limb natural attacks require composite script.'
    ]
  },
  'spells:hardening': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-04): HARDENING (docs/dnd35e/corpus/compendium/spells/H/Hardening.md; Spell Compendium 111; Sor/Wiz 6 Transmutation, Touch, Permanent): permanently increases hardness of target object by 1 per 2 caster levels.',
      'Runtime check: no Tier 3 spell artifact exists; permanent object hardness increase requires composite script.'
    ]
  },
  'spells:harm': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HARM (docs/dnd35e/corpus/compendium/spells/H/Harm.md; Cleric 6 Necromancy, Touch, Instantaneous): inflicts 10 points of damage per level (max 150), reducing subject to no less than 1 hit point.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/harm.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:harmgreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HARM, GREATER (docs/dnd35e/corpus/compendium/spells/H/Harm, Greater.md; Dragon Magazine 304; Cleric 9 Necromancy, Touch, Instantaneous): deals 15 points of damage per level (max 300) leaving subject at minimum 1 hit point.',
      'Runtime check: no Tier 3 spell artifact exists; greater damage cap harm variant requires composite script.'
    ]
  },
  'spells:harmmassdragonmagazine304': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HARM, MASS (DRAGON MAGAZINE 304) (docs/dnd35e/corpus/compendium/spells/H/Harm, Mass (Dragon Magazine 304).md; Dragon Magazine 304; Cleric 9 Necromancy, Close, Instantaneous): mass harm spell affecting one creature/level within 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target harm variant requires composite script.'
    ]
  },
  'spells:harmmassheroesofhorror': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f06-04): HARM, MASS (HEROES OF HORROR) (docs/dnd35e/corpus/compendium/spells/H/Harm, Mass (Heroes of Horror).md; Heroes of Horror 130; Cleric 9 Necromancy, Close, Instantaneous): mass harm spell inflicting negative energy damage on multiple targets.',
      'Runtime check: no Tier 3 spell artifact exists; heroes of horror mass harm variant requires composite script.'
    ]
  },
  'spells:harmonicchorus': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f06-04): HARMONIC CHORUS (docs/dnd35e/corpus/compendium/spells/H/Harmonic Chorus.md; Spell Compendium 111; Bard 2 Enchantment (Compulsion) [Mind-Affecting], Close, Concentration up to 1 round/level): harmonizes with ally to grant +2 morale bonus to caster level and +1 to spell save DCs.',
      'Runtime check: no Tier 3 spell artifact exists; caster level and DC boosting chorus requires composite script.'
    ]
  }
};

emitLane('spells-f06-03', SPELLS_F06_03);
emitLane('spells-f06-04', SPELLS_F06_04);
