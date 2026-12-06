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

const SPELLS_F03_04: Record<string, Spec> = {
  'spells:dweomeroftransference': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'progression:resource-pools-class-features'],
    ev: [
      'First review (lane spells-f03-04): DWEOMER OF TRANSFERENCE (docs/dnd35e/corpus/compendium/spells/D/Dweomer of Transference.md; Clr 4 / Sor/Wiz 4 Evocation, V/S, 1 full round, Close, 1 rd/level, Will negates, SR Yes): creates field converting incoming spells cast on subject into psionic power points.',
      'Runtime check: no Tier 3 spell artifact exists; cross-magic/psionic spell-slot-to-power-point conversion buffer is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dweomervortex': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-04): DWEOMER VORTEX (docs/dnd35e/corpus/compendium/spells/D/Dweomer Vortex.md; Sor/Wiz 3 Abjuration): Range is "Personal and special; see text", description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:eagleeyes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-04): EAGLE EYES (docs/dnd35e/corpus/compendium/spells/E/Eagle Eyes.md; Drd/Rgr 2 Divination, V/S, 1 std, Personal, 10 min/level, None, SR No): grants +5 competence bonus on Spot checks and reduces distance penalty on Spot checks to -1 per 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; Spot distance-penalty scaling reduction modifier is unmodeled. No live cast test exists.'
    ]
  },
  'spells:eaglessplendor': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f03-04): EAGLE’S SPLENDOR (docs/dnd35e/corpus/compendium/spells/E/Eagle’s Splendor.md; Brd/Clr/Pal/Sor/Wiz 2 Transmutation, V/S/M/DF, 1 std, Touch, 1 min/level, Will negates, SR Yes): grants +4 enhancement bonus to Charisma.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/eagles_splendor.json exists; no live test covers spell execution or DAG integration.'
    ]
  },
  'spells:eaglessplendormass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f03-04): EAGLE’S SPLENDOR, MASS (docs/dnd35e/corpus/compendium/spells/E/Eagle’s Splendor Mass.md; Brd/Clr/Sor/Wiz 6 Transmutation, V/S/M/DF, 1 std, Close, 1 min/level, Will negates, SR Yes): affects 1 creature/level within 30 ft, granting +4 enhancement to Charisma.',
      'Runtime check: no Tier 3 spell artifact exists; mass variant multi-target resolution requires spell targeting composition. No live cast test exists.'
    ]
  },
  'spells:earlytwilight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-04): EARLY TWILIGHT (docs/dnd35e/corpus/compendium/spells/E/Early Twilight.md; Sor/Wiz 2 Transmutation, V/S, 1 std, 100 ft, 1 hr/level, None, SR No): accelerates onset of night, reducing natural light in area to twilight.',
      'Runtime check: no Tier 3 spell artifact exists; macro ambient light level reduction is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthandfire': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): EARTH AND FIRE (docs/dnd35e/corpus/compendium/spells/E/Earth and Fire.md; Clr/Drd 3 Evocation [Earth, Fire], V/S/DF, 1 std, Medium, Instantaneous, Reflex half, SR Yes): molten earth explodes dealing 1d6 damage/CL (half bludgeoning, half fire).',
      'Runtime check: no Tier 3 spell artifact exists; dual-type split damage burst requires damage resolution composition. No live cast test exists.'
    ]
  },
  'spells:earthbind': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-04): EARTHBIND (docs/dnd35e/corpus/compendium/spells/E/EARTHBIND.md; Draconomicon SRD): Target and Description sections are contaminated with a massive dump of Draconomicon spell index lines, lacking the actual description and targeting mechanics of Earthbind.',
      'Source quality blocker: contaminated file contents displace canonical spell text (see clean duplicate Earthbind / Undeniable Gravity).'
    ]
  },
  'spells:earthbindundeniablegravity': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-04): EARTHBIND / UNDENIABLE GRAVITY (docs/dnd35e/corpus/compendium/spells/E/Earthbind  Undeniable Gravity.md; Drd/Sor/Wiz 2 Transmutation, V/S, 1 std, Medium, 1 min/level, Fort negates, SR Yes): subject fly speed becomes 0 ft and falls to ground as feather fall, suppressing new flight.',
      'Runtime check: no Tier 3 spell artifact exists; fly speed negation, forced grounding, and flight suppression are unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthbolt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): EARTHBOLT (docs/dnd35e/corpus/compendium/spells/E/Earthbolt.md; Sor/Wiz 3 Evocation [Earth], V/S, 1 std, 60-ft line, Instantaneous, Reflex half, SR Yes): line of upheaved rock deals 1d6/CL bludgeoning damage and trips creatures on failed Reflex save.',
      'Runtime check: no Tier 3 spell artifact exists; line-shaped bludgeoning damage with trip rider on failed save requires AOE composition. No live cast test exists.'
    ]
  },
  'spells:earthenbarrier': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-04): EARTHEN BARRIER (docs/dnd35e/corpus/compendium/spells/E/Earthen Barrier.md; SpC 77 Conjuration): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:earthenblade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-04): EARTHEN BLADE (docs/dnd35e/corpus/compendium/spells/E/Earthen Blade.md; Drd 3 Transmutation, V/S/DF, 1 std, Touch, 1 min/level, None, SR No): transforms stone or earth into an edged weapon dealing adamantine damage.',
      'Runtime check: no Tier 3 spell artifact exists; terrain-material weapon conjuration with adamantine properties is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthengrasp': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f03-04): EARTHEN GRASP (docs/dnd35e/corpus/compendium/spells/E/Earthen Grasp.md; Sor/Wiz 2 Transmutation [Earth], V/S/M, 1 std, Close, 1 rd/level, Fort partial, SR Yes): earthen arm rises from ground to grapple target with grapple bonus equal to CL + caster ability mod + 4.',
      'Runtime check: no Tier 3 spell artifact exists; autonomous terrain-anchored grapple entity with spellcasting-derived grapple bonus is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthenshield': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras'],
    ev: [
      'First review (lane spells-f03-04): EARTHEN SHIELD (docs/dnd35e/corpus/compendium/spells/E/Earthen Shield.md; Drd 2 Conjuration (Creation) [Earth], V/S/DF, 1 std, Close, 1 rd/level, None, SR No): creates 1-inch thick stone slab granting total cover against attacks from chosen direction.',
      'Runtime check: no Tier 3 spell artifact exists; directional terrain cover barrier is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthfast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:structural-durability-maintenance'],
    ev: [
      'First review (lane spells-f03-04): EARTHFAST (docs/dnd35e/corpus/compendium/spells/E/Earthfast.md; Clr/Drd 2 Transmutation [Earth], V/S/DF, 1 std, Close, 1 hr/level, None, SR No): doubles hardness and hit points of stone, rock, or earthen structures.',
      'Runtime check: no Tier 3 spell artifact exists; structural stone hardness and hit point multiplication is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthglide': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-04): EARTH GLIDE (docs/dnd35e/corpus/compendium/spells/E/Earth Glide.md; Drd 6 / Sor/Wiz 6 Transmutation [Earth], V/S, 1 std, Personal, 1 rd/level, None, SR No): subject can glide through stone, dirt, or earth like an earth elemental at base land speed.',
      'Runtime check: no Tier 3 spell artifact exists; earth glide terrain movement mode is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthhammer': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): EARTH HAMMER (docs/dnd35e/corpus/compendium/spells/E/Earth Hammer.md; Clr 5 / Pal 3 Transmutation [Earth], V/S/DF, 1 std, Touch, 1 rd/level, Fort negates, SR No): transforms weapon into bludgeoning adamantine weapon and increases damage die by one step.',
      'Runtime check: no Tier 3 spell artifact exists; weapon damage type override to bludgeoning + adamantine material bypass + damage die step increase requires composition. No live cast test exists.'
    ]
  },
  'spells:earthlock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-04): EARTH LOCK (docs/dnd35e/corpus/compendium/spells/E/Earth Lock.md; Drd 4 / Sor/Wiz 4 Transmutation [Earth], V/S, 1 std, Medium, Permanent, None, SR No): magically locks subterranean passage or portal, requiring bypass DC or passwall.',
      'Runtime check: no Tier 3 spell artifact exists; subterranean spatial portal sealing is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earthquake': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): EARTHQUAKE (docs/dnd35e/corpus/compendium/spells/E/Earthquake.md; Clr 8 / Drd 8 Evocation [Earth], V/S/DF, 1 std, Long 80-ft radius spread, 1 round, See text, SR No): intense tremor causes cave-in, collapses structures, triggers fissures, and pins creatures.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/earthquake.json exists; catastrophic wide-area terrain rupture, structural collapse, and cave-in hazards lack live test coverage.'
    ]
  },
  'spells:earthreaver': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): EARTH REAVER (docs/dnd35e/corpus/compendium/spells/E/Earth Reaver.md; Sor/Wiz 5 Evocation [Earth, Fire], V/S, 1 std, Medium 20-ft radius, Instantaneous, None, SR Yes): ground cracks and erupts with fire dealing 7d6 damage (half bludgeoning, half fire) without saving throw.',
      'Runtime check: no Tier 3 spell artifact exists; no-save split-damage area eruption is unmodeled. No live cast test exists.'
    ]
  },
  'spells:earththrust': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): EARTH THRUST (docs/dnd35e/corpus/compendium/spells/E/Earth Thrust.md; Sor/Wiz 3 Transmutation [Earth], V/S, 1 std, Medium, Instantaneous, Reflex half, SR Yes): sharp earthen spikes jut up dealing 1d6 piercing damage per CL (max 10d6).',
      'Runtime check: no Tier 3 spell artifact exists; area piercing earthen spike burst requires spell damage composition. No live cast test exists.'
    ]
  },
  'spells:easeofbreath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f03-04): EASE OF BREATH (docs/dnd35e/corpus/compendium/spells/E/Ease of Breath.md; Drd/Rgr 1 Transmutation, V/S, 1 std, Touch, 1 hr/level, None, SR No): grants immunity to altitude sickness and +4 on Fortitude saves vs thin air and smoke.',
      'Runtime check: no Tier 3 spell artifact exists; altitude sickness immunity and smoke save modifier are unmodeled. No live cast test exists.'
    ]
  },
  'spells:easepain': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): EASE PAIN (docs/dnd35e/corpus/compendium/spells/E/Ease Pain.md; Clr 2 / Pal 1 Conjuration (Healing), V/S/DF, 1 std, Touch, Instantaneous, None, SR Yes): immediately removes all nonlethal damage and negates pain effects.',
      'Runtime check: no Tier 3 spell artifact exists; instantaneous nonlethal damage clearing and pain suppression are unmodeled. No live cast test exists.'
    ]
  },
  'spells:easyclimb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-04): EASY CLIMB (docs/dnd35e/corpus/compendium/spells/E/Easy Climb.md; Drd/Rgr 2 Transmutation, V/S/DF, 1 std, Medium, 10 min/level, None, SR No): creates handholds on vertical surface, lowering Climb DC to 10.',
      'Runtime check: no Tier 3 spell artifact exists; surface terrain Climb DC override is unmodeled. No live cast test exists.'
    ]
  },
  'spells:easymarch': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f03-04): EASY MARCH (docs/dnd35e/corpus/compendium/spells/E/Easy March.md; Clr/Pal 1 Transmutation, V/S/DF, 1 std, Touch, 24 hours, None, SR No): overland marching creatures can hustle or forced march without taking nonlethal damage or becoming fatigued.',
      'Runtime check: no Tier 3 spell artifact exists; macro overland forced-march fatigue suppression is unmodeled. No live cast test exists.'
    ]
  },
  'spells:easymath': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-04): EASY MATH (docs/dnd35e/corpus/compendium/spells/E/Easy Math.md; Brd 0 Transmutation, V/S, 1 std, Personal, Instantaneous, None, SR No): enables instant calculation of complex mathematical problems granting +5 bonus on Appraise or profession checks.',
      'Runtime check: no Tier 3 spell artifact exists; mathematical check bonus cantrip is unmodeled. No live cast test exists.'
    ]
  },
  'spells:easytrail': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-04): EASY TRAIL (docs/dnd35e/corpus/compendium/spells/E/Easy Trail.md; Drd/Rgr 1 Transmutation, V/S, 1 std, 40-ft radius centered on caster, 1 hr/level, None, SR No): eases overland movement through vegetation and grants +5 DC to track subjects.',
      'Runtime check: no Tier 3 spell artifact exists; trail clearing and tracking DC increase aura is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ebbandflowofbattle': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras', 'combat:action-economy'],
    ev: [
      'First review (lane spells-f03-04): EBB AND FLOW OF BATTLE (docs/dnd35e/corpus/compendium/spells/E/Ebb and Flow of Battle.md; Clr/War 4 Divination, V/S/DF, 1 std, Close, 1 rd/level, None, SR No): grants tactical combat positioning insights allowing allies 5-ft steps as free off-turn reactions.',
      'Runtime check: no Tier 3 spell artifact exists; off-turn reactive 5-ft step economy is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ebbingstrength': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-04): EBBING STRENGTH (docs/dnd35e/corpus/compendium/spells/E/Ebbing Strength.md; Sor/Wiz 4 Necromancy, V/S, 1 std, Close, 1 rd/level, Fort negates, SR Yes): deals 1 point of Strength damage each round for the duration of the spell.',
      'Runtime check: no Tier 3 spell artifact exists; per-round recurring ability damage DoT is unmodeled in spell schemas. No live cast test exists.'
    ]
  },
  'spells:eboneyes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-04): EBON EYES (docs/dnd35e/corpus/compendium/spells/E/Ebon Eyes.md; Asn/Clr/Sor/Wiz 1 Transmutation, V/S/M, 1 std, Touch, 10 min/level, None, SR No): subject gains darkvision 60 ft and sees through magical darkness normally without being blinded by light.',
      'Runtime check: no Tier 3 spell artifact exists; magical darkness piercing sense modifier is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ebonrayofdoom': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): EBON RAY OF DOOM (docs/dnd35e/corpus/compendium/spells/E/Ebon Ray of Doom.md; Sor/Wiz 6 Necromancy [Evil], V/S, 1 std, Close, Instantaneous, Fort partial, SR Yes): black ray deals 1d6 negative energy damage per CL (max 15d6) and bestows 1d4 negative levels.',
      'Runtime check: no Tier 3 spell artifact exists; negative level drain delivery on ranged touch ray requires energy drain composition. No live cast test exists.'
    ]
  },
  'spells:echoofthelirr': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): ECHO OF THE LIRR (docs/dnd35e/corpus/compendium/spells/E/Echo of the Lirr.md; Brd 3 / Sor/Wiz 3 Evocation [Sonic], V/S, 1 std, 30-ft cone, Instantaneous, Fort partial, SR Yes): sonic roar deafens for 1d4 rounds and stuns for 1 round on failed Fortitude save.',
      'Runtime check: no Tier 3 spell artifact exists; sonic cone deafen/stun condition delivery is unmodeled. No live cast test exists.'
    ]
  },
  'spells:echoofthewhirlwind': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-04): ECHO OF THE WHIRLWIND (docs/dnd35e/corpus/compendium/spells/E/Echo of the Whirlwind.md; SpC 78 Evocation): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:echoskull': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-04): ECHO SKULL (docs/dnd35e/corpus/compendium/spells/E/Echo Skull.md; Drd 5 Divination (Scrying), V/S/M, 1 hr, Touch humanoid skull, 1 hr/level, None, SR No): creates remote sensor in skull allowing caster to perceive through its senses and speak through it.',
      'Runtime check: no Tier 3 spell artifact exists; object-anchored remote sensory node with speech projection is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ecstaticdecay': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-04): ECSTATIC DECAY (docs/dnd35e/corpus/compendium/spells/E/Ecstatic Decay.md; Clr 7 Necromancy, V/S/DF, 1 std, Close, Instantaneous, Fort partial, SR Yes): intense pleasure deals 1d6 damage/CL and stuns target, slaying creatures with less than current HP.',
      'Runtime check: no Tier 3 spell artifact exists; execution-threshold death/stun damage spell is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ectoplasmicarmor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras'],
    ev: [
      'First review (lane spells-f03-04): ECTOPLASMIC ARMOR (docs/dnd35e/corpus/compendium/spells/E/Ectoplasmic Armor.md; Sor/Wiz 1 Abjuration, V/S, 1 std, Personal, 1 hr/level, None, SR No): creates shimmering armor granting +5 armor bonus to AC applying against incorporeal touch attacks.',
      'Runtime check: no Tier 3 spell artifact exists; armor bonus applying against incorporeal touch attacks requires AC resolution composition. No live cast test exists.'
    ]
  },
  'spells:ectoplasmicdecay': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): ECTOPLASMIC DECAY (docs/dnd35e/corpus/compendium/spells/E/Ectoplasmic Decay.md; Sor/Wiz 2 Transmutation, V/S, 1 std, Close, Instantaneous, Fort negates, SR Yes): deals 1d6 damage/CL (max 10d6) specifically to ectoplasmic creatures or objects.',
      'Runtime check: no Tier 3 spell artifact exists; ectoplasm-specific targeted damage formula is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ectoplasmicenhancement': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-04): ECTOPLASMIC ENHANCEMENT (docs/dnd35e/corpus/compendium/spells/E/Ectoplasmic Enhancement.md; Sor/Wiz 3 Transmutation, V/S, 1 std, Touch, 24 hours, None, SR No): grants summoned astral construct or ectoplasmic creature +1 HP/HD, +1 on attack rolls, and +1 AC.',
      'Runtime check: no Tier 3 spell artifact exists; construct-specific scaling buff package requires companion composition. No live cast test exists.'
    ]
  },
  'spells:ectoplasmicfeedback': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): ECTOPLASMIC FEEDBACK (docs/dnd35e/corpus/compendium/spells/E/Ectoplasmic Feedback.md; Sor/Wiz 3 Abjuration, V/S, 1 std, Personal, 1 rd/level, None, SR No): incorporeal creatures striking caster with touch attacks take 1d6 damage + 1/CL (max 1d6+10).',
      'Runtime check: no Tier 3 spell artifact exists; incorporeal touch attack reactive feedback damage is unmodeled. No live cast test exists.'
    ]
  },
  'spells:ectoplasmicweb': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-04): ECTOPLASMIC WEB (docs/dnd35e/corpus/compendium/spells/E/Ectoplasmic Web.md; Ghostwalk 52 Conjuration): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:edgeofnothing': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): EDGE OF NOTHING (docs/dnd35e/corpus/compendium/spells/E/Edge of Nothing.md; Sor/Wiz 9 Evocation, V/S, 1 std, Long, 1 rd/level, Fort partial, SR Yes): creates rift in reality disintegrating matter and dealing 20d6 damage to creatures nearby.',
      'Runtime check: no Tier 3 spell artifact exists; high-damage reality rift hazard is unmodeled. No live cast test exists.'
    ]
  },
  'spells:eladrinform': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'state:stat-dag-projection'],
    ev: [
      'First review (lane spells-f03-04): ELADRIN FORM (docs/dnd35e/corpus/compendium/spells/E/Eladrin Form.md; Sor/Wiz 8 Transmutation (Polymorph), V/S/M, 1 std, Personal, 1 hr/level, None, SR No): transforms caster into a bralani eladrin (gaining flight, DR, and wind wall) or ghaele form.',
      'Runtime check: no Tier 3 spell artifact exists; celestials polymorph overlay with flight and DR requires template composition. No live cast test exists.'
    ]
  },
  'spells:elation': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-04): ELATION (docs/dnd35e/corpus/compendium/spells/E/Elation.md; Brd/Clr/Sor/Wiz 2 Transmutation [Mind-Affecting], V/S, 1 std, 80-ft radius centered on caster, 1 rd/level, Fort negates, SR Yes): grants allies in area +2 morale bonus to Strength and Dexterity, and +5 ft enhancement to base land speed.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/elation.json. Live-pipeline tests: `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts::Track 6.4 Offensive, Utility & Sanctified Spells: Ice Slick + Grease, Lava Missile, Shivering Touch, Irians Light, Divine Insight, Valiant Steed` verifies casting, ally morale stat/speed buff delivery, and living-only target gating.'
    ]
  },
  'spells:elderglyphofwarding': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-duration-components'],
    ev: [
      'First review (lane spells-f03-04): ELDER GLYPH OF WARDING (docs/dnd35e/corpus/compendium/spells/E/ELDER GLYPH OF WARDING.md; Clr 8 Abjuration, V/S/M, 10 min, Touch, Permanent until discharged, Reflex half, SR Yes): functions as greater glyph of warding, storing spells up to 8th level or dealing 1d8/CL blast damage.',
      'Runtime check: no Tier 3 spell artifact exists; 8th-level spell storing trigger glyph is unmodeled. No live cast test exists.'
    ]
  },
  'spells:eldersign': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-04): ELDER SIGN (docs/dnd35e/corpus/compendium/spells/E/Elder Sign.md; Call of Cthulhu 140 Abjuration): Target/Effect/Area line is corrupted to literal `0`.',
      'Source quality blocker: corrupted `Target/Effect/Area: 0` destroys canonical target specification (matching `spells:crusade` and `spells:danceofthebee`).'
    ]
  },
  'spells:electricalform': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): ELECTRICAL FORM (docs/dnd35e/corpus/compendium/spells/E/Electrical Form.md; Sor/Wiz 5 Transmutation (Polymorph) [Electricity], V/S, 1 std, Personal, 1 rd/level, None, SR No): transforms caster into living electricity, gaining fly speed, electricity immunity, and shocking touch attacks.',
      'Runtime check: no Tier 3 spell artifact exists; living electricity polymorph overlay with flight and shock touch is unmodeled. No live cast test exists.'
    ]
  },
  'spells:electricalstorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-04): ELECTRICAL STORM (docs/dnd35e/corpus/compendium/spells/E/Electrical Storm.md; Clr/Sor/Wiz 5 Evocation [Electricity], V/S, 1 std, Medium 30-ft radius, 1 rd/level, Reflex half, SR Yes): storm deals 2d6 electricity damage each round to all creatures within area.',
      'Runtime check: no Tier 3 spell artifact exists; recurring electricity damage storm zone requires zone composition. No live cast test exists.'
    ]
  },
  'spells:electricloop': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f03-04): ELECTRIC LOOP (docs/dnd35e/corpus/compendium/spells/E/Electric Loop.md; Sor/Wiz 2 Evocation [Electricity], V/S/M, 1 std, Close, Instantaneous, Reflex half, SR Yes): stroke of lightning jumps between adjacent creatures dealing 1d6/2 CL (max 5d6) and dazing on failed save.',
      'Runtime check: no Tier 3 spell artifact exists; chaining lightning arc with daze rider on failed Reflex save requires targeting composition. No live cast test exists.'
    ]
  },
  'spells:electricorblesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): ELECTRIC ORB, LESSER (docs/dnd35e/corpus/compendium/spells/E/Electric Orb Lesser.md; Sor/Wiz 1 Conjuration (Creation) [Electricity], V/S, 1 std, Close ranged touch, Instantaneous, None, SR No): orb of electricity deals 1d8 damage + 1d8/2 CL above 1st (max 5d8) ignoring SR.',
      'Runtime check: no Tier 3 spell artifact exists; ranged touch conjuration orb dealing SR-ignoring electricity damage requires spell resolution composition. No live cast test exists.'
    ]
  },
  'spells:electricvengeance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-04): ELECTRIC VENGEANCE (docs/dnd35e/corpus/compendium/spells/E/Electric Vengeance.md; Sor/Wiz 2 Evocation [Electricity], V/S, 1 immediate action, Close, Instantaneous, Reflex half, SR Yes): immediate reaction cast when damaged by a melee attack, dealing 2d8 + 1/CL (max 2d8+10) electricity to attacker.',
      'Runtime check: no Tier 3 spell artifact exists; immediate action off-turn damage retaliation spell is unmodeled in spell casting reactions. No live cast test exists.'
    ]
  }
};

emitLane('spells-f03-04', SPELLS_F03_04);
