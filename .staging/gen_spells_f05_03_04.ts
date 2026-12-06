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

const SPELLS_F05_03: Record<string, Spec> = {
  'spells:firestride': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FIRE STRIDE (docs/dnd35e/corpus/compendium/spells/F/Fire Stride.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:firestrideexhalation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FIRE STRIDE EXHALATION (docs/dnd35e/corpus/compendium/spells/F/Fire Stride Exhalation.md; Drd 4/Sor/Wiz 4 Transmutation [Fire], Close): breathes fiery burst and teleports through the flame to target square.',
      'Runtime check: no Tier 3 spell artifact exists; combined breath weapon plus fire-stride teleport requires composite script.'
    ]
  },
  'spells:firetrack': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f05-03): FIRE TRACK (docs/dnd35e/corpus/compendium/spells/F/Fire Track.md; Drd 1/Rgr 1 Divination [Fire], Touch, 1 hour/level): ignites trail of footprints left by fire creatures or fiery trails, granting Survival bonus.',
      'Runtime check: no Tier 3 spell artifact exists; thermal footprint illumination tracking requires composite script.'
    ]
  },
  'spells:firetrap': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FIRE TRAP (docs/dnd35e/corpus/compendium/spells/F/Fire Trap.md; Drd 2/Sor/Wiz 2 Abjuration [Fire], Touch, Permanent, Reflex half): wards closable object detonating for 1d4 + 1/CL fire damage when opened.',
      'Runtime check: no Tier 3 spell artifact exists; object opening fire detonation trap requires composition.'
    ]
  },
  'spells:firewall': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FIRE WALL (docs/dnd35e/corpus/compendium/spells/F/Fire Wall.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: extraction missing description, range, and level.'
    ]
  },
  'spells:fireward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f05-03): FIRE WARD (docs/dnd35e/corpus/compendium/spells/F/Fire Ward.md; Clr 5/Drd 5 Abjuration, Close, 1 hour/level): creates stationary ward absorbing fire damage up to 10 points/CL.',
      'Runtime check: no Tier 3 spell artifact exists; stationary area fire absorption ward requires composition.'
    ]
  },
  'spells:firewater': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FIREWATER (docs/dnd35e/corpus/compendium/spells/F/Firewater.md; Drd 2 Transmutation [Fire], Touch, 1 min/level): transforms ordinary water into volatile flammable liquid dealing fire damage when ignited.',
      'Runtime check: no Tier 3 spell artifact exists; water flammability transmutation requires composite script.'
    ]
  },
  'spells:firewings': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FIRE WINGS (docs/dnd35e/corpus/compendium/spells/F/Fire Wings.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:firststrike': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:action-economy'],
    ev: [
      'First review (lane spells-f05-03): FIRST STRIKE (docs/dnd35e/corpus/compendium/spells/F/First Strike.md; Sor/Wiz 2 Divination, Close, 1 round): grants touched subject +20 insight bonus on initiative roll if cast prior to combat.',
      'Runtime check: no Tier 3 spell artifact exists; pre-combat initiative insight bonus requires composite script.'
    ]
  },
  'spells:fissure': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FISSURE (docs/dnd35e/corpus/compendium/spells/F/Fissure.md; Clr 8/Drd 8 Evocation [Earth], Medium, Reflex negates): tears open massive earth fissure swallowing creatures and crushing them.',
      'Runtime check: no Tier 3 spell artifact exists; environmental chasm opening and crushing requires composite script.'
    ]
  },
  'spells:fistofosanowo': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FIST OF OSANO-WO (docs/dnd35e/corpus/compendium/spells/F/Fist of Osano-Wo.md; Shugenja 6 Evocation [Electricity], Medium, Fortitude partial): summons thunderous lightning fist dealing 1d6/CL electricity and deafening.',
      'Runtime check: no Tier 3 spell artifact exists; divine lightning fist blast requires composition.'
    ]
  },
  'spells:fistofstone': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FIST OF STONE (docs/dnd35e/corpus/compendium/spells/F/Fist of Stone.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fistofyogsothoth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f05-03): FIST OF YOG-SOTHOTH (docs/dnd35e/corpus/compendium/spells/F/Fist of Yog-Sothoth.md; Sor/Wiz 5 Evocation, Medium, Fortitude half): conjures invisible force appendage delivering crushing strikes and bull rushes.',
      'Runtime check: no Tier 3 spell artifact exists; invisible force tentacle strike requires composition.'
    ]
  },
  'spells:flag': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLAG (docs/dnd35e/corpus/compendium/spells/F/Flag.md; Bard 1/Pal 1 Enchantment, Touch, 10 min/level): enchants battle standard granting +1 morale bonus on attacks and saves against fear to nearby allies.',
      'Runtime check: no Tier 3 spell artifact exists; standard-centered morale aura requires composite script.'
    ]
  },
  'spells:flamearrow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FLAME ARROW (docs/dnd35e/corpus/compendium/spells/F/Flame Arrow.md; Sor/Wiz 3 Transmutation [Fire], Close, 10 min/level): turns projectile ammunition into fiery missiles dealing +1d6 fire damage on hit.',
      'Runtime check: no Tier 3 spell artifact exists; projectile ammunition fire rider requires composition.'
    ]
  },
  'spells:flameblade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FLAME BLADE (docs/dnd35e/corpus/compendium/spells/F/Flame Blade.md; Drd 2 Evocation [Fire], 0 ft, 1 min/level): creates a sword of pure fire striking as melee touch attack dealing 1d8 + 1/2 CL fire damage.',
      'Runtime check: no Tier 3 spell artifact exists; wielded flame blade touch weapon requires composition.'
    ]
  },
  'spells:flameboundsymbol': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLAMEBOUND SYMBOL (docs/dnd35e/corpus/compendium/spells/F/Flamebound Symbol.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flameboundweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FLAMEBOUND WEAPON (docs/dnd35e/corpus/compendium/spells/F/Flamebound Weapon.md; Pal 2 Evocation [Fire, Good], Touch, 1 round/level): imbues weapon with sacred silver flame dealing +1d6 holy fire damage to evil foes.',
      'Runtime check: no Tier 3 spell artifact exists; sacred flame weapon rider requires composition.'
    ]
  },
  'spells:flameharvest': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLAME HARVEST (docs/dnd35e/corpus/compendium/spells/F/Flame Harvest.md; Sor/Wiz 5 Evocation [Fire], Touch, Reflex half): traps fire source to burst outward dealing 1d6/CL fire damage when approached.',
      'Runtime check: no Tier 3 spell artifact exists; hearth-triggered fire trap requires composite script.'
    ]
  },
  'spells:flameoffaith': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f05-03): FLAME OF FAITH (docs/dnd35e/corpus/compendium/spells/F/Flame of Faith.md; Clr 3 Evocation, Touch, 1 round/level): temporarily transforms normal nonmagical weapon into a +1 flaming burst weapon.',
      'Runtime check: no Tier 3 spell artifact exists; temporary flaming burst weapon transmutation requires composition.'
    ]
  },
  'spells:flamestrike': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLAME STRIKE (docs/dnd35e/corpus/compendium/spells/F/Flame_Strike.md; Clr 5/Drd 4/Sun 5 Evocation [Fire], Medium, 10-ft radius cylinder, Reflex half): calls down vertical column of divine fire dealing 1d6/CL damage (half fire, half divine).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/flame_strike.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:flamestrikevariant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLAME STRIKE VARIANT (docs/dnd35e/corpus/compendium/spells/F/Flame Strike variant.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: incomplete variant extraction.'
    ]
  },
  'spells:flamewave': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLAME WAVE (docs/dnd35e/corpus/compendium/spells/F/Flame Wave.md; Sor/Wiz 4 Evocation [Fire], Close, Reflex half): unleashes expanding wave of flame rolling forward dealing 1d6 fire/CL (max 15d6).',
      'Runtime check: no Tier 3 spell artifact exists; moving directional flame wave requires composition.'
    ]
  },
  'spells:flamewhips': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLAME WHIPS (docs/dnd35e/corpus/compendium/spells/F/Flame Whips.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flamingsphere': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLAMING SPHERE (docs/dnd35e/corpus/compendium/spells/F/Flaming Sphere.md; Drd 2/Sor/Wiz 2 Evocation [Fire], Medium, 1 round/level, Reflex negates): creates rolling ball of fire directed by caster dealing 2d6 fire damage.',
      'Runtime check: no Tier 3 spell artifact exists; mobile directed fire sphere hazard requires composite script.'
    ]
  },
  'spells:flare': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLARE (docs/dnd35e/corpus/compendium/spells/F/Flare.md; Bard 0/Drd 0/Sor/Wiz 0 Evocation [Light], Close, Fortitude negates): bursts into flash of light dazzling target (-1 on attack rolls) for 1 minute.',
      'Runtime check: no Tier 3 spell artifact exists; dazzle light cantrip requires composition.'
    ]
  },
  'spells:flaringspeed': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FLARING SPEED (docs/dnd35e/corpus/compendium/spells/F/Flaring Speed.md; Sor/Wiz 3 Transmutation [Fire], Personal, 1 round/level): boosts speed by +30 feet, leaving blazing trail of fire in traversed squares.',
      'Runtime check: no Tier 3 spell artifact exists; movement-linked fire trail generation requires composite script.'
    ]
  },
  'spells:flashback': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLASHBACK (docs/dnd35e/corpus/compendium/spells/F/Flashback.md; Bard 2/Sor/Wiz 2 Divination, Close, 1 round/level, Will negates): forces target to experience hallucinatory past trauma, causing daze or confusion.',
      'Runtime check: no Tier 3 spell artifact exists; traumatic memory illusion debuff requires composition.'
    ]
  },
  'spells:flashburst': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLASHBURST (docs/dnd35e/corpus/compendium/spells/F/Flashburst.md; Sor/Wiz 3 Evocation [Light], Close, 20-ft burst, Will partial): dazzling burst of light blinding targets for 2d8 rounds on failed save.',
      'Runtime check: no Tier 3 spell artifact exists; area blindness light burst requires composite script.'
    ]
  },
  'spells:flashflooddarksun35': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-03): FLASH FLOOD (DARK SUN 3.5) (docs/dnd35e/corpus/compendium/spells/F/Flash Flood Dark Sun 3 5.md; Drd 8 Conjuration, Long): calls down torrential flash flood in arid wastes sweeping creatures away.',
      'Runtime check: no Tier 3 spell artifact exists; large-scale flash flood deluge requires composite script.'
    ]
  },
  'spells:flashfloodsandstorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-03): FLASH FLOOD (SANDSTORM) (docs/dnd35e/corpus/compendium/spells/F/Flash Flood Sandstorm.md; Drd 8 Conjuration, Long): creates a wall of rushing water sweeping away desert structures and creatures.',
      'Runtime check: no Tier 3 spell artifact exists; sandstorm flash flood deluge requires composite script.'
    ]
  },
  'spells:flashfreeze': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLASH-FREEZE (docs/dnd35e/corpus/compendium/spells/F/Flash-Freeze.md; Frostburn 094): Level line is completely omitted from extraction header.',
      'Source defect: missing level line prevents determining class lists and spell slot level.'
    ]
  },
  'spells:flashofinsight': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLASH OF INSIGHT (docs/dnd35e/corpus/compendium/spells/F/Flash of Insight.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flashoflightning': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLASH OF LIGHTNING (docs/dnd35e/corpus/compendium/spells/F/Flash of Lightning.md; Sor/Wiz 2 Evocation [Electricity, Light], Close, Reflex partial): flash blinds foes for 1 round and deals 1d6 electricity/2 CL.',
      'Runtime check: no Tier 3 spell artifact exists; electricity and blindness burst requires composition.'
    ]
  },
  'spells:flawlessnavigation': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLAWLESS NAVIGATION (docs/dnd35e/corpus/compendium/spells/F/Flawless Navigation.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flayingtendrils': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLAYING TENDRILS (docs/dnd35e/corpus/compendium/spells/F/Flaying Tendrils.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flaywindburst': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLAYWIND BURST (docs/dnd35e/corpus/compendium/spells/F/Flaywind Burst.md; Drd 5 Evocation [Air], 60-ft line, Reflex half): blasts scouring wind stripping flesh and dealing 1d6/CL damage.',
      'Runtime check: no Tier 3 spell artifact exists; scouring wind line requires composition.'
    ]
  },
  'spells:fleetingfame': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLEETING FAME (docs/dnd35e/corpus/compendium/spells/F/Fleeting Fame.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fleetingfortune': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f05-03): FLEETING FORTUNE (docs/dnd35e/corpus/compendium/spells/F/Fleeting Fortune.md; Bard 1/Clr 2 Transmutation, Close, 1 imm, 1 round): grants +5 luck bonus on a single skill check.',
      'Runtime check: no Tier 3 spell artifact exists; immediate skill check luck bonus requires composition.'
    ]
  },
  'spells:flensing': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLENSING (docs/dnd35e/corpus/compendium/spells/F/Flensing.md; Sor/Wiz 8 Transmutation, Close, 4 rounds, Fortitude partial): strips flesh from target dealing 2d6 damage and 1d6 Cha/Con drain per round.',
      'Runtime check: no Tier 3 spell artifact exists; compounding round-by-round flesh stripping and ability drain requires composite script.'
    ]
  },
  'spells:flesharmor': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLESH ARMOR (docs/dnd35e/corpus/compendium/spells/F/Flesh Armor.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fleshbound': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-03): FLESHBOUND (docs/dnd35e/corpus/compendium/spells/F/Fleshbound.md; Clr 6 Necromancy, Touch, Permanent): binds an extraplanar soul into rotting flesh construct.',
      'Runtime check: no Tier 3 spell artifact exists; soul binding into flesh construct requires composite script.'
    ]
  },
  'spells:fleshripper': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-03): FLESH RIPPER (docs/dnd35e/corpus/compendium/spells/F/Flesh Ripper.md; Sor/Wiz 3 Evocation, Close): launches slashing claws of force making ranged touch attack dealing 1d6/CL slashing damage with high critical threat.',
      'Runtime check: no Tier 3 spell artifact exists; force claw ranged touch attack requires composition.'
    ]
  },
  'spells:fleshshiver': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLESH SHIVER (docs/dnd35e/corpus/compendium/spells/F/Flesh Shiver.md; Sor/Wiz 6 Necromancy, Close, Fortitude negates): target is stunned and bone liquefies dealing 1d6/CL damage.',
      'Runtime check: no Tier 3 spell artifact exists; bone liquefaction and stun delivery requires composite script.'
    ]
  },
  'spells:fleshtoice': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLESH TO ICE (docs/dnd35e/corpus/compendium/spells/F/Flesh to Ice.md; Sor/Wiz 5 Transmutation [Cold], Medium, Fortitude negates): transmutes target living flesh into inanimate ice statue.',
      'Runtime check: no Tier 3 spell artifact exists; cold petrification into ice statue requires composite script.'
    ]
  },
  'spells:fleshtosalt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLESH TO SALT (docs/dnd35e/corpus/compendium/spells/F/Flesh to Salt.md; Sor/Wiz 5 Transmutation, Medium, Fortitude negates): transforms target into statue of solid crystalline salt.',
      'Runtime check: no Tier 3 spell artifact exists; salt statue petrification requires composite script.'
    ]
  },
  'spells:fleshtosaltmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLESH TO SALT, MASS (docs/dnd35e/corpus/compendium/spells/F/Flesh to Salt Mass.md; Sor/Wiz 9 Transmutation, Medium, Fortitude negates): mass version petrifying multiple living targets into salt statues.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target salt petrification requires composite script.'
    ]
  },
  'spells:fleshtostone': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-03): FLESH TO STONE (docs/dnd35e/corpus/compendium/spells/F/Flesh_to_Stone.md; Sor/Wiz 6 Transmutation, Medium, Instantaneous, Fortitude negates): petrifies subject creature into stone statue.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/flesh_to_stone.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:fleshward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f05-03): FLESH WARD (docs/dnd35e/corpus/compendium/spells/F/Flesh Ward.md; Sor/Wiz 3 Abjuration, Touch, 1 min/level): grants touched subject DR 5/adamantine against natural weapons and unarmed strikes.',
      'Runtime check: no Tier 3 spell artifact exists; natural weapon damage reduction ward requires composite script.'
    ]
  },
  'spells:flexform': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-03): FLEXFORM (docs/dnd35e/corpus/compendium/spells/F/Flexform.md; Sor/Wiz 2 Transmutation, Touch, 1 min/level): renders body flexible, allowing creature to squeeze through narrow spaces with no penalty.',
      'Runtime check: no Tier 3 spell artifact exists; body squeeze mobility buff requires composition.'
    ]
  }
};

const SPELLS_F05_04: Record<string, Spec> = {
  'spells:flickeringflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-04): FLICKERING FLAME (docs/dnd35e/corpus/compendium/spells/F/Flickering Flame.md; Wu Jen 1 Illusion, Personal, 1 round/level): creates optical illusions in flickering firelight granting 20% concealment.',
      'Runtime check: no Tier 3 spell artifact exists; flame illusion concealment requires composite script.'
    ]
  },
  'spells:flightofdoves': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FLIGHT OF DOVES (docs/dnd35e/corpus/compendium/spells/F/Flight of Doves.md; Sanctified 3 Conjuration, Close, Reflex partial): releases flock of radiant doves blinding evil creatures and preventing attacks.',
      'Runtime check: no Tier 3 spell artifact exists; holy dove blinding burst requires composite script.'
    ]
  },
  'spells:flightofthedragon': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FLIGHT OF THE DRAGON (docs/dnd35e/corpus/compendium/spells/F/Flight of the Dragon.md): source text contains replacement-character corruption (\\uFFFD).',
      'Source defect: replacement character corruption degrades source integrity.'
    ]
  },
  'spells:float': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-04): FLOAT (docs/dnd35e/corpus/compendium/spells/F/Float.md; Sor/Wiz 0 Transmutation, Close, 1 min/level): causes nonliving object up to 10 lbs to float gently 1 foot above surface.',
      'Runtime check: no Tier 3 spell artifact exists; gentle levitation cantrip requires composite script.'
    ]
  },
  'spells:flockofblood': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-04): FLOCK OF BLOOD (docs/dnd35e/corpus/compendium/spells/F/Flock of Blood.md; Corrupt 7 Conjuration [Evil], Medium, 1 round/level): conjures swarms of fiendish blood flies draining blood from victims.',
      'Runtime check: no Tier 3 spell artifact exists; fiendish swarm blood drain requires composite script.'
    ]
  },
  'spells:flowsight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-04): FLOW SIGHT (docs/dnd35e/corpus/compendium/spells/F/Flow Sight.md; Shugenja 3 Divination, Touch, 1 min/level): senses surroundings through the flow of a connected stream or water conduit.',
      'Runtime check: no Tier 3 spell artifact exists; water flow remote sensing requires composite script.'
    ]
  },
  'spells:fly': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-04): FLY (docs/dnd35e/corpus/compendium/spells/F/Fly.md; Sor/Wiz 3/Travel 3 Transmutation, Touch, 1 min/level): subject can fly at speed of 60 feet with good maneuverability.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fly.json (`fly_bundle`, ruleKey `can_fly`, grantedTag `fly_active`). Live-pipeline test: `tests/dnd35e/combat/mechanics_3d.test.ts::3D elevation combat mechanics` lines 99-119 explicitly tests the Fly status effect, verifying resolution of fly movement speed (resolveDnD35eMovementModes), hovering support over open air at (3,2,1), and expiry drop to ground elevation z=0 during status-effect tick processing.'
    ]
  },
  'spells:flylikeanarrow': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FLY LIKE AN ARROW (docs/dnd35e/corpus/compendium/spells/F/Fly Like an Arrow.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flymass': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FLY, MASS (docs/dnd35e/corpus/compendium/spells/F/Fly Mass.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:flyswift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-04): FLY, SWIFT (docs/dnd35e/corpus/compendium/spells/F/Fly Swift.md; Bard 2/Sor/Wiz 2 Transmutation, Personal, 1 swift, 1 round): grants caster 60-ft fly speed with good maneuverability for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; swift short-duration flight grant requires composition.'
    ]
  },
  'spells:focalstone': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FOCAL STONE (docs/dnd35e/corpus/compendium/spells/F/Focal Stone.md; Sor/Wiz 1 Transmutation, Touch, 1 day/level): stores an arcane spell inside gemstone for later retrieval.',
      'Runtime check: no Tier 3 spell artifact exists; gemstone spell reservoir requires composite script.'
    ]
  },
  'spells:focusalivesnakemesmerizingglare': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FOCUS: ALIVE SNAKE: MESMERIZING GLARE (docs/dnd35e/corpus/compendium/spells/F/Focus  Alive Snake  Mesmerizing Glare.md; Sor/Wiz 2 Enchantment, Close, Will negates): serpent gaze fascinates target.',
      'Runtime check: no Tier 3 spell artifact exists; serpentine gaze fascination requires composition.'
    ]
  },
  'spells:focusingchant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FOCUSING CHANT (docs/dnd35e/corpus/compendium/spells/F/Focusing Chant.md): compendium extraction is completely corrupted by a Complete Adventurer spell index dump displacing description, range (-), and level.',
      'Source defect: severe compendium extraction contamination precludes mechanical evaluation.'
    ]
  },
  'spells:focustouchstoneenergy': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FOCUS TOUCHSTONE ENERGY (docs/dnd35e/corpus/compendium/spells/F/Focus Touchstone Energy.md; Sor/Wiz 5 Transmutation, Personal): unlocks higher-order abilities of an attuned planar touchstone site.',
      'Runtime check: no Tier 3 spell artifact exists; planar touchstone channeler requires composite script.'
    ]
  },
  'spells:foebane': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f05-04): FOEBANE (docs/dnd35e/corpus/compendium/spells/F/Foebane.md; Rgr 4 Transmutation, Touch, 1 round/level): weapon gains +2 enhancement bonus and +2d6 damage against favored enemies, bypassing DR.',
      'Runtime check: no Tier 3 spell artifact exists; favored enemy specific bane weapon transmutation requires composite script.'
    ]
  },
  'spells:fogcloud': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-04): FOG CLOUD (docs/dnd35e/corpus/compendium/spells/F/Fog_Cloud.md; Drd 2/Sor/Wiz 2/Water 2 Conjuration (Creation), Medium, 20-ft radius, 10 min/level): creates bank of dense fog obscuring all sight beyond 5 feet and granting concealment.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/fog_cloud.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:fogoffear': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FOG OF FEAR (docs/dnd35e/corpus/compendium/spells/F/Fog of Fear.md; Sor/Wiz 3 Necromancy (Fear), Medium, Will partial): bank of eerie mist panics creatures failing save and obscures sight.',
      'Runtime check: no Tier 3 spell artifact exists; fear-inducing fog hazard requires composite script.'
    ]
  },
  'spells:followtheflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-04): FOLLOW THE FLAME (docs/dnd35e/corpus/compendium/spells/F/Follow the Flame.md; Shugenja 4 Divination [Fire], Long, 1 hour/level): traces thermal path of fire or creature emitting intense heat.',
      'Runtime check: no Tier 3 spell artifact exists; thermal path divination requires composite script.'
    ]
  },
  'spells:followtheleader': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f05-04): FOLLOW THE LEADER (docs/dnd35e/corpus/compendium/spells/F/Follow the Leader.md; Bard 2 Enchantment, Close, 10 min/level): charms audience to fall into line and march behind the caster.',
      'Runtime check: no Tier 3 spell artifact exists; processional parade charm compulsion requires composition.'
    ]
  },
  'spells:footpadsgrace': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FOOTPAD’S GRACE (docs/dnd35e/corpus/compendium/spells/F/Footpad’s Grace.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:footstepsofthequarry': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f05-04): FOOTSTEPS OF THE QUARRY (docs/dnd35e/corpus/compendium/spells/F/Footsteps of the Quarry.md; Rgr 2 Divination, Touch, 1 hour/level): causes quarry footprints to glow faintly, granting automatic tracking.',
      'Runtime check: no Tier 3 spell artifact exists; glowing footprint track assistance requires composite script.'
    ]
  },
  'spells:foragingcharm': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORAGING CHARM (docs/dnd35e/corpus/compendium/spells/F/Foraging Charm.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:forbid': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORBID (docs/dnd35e/corpus/compendium/spells/F/Forbid.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: extraction missing description, range, and level.'
    ]
  },
  'spells:forbiddance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORBIDDANCE (docs/dnd35e/corpus/compendium/spells/F/Forbiddance.md; Clr 6 Abjuration, Medium, Permanent): seals area against planar transit and deals up to 12d6 holy damage to contrary alignments.',
      'Runtime check: no Tier 3 spell artifact exists; permanent dimensional lock and alignment damage ward requires composite script.'
    ]
  },
  'spells:forbiddenspeech': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORBIDDEN SPEECH (docs/dnd35e/corpus/compendium/spells/F/Forbidden Speech.md; Sor/Wiz 5 Enchantment (Compulsion), Close, Permanent, Will negates): prevents subject from communicating on a specific secret topic.',
      'Runtime check: no Tier 3 spell artifact exists; selective linguistic censorship compulsion requires composite script.'
    ]
  },
  'spells:forceburn': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:metamagic-concentration-dispel'],
    ev: [
      'First review (lane spells-f05-04): FORCEBURN (docs/dnd35e/corpus/compendium/spells/F/Forceburn.md; Sor/Wiz 6 Evocation [Force], Medium): dispels force effects and burns prepared spell slots or spell points of target.',
      'Runtime check: no Tier 3 spell artifact exists; force effect dispelling and slot burn requires composition.'
    ]
  },
  'spells:forcecage': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-04): FORCECAGE (docs/dnd35e/corpus/compendium/spells/F/Forcecage.md; Sor/Wiz 7 Evocation [Force], Close, 2 hour/level): creates an immobile, invisible prison of force (barred cage or windowless cell) trapping creatures inside.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/forcecage.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:forcechest': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORCECHEST (docs/dnd35e/corpus/compendium/spells/F/Forcechest.md; Sor/Wiz 4 Evocation [Force], Close, 1 hour/level): conjures an indestructible chest of pure force to store and protect items.',
      'Runtime check: no Tier 3 spell artifact exists; force chest item container requires composition.'
    ]
  },
  'spells:forcedincorporeality': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORCED INCORPOREALITY (docs/dnd35e/corpus/compendium/spells/F/Forced Incorporeality.md; Sor/Wiz 4 Transmutation, Close, 1 round/level, Will negates): strips physical substance from creature, forcing it into incorporeal state.',
      'Runtime check: no Tier 3 spell artifact exists; involuntary incorporeality transformation requires composite script.'
    ]
  },
  'spells:forcedmanifestation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORCED MANIFESTATION (docs/dnd35e/corpus/compendium/spells/F/Forced Manifestation.md; Sor/Wiz 3 Abjuration, Close, 1 round/level, Will negates): forces ethereal or incorporeal creature to materialize corporeal form.',
      'Runtime check: no Tier 3 spell artifact exists; corporeal materialization enforcement requires composite script.'
    ]
  },
  'spells:forcehammer': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f05-04): FORCE HAMMER (docs/dnd35e/corpus/compendium/spells/F/Force Hammer.md; Clr 2 Evocation [Force], Medium, Fortitude half): hurls hammer of force striking for 1d4 force/CL (max 5d4) and knocks prone.',
      'Runtime check: no Tier 3 spell artifact exists; thrown force hammer ranged attack requires composition.'
    ]
  },
  'spells:forceladder': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-04): FORCE LADDER (docs/dnd35e/corpus/compendium/spells/F/Force Ladder.md; Sor/Wiz 1 Evocation [Force], Close, 1 min/level): conjures rigid ladder of force up to 60 feet tall supporting climber weight.',
      'Runtime check: no Tier 3 spell artifact exists; conjured vertical force ladder traversal requires composite script.'
    ]
  },
  'spells:forcemissilestorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-04): FORCE MISSILE STORM (docs/dnd35e/corpus/compendium/spells/F/Force Missile Storm.md; Sor/Wiz 4 Evocation [Force], Medium): unleashes storm of force missiles dealing 1d4+1 force damage per missile with no miss chance.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target force missile swarm requires composite script.'
    ]
  },
  'spells:forceofnature': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f05-03): FORCE OF NATURE (docs/dnd35e/corpus/compendium/spells/F/Force of Nature.md; Drd 7 Conjuration, Long, 1 round/level): calls forth a titanic elemental force of nature rampaging across the battlefield.',
      'Runtime check: no Tier 3 spell artifact exists; primal nature avatar summon requires composite script.'
    ]
  },
  'spells:forceofnaturegreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORCE OF NATURE, GREATER (docs/dnd35e/corpus/compendium/spells/F/Force of Nature Greater.md): description reports "No description available.", range dash (--), and no level line.',
      'Source defect: multiple structural omissions in compendium extraction prevent mechanical evaluation.'
    ]
  },
  'spells:forceofwill': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORCE OF WILL (docs/dnd35e/corpus/compendium/spells/F/Force of Will.md; Sor/Wiz 3 Abjuration, Personal, 1 round/level): channels force of will to grant +4 bonus on saves against enchantment spells.',
      'Runtime check: no Tier 3 spell artifact exists; enchantment saving throw resistance requires composition.'
    ]
  },
  'spells:forcesphere': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f05-04): FORCE SPHERE (docs/dnd35e/corpus/compendium/spells/F/Force Sphere.md; Sor/Wiz 4 Evocation [Force], Close, 1 round/level, Reflex negates): encloses target in sphere of force preventing movement and line of effect.',
      'Runtime check: no Tier 3 spell artifact exists; mobile force containment sphere requires composite script.'
    ]
  },
  'spells:forceward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f05-04): FORCE WARD (docs/dnd35e/corpus/compendium/spells/F/Force Ward.md; Clr 3/Sor/Wiz 3 Abjuration, Personal, 1 min/level): grants immunity to magic missiles and damage reduction against force effects.',
      'Runtime check: no Tier 3 spell artifact exists; force effect barrier and immunity requires composite script.'
    ]
  },
  'spells:forcewave': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f05-04): FORCE WAVE (docs/dnd35e/corpus/compendium/spells/F/Force Wave.md; Sor/Wiz 2 Evocation [Force], Close): bull rushes creatures in 10-ft burst with an effective Strength of 20 + CL.',
      'Runtime check: no Tier 3 spell artifact exists; burst force bull rush maneuver requires composite script.'
    ]
  },
  'spells:foresight': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORESIGHT (docs/dnd35e/corpus/compendium/spells/F/Foresight.md; Sor/Wiz 9/Knowledge 9 Divination, Personal, 10 min/level): grants powerful sixth sense regarding impending harm, +2 insight to AC/Reflex, and negates flat-footed status.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/foresight.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:forestchild': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-04): FOREST CHILD (docs/dnd35e/corpus/compendium/spells/F/Forest Child.md; Drd 6 Conjuration, Medium, 1 round/level): conjures duplicate made of wood and leaves to decoy foes.',
      'Runtime check: no Tier 3 spell artifact exists; wooden decoy duplicate requires composition.'
    ]
  },
  'spells:foresteyes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f05-04): FOREST EYES (docs/dnd35e/corpus/compendium/spells/F/Forest Eyes.md; Drd 3 Divination, 1 mile, 10 min/level): senses audio/visual surroundings through the canopy of a forest.',
      'Runtime check: no Tier 3 spell artifact exists; regional forest sensory apparatus requires composition.'
    ]
  },
  'spells:forestfold': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORESTFOLD (docs/dnd35e/corpus/compendium/spells/F/Forestfold.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:foreversecret': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FOREVER SECRET (docs/dnd35e/corpus/compendium/spells/F/Forever Secret.md; Sor/Wiz 8 Abjuration, Touch, Permanent): permanently protects a designated secret in subject mind against divination and mind reading.',
      'Runtime check: no Tier 3 spell artifact exists; permanent secret mind shield requires composite script.'
    ]
  },
  'spells:forget': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORGET (docs/dnd35e/corpus/compendium/spells/F/Forget.md; Bard 2/Sor/Wiz 2 Enchantment, Close, Permanent, Will negates): erases subject memory of the last 1 minute of events.',
      'Runtime check: no Tier 3 spell artifact exists; short-term memory erasure requires composition.'
    ]
  },
  'spells:forgetspell': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f05-04): FORGET SPELL (docs/dnd35e/corpus/compendium/spells/F/Forget Spell.md; Sor/Wiz 4 Enchantment, Close, Will negates): causes spellcaster target to lose one prepared spell or spell slot of highest castable level.',
      'Runtime check: no Tier 3 spell artifact exists; prepared spell slot erasure requires composite script.'
    ]
  },
  'spells:formofthedeserthunter': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates'],
    ev: [
      'First review (lane spells-f05-04): FORM OF THE DESERT HUNTER (docs/dnd35e/corpus/compendium/spells/F/Form of the Desert Hunter.md; Drd 4 Transmutation, Personal, 1 hour/level): transforms caster into a giant scorpion or desert predator.',
      'Runtime check: no Tier 3 spell artifact exists; specific desert predator polymorph transformation requires composite script.'
    ]
  },
  'spells:formofthethreefoldbeast': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORM OF THE THREEFOLD BEAST (docs/dnd35e/corpus/compendium/spells/F/Form of the Threefold Beast.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:fortifycoldcreatures': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f05-04): FORTIFY COLD CREATURES (docs/dnd35e/corpus/compendium/spells/F/Fortify Cold Creatures.md; Clr 5/Drd 5 Transmutation [Cold], Close, 1 hour/level): grants cold subtype creatures +1 HP/HD, +1 turn resistance, and +2 saves.',
      'Runtime check: no Tier 3 spell artifact exists; subtype-specific hit die fortification buff requires composite script.'
    ]
  },
  'spells:fortifydragonmark': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f05-04): FORTIFY DRAGONMARK (docs/dnd35e/corpus/compendium/spells/F/Fortify Dragonmark.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  }
};

emitLane('spells-f05-03', SPELLS_F05_03);
emitLane('spells-f05-04', SPELLS_F05_04);
