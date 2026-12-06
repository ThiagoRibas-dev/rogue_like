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

const SPELLS_F04_01: Record<string, Spec> = {
  'spells:electricvengeancegreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ELECTRIC VENGEANCE, GREATER (docs/dnd35e/corpus/compendium/spells/E/Electric Vengeance Greater.md; PHB2 110 Sor/Wiz 5 Evocation [Electricity], V/S, 1 imm): Range line is corrupted with a dash (--).',
      'Source defect: range dash prevents deterministically identifying target distance rules.'
    ]
  },
  'spells:electrifiedlair': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ELECTRIFIED LAIR (docs/dnd35e/corpus/compendium/spells/E/Electrified Lair.md; Dragon Magazine 308 22 Abjuration [Electricity], Sor/Wiz 4, 1 hour/level): wards dragon lair with electrical traps dealing damage to intruders.',
      'Runtime check: no Tier 3 spell artifact exists; warding discharge field requires composite script.'
    ]
  },
  'spells:elementalarmor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL ARMOR (docs/dnd35e/corpus/compendium/spells/E/Elemental Armor.md; Clr 3/Drd 3 Abjuration, Touch, 1 min/level): grants energy resistance and deals retaliatory elemental damage to melee attackers.',
      'Runtime check: no Tier 3 spell artifact exists; reactive elemental retaliation upon weapon hit requires composite script.'
    ]
  },
  'spells:elementalblade': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL BLADE (docs/dnd35e/corpus/compendium/spells/E/Elemental Blade.md; Dragonlance: War of the Lance 46 Evocation, Sor/Wiz 3/Clr 4, Touch, 1 round/level): imbues weapon with elemental damage of chosen type.',
      'Runtime check: no Tier 3 spell artifact exists; weapon energy damage rider requires composite script.'
    ]
  },
  'spells:elementalbody': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL BODY (docs/dnd35e/corpus/compendium/spells/E/Elemental Body.md): description section reports "No description available." with sourceQuality partial.',
      'Source defect: missing spell description prevents mechanical verification.'
    ]
  },
  'spells:elementalburst': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL BURST (docs/dnd35e/corpus/compendium/spells/E/Elemental Burst.md; Sor/Wiz 1 / Wu Jen 1 Evocation, Close, Reflex half): detonates target element dealing 1d4/CL damage.',
      'Runtime check: no Tier 3 spell artifact exists; target element requirement and scaling burst requires composite script.'
    ]
  },
  'spells:elementalchariot': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL CHARIOT (docs/dnd35e/corpus/compendium/spells/E/Elemental Chariot.md; Conjuration, 10 min/level): summons flying elemental chariot capable of high-speed conveyance.',
      'Runtime check: no Tier 3 spell artifact exists; elemental vehicle conveyance requires composite script.'
    ]
  },
  'spells:elementalchariotgreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL CHARIOT, GREATER (docs/dnd35e/corpus/compendium/spells/E/Elemental Chariot Greater.md): missing description, range dash (--), and no level line.',
      'Source defect: multiple structural omissions in compendium extraction prevent mechanical evaluation.'
    ]
  },
  'spells:elementaldart': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL DART (docs/dnd35e/corpus/compendium/spells/E/Elemental Dart.md; Sor/Wiz 2 Evocation, Close): fires ranged touch darts of chosen energy dealing 1d6+1 per dart.',
      'Runtime check: no Tier 3 spell artifact exists; multi-dart energy touch attack requires composite script.'
    ]
  },
  'spells:elementaleye': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL EYE (docs/dnd35e/corpus/compendium/spells/E/Elemental Eye.md; Complete Mage 103 Divination, Wu Jen 3, Long, 1 min/level): projects sensory apparatus into an elemental object.',
      'Runtime check: no Tier 3 spell artifact exists; remote elemental sensor requires composition.'
    ]
  },
  'spells:elementalfamiliar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL FAMILIAR (docs/dnd35e/corpus/compendium/spells/E/Elemental Familiar.md; Sor/Wiz 3 Transmutation, Touch, 1 hour/level): applies an elemental template to the caster familiar.',
      'Runtime check: no Tier 3 spell artifact exists; familiar template overlay requires composite script.'
    ]
  },
  'spells:elementalguardian': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL GUARDIAN (docs/dnd35e/corpus/compendium/spells/E/Elemental Guardian.md; Dragon Magazine 347 Conjuration (Summoning), Clr 5/Drd 4/Sor/Wiz 5, Close, 1 day/level): summons elemental sentinel to guard area.',
      'Runtime check: no Tier 3 spell artifact exists; stationary guardian summon requires composite script.'
    ]
  },
  'spells:elementalprod': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL PROD (docs/dnd35e/corpus/compendium/spells/E/Elemental Prod.md; Magic of Eberron Abjuration, Artificer 2, Touch, 1 min/level): imbues staff to herd or hold elementals at bay.',
      'Runtime check: no Tier 3 spell artifact exists; elemental herding/holding staff requires composite script.'
    ]
  },
  'spells:elementalstorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL STORM (docs/dnd35e/corpus/compendium/spells/E/Elemental Storm.md; Dark Sun 3.5 153 Evocation, Clr 8/Drd 7, Long, Reflex half): unleashes a massive storm of elemental destruction dealing 1d6/CL damage.',
      'Runtime check: no Tier 3 spell artifact exists; multi-element regional storm requires composition.'
    ]
  },
  'spells:elementalstrike': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL STRIKE (docs/dnd35e/corpus/compendium/spells/E/Elemental Strike.md; Clr 5/Drd 4 Evocation, Medium, Reflex half): calls down a cylinder of divine and elemental energy dealing 1d6/CL damage.',
      'Runtime check: no Tier 3 spell artifact exists; split-type divine/elemental cylinder requires composition.'
    ]
  },
  'spells:elementalswarm': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL SWARM (docs/dnd35e/corpus/compendium/spells/E/Elemental Swarm.md; Druid 9 / Air/Earth/Fire/Water 9 Conjuration (Summoning), Medium, 10 min/level): summons 2d4 Large elementals, followed by 1d4 Huge, then 1 greater.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/elemental_swarm.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:elementalvessel': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL VESSEL (docs/dnd35e/corpus/compendium/spells/E/Elemental Vessel.md; Shugenja 7 Conjuration, Close, 24 hours): creates a seaworthy sailing vessel from raw elements.',
      'Runtime check: no Tier 3 spell artifact exists; elemental vessel creation requires composition.'
    ]
  },
  'spells:elementalward': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL WARD (docs/dnd35e/corpus/compendium/spells/E/Elemental Ward.md; Wu Jen 4 Abjuration, 60 ft emanation): turns or panics elementals of chosen subtype failing Will save.',
      'Runtime check: no Tier 3 spell artifact exists; elemental turning/repulsion ward requires composite script.'
    ]
  },
  'spells:elementalweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ELEMENTAL WEAPON (docs/dnd35e/corpus/compendium/spells/E/Elemental Weapon.md; Clr 4 Transmutation, Touch, 1 min/level): imbues melee weapon with +1d6 energy damage of chosen elemental type.',
      'Runtime check: no Tier 3 spell artifact exists; temporary weapon elemental rider requires composition.'
    ]
  },
  'spells:elfdisguise': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-01): ELF DISGUISE (docs/dnd35e/corpus/compendium/spells/E/Elf Disguise.md; Sor/Wiz 1 Transmutation, Touch, 10 min/level): causes recipient body to become elastic/pliable, granting reach and escape bonuses.',
      'Runtime check: no Tier 3 spell artifact exists; elasticity reach buff requires composition.'
    ]
  },
  'spells:embraceofendlessday': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-01): EMBRACE OF ENDLESS DAY (docs/dnd35e/corpus/compendium/spells/E/Embrace of Endless Day.md; Clr 4/Pal 3 Transmutation, Touch, 1 round/level): blesses companion with divine radiance and darkvision.',
      'Runtime check: no Tier 3 spell artifact exists; radiance and holy buff require composite script.'
    ]
  },
  'spells:embraceofkenrojijin': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): EMBRACE OF KENRO-JI-JIN (docs/dnd35e/corpus/compendium/spells/E/Embrace of Kenro Ji Jin.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description section prevents mechanical verification.'
    ]
  },
  'spells:embracethedarkchaos': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'progression:class-levels'],
    ev: [
      'First review (lane spells-f04-01): EMBRACE THE DARK CHAOS (docs/dnd35e/corpus/compendium/spells/E/Embrace the Dark Chaos.md; Clr 8/Sor/Wiz 8 Transmutation [Chaotic], Touch, Instantaneous): replaces any one general feat with an Abyssal heritor feat.',
      'Runtime check: no Tier 3 spell artifact exists; permanent feat swapping requires composite progression script.'
    ]
  },
  'spells:embracethewild': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): EMBRACE THE WILD (docs/dnd35e/corpus/compendium/spells/E/Embrace the Wild.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:emeraldburst': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): EMERALD BURST (docs/dnd35e/corpus/compendium/spells/E/Emerald Burst.md; Sor/Wiz 5 Evocation, Close, Reflex half): explodes infused emerald for 1d6/CL sonic/force damage and deafens.',
      'Runtime check: no Tier 3 spell artifact exists; gem explosion burst requires composition.'
    ]
  },
  'spells:emeraldflamefist': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): EMERALD FLAME FIST (docs/dnd35e/corpus/compendium/spells/E/Emerald Flame Fist.md; Sor/Wiz 7 Evocation [Fire], Touch, 1 round/level): delivers melee touch attacks dealing 3d6 + 1/CL fire with secondary round burn.',
      'Runtime check: no Tier 3 spell artifact exists; persistent flaming touch requires composition.'
    ]
  },
  'spells:emeraldplanes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): EMERALD PLANES (docs/dnd35e/corpus/compendium/spells/E/Emerald Planes.md; Sor/Wiz 2 Evocation [Force], Medium, 1 round/level): conjures floating green force planes providing cover or stepping surfaces.',
      'Runtime check: no Tier 3 spell artifact exists; conjured mobile force planes require composite script.'
    ]
  },
  'spells:emotion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions'],
    ev: [
      'First review (lane spells-f04-01): EMOTION (docs/dnd35e/corpus/compendium/spells/E/Emotion.md; Bard 4/Clr 5/Sor/Wiz 5 Enchantment, Close): infuses liquid with emotion (fear, hope, rage, despair) affecting whoever drinks it.',
      'Runtime check: no Tier 3 spell artifact exists; liquid emotion infusion requires composition.'
    ]
  },
  'spells:empathy': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f04-01): EMPATHY (docs/dnd35e/corpus/compendium/spells/E/Empathy.md; Bard 1/Sor/Wiz 1 Divination, Close, Concentration): detects emotional state of target granting Sense Motive bonus.',
      'Runtime check: no Tier 3 spell artifact exists; emotional sensor requires composition.'
    ]
  },
  'spells:empowervenom': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f04-01): EMPOWER VENOM (docs/dnd35e/corpus/compendium/spells/E/Empower Venom.md; Drd 5/Sor/Wiz 6 Transmutation, Touch, 1 min/level): increases save DC by +2 and ability damage of natural poison by 50%.',
      'Runtime check: no Tier 3 spell artifact exists; poison DC and damage multiplier requires composite script.'
    ]
  },
  'spells:empyrealecstasy': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    ev: [
      'First review (lane spells-f04-01): EMPYREAL ECSTASY (docs/dnd35e/corpus/compendium/spells/E/Empyreal Ecstasy.md; Bard 6/Pleasure 7 Abjuration, 30 ft, 1 min/level): removes pain penalties, halves melee/ranged damage taken, and renders immune to mind-affecting spells.',
      'Runtime check: no Tier 3 spell artifact exists; pain relief + damage halving + mind-affecting immunity requires composite script.'
    ]
  },
  'spells:enchant': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ENCHANT (docs/dnd35e/corpus/compendium/spells/E/Enchant.md; Sor/Wiz 6 Evocation, Personal, 1 round/level): weapon deals 1 fire damage per caster level until duration ends.',
      'Runtime check: no Tier 3 spell artifact exists; scaling fire weapon rider requires composition.'
    ]
  },
  'spells:enchantmentdisruption': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel'],
    ev: [
      'First review (lane spells-f04-01): ENCHANTMENT DISRUPTION (docs/dnd35e/corpus/compendium/spells/E/Enchantment Disruption.md; Sor/Wiz 1 Abjuration, Close): drains 1d6 charges/CL from charged magic items in area.',
      'Runtime check: no Tier 3 spell artifact exists; item charge drain requires composite script.'
    ]
  },
  'spells:end': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:metamagic-concentration-dispel'],
    ev: [
      'First review (lane spells-f04-01): END (docs/dnd35e/corpus/compendium/spells/E/End.md; Sor/Wiz 1/Clr 1 Abjuration, Medium): automatically dismisses a spell previously cast by the caster of lower level.',
      'Runtime check: no Tier 3 spell artifact exists; targeted self-spell dismissal requires composition.'
    ]
  },
  'spells:endlessdeluge': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ENDLESS DELUGE (docs/dnd35e/corpus/compendium/spells/E/Endless Deluge.md; Shugenja 7 Conjuration, 1 mile, 10 min/level): creates torrential downpour shutting down outdoor movement and vision.',
      'Runtime check: no Tier 3 spell artifact exists; large-scale weather disruption requires composition.'
    ]
  },
  'spells:endlessdepths': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ENDLESS DEPTHS (docs/dnd35e/corpus/compendium/spells/E/Endless Depths.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:endlessseas': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ENDLESS SEAS (docs/dnd35e/corpus/compendium/spells/E/Endless Seas.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:endlessslumber': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ENDLESS SLUMBER (docs/dnd35e/corpus/compendium/spells/E/Endless Slumber.md; Bard 5/Sor/Wiz 6 Enchantment (Compulsion), Close, Permanent, Will negates): puts target into permanent supernatural sleep.',
      'Runtime check: no Tier 3 spell artifact exists; permanent sleep compulsion requires composite script.'
    ]
  },
  'spells:endofillusions': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    ev: [
      'First review (lane spells-f04-01): END OF ILLUSIONS (docs/dnd35e/corpus/compendium/spells/E/End of Illusions.md; Shugenja 8 Divination, Personal, 1 min/level): grants true seeing and automatically dispels illusions within 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; true seeing plus active illusion dispelling aura requires composition.'
    ]
  },
  'spells:endtostrife': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): END TO STRIFE (docs/dnd35e/corpus/compendium/spells/E/End to Strife.md; Clr 9/Apostle of Peace 9 Enchantment, 80 ft, 1 round/level): deals 20d6 lethal damage to any creature making an attack within the area.',
      'Runtime check: no Tier 3 spell artifact exists; attack-triggered retribution aura requires composition.'
    ]
  },
  'spells:endureelements': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-01): ENDURE ELEMENTS (docs/dnd35e/corpus/compendium/spells/E/Endure_Elements.md; Clr 1/Drd 1/Sor/Wiz 1 Abjuration, Touch, 24 hours): grants environmental temperature tolerance (-50 to 140 degrees F).',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/endure_elements.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:enduringflight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-01): ENDURING FLIGHT (docs/dnd35e/corpus/compendium/spells/E/Enduring Flight.md; Sor/Wiz 4 Transmutation, Personal, 1 hour/level): extends flight speed while carrying medium armor or medium load.',
      'Runtime check: no Tier 3 spell artifact exists; flight encumbrance accommodation requires composition.'
    ]
  },
  'spells:enduringscrutiny': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ENDURING SCRUTINY (docs/dnd35e/corpus/compendium/spells/E/Enduring Scrutiny.md; Pal 3/Sor/Wiz 3 Divination, Close, 1 day/level): alerts caster when subject performs designated action.',
      'Runtime check: no Tier 3 spell artifact exists; conditional trigger surveillance requires composition.'
    ]
  },
  'spells:energetichealing': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ENERGETIC HEALING (docs/dnd35e/corpus/compendium/spells/E/Energetic Healing.md; Clr 5/Drd 5 Conjuration (Healing), Touch, 10 min/level): grants immunity to one energy type and converts damage into healing up to 2 HP/CL.',
      'Runtime check: no Tier 3 spell artifact exists; energy absorption into vitality pool requires composition.'
    ]
  },
  'spells:energizedshield': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ENERGIZED SHIELD (docs/dnd35e/corpus/compendium/spells/E/Energized Shield.md): missing description, range dash (--), and no level line.',
      'Source defect: extraction missing description, range, and level.'
    ]
  },
  'spells:energizedshieldlesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ENERGIZED SHIELD, LESSER (docs/dnd35e/corpus/compendium/spells/E/Energized Shield Lesser.md; Clr 2/Pal 1 Abjuration, Touch, 1 round/level): grants +1d6 energy damage on shield bash attacks.',
      'Runtime check: no Tier 3 spell artifact exists; shield bash energy rider requires composition.'
    ]
  },
  'spells:energizemagicfang': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ENERGIZE MAGIC FANG (docs/dnd35e/corpus/compendium/spells/E/Energize Magic Fang.md; Drd 5 Transmutation, Touch, 1 round/level): adds 1d6 acid, cold, electricity, or fire damage to natural weapon.',
      'Runtime check: no Tier 3 spell artifact exists; natural weapon energy rider requires composition.'
    ]
  },
  'spells:energizepotion': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-01): ENERGIZE POTION (docs/dnd35e/corpus/compendium/spells/E/Energize Potion.md; Clr 3/Sor/Wiz 2 Transmutation, Close, Reflex half): transforms potion into an explosive grenade dealing 1d6 damage per spell level of potion in 10-ft burst.',
      'Runtime check: no Tier 3 spell artifact exists; consumable conversion into explosive burst requires composition.'
    ]
  },
  'spells:energizeprojectiles': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-01): ENERGIZE PROJECTILES (docs/dnd35e/corpus/compendium/spells/E/Energize Projectiles.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:energyabsorption': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-01): ENERGY ABSORPTION (docs/dnd35e/corpus/compendium/spells/E/Energy Absorption.md; Sor/Wiz 7 Abjuration, Touch, 1 hour/level): grants resistance 10 to all energy types, absorbing up to 12 HP/CL total.',
      'Runtime check: no Tier 3 spell artifact exists; multi-element absorption reservoir requires composite script.'
    ]
  }
};

const SPELLS_F04_02: Record<string, Spec> = {
  'spells:energyaegis': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-02): ENERGY AEGIS (docs/dnd35e/corpus/compendium/spells/E/Energy Aegis.md; Clr 3/Sor/Wiz 3 Abjuration, Close, 1 imm, 1 round): grants energy resistance 20 against chosen energy type as immediate action.',
      'Runtime check: no Tier 3 spell artifact exists; immediate reaction energy resistance requires composition.'
    ]
  },
  'spells:energyalteration': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f04-02): ENERGY ALTERATION (docs/dnd35e/corpus/compendium/spells/E/Energy Alteration.md; Artificer 1 Transmutation, Touch, 1 min/level): alters energy type of an item dealing or protecting against energy.',
      'Runtime check: no Tier 3 spell artifact exists; item energy descriptor transmutation requires composite script.'
    ]
  },
  'spells:energybarrier': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-02): ENERGY BARRIER (docs/dnd35e/corpus/compendium/spells/E/Energy Barrier.md; Clr 4/Sor/Wiz 4 Abjuration, Medium, 1 round/level): creates a wall of energy shielding allies from energy attacks.',
      'Runtime check: no Tier 3 spell artifact exists; spatial barrier with energy resistance requires composition.'
    ]
  },
  'spells:energybuffer': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENERGY BUFFER (docs/dnd35e/corpus/compendium/spells/E/Energy Buffer.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:energydrain': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-02): ENERGY DRAIN (docs/dnd35e/corpus/compendium/spells/E/Energy Drain.md; Clr 9/Sor/Wiz 9 Necromancy, Close, Ranged touch, Fortitude negates): bestows 2d4 negative levels permanently upon target.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/energy_drain.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:energyebb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-02): ENERGY EBB (docs/dnd35e/corpus/compendium/spells/E/Energy Ebb.md; Clr 7/Sor/Wiz 7 Necromancy, Close, 1 round/level): bestows 1 negative level per round continuously until Fortitude save succeeds.',
      'Runtime check: no Tier 3 spell artifact exists; multi-round repeating negative level drain requires composite script.'
    ]
  },
  'spells:energyimmunity': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENERGY IMMUNITY (docs/dnd35e/corpus/compendium/spells/E/Energy Immunity.md; Draconomicon): source text contains replacement-character corruption (\\uFFFD).',
      'Source defect: replacement character corruption degrades source integrity.'
    ]
  },
  'spells:energyshield': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-02): ENERGY SHIELD (docs/dnd35e/corpus/compendium/spells/E/Energy Shield.md; Sor/Wiz 5 Abjuration, Personal, 1 min/level): creates hovering golden globe absorbing elemental damage.',
      'Runtime check: no Tier 3 spell artifact exists; personal elemental barrier requires composition.'
    ]
  },
  'spells:energysurge': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENERGY SURGE (docs/dnd35e/corpus/compendium/spells/E/Energy Surge.md; Duskblade 3): Range is reported as "Not specified in source." in compendium extraction.',
      'Source defect: omitted range specification prevents mechanical resolution.'
    ]
  },
  'spells:energysurgegreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENERGY SURGE, GREATER (docs/dnd35e/corpus/compendium/spells/E/Energy Surge Greater.md; Sor/Wiz 6): Range is reported as "Not specified in source." in compendium extraction.',
      'Source defect: omitted range specification prevents mechanical resolution.'
    ]
  },
  'spells:energysurgelesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-02): ENERGY SURGE, LESSER (docs/dnd35e/corpus/compendium/spells/E/Energy Surge Lesser.md; Sor/Wiz 2 Transmutation, Close, 1 swift): sheaths weapon in energy dealing +1d6 energy damage on next strike.',
      'Runtime check: no Tier 3 spell artifact exists; swift action single-strike energy rider requires composition.'
    ]
  },
  'spells:energytransference': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-02): ENERGY TRANSFERENCE (docs/dnd35e/corpus/compendium/spells/E/Energy Transference.md; Shugenja 5 Transmutation, Touch): transforms positive energy into negative energy to drain vitality.',
      'Runtime check: no Tier 3 spell artifact exists; energy inversion mechanic requires composition.'
    ]
  },
  'spells:energyvortex': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENERGY VORTEX (docs/dnd35e/corpus/compendium/spells/E/Energy Vortex.md; Clr 3/Drd 3 Evocation, 20-ft burst centered on caster, Reflex half): deals 1d8 + 1/CL energy damage of chosen type.',
      'Runtime check: no Tier 3 spell artifact exists; self-centered elemental vortex requires composition.'
    ]
  },
  'spells:energyvulnerability': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-02): ENERGY VULNERABILITY (docs/dnd35e/corpus/compendium/spells/E/Energy Vulnerability.md; Clr 3/Sor/Wiz 3 Necromancy, Medium, Fortitude negates): inflicts vulnerability (+50% damage) to chosen energy type.',
      'Runtime check: no Tier 3 spell artifact exists; energy vulnerability imposition requires composite script.'
    ]
  },
  'spells:enervatingbreath': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENERVATING BREATH (docs/dnd35e/corpus/compendium/spells/E/Enervating Breath.md; Draconomicon): Spell Resistance header is blank and text contains replacement characters.',
      'Source defect: blank Spell Resistance header and corrupted characters prevent mechanical evaluation.'
    ]
  },
  'spells:enervation': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-02): ENERVATION (docs/dnd35e/corpus/compendium/spells/E/Enervation.md; Sor/Wiz 4 Necromancy, Close, Ranged touch): launches black ray conferring 1d4 negative levels for 1 hour/CL.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/enervation.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:enervationvariant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENERVATION VARIANT (docs/dnd35e/corpus/compendium/spells/E/Enervation variant.md): description reports "No description available.", range dash (--), and missing level.',
      'Source defect: incomplete variant extraction.'
    ]
  },
  'spells:engulfingterror': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f04-02): ENGULFING TERROR (docs/dnd35e/corpus/compendium/spells/E/Engulfing Terror.md; Drd 3/Sor/Wiz 3 Conjuration (Creation), Close, 1 round/level): creates a cube of glistening ooze that engulfs foes.',
      'Runtime check: no Tier 3 spell artifact exists; conjured ooze hazard requiring engulf maneuver requires composition.'
    ]
  },
  'spells:enhancearmors': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f04-02): ENHANCE ARMORS (docs/dnd35e/corpus/compendium/spells/E/Enhance Armors.md; Clr 4 Transmutation, Medium, 1 hour/level): mass version of magic vestment affecting multiple armors or shields.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target armor enhancement requires composition.'
    ]
  },
  'spells:enhancebloodability': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENHANCE BLOOD ABILITY (docs/dnd35e/corpus/compendium/spells/E/Enhance Blood Ability.md; Clr 2/Sor/Wiz 3 Transmutation, Touch, 1 min/level): temporarily boosts bloodline score and blood abilities.',
      'Runtime check: no Tier 3 spell artifact exists; campaign-specific blood ability enhancement requires composite script.'
    ]
  },
  'spells:enhancedshifting': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENHANCED SHIFTING (docs/dnd35e/corpus/compendium/spells/E/Enhanced Shifting.md; Races of Eberron 184): Description section is corrupted with the text of Enlarge Person and Greater Enlarge Person.',
      'Source defect: description is contaminated with unrelated spell text from extraction bleed.'
    ]
  },
  'spells:enhancefamiliar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENHANCE FAMILIAR (docs/dnd35e/corpus/compendium/spells/E/Enhance Familiar.md; Sor/Wiz 3 Transmutation, Touch, 24 hours): grants familiar +2 competence bonus on attacks, damage, and saves.',
      'Runtime check: no Tier 3 spell artifact exists; familiar-specific competence buff requires composite script.'
    ]
  },
  'spells:enhanceweapons': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-02): ENHANCE WEAPONS (docs/dnd35e/corpus/compendium/spells/E/Enhance Weapons.md; Clr 2/Pal 2/Sor/Wiz 2 Transmutation, Medium, 1 min/level): mass version of magic weapon affecting multiple weapons.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target weapon enhancement requires composition.'
    ]
  },
  'spells:enhancewildshape': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENHANCE WILD SHAPE (docs/dnd35e/corpus/compendium/spells/E/Enhance Wild Shape.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  },
  'spells:enlargeperson': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'abilities:ability-scores-hp', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f04-02): ENLARGE PERSON (docs/dnd35e/corpus/compendium/spells/E/Enlarge_Person.md; PHB 226 Transmutation, Close, 1 min/level, Fort negates): doubles height, increases size category to Large (space 10 ft, natural reach 10 ft), grants +2 size Strength, -2 size Dexterity, -1 penalty on attack rolls and AC.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/enlarge_person.json (`spell:enlarge_person/size_step`). Live-pipeline test: `tests/ui/active_buffs_duration_ui.test.ts::3. Friendly buffs stacking & duration countdown` lines 289-320 explicitly tests applyResolvedSpellEffectsToTarget with enlarge_person, verifying footprintWidth expansion from 1 to 2, status effect duration tracking, and turn advancement decay.'
    ]
  },
  'spells:enlargepersonmass': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENLARGE PERSON, MASS (docs/dnd35e/corpus/compendium/spells/E/Enlarge Person Mass.md; Sor/Wiz 4): Range is reported as "Not specified in source." in compendium extraction.',
      'Source defect: omitted range specification prevents mechanical evaluation.'
    ]
  },
  'spells:enlargeweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-02): ENLARGE WEAPON (docs/dnd35e/corpus/compendium/spells/E/Enlarge Weapon.md; Sor/Wiz 2 Transmutation, Touch, 1 round/level): increases melee weapon damage by one size category without increasing weight.',
      'Runtime check: no Tier 3 spell artifact exists; weapon damage size step shift requires composite script.'
    ]
  },
  'spells:enrageanimals': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENRAGE ANIMALS (docs/dnd35e/corpus/compendium/spells/E/Enrage Animals.md; Drd 1/Rgr 1 Enchantment (Compulsion), Medium, Will negates): throws animals into a state of rage identical to barbarian rage.',
      'Runtime check: no Tier 3 spell artifact exists; animal-targeted barbarian rage effect requires composition.'
    ]
  },
  'spells:ensnarement': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENSNAREMENT (docs/dnd35e/corpus/compendium/spells/E/Ensnarement.md; Sor/Wiz 6 Abjuration, Touch): strengthens magic circles prepared for planar binding to prevent extraplanar escape.',
      'Runtime check: no Tier 3 spell artifact exists; planar binding ward augmentation requires composition.'
    ]
  },
  'spells:ensnaretheheart': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:faction-attitude-resolution'],
    ev: [
      'First review (lane spells-f04-02): ENSNARE THE HEART (docs/dnd35e/corpus/compendium/spells/E/Ensnare the Heart.md; Clr 5/Sor/Wiz 6 Enchantment (Charm), Close, Permanent, Will negates): permanently alters target attitude to helpful.',
      'Runtime check: no Tier 3 spell artifact exists; permanent attitude modification requires composite script.'
    ]
  },
  'spells:entangle': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENTANGLE (docs/dnd35e/corpus/compendium/spells/E/Entangle.md; Drd 1/Rgr 1 Transmutation, Long, 40-ft spread, 1 min/level, Reflex partial): vegetation entangles creatures in area, preventing movement or halving speed.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/entangle.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:entanglingdragonmark': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENTANGLING DRAGONMARK (docs/dnd35e/corpus/compendium/spells/E/Entangling Dragonmark.md; Sor/Wiz 1 Transmutation, Medium, Reflex negates): strands of energy erupt from target dragonmark, entangling it.',
      'Runtime check: no Tier 3 spell artifact exists; dragonmark-triggered entangle requires composition.'
    ]
  },
  'spells:entanglingroots': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f04-02): ENTANGLING ROOTS (docs/dnd35e/corpus/compendium/spells/E/Entangling Roots.md; Healer 3 Transmutation, Medium): roots and grass wrap around target legs, immobilizing it.',
      'Runtime check: no Tier 3 spell artifact exists; targeted immobilization requires composite script.'
    ]
  },
  'spells:entanglingscarf': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-02): ENTANGLING SCARF (docs/dnd35e/corpus/compendium/spells/E/Entangling Scarf.md; Wu Jen 2 Transmutation [Metal], Close): propels silk scarf at foe to entangle and constrict.',
      'Runtime check: no Tier 3 spell artifact exists; ranged scarf constriction requires composition.'
    ]
  },
  'spells:entanglingstaff': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:combat-maneuvers'],
    ev: [
      'First review (lane spells-f04-02): ENTANGLING STAFF (docs/dnd35e/corpus/compendium/spells/E/Entangling Staff.md; Drd 3/Sor/Wiz 4 Transmutation, Touch, 1 round/level): causes quarterstaff to sprout vines that grapple struck targets.',
      'Runtime check: no Tier 3 spell artifact exists; weapon-initiated grapple rider requires composite script.'
    ]
  },
  'spells:enthrall': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENTHRALL (docs/dnd35e/corpus/compendium/spells/E/Enthrall.md; Bard 2/Clr 2 Enchantment (Charm), Medium, 1 hour, Will negates): captivates attention of spectators while caster speaks.',
      'Runtime check: no Tier 3 spell artifact exists; crowd fascination spell requires composite script.'
    ]
  },
  'spells:enticegift': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENTICE GIFT (docs/dnd35e/corpus/compendium/spells/E/Entice Gift.md; Bard 2/Sor/Wiz 2 Enchantment (Compulsion), Close, 1 round, Will negates): compels target to hold out and hand over whatever item it holds.',
      'Runtime check: no Tier 3 spell artifact exists; item transfer compulsion requires composition.'
    ]
  },
  'spells:entomb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENTOMB (docs/dnd35e/corpus/compendium/spells/E/Entomb.md; Drd 6/Sor/Wiz 6 Transmutation [Cold], Medium, Fortitude negates): encases living targets in blocks of ice, suffocating them and dealing 6d6 cold damage.',
      'Runtime check: no Tier 3 spell artifact exists; ice block encasement and suffocation requires composite script.'
    ]
  },
  'spells:entrapancestor': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ENTRAP ANCESTOR (docs/dnd35e/corpus/compendium/spells/E/Entrap Ancestor.md; Maho-Tsukai 4/Necromancer 4 Necromancy, Close, Permanent): binds an ancestor spirit into a masterwork item.',
      'Runtime check: no Tier 3 spell artifact exists; spirit binding into item requires composite script.'
    ]
  },
  'spells:entropicshield': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-02): ENTROPIC SHIELD (docs/dnd35e/corpus/compendium/spells/E/Entropic_Shield.md; Clr 1/Luck 1 Abjuration, Personal, 1 min/level): surrounds caster in chaotic field imposing 20% miss chance against ranged attacks.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/entropic_shield.json exists in repo. Runtime check: no live-pipeline execution tests exist; remains declared-only.'
    ]
  },
  'spells:entropicshieldmass': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f04-02): ENTROPIC SHIELD, MASS (docs/dnd35e/corpus/compendium/spells/E/Entropic Shield Mass.md; Clr 3 Abjuration, Close, 1 min/level): mass version of entropic shield granting 20% miss chance against ranged attacks to multiple allies.',
      'Runtime check: no Tier 3 spell artifact exists; multi-target entropic shield requires composition.'
    ]
  },
  'spells:envelopingcocoon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ENVELOPING COCOON (docs/dnd35e/corpus/compendium/spells/E/Enveloping Cocoon.md; Drd 6 Conjuration (Creation), Medium, 1 round/level, Reflex negates): wraps target in tight energy cocoon preventing actions and blocking outside line of effect.',
      'Runtime check: no Tier 3 spell artifact exists; cocoon encapsulation hazard requires composition.'
    ]
  },
  'spells:epidemic': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f04-02): EPIDEMIC (docs/dnd35e/corpus/compendium/spells/E/Epidemic.md; Drd 9 Necromancy, Touch, Fortitude negates): infects target with chosen contagious disease with instant onset.',
      'Runtime check: no Tier 3 spell artifact exists; instantaneous onset virulent contagion requires composite script.'
    ]
  },
  'spells:epiphany': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): EPIPHANY (docs/dnd35e/corpus/compendium/spells/E/Epiphany.md; Clr 1/Pal 1 Divination, Close, 1 round/level): inspires recipients with clear sense of divine purpose, boosting morale.',
      'Runtime check: no Tier 3 spell artifact exists; divine inspiration buff requires composite script.'
    ]
  },
  'spells:eradicateearth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f04-02): ERADICATE EARTH (docs/dnd35e/corpus/compendium/spells/E/Eradicate Earth.md; Sor/Wiz 3 Transmutation, 40 feet): disintegrates earth, stone, or clay, or deals 1d8/CL damage to earth creatures.',
      'Runtime check: no Tier 3 spell artifact exists; earth destruction and earth creature banishing requires composition.'
    ]
  },
  'spells:erase': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ERASE (docs/dnd35e/corpus/compendium/spells/E/Erase.md; Bard 1/Sor/Wiz 1 Transmutation, Close, Instantaneous): erases writing of mundane or magical nature from scrolls or pages.',
      'Runtime check: no Tier 3 spell artifact exists; magical inscription erasure requires composite script.'
    ]
  },
  'spells:errantheart': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ERRANT HEART (docs/dnd35e/corpus/compendium/spells/E/Errant Heart.md; Clr 7/Sor/Wiz 7 Enchantment (Compulsion), Close, 1 day/level, Will negates): causes creature to become obsessively drawn toward a designated person or object.',
      'Runtime check: no Tier 3 spell artifact exists; obsession compulsion requires composition.'
    ]
  },
  'spells:erupt': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ERUPT (docs/dnd35e/corpus/compendium/spells/E/Erupt.md; Clr 9 Transmutation [Fire, Earth], Touch, Fortitude half): draws molten lava through ground dealing 10d6 fire damage and ongoing burning.',
      'Runtime check: no Tier 3 spell artifact exists; molten ground eruption requires composite script.'
    ]
  },
  'spells:escalatingenfeeblement': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f04-02): ESCALATING ENFEEBLEMENT (docs/dnd35e/corpus/compendium/spells/E/Escalating Enfeeblement.md; Arcane 6 Necromancy, Long, 1 round/level, Fortitude negates): cyclone of souls deals progressive 1d6 Strength penalty per round.',
      'Runtime check: no Tier 3 spell artifact exists; compounding Strength drain cyclone requires composite script.'
    ]
  },
  'spells:essenceofall': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f04-02): ESSENCE OF ALL (docs/dnd35e/corpus/compendium/spells/E/Essence of All.md): description reports "No description available." with sourceQuality partial.',
      'Source defect: missing description prevents mechanical review.'
    ]
  }
};

emitLane('spells-f04-01', SPELLS_F04_01);
emitLane('spells-f04-02', SPELLS_F04_02);
