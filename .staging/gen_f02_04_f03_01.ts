import fs from 'fs';

interface InputRow {
  entryId: string;
  sourcePath: string;
  sourceBlob: string;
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
  gaps: string[];
  ev: string;
  conf?: 'high' | 'medium' | 'low';
}

const familyFps = JSON.parse(fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')) as Record<string, string>;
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

function loadInputs(lane: string): InputRow[] {
  return fs
    .readFileSync(`.staging/lanes/${lane}.input.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as InputRow);
}

function buildFp(fams: string[]): string {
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
  const inputs = loadInputs(lane);
  if (Object.keys(specs).length !== inputs.length) {
    throw new Error(`${lane}: spec count ${Object.keys(specs).length} !== input count ${inputs.length}`);
  }
  const outLines: string[] = [];
  for (const inp of inputs) {
    const spec = specs[inp.entryId];
    if (!spec) throw new Error(`${lane}: missing spec for ${inp.entryId}`);
    for (const g of spec.gaps) {
      if (!validGapIds.has(g)) throw new Error(`${lane}/${inp.entryId}: unknown gapId ${g}`);
    }
    const row = {
      entryId: inp.entryId,
      mechanicFamilies: spec.fams,
      readiness: spec.readiness,
      reviewedSourceBlob: inp.sourceBlob,
      reviewedRuntimeFingerprint: buildFp(spec.fams),
      primitiveGapIds: spec.gaps,
      evidence: [spec.ev],
      confidence: spec.conf ?? 'high',
      reviewStatus: 'complete'
    };
    outLines.push(JSON.stringify(row));
  }
  fs.mkdirSync('docs/dnd35e/corpus/catalogue/audit/lane-patches', { recursive: true });
  fs.writeFileSync(`docs/dnd35e/corpus/catalogue/audit/lane-patches/${lane}.jsonl`, outLines.join('\n') + '\n');
  console.log(`Wrote ${lane}.jsonl (${outLines.length} rows)`);
}

const f0204: Record<string, Spec> = {
  'spells:detecttaint': {
    readiness: 'cartridge-primitive-missing',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'combat:immunities-resistances'],
    gaps: ['cartridge:taint-subsystem', 'cartridge:feat-granted-sense-activation-and-overlay'],
    ev: 'First review (lane spells-f02-04): DETECT TAINT (docs/dnd35e/corpus/compendium/spells/D/Detect Taint.md; Heroes of Horror 128/OA 101; Divination, V/S, 60-ft cone emanation, Conc up to 10 min/CL, None, SR No): 3-round progressive concentration scan detecting taint presence, creature/object aura counts, strength, and location. Requires missing D&D taint subsystem plus active cone sense projection.'
  },
  'spells:detectthoughts': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'combat:saving-throws', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:feat-granted-sense-activation-and-overlay', 'cartridge:concentration-maintenance-damage-pipeline'],
    ev: 'First review (lane spells-f02-04): DETECT THOUGHTS (docs/dnd35e/corpus/compendium/spells/D/Detect Thoughts.md; PHB Brd/Sor/Wiz 2 Divination [Mind-Affecting], V/S/F/DF, 60-ft cone emanation, Conc up to 1 min/CL, Will negates, SR No): 3-round cone concentration scan reading conscious Int scores and surface thoughts. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/detect_thoughts.json` models an inert caster `ruleKey: "detect_thoughts_active"` plus +4 Sense Motive insight bonus with zero cone-scan/concentration consumers or live cast tests (`declared-only`).'
  },
  'spells:detectundead': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:feat-granted-sense-activation-and-overlay'],
    ev: 'First review (lane spells-f02-04): DETECT UNDEAD (docs/dnd35e/corpus/compendium/spells/D/Detect Undead.md; PHB Clr/Pal/Sor/Wiz 1 Divination, V/S/M/DF, 60-ft cone emanation, Conc up to 1 min/CL, None, SR No): 3-round progressive concentration scan revealing undead presence, aura count, strength by HD, and pinpoint locations.'
  },
  'spells:detectvestige': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:feat-granted-sense-activation-and-overlay'],
    ev: 'First review (lane spells-f02-04): DETECT VESTIGE (docs/dnd35e/corpus/compendium/spells/D/Detect Vestige.md; Tome of Magic 71 Divination, V/S/DF, 60-ft cone emanation, Conc up to 1 min/CL, None, SR No): 3-round progressive concentration scan revealing active Pact Magic vestige bindings and vestige strength/identity.'
  },
  'spells:detectviolence': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:feat-granted-sense-activation-and-overlay'],
    ev: 'First review (lane spells-f02-04): DETECT VIOLENCE (docs/dnd35e/corpus/compendium/spells/D/Detect Violence.md; Dragon 323 Divination, V/S/DF, 60-ft cone emanation, Conc up to 1 rd/CL, None, SR No): 3-round cone concentration scan reading residual violence auras from the past 1 month/CL.'
  },
  'spells:detectward': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DETECT WARD (docs/dnd35e/corpus/compendium/spells/D/Detect Ward.md; Rokugan Secrets of the Scorpion 78 Shu 2 Divination): body is truncated mid-sentence ("specific energies used in") and contaminated by concatenated Kalamar spell Deterrence (`source-blocked`).'
  },
  'spells:detectweaponry': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:feat-granted-sense-activation-and-overlay'],
    ev: 'First review (lane spells-f02-04): DETECT WEAPONRY (docs/dnd35e/corpus/compendium/spells/D/Detect Weaponry.md; Cityscape 66 Divination, V/S, 60-ft cone emanation, Conc up to 1 min/CL, None, SR No): concentration cone revealing concealed or carried weapons.'
  },
  'spells:detonate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DETONATE (docs/dnd35e/corpus/compendium/spells/D/Detonate.md; PHB II 109 Evocation [Death, Fire], V/S/M, Medium, One creature, Instantaneous, Fort partial, SR Yes): slays target on failed Fort save and triggers a secondary 20-ft-radius fire explosion dealing 1d6/CL fire damage (max 20d6, Ref half).'
  },
  'spells:detoxify': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'combat:immunities-resistances'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DETOXIFY (docs/dnd35e/corpus/compendium/spells/D/Detoxify.md; Eberron Campaign Setting 110 Conjuration (Healing), V/S/DF, 30 ft, 30-ft spread, Instantaneous & 10 min/CL, Will object, SR Yes object): neutralizes active venoms and toxins on creatures and objects in a 30-ft burst and suppresses ongoing poison effects.'
  },
  'spells:devastateundead': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-targeting', 'combat:saving-throws', 'abilities:ability-scores-hp'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DEVASTATE UNDEAD (docs/dnd35e/corpus/compendium/spells/D/Devastate Undead.md; Lords of Darkness 186 Necromancy, V/S/F disruption weapon, Close, Undead in 30-ft span, Instantaneous, Fort negates, SR Yes): destroys targeted undead up to CL HD on failed Fort save and grants caster temporary HP per destroyed undead.'
  },
  'spells:devastatingsmite': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'divine:turning-domain-powers'],
    gaps: ['cartridge:sustained-weapon-damage-riders'],
    ev: 'First review (lane spells-f02-04): DEVASTATING SMITE (docs/dnd35e/corpus/compendium/spells/D/Devastating Smite.md; Forge of War 113 Transmutation, V/S/DF, Swift, Touch, 1 rd or until discharged, Will harmless, SR Yes): doubles bonus damage on the target’s next smite attack (expended even if that attack misses).'
  },
  'spells:devastationofstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DEVASTATION OF STONE (docs/dnd35e/corpus/compendium/spells/D/Devastation of Stone.md; Magic of Rokugan 30 Shu 8 Earth Evocation, V/S/DF, 1 min, Medium, 50x50-ft square 100 ft high, 1 rd/2 CL, See text, SR Yes): triggers sustained outdoor stone avalanche/crush across a rectangular battlefield footprint.'
  },
  'spells:devilblight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    gaps: ['cartridge:delivery-and-temporal-spell-damage-conditions'],
    ev: 'First review (lane spells-f02-04): DEVIL BLIGHT (docs/dnd35e/corpus/compendium/spells/D/Devil Blight.md; Planar Handbook 97/SpC 64 Transmutation, V/S/DF, Close, Living creature, Instantaneous or 1d6 rds, None or Will partial, SR Yes and No): deals 2d6 no-save damage to lawful evil creatures and inflicts 1d6-round confusion + recurring 2d6/rd (bypassing SR) on baatezu.'
  },
  'spells:devilsego': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DEVIL\'S EGO (docs/dnd35e/corpus/compendium/spells/D/DEVIL\'S EGO.md; SRD FC2 scrape): corrupted spell-index page dump listing Cleric 9 / Range 20 ft with Diabolic domain summary lines and concatenated Righteous Exile, Bind to Hell, and Denounce text (`source-blocked`).'
  },
  'spells:devilseye': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DEVIL\'S EYE (docs/dnd35e/corpus/compendium/spells/D/DEVIL\'S EYE.md; SRD FC2 scrape): corrupted spell-index page dump identical to DEVIL\'S EGO with no own stats or spell body (`source-blocked`).'
  },
  'spells:diamondspray': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIAMOND SPRAY (docs/dnd35e/corpus/compendium/spells/D/Diamond Spray.md; BoED 96 Sanctified 4 Evocation [Good], V/S/M, 60-ft cone burst, Instantaneous, Ref half, SR Yes): dazzles evil creatures for 2d6 rounds (no save) and deals 1d6/CL damage (max 10d6, Ref half) strictly to evil targets.'
  },
  'spells:diamondsteel': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:immunities-resistances', 'magic:spell-duration-components'],
    gaps: ['cartridge:spell-material-focus-enforcement'],
    ev: 'First review (lane spells-f02-04): DIAMONDSTEEL (docs/dnd35e/corpus/compendium/spells/D/Diamondsteel.md; Dragon 275/SpC 64 Transmutation, V/S/M 50 gp diamond dust, Touch, Suit of metal armor, 1 rd/CL, Will object, SR Yes): imbues touched metal armor with DR (armor AC bonus / 2)/adamantine and requires 50 gp material cost enforcement.'
  },
  'spells:dictum': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'combat:saving-throws', 'creatures:summons-companions'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f02-04): DICTUM (docs/dnd35e/corpus/compendium/spells/D/Dictum.md; PHB Clr/Law 7 Evocation [Lawful, Sonic], V, 40-ft burst, Instantaneous, None or Will negates, SR Yes): applies cumulative HD-tiered deafened/slowed/paralyzed/killed effects to nonlawful creatures and banishes nonlawful extraplanar foes on Will -4. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dictum.json` uses `range: "personal"` (vs 40 ft), omits CL-relative HD tiers for deafened/paralyzed/killed and home-plane Will -4 check, and has zero live cast tests (`declared-only`).'
  },
  'spells:dimensionalanchor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'spatial:movement-reach', 'combat:immunities-resistances'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f02-04): DIMENSIONAL ANCHOR (docs/dnd35e/corpus/compendium/spells/D/Dimensional Anchor.md; PHB Sor/Wiz/Clr 4 Abjuration, V/S, Medium, Ray, 1 min/CL, None, SR Yes object): ranged touch ray encasing target in an emerald field blocking all teleportation and extradimensional movement for 1 min/CL.'
  },
  'spells:dimensionallock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:movement-reach', 'combat:immunities-resistances'],
    gaps: ['cartridge:aoe-emanation-support', 'cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f02-04): DIMENSIONAL LOCK (docs/dnd35e/corpus/compendium/spells/D/Dimensional Lock.md; PHB Clr/Sor/Wiz 8 Abjuration, V/S, Medium, 20-ft-radius emanation, 1 day/CL, None, SR Yes): creates a static 20-ft barrier zone completely blocking planar and teleportation transit.'
  },
  'spells:dimensionaltether': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:immunities-resistances'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f02-04): DIMENSIONAL TETHER (docs/dnd35e/corpus/compendium/spells/D/Dimensional Tether.md; Planescape Magic 20 Abjuration, V/S/M, Close, One willing creature, 1 hr/CL, No, SR No): anchors willing subject like dimensional anchor while allowing 5-ft probe and forced backtrack through portals.'
  },
  'spells:dimensiondoor': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'console:entity-displacement-kernel', 'combat:action-economy'],
    gaps: ['console:multi-entity-displacement-transaction'],
    ev: 'First review (lane spells-f02-04): DIMENSION DOOR (docs/dnd35e/corpus/compendium/spells/D/Dimension Door.md; PHB Brd/Sor/Wiz 4 Conjuration [Teleportation], V, Long, You & touched objects/willing creatures, Instantaneous, None/Will object, SR No/Yes object): long-range instantaneous spatial teleportation ending remaining turn actions with 1 willing Medium creature/3 CL transport and solid-obstruction shunt damage. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dimension_door.json` only attaches inert `dimension_door_active` ruleOverride tag with zero spatial displacement, passenger transfer, shunt logic, turn-end lock, or tests (`declared-only`).'
  },
  'spells:dimensiondoorgreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIMENSION DOOR, GREATER (docs/dnd35e/corpus/compendium/spells/D/Dimension Door Greater.md; SpC 64 Conjuration [Teleportation]): missing `Level:` header, blank SR (`---`), and body states "No description available." (`source-blocked`).'
  },
  'spells:dimensionhop': {
    readiness: 'console-primitive-missing',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'console:entity-displacement-kernel', 'combat:saving-throws'],
    gaps: ['console:multi-entity-displacement-transaction'],
    ev: 'First review (lane spells-f02-04): DIMENSION HOP (docs/dnd35e/corpus/compendium/spells/D/Dimension Hop.md; PHB II 110 Conjuration [Teleportation], V, Touch, Creature touched, Instantaneous, Will negates, SR Yes): forces touched creature into short-range unoccupied-tile teleportation (5 ft/2 CL) within LoS. Blocked by Console multi-entity displacement primitive.'
  },
  'spells:dimensionjumper': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIMENSION JUMPER (docs/dnd35e/corpus/compendium/spells/D/Dimension Jumper.md; Complete Mage 102): reports "No description available." in Description section with blank SR (`---`) and body merged into Duration header (`source-blocked`).'
  },
  'spells:dimensionjumpergreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIMENSION JUMPER, GREATER (docs/dnd35e/corpus/compendium/spells/D/Dimension Jumper Greater.md; Complete Mage 102): missing `Level:` header, `Range: -`, missing Target/Area, blank SR (`---`), and "No description available." (`source-blocked`).'
  },
  'spells:dimensionleap': {
    readiness: 'console-primitive-missing',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'console:entity-displacement-kernel'],
    gaps: ['console:multi-entity-displacement-transaction'],
    ev: 'First review (lane spells-f02-04): DIMENSION LEAP (docs/dnd35e/corpus/compendium/spells/D/Dimension Leap.md; Magic of Eberron 95 Conjuration [Teleportation], V, 10 ft/CL, Instantaneous, None, SR No): instantaneous self-teleport in 10-ft increments requiring Console grid displacement execution.'
  },
  'spells:dimensionrift': {
    readiness: 'console-primitive-missing',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'console:entity-displacement-kernel'],
    gaps: ['console:multi-entity-displacement-transaction', 'cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f02-04): DIMENSION RIFT (docs/dnd35e/corpus/compendium/spells/D/Dimension Rift.md; Dragon 330 30 Conjuration [Teleportation], V, Long, Variable, None/Will object): risky planar-wall shortcut teleport requiring Console spatial displacement and planar transit hazard resolution.'
  },
  'spells:dimensionshuffle': {
    readiness: 'console-primitive-missing',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'console:entity-displacement-kernel', 'combat:saving-throws'],
    gaps: ['console:multi-entity-displacement-transaction'],
    ev: 'First review (lane spells-f02-04): DIMENSION SHUFFLE (docs/dnd35e/corpus/compendium/spells/D/Dimension Shuffle.md; PHB II 110 Conjuration [Teleportation], V, Close, 1 creature/CL no two >30 ft apart, Instantaneous, Will negates, SR Yes): simultaneously swaps/relocates multiple creatures on grid via atomic multi-entity displacement.'
  },
  'spells:dimensionstep': {
    readiness: 'console-primitive-missing',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'console:entity-displacement-kernel', 'combat:saving-throws'],
    gaps: ['console:multi-entity-displacement-transaction'],
    ev: 'First review (lane spells-f02-04): DIMENSION STEP (docs/dnd35e/corpus/compendium/spells/D/Dimension Step.md; PHB II 110 Conjuration [Teleportation], V/S, Close, 1 willing creature/3 CL in 30-ft span, Instantaneous, Fort harmless, SR Yes harmless): simultaneously teleports multiple willing allies across battlefield.'
  },
  'spells:diminishbreathweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:special-attacks-breath', 'combat:saving-throws'],
    gaps: ['cartridge:breath-cooldown-sign-adjustment'],
    ev: 'First review (lane spells-f02-04): DIMINISH BREATH WEAPON (docs/dnd35e/corpus/compendium/spells/D/Diminish Breath Weapon.md; Dragons of Faerun 114 Transmutation, V/S, Close, One creature, 10 min/CL, Will negates, SR Yes): reduces target’s breath weapon damage dice by CL (minimum 1 die).'
  },
  'spells:diminishplants': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIMINISH PLANTS (docs/dnd35e/corpus/compendium/spells/D/Diminish Plants.md; PHB Drd/Rgr 3 Transmutation, V/S/DF, Long/Medium terrain modes, Instantaneous, None, SR No): prunes overgrown vegetation in long-range area or blights plant growth.'
  },
  'spells:diminishundead': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws', 'divine:turning-domain-powers', 'state:stat-dag-projection'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIMINISH UNDEAD (docs/dnd35e/corpus/compendium/spells/D/Diminish Undead.md; Ravenloft VRA v1 28 Necromancy, V/S/F, Medium, One undead, 1 min/2 CL, Will negates, SR Yes): applies -1 sacred save penalty and -3 sacred penalty to turn resistance (turn resistance modifier target is not yet projected in stat DAG).'
  },
  'spells:dimmak': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'combat:immunities-resistances'],
    gaps: ['cartridge:taint-subsystem'],
    ev: 'First review (lane spells-f02-04): DIM MAK (docs/dnd35e/corpus/compendium/spells/D/Dim Mak.md; Rokugan Bloodspeakers 41 Maho-Tsukai 1 Transmutation, S, Touch, 1 creature, Instantaneous, Fort half, SR Yes): touch deals 1d12 + CL (Fort half) and scales multi-touch attacks, DC, and weapon channeling from sacrificed Tainted creatures.'
  },
  'spells:dimvision': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'combat:conditions', 'combat:attack-resolution'],
    gaps: ['cartridge:feat-granted-sense-activation-and-overlay'],
    ev: 'First review (lane spells-f02-04): DIM VISION (docs/dnd35e/corpus/compendium/spells/D/Dim Vision.md; Diablo II 39 Transmutation [Curse], V/S, Medium, One creature, 1 min/CL, Fort negates, SR Yes): caps target vision (even darkvision) to 5 ft and imposes -2 penalty on attacks within range.'
  },
  'spells:dinosaurstampede': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DINOSAUR STAMPEDE (docs/dnd35e/corpus/compendium/spells/D/Dinosaur Stampede.md; Dragon 292/SpC 64 Evocation [Force], V/S/M, Medium, 20-ft-radius spread, 1 rd/CL, Ref half, SR Yes): recurring 1d12 + CL force stampede (max +20) excluding creatures >10 ft above ground.'
  },
  'spells:direhunger': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:attack-resolution', 'creatures:templates'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIRE HUNGER (docs/dnd35e/corpus/compendium/spells/D/Dire Hunger.md; Dragon 292/SpC 65 Transmutation, V/S, Close, One living creature, 1 rd/CL, Fort negates, SR Yes): grants temporary bite natural attack and compulsion forcing target to bite nearby creatures.'
  },
  'spells:direreincarnation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'creatures:templates', 'console:corpse-lifecycle'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DIRE REINCARNATION (docs/dnd35e/corpus/compendium/spells/D/Dire Reincarnation.md; Dungeon 100 Web Enhancement Transmutation, V/S/M/DF, 1 hour, Dead creature, Instantaneous, None, SR Yes harmless): revives corpse dead <=1 month/CL via d% dire animal form physical stat swap.'
  },
  'spells:dirgeofdiscord': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:concentration-maintenance-damage-pipeline'],
    ev: 'First review (lane spells-f02-04): DIRGE OF DISCORD (docs/dnd35e/corpus/compendium/spells/D/Dirge of Discord.md; CAdv 145/SpC 66 Brd 3 Enchantment [Evil, Mind-Affecting], V/S/M, Close, 20-ft spread, Conc + 1 rd/CL, Will negates, SR Yes): concentration aura imposing -4 attacks/Dex, -50% speed, and spell failure/Concentration penalty.'
  },
  'spells:disanimate': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISANIMATE (docs/dnd35e/corpus/compendium/spells/D/Disanimate.md; Dragon 304 36 Necromancy, V/S, Touch, Undead or construct touched, Instantaneous, Will partial, SR Yes): destroys touched undead or construct on failed Will save or deals 3d6 + CL damage on success.'
  },
  'spells:disarm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:opposed-checks', 'console:entity-displacement-kernel'],
    gaps: ['cartridge:maneuver-state-orchestration', 'console:multi-entity-displacement-transaction'],
    ev: 'First review (lane spells-f02-04): DISARM (docs/dnd35e/corpus/compendium/spells/D/Disarm.md; Magic Books of Faerun Evocation [Force], V/S, Close, One object <=50 lb, Instantaneous, None, SR No): ranged force disarm using CL + Int/Cha without AoO and weight-scaled object knockback (5–40 ft).'
  },
  'spells:discernbloodline': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISCERN BLOODLINE (docs/dnd35e/corpus/compendium/spells/D/Discern Bloodline.md; RoD 165 Divination, V/S/M, Close, 1 creature/rd, Conc up to 1 rd/CL, Will negates, SR Yes): concentration scan revealing creature race and inherited templates per round.'
  },
  'spells:discernlies': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks', 'magic:metamagic-concentration-dispel', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISCERN LIES (docs/dnd35e/corpus/compendium/spells/D/Discern Lies.md; PHB Clr 4 Divination, V/S/DF, Close, 1 creature/CL in 30-ft span, Conc up to 1 rd/CL, Will negates, SR No): concentration lie-detection check against spoken statements.'
  },
  'spells:discernlocation': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISCERN LOCATION (docs/dnd35e/corpus/compendium/spells/D/Discern Location.md; PHB Clr/Sor/Wiz 8 Divination, V/S/DF, 10 min, Unlimited, One creature or object, Instantaneous, None, SR No): reveals exact name and location unless blocked by Mind Blank/deity. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/discern_location.json` only attaches inert `discern_location_active` tag/ruleOverride with zero oracle location query or tests (`declared-only`).'
  },
  'spells:discernshapechanger': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISCERN SHAPECHANGER (docs/dnd35e/corpus/compendium/spells/D/Discern Shapechanger.md; CArc 103/SpC 66): omits its own Saving Throw/SR lines and terminates with concatenated Discolor Pool save/SR/Description block (`source-blocked`).'
  },
  'spells:discolorpool': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'combat:saving-throws'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f02-04): DISCOLOR POOL (docs/dnd35e/corpus/compendium/spells/D/DISCOLOR POOL.md; Planar Handbook Brd/Sor/Wiz 2 Illusion (Glamer), V/S/M, Close, One Astral color pool, 1 hr/CL, Will disbelief, SR No): disguises Astral color-pool planar portal destinations.'
  },
  'spells:discordantmalediction': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:metamagic-concentration-dispel', 'magic:spell-aoe'],
    gaps: ['cartridge:concentration-maintenance-damage-pipeline'],
    ev: 'First review (lane spells-f02-04): DISCORDANT MALEDICTION (docs/dnd35e/corpus/compendium/spells/D/Discordant Malediction.md; Complete Mage 102 Brd 5 Transmutation [Sonic], V/S, Close, One creature, 24 hr, Will negates, SR Yes): reactive trigger whenever subject casts a verbal spell dealing 2d6 sonic in 10 ft and forcing Concentration DC 15+dmg+spell level.'
  },
  'spells:disguisebloodline': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:disguise-identity-masking', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISGUISE BLOODLINE (docs/dnd35e/corpus/compendium/spells/D/Disguise Bloodline.md; Birthright 32 Illusion (Glamer), V/S, Touch, Creature/object, 20 min/CL, Will negates, SR Yes): masks Birthright bloodline traits and grants +4 saves vs bloodline divinations.'
  },
  'spells:disguiseself': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'console:disguise-identity-masking', 'skills:skill-checks', 'state:stat-dag-projection'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISGUISE SELF (docs/dnd35e/corpus/compendium/spells/D/Disguise Self.md; PHB Brd/Sor/Wiz 1 Illusion (Glamer), V/S, Personal, 10 min/CL, None, SR No): illusory appearance change giving +10 Disguise within physical limits without altering tactile/weight/audio or stopping Will disbelief on physical interaction. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/disguise_self.json` applies flat untyped +10 `disguise` + `disguised` tag via top-level `effectBundle` without sensory interaction disbelief or live cast tests (`declared-only`).'
  },
  'spells:disguiseship': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:disguise-identity-masking', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f02-04): DISGUISE SHIP (docs/dnd35e/corpus/compendium/spells/D/Disguise Ship.md; Stormwrack 115 Illusion (Glamer), V/S/M, Touch, One ship, 1 hr/CL, Will disbelief, SR No): masks vessel type, armament, and banners with interactive Will disbelief.'
  }
};

const f0301: Record<string, Spec> = {
  'spells:disguiseundead': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:disguise-identity-masking', 'skills:skill-checks'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISGUISE UNDEAD (docs/dnd35e/corpus/compendium/spells/D/Disguise Undead.md; SpC 66/MoF 89 Illusion (Glamer), V/S/F, Touch, 1 corporeal undead, 24 hr, None, SR Yes harmless): glamer disguising a corporeal undead as another humanoid-proportioned form (+10 Disguise) without masking stench.'
  },
  'spells:disintegrate': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'combat:saving-throws', 'console:corpse-lifecycle'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISINTEGRATE (docs/dnd35e/corpus/compendium/spells/D/Disintegrate.md; PHB Sor/Wiz 6 Transmutation, V/S/M/DF, Medium, Ray, Instantaneous, Fort partial (object), SR Yes): ranged touch ray dealing 2d6/CL (max 40d6) or 5d6 on Fort save, reducing 0 HP creatures/<=10-ft cube objects to fine dust. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/disintegrate.json` models `2d6/CL` max 40d6 with `fort partial`, but lacks canonical `5d6` partial-save override, dust/object annihilation, and live cast tests (`tests/dnd35e/bestiary_benchmarks/bestiary_races_templates.test.ts` only lists ID string; `declared-only`).'
  },
  'spells:disinter': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISINTER (docs/dnd35e/corpus/compendium/spells/D/Disinter.md; Kalamar PG 169 Transmutation, V/S/M, Long, One buried unowned item, Instantaneous, None, SR No): surfaces a known buried object lacking active ownership.'
  },
  'spells:disjoin': {
    readiness: 'cartridge-primitive-missing',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'inventory:equipment', 'combat:saving-throws'],
    gaps: ['cartridge:spell-xp-cost-and-penance-assignment'],
    ev: 'First review (lane spells-f03-01): DISJOIN (docs/dnd35e/corpus/compendium/spells/D/Disjoin.md; Dragonlance CS 106 Abjuration, V/S/XP 200 XP, Close, One creature/effect/object, Instantaneous, Will negates (object), SR No): dispels targeted spell or suppresses permanent magic item 1 rd/CL and permanently strips magic on failed Will save while costing 200 XP (unimplemented spell XP-cost ledger).'
  },
  'spells:disjoinpossession': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:saving-throws', 'magic:metamagic-concentration-dispel'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISJOIN POSSESSION (docs/dnd35e/corpus/compendium/spells/D/Disjoin Possession.md; Dragon 345 77 Abjuration, V/S/DF, Medium, 50-ft spread, Instantaneous (1 hr/CL), Will negates, SR Yes): expels possessing spirits/magic jar/domination within 50-ft burst and wards expelled hosts against repossession.'
  },
  'spells:diskofconcordantopposition': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISK OF CONCORDANT OPPOSITION (docs/dnd35e/corpus/compendium/spells/D/Disk of Concordant Opposition.md; Dragon 338 48 Conjuration (Creation), V/S/M/DF, Close, Disk ranged touch, Instantaneous, Fort half (object), SR Yes): ranged touch positive+negative energy disk dealing 1d6/CL (max 15d6).'
  },
  'spells:diskofsolarvengeance': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:reactions-auras'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISK OF SOLAR VENGEANCE (docs/dnd35e/corpus/compendium/spells/D/Disk of Solar Vengeance.md; Champions of Valor 54): own Saving Throw/SR metadata is missing and overwritten at tail by concatenated Call of Cthulhu spell Dismiss Deity (with 5,000 XP footer) (`source-blocked`).'
  },
  'spells:dismissal': {
    readiness: 'cartridge-primitive-missing',
    fams: ['magic:spellcasting', 'creatures:summons-companions', 'combat:saving-throws', 'spatial:movement-reach'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISMISSAL (docs/dnd35e/corpus/compendium/spells/D/Dismissal.md; PHB Clr 4/Sor/Wiz 5 Abjuration, V/S/DF, Close, One extraplanar creature, Instantaneous, Will negates (special DC = save - HD + CL), SR Yes): banishes extraplanar creature to home plane (with 20% random-plane mishap). Blocked by planar transit action surface.'
  },
  'spells:disobedience': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:immunities-resistances', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISOBEDIENCE (docs/dnd35e/corpus/compendium/spells/D/Disobedience.md; Complete Scoundrel 97 Abjuration, V/S/M, Close, One creature, 1 hr/CL, Will harmless, SR Yes): suppresses ongoing mental control (`charm`/`compulsion`) over target creature for spell duration.'
  },
  'spells:dispelchaos': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions', 'combat:attack-resolution'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL CHAOS (docs/dnd35e/corpus/compendium/spells/D/Dispel Chaos.md; PHB Clr/Law 5/Pal 4 Abjuration [Lawful], V/S/DF, Touch, 1 rd/CL or until discharged, See text): grants +4 deflection AC vs chaotic attacks and discharges on melee touch to banish extraplanar chaotic foe (Will negates) or dispel enchantment/chaotic spell. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dispel_chaos.json` only applies flat untargeted +4 deflection AC without attacker-alignment scoping, melee-touch discharge dismissal/dispel, or live cast tests (`declared-only`).'
  },
  'spells:dispelcold': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL COLD (docs/dnd35e/corpus/compendium/spells/D/Dispel Cold.md; Frostburn 92 Clr 5 Abjuration [Fire], V/S/DF, Touch, 1 rd/CL or until discharged): functions as Dispel Evil for cold creatures/spells (+4 deflection AC vs cold attackers plus melee-touch dismissal/enchantment dispel discharge).'
  },
  'spells:dispelevil': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions', 'combat:attack-resolution'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL EVIL (docs/dnd35e/corpus/compendium/spells/D/Dispel Evil.md; PHB Clr/Good 5/Pal 4 Abjuration [Good], V/S/DF, Touch, 1 rd/CL or until discharged, See text): grants +4 deflection AC vs evil attacks and discharges on melee touch to drive extraplanar evil creature home or dispel enchantment/evil spell. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dispel_evil.json` only grants flat untargeted +4 deflection AC without attacker-alignment scoping, discharge mechanics, or tests (`declared-only`).'
  },
  'spells:dispelfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL FIRE (docs/dnd35e/corpus/compendium/spells/D/Dispel Fire.md; Frostburn Clr 5 Abjuration [Cold], V/S/DF, Touch, 1 rd/CL or until discharged): functions as Dispel Evil for fire creatures/spells (+4 deflection AC vs fire attackers plus melee-touch dismissal/enchantment dispel discharge).'
  },
  'spells:dispelfog': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'magic:metamagic-concentration-dispel', 'spatial:senses-cover-stealth'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL FOG (docs/dnd35e/corpus/compendium/spells/D/Dispel Fog.md; Shining South 46 Abjuration, V/S, Medium, Up to four 10-ft cubes/CL, 1 min/CL, Fort half/see text, SR Yes): eliminates mundane or magical fog/mist effects (obscuring mist, cloudkill) and keeps area clear.'
  },
  'spells:dispelgood': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions', 'combat:attack-resolution'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL GOOD (docs/dnd35e/corpus/compendium/spells/D/Dispel Good.md; PHB Clr/Evil 5 Abjuration [Evil], V/S/DF, Touch, 1 rd/CL or until discharged, See text): grants +4 deflection AC vs good attacks and discharges on melee touch to drive extraplanar good creature home or dispel enchantment/good spell. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dispel_good.json` only grants flat untargeted +4 deflection AC without attacker-alignment scoping, discharge mechanics, or tests (`declared-only`).'
  },
  'spells:dispellaw': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions', 'combat:attack-resolution'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL LAW (docs/dnd35e/corpus/compendium/spells/D/Dispel Law.md; PHB Clr/Chaos 5 Abjuration [Chaotic], V/S/DF, Touch, 1 rd/CL or until discharged, See text): grants +4 deflection AC vs lawful attacks and discharges on melee touch to drive extraplanar lawful creature home or dispel enchantment/lawful spell. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dispel_law.json` only grants flat untargeted +4 deflection AC without attacker-alignment scoping, discharge mechanics, or tests (`declared-only`).'
  },
  'spells:dispellingbreath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:special-attacks-breath', 'magic:metamagic-concentration-dispel'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPELLING BREATH (docs/dnd35e/corpus/compendium/spells/D/Dispelling Breath.md; Draconomicon Sor/Wiz 4 Abjuration, S/B, Personal, Breath weapon, Instantaneous, None, SR No): imbues breath weapon so failed-save targets undergo targeted dispel checks.'
  },
  'spells:dispellingtouch': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'combat:attack-resolution'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPELLING TOUCH (docs/dnd35e/corpus/compendium/spells/D/Dispelling Touch.md; PHB II 110 Abjuration, V/S, Touch, One touched creature/object/effect, Instantaneous, None, SR No): melee touch ending ONE ongoing spell (max +10 CL bonus), whereas runtime `dispel` unit strips all `spell:` roots rather than capping to a single effect.'
  },
  'spells:dispelmagic': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-aoe', 'combat:reactions-auras'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL MAGIC (docs/dnd35e/corpus/compendium/spells/D/Dispel Magic.md; PHB Brd/Clr/Magic/Pal/Sor/Wiz 3/Drd 4 Abjuration, V/S, Medium, One target or 20-ft burst, Instantaneous, None, SR No): targeted dispel (+10 cap; suppresses items 1d4 rds), 20-ft area dispel (1 highest effect per creature/object), or counterspell. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/dispel_magic.json` is tested live (`tests/dnd35e/combat/items_sockets_crafting.test.ts` item-overlay strip, `tests/dnd35e/combat/incursion_tactical_enhancements.test.ts` reactive counterspell, `tests/dnd35e/character_builder/primitives_chassis_templates.test.ts`), but grants non-canonical `ranger: 4` while omitting `druid: 4`, omits 20-ft area dispel mode, and permanently strips item overlays instead of 1d4-round suppression (`declared-only`).'
  },
  'spells:dispelmagicgreaterdispellinggreater': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-aoe', 'combat:reactions-auras'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL MAGIC, GREATER / DISPELLING, GREATER (docs/dnd35e/corpus/compendium/spells/D/Dispel Magic, Greater  Dispelling, Greater.md; PHB Brd 5/Clr/Drd/Sor/Wiz 6 Abjuration, V/S, +20 CL dispel cap + remove_curse equivalent; note `.md` header has `Range: -`, missing Target/Area, blank SR). || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/greater_dispel_magic.json` is exercised live in `tests/dnd35e/character_builder/classes_smites_companions.test.ts` (+20 dispel check stripping channeled weapon overlay) and `tests/ui/active_buffs_duration_ui.test.ts`, but omits 20-ft area dispel, `remove_curse`-equivalent dispel, and 1d4-rd item suppression (`declared-only`).'
  },
  'spells:dispelpossession': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'combat:conditions'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL POSSESSION (docs/dnd35e/corpus/compendium/spells/D/Dispel Possession.md; Ghostwalk 52 Abjuration [Ectomancy], V/S/M/DF 1 gp silver, Close, One creature, Instantaneous, None, SR No): expels possessing spirit or dispels charm/dominate.'
  },
  'spells:dispelsilence': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'skills:skill-checks'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL SILENCE (docs/dnd35e/corpus/compendium/spells/D/Dispel Silence.md; Champions of Valor 54): Range is corrupted (`-`), SR is blank (`---`), rules are merged into Target/Effect/Area, and Description states "No description available." (`source-blocked`).'
  },
  'spells:dispelslumber': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'abilities:ability-scores-hp'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL SLUMBER (docs/dnd35e/corpus/compendium/spells/D/Dispel Slumber.md; Magic of Rokugan 30 Evocation, V/S/DF, 60 ft, All unconscious allies in 60-ft radius, Instantaneous, Will harmless, SR Yes): awakens sleeping allies, negates sleep effects, and stabilizes allies <0 HP as staggered.'
  },
  'spells:dispeltaint': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    gaps: ['cartridge:taint-subsystem'],
    ev: 'First review (lane spells-f03-01): DISPEL TAINT (docs/dnd35e/corpus/compendium/spells/D/Dispel Taint.md; Oriental Adventures 101): Range is corrupted (`-`), Target is merged into Casting Time, and Description states "No description available." (`source-blocked`).'
  },
  'spells:dispelward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-aoe'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPEL WARD (docs/dnd35e/corpus/compendium/spells/D/Dispel Ward.md; Dragon 313/SpC 67 Abjuration, V/S, Medium, One warded object or area, Instantaneous, None, SR No): targeted/area dispel (+10 cap) restricted strictly to abjuration magic placed on objects or areas.'
  },
  'spells:dispelwarspell': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-aoe', 'magic:spell-duration-components'],
    gaps: ['cartridge:spell-material-focus-enforcement'],
    ev: 'First review (lane spells-f03-01): DISPEL WAR SPELL (docs/dnd35e/corpus/compendium/spells/D/Dispel War Spell.md; Dragon 309 47 Abjuration [War], V/S/M 1,500 gp gems, 1 min, Long, Target or 60-ft burst, Instantaneous, None, SR No): dispel magic variant granting +10 against War spells with 1,500 gp material cost.'
  },
  'spells:dispelwater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws', 'magic:metamagic-concentration-dispel', 'creatures:summons-companions'],
    gaps: ['cartridge:planar-transit-action-surface'],
    ev: 'First review (lane spells-f03-01): DISPEL WATER (docs/dnd35e/corpus/compendium/spells/D/Dispel Water.md; Sandstorm 114 Abjuration, V/S, Medium, See text, Instantaneous, See text): evaporates 200 cu ft/CL water, counters water-based spells, or dismisses extraplanar water-subtype creatures.'
  },
  'spells:displacememory': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPLACE MEMORY (docs/dnd35e/corpus/compendium/spells/D/Displace Memory.md; Dragonlance Tower of High Sorcery 46): missing `Level:` header (no class/level assignment in file) (`source-blocked`).'
  },
  'spells:displacement': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'spatial:senses-cover-stealth', 'combat:attack-resolution'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPLACEMENT (docs/dnd35e/corpus/compendium/spells/D/Displacement.md; PHB Brd/Sor/Wiz 3 Illusion (Glamer), V/M, Touch, Creature touched, 1 rd/CL, Will harmless, SR Yes harmless): grants 50% miss chance as if total concealment without preventing square targeting or beating True Seeing/blindsight. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/displacement.json` sets `miss_chance` +50 enhancement and `concealment:50` tag (`tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts` checks JSON schema fields only; zero live cast tests or sense bypasses, `declared-only`).'
  },
  'spells:displacerform': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISPLACER FORM (docs/dnd35e/corpus/compendium/spells/D/Displacer Form.md; Dragon 320/SpC 67): reports "No description available.", blank SR (`---`), and truncates rule text merged inside `Duration` header (`source-blocked`).'
  },
  'spells:disquietude': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'spatial:movement-reach'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISQUIETUDE (docs/dnd35e/corpus/compendium/spells/D/Disquietude.md; MoF 90/SpC 68 Brd 2 Enchantment [Mind-Affecting, Sonic], V/S, Close, One living creature, 1 rd/CL, Will negates, SR Yes): forces target to avoid physical contact, requiring allies to touch via melee touch attacks.'
  },
  'spells:disruptectoplasm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'combat:immunities-resistances'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISRUPT ECTOPLASM (docs/dnd35e/corpus/compendium/spells/D/Disrupt Ectoplasm.md; Ghostwalk 52 Necromancy [Ectomancy], V/S, Close, Ray, Instantaneous, None, SR Yes): ranged touch ray dealing 1d6 damage bypassing ectoplasmic hardness and DR.'
  },
  'spells:disruptingweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISRUPTING WEAPON (docs/dnd35e/corpus/compendium/spells/D/Disrupting Weapon.md; PHB Clr 5 Transmutation, V/S, Touch, One melee weapon, 1 rd/CL, Will harmless/destroy, SR Yes harmless): imbues touched melee weapon so undead <=CL HD struck must save (Will, ignoring SR) or be destroyed.'
  },
  'spells:disrupttheaura': {
    readiness: 'cartridge-primitive-missing',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:damage-vitality'],
    gaps: ['cartridge:healing-subschool-healing-denial'],
    ev: 'First review (lane spells-f03-01): DISRUPT THE AURA (docs/dnd35e/corpus/compendium/spells/D/Disrupt the Aura.md; Magic of Rokugan 30 Shu 3 Fire Transmutation, V/S/DF, Medium, One creature, 3 hr/CL, Fort negates, SR Yes): blocks all magical and natural healing for duration. Blocked by Cartridge healing-denial primitive gap.'
  },
  'spells:disruptundead': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'magic:spell-targeting'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISRUPT UNDEAD (docs/dnd35e/corpus/compendium/spells/D/Disrupt Undead.md; PHB Sor/Wiz 0 Necromancy, V/S, Close, Ray, Instantaneous, None, SR Yes): positive-energy ranged touch ray dealing 1d6 damage to an undead creature. || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/disrupt_undead.json` encodes canonical 1d6 positive ray scoped to `targetTagsAll: ["type:undead"]`, but has zero live cast tests (`declared-only`).'
  },
  'spells:disruptundeadgreater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'magic:spell-targeting'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISRUPT UNDEAD, GREATER (docs/dnd35e/corpus/compendium/spells/D/Disrupt Undead, Greater.md; Dragon Annual 5 26/SpC 68 Sor/Wiz 3 Necromancy, V/S, Close, Ray, Instantaneous, None, SR Yes): 1d8/CL positive-energy ray jumping to secondary undead for half rolled damage.'
  },
  'spells:dissonantchant': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'magic:metamagic-concentration-dispel'],
    gaps: ['cartridge:aoe-emanation-support', 'cartridge:concentration-maintenance-damage-pipeline'],
    ev: 'First review (lane spells-f03-01): DISSONANT CHANT (docs/dnd35e/corpus/compendium/spells/D/Dissonant Chant.md; Savage Species 65/SpC 69 Brd/Sor/Wiz 2 Abjuration [Sonic], V/S, Close, 100-ft emanation, 1 rd/CL, None/see text, SR Yes): 100-ft emanation forcing Concentration checks on spellcasting and focus tasks.'
  },
  'spells:dissonantchord': {
    readiness: 'authorable-now',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISSONANT CHORD (docs/dnd35e/corpus/compendium/spells/D/Dissonant Chord.md; CAdv 145/SpC Brd 3 Evocation [Sonic], V/S, 10 ft, 10-ft burst centered on caster, Instantaneous, Fort half, SR Yes): deals 1d8 sonic per 2 CL (max 5d8) to others in burst. Authorable now via `damage` unit (`dice: "1d8"`, `perCL: 1`, `clStepInterval: 2`, `maxCap: 5`, `damageType: "sonic"`, `aoeShape: "burst"`, `aoeRadiusFt: 10`).'
  },
  'spells:distilledjoy': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:crafting-economy', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTILLED JOY (docs/dnd35e/corpus/compendium/spells/D/Distilled Joy.md; BoED 96 Sor/Wiz 3 Transmutation, V/S/F, 1 day, Touch, One living creature, Permanent, Fort harmless, SR Yes harmless): extracts physical ambrosia crafting/spell component from joyful creature.'
  },
  'spells:distortspeech': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'skills:languages', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTORT SPEECH (docs/dnd35e/corpus/compendium/spells/D/Distort Speech.md; CAdv 145/MoF 90/SpC 69 Brd 1 Transmutation [Sonic], V/S, Close, One creature, 1 rd/CL, Fort negates, SR Yes): garbles target speech and imposes 50% verbal spell failure.'
  },
  'spells:distortsummons': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'creatures:summons-companions'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTORT SUMMONS (docs/dnd35e/corpus/compendium/spells/D/Distort Summons.md; BoVD 92 Sor/Wiz 4 Unknown, V/S, Medium, 50-ft spread, 1 hr/CL, None, SR No): area zone corrupting summoning spells cast inside to produce uncontrolled evil counterparts.'
  },
  'spells:distortweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:attack-resolution', 'combat:immunities-resistances'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTORT WEAPON (docs/dnd35e/corpus/compendium/spells/D/Distort Weapon.md; BoVD 92 Blk 1 Transmutation [Evil], V/S, Touch, Weapon touched, 1 min/CL, None, SR No): weapon overlay auto-confirming criticals against good creatures and treating hits as +1 vs good foes’ DR.'
  },
  'spells:distract': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-targeting', 'combat:conditions', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTRACT (docs/dnd35e/corpus/compendium/spells/D/Distract.md; SpC/Dragon 314 Brd/Sor/Wiz 1 Enchantment [Mind-Affecting], S, Medium, 1 creature/CL in 30-ft span, 1 rd/CL, Will negates, SR Yes): distracts targets imposing Listen/Spot/Concentration penalties and flat-footed/action hindrance.'
  },
  'spells:distractassailant': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'combat:action-economy'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTRACT ASSAILANT (docs/dnd35e/corpus/compendium/spells/D/Distract Assailant.md; CAdv 146/SpC Asn/Sor/Wiz 1 Enchantment [Mind-Affecting], V/S/M, Swift, Close, One creature, 1 rd, Will negates, SR Yes): imposes `flat_footed` until beginning of the target’s next turn (turn-boundary expiry timing differs from 1-round caster-turn tick).'
  },
  'spells:distractingray': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'magic:metamagic-concentration-dispel', 'combat:reactions-auras'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTRACTING RAY (docs/dnd35e/corpus/compendium/spells/D/Distracting Ray.md; SpC 69 Brd/Sor/Wiz 2 Abjuration, V/S, Close, Ray, Instantaneous, None, SR No): readied-action ranged touch ray forcing caster Concentration check as counterspell.'
  },
  'spells:distractingshadows': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks', 'spatial:senses-cover-stealth', 'magic:spell-aoe'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DISTRACTING SHADOWS (docs/dnd35e/corpus/compendium/spells/D/Distracting Shadows.md; Magic of Eberron 95 Brd/Sor/Wiz 1 Evocation [Darkness], V/M, Touch, Object touched, 24 hr, None, SR No): radiates 10-ft shadowy concealment inflicting -5 Search and Spot penalties.'
  },
  'spells:distractingspirits': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-targeting'],
    gaps: ['cartridge:concentration-maintenance-damage-pipeline'],
    ev: 'First review (lane spells-f03-01): DISTRACTING SPIRITS (docs/dnd35e/corpus/compendium/spells/D/Distracting Spirits.md; Magic of Rokugan 30 Brd/Shu 2 Enchantment, V/S/DF, Close, 1 + 1/5 CL spellcasters, 1 rd/CL, None, SR No): spirits disrupt targeted casters forcing Concentration DC 10 + spell level + CL checks.'
  },
  'spells:divestessentia': {
    readiness: 'cartridge-primitive-missing',
    fams: ['magic:spellcasting', 'progression:resource-pools-class-features', 'combat:action-economy'],
    gaps: ['cartridge:soulknife-mind-blade-and-essentia-investment'],
    ev: 'First review (lane spells-f03-01): DIVEST ESSENTIA (docs/dnd35e/corpus/compendium/spells/D/Divest Essentia.md; Magic of Incarnum 101 Sor/Wiz 2 Necromancy, V, Swift, Close, One creature, Instantaneous, None, SR Yes): strips all invested essentia back to target’s pool (`cartridge:soulknife-mind-blade-and-essentia-investment`).'
  },
  'spells:divination': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:spell-duration-components', 'divine:turning-domain-powers'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DIVINATION (docs/dnd35e/corpus/compendium/spells/D/Divination.md; PHB Clr 4 Divination, V/S/M 25 gp, 10 min, Personal, You, Instantaneous, None; note `.md` states "No description available." and blank SR `---`). || Exact Tier 3 artifact `public/data/rulesets/dnd35e/spells/divination.json` implements game-authored +1 insight save omen (`divination_omen_active` ruleOverride) rather than canonical 70%+CL deity oracle guidance, with zero tests (`declared-only`).'
  },
  'spells:divineagility': {
    readiness: 'authorable-now',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'state:stat-dag-projection', 'combat:saving-throws'],
    gaps: [],
    ev: 'First review (lane spells-f03-01): DIVINE AGILITY (docs/dnd35e/corpus/compendium/spells/D/Divine Agility.md; CD 162/SpC 69 Clr 5 Transmutation, V/S, Touch, Living creature touched, 1 rd/CL, Will harmless, SR No): grants +10 enhancement bonus to Dexterity. Fully authorable now via standard `stat_bundle` (`target: "dex"`, `value: 10`, `type: "enhancement"`).'
  }
};

emitLane('spells-f02-04', f0204);
emitLane('spells-f03-01', f0301);
