import fs from 'fs';

interface InputRow {
  readonly entryId: string;
  readonly sourceBlob: string;
}

interface PatchSpec {
  readonly entryId: string;
  readonly mechanicFamilies: ReadonlyArray<string>;
  readonly readiness:
    | 'verified-implemented'
    | 'authorable-now'
    | 'declared-only'
    | 'composition-required'
    | 'cartridge-primitive-missing'
    | 'console-primitive-missing'
    | 'source-blocked'
    | 'reference-only';
  readonly primitiveGapIds: ReadonlyArray<string>;
  readonly evidence: ReadonlyArray<string>;
  readonly confidence: 'high' | 'medium';
}

const fps: Record<string, string> = JSON.parse(
  fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')
);
const inv = JSON.parse(
  fs.readFileSync('docs/dnd35e/corpus/catalogue/audit/inventory.json', 'utf8')
) as { runtimeFingerprint: string };

const registeredGaps = new Set<string>();
for (const gp of [
  'docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl',
  'docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl'
]) {
  for (const line of fs.readFileSync(gp, 'utf8').trim().split('\n')) {
    registeredGaps.add((JSON.parse(line) as { gapId: string }).gapId);
  }
}

function callUndeadBlocked(entryId: string, rank: string, path: string, extraDefect: string): PatchSpec {
  return {
    entryId,
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    primitiveGapIds: [],
    evidence: [
      `First review (lane spells-f01-01): ${entryId.toUpperCase()} (${path}) — ${extraDefect}`,
      `Source quality blocker: Call Undead ${rank} relies on an accompanying summoned-undead level table that is absent from the extraction, preventing verification of callable creatures.`
    ],
    confidence: 'high'
  };
}

const SPELLS_F01_01: ReadonlyArray<PatchSpec> = [
  callUndeadBlocked('spells:callundeadi', 'I', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead I.md', 'Conjuration, 1 round, Close, 1 round/level: calls 1 undead creature from the 1st-level list on the accompanying table, but the accompanying creature table is omitted from the page.'),
  callUndeadBlocked('spells:callundeadii', 'II', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead II.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and the rule blurb jammed in Target/Effect/Area references the missing 1st/2nd-level accompanying creature table.'),
  callUndeadBlocked('spells:callundeadiii', 'III', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead III.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and Target/Effect/Area blurb references missing 1st-3rd-level accompanying table.'),
  callUndeadBlocked('spells:callundeadiv', 'IV', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead IV.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and Target/Effect/Area blurb references missing 1st-4th-level accompanying table.'),
  callUndeadBlocked('spells:callundeadix', 'IX', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead IX.md', 'Contaminated page: Effect contains concatenated headers and full bodies of Call Upon Celestial/Draconic/Fiendish Heritage and Call Zelekhut, Description belongs to Call Zelekhut, and the accompanying 9th-level undead list table is absent.'),
  callUndeadBlocked('spells:callundeadv', 'V', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead V.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and Target/Effect/Area blurb references missing accompanying table.'),
  callUndeadBlocked('spells:callundeadvi', 'VI', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead VI.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and Target/Effect/Area blurb references missing accompanying table.'),
  callUndeadBlocked('spells:callundeadvii', 'VII', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead VII.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and Target/Effect/Area blurb references missing accompanying table.'),
  callUndeadBlocked('spells:callundeadviii', 'VIII', 'docs/dnd35e/corpus/compendium/spells/C/Call Undead VIII.md', 'Level line omitted, Range is `--`, SR is `---`, Description says `No description available.`, and Target/Effect/Area blurb references missing accompanying table.'),
  {
    entryId: 'spells:callzelekhut',
    mechanicFamilies: ['magic:spellcasting', 'creatures:summons-companions', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:summon-composition-live-verification'],
    evidence: [
      'First review (lane spells-f01-01): CALL ZELEKHUT (docs/dnd35e/corpus/compendium/spells/C/CALL ZELEKHUT.md; Clr/Sor/Wiz 5 Conjuration (Calling) [Lawful], 10 min, Close, 100 XP): calls a zelekhut inevitable for a lawful task up to 5 days.',
      'Runtime check: no Tier 3 spell artifact exists; Planar Handbook calling contract negotiation, lawful-alignment task enforcement, and summon composition lifecycle (`cartridge:summon-composition-live-verification`) lack live parity. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:calmanimals',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'declared-only',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CALM ANIMALS (docs/dnd35e/corpus/compendium/spells/C/Calm Animals.md; Drd/Rgr 1 Enchantment, Close, 1 min/level, Will negates; see text): soothes up to 2d4 + CL HD of same-kind Int 1-2 animals within 30 ft; untrained non-dire animals get no save; any threat breaks effect.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/calm_animals.json` declares `conditionId: "calmed"` on a single `type:animal` target, omitting `2d4 + CL` HD pool, Int 1-2 constraint, cluster targets, non-dire no-save rule, and threat break. No live-pipeline cast test exists.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:calmearth',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'spatial:movement-reach'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f01-01): CALM EARTH (docs/dnd35e/corpus/compendium/spells/C/Calm Earth.md; Clr/Drd 6-7 Abjuration [Earth], 1 round, Long, 10 ft/level circle, 1 hr/level, 500 gp M): protects circle from earthquakes/volcanoes/lava and imposes -4 AC/Init/Ref and half speed on earth-subtype creatures only while inside the area.',
      'Runtime check: no Tier 3 spell artifact exists; dynamic area-membership penalty lifecycle ceasing immediately on exit (`cartridge:aoe-emanation-support`) plus disaster/lava diversion rules are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:calmemotions',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'magic:metamagic-concentration-dispel'],
    readiness: 'declared-only',
    primitiveGapIds: ['cartridge:aoe-emanation-support', 'cartridge:concentration-maintenance-damage-pipeline'],
    evidence: [
      'First review (lane spells-f01-01): CALM EMOTIONS (docs/dnd35e/corpus/compendium/spells/C/Calm Emotions.md; Clr/Brd 2 Enchantment, 20-ft spread, Concentration up to 1 rd/level, Will negates): halts combat/aggressive actions, suppresses morale/rage/inspire courage/fear/confusion, and breaks for all victims if any calmed target is attacked/damaged.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/calm_emotions.json` sets `aoeShape: "emanation"`, `duration: "concentration"`, and `conditionId: "calmed"`, without suppressing morale/rage/fear/confusion or breaking on aggression; emanation AoE (`cartridge:aoe-emanation-support`) and concentration damage maintenance (`cartridge:concentration-maintenance-damage-pipeline`) are unimplemented, and no live cast test exists.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:calmmass',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CALM, MASS (docs/dnd35e/corpus/compendium/spells/C/Calm Mass.md; Drd 4 Enchantment [Mind-Affecting], Close, Int 1-2 animals & magical beasts <= 30 ft apart, 1 min/level, Will negates for trained/dire/magical beasts only): renders unlimited creatures docile until threatened.',
      'Runtime check: no Tier 3 spell artifact exists; trained-vs-untrained save discrimination and immediate threat-break revocation across unlimited clustered beasts are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:caltrops',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:attack-resolution', 'spatial:movement-reach'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CALTROPS (docs/dnd35e/corpus/compendium/spells/C/Caltrops.md; Sor/Wiz 0 Conjuration, Close, 1 rd/level): covers `1 + floor((CL-1)/2)` max 5 squares with caltrops making +0..+4 melee attacks ignoring armor/shield/deflection (+2 footwear) for 1 damage + half speed until DC 15 Heal or magical healing (also stops running/charging). Note: page description appends unrelated `Camel Tenacity` text at tail.',
      'Runtime check: no Tier 3 spell artifact exists; trap-attack spatial hazard squares that bypass armor/shield/deflection while crediting footwear and interrupting run/charge movement on injury are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:camouflagechameleon',
    mechanicFamilies: ['magic:spellcasting', 'composition:declarative-effects', 'skills:skill-checks', 'state:stat-dag-projection'],
    readiness: 'authorable-now',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAMOUFLAGE / CHAMELEON (docs/dnd35e/corpus/compendium/spells/C/Camouflage  Chameleon.md; Drd/Rgr 1 Transmutation, Personal, 10 min/level; mechanics text merged cleanly into Duration line): grants +10 circumstance bonus on Hide checks.',
      'Authorability check: expressible directly in `DnD35SpellDefinitionSchema` (`targeting.mode: "personal"`, `stat_bundle` modifier `target: "skill:hide"`, `value: 10`, `type: "circumstance"`), resolved by `materializeSpellUnitModifiers` and `executeDnD35eSpellCast`. No feat/spell-specific artifact yet.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:camouflagemass',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks', 'spatial:movement-reach'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAMOUFLAGE, MASS (docs/dnd35e/corpus/compendium/spells/C/Camouflage Mass.md; Drd/Rgr 2 Transmutation, Medium, any number of creatures <= 60 ft apart, 10 min/level, Will negates harmless): grants +10 Hide bonus, broken individually whenever a subject moves > 60 ft from nearest affected creature. Note: source concatenates unrelated `Candle Communication` into both stat block and Description.',
      'Runtime check: no Tier 3 spell artifact exists; dynamic inter-ally 60-ft proximity tether revocation on movement cannot be authored via `stat_bundle`. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:candlelight',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CANDLELIGHT (docs/dnd35e/corpus/compendium/spells/C/Candlelight.md; Brd/Clr/Drd/Sor/Wiz 0 Evocation [Light], Touch, Object touched, 1 hr/level): makes an object glow with 5-ft candle illumination without countering magical darkness.',
      'Runtime check: no Tier 3 spell artifact exists; `spatial_field` supports static fields or `anchorToCaster`, not portable light anchored to movable touched objects without darkness-countering interaction. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:cannibalize',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CANNIBALIZE (docs/dnd35e/corpus/compendium/spells/C/Cannibalize.md; Deathwalker/Maho-Tsukai 3 Transmutation, Close, Instantaneous, See text): destroys <= 4 HD undead to heal caster 1d3 HP/HD (not above max HP), risking permanent undead transformation (Fort DC 19) if healed >= 2/3 max HP.',
      'Runtime check: no Tier 3 spell artifact exists; HD-capped undead destruction feeding caster healing with a cumulative 2/3-max-HP transformation threshold save is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:capriciouszephyr',
    mechanicFamilies: ['magic:spellcasting', 'combat:combat-maneuvers', 'spatial:movement-reach'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAPRICIOUS ZEPHYR (docs/dnd35e/corpus/compendium/spells/C/Capricious Zephyr.md; Drd/Sor/Wiz 3 Evocation [Air], Medium, 5-ft sphere, 1 rd/level, Reflex partial): move-directed mobile wind sphere making +6 bull rush checks pushing struck foes in a random d8 direction and forcing Reflex or prone.',
      'Runtime check: no Tier 3 spell artifact exists; move-action-steered movable spell sphere executing spell-driven +6 bull rush checks and 1d8 randomized directional displacement is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:capsizingwaters',
    mechanicFamilies: ['magic:spellcasting', 'console:actor-breath-suffocation', 'skills:skill-checks'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAPSIZING WATERS (docs/dnd35e/corpus/compendium/spells/C/Capsizing Waters.md; Clr/Drd 7 / Sor/Wiz 8 Transmutation [Evil, Water], 1 hr, Medium, 10 cu ft/level, 1 hr/level): percentage-chance vessel capsizing by ship length (+1%/CL) reduced by DC 30 Profession (sailor) + crew Aid Another, plus DC 20 Swim drag-down 10 ft/rd.',
      'Runtime check: no Tier 3 spell artifact exists; naval ship-size capsizing tables and multi-crew Profession (sailor) Aid Another checks are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:carrionswarm',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:immunities-resistances'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CARRION SWARM (docs/dnd35e/corpus/compendium/spells/C/Carrion Swarm.md; Sor/Wiz 5 Conjuration, Close, Cone, Instantaneous, Reflex half, SR yes): nonmagical vermin swarm deals 1d6/CL damage (max 15d6), half damage to poison-immune targets, and zero damage to creatures with DR or incorporeality.',
      'Runtime check: no Tier 3 spell artifact exists; nonmagical damage immunity whenever target has any DR or incorporeality plus conditional half-damage for poison-immune targets are not expressible in `damage` units. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:cascadingfire',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-targeting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CASCADING FIRE (docs/dnd35e/corpus/compendium/spells/C/Cascading Fire.md; Shugenja 4 Evocation, Long, up to 6 targets <= 40 ft apart, Instantaneous, None, SR yes): unerring bolts (3 at CL 8, +1 per 3 CL beyond 8th, max 6 at CL 17+) each dealing 1d6+1 fire and 1d6+1 electricity damage (bypassing < total cover/concealment).',
      'Runtime check: no Tier 3 spell artifact exists; splittable multi-bolt unerring projectiles delivering dual damage types per bolt (`fire` + `electricity`) against targets or unattended objects are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:castersandflow',
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CASTER SANDFLOW (docs/dnd35e/corpus/compendium/spells/C/Caster  Sandflow.md): missing Range (`--`), missing Spell Resistance (`---`), missing Target/Effect/Area, and Description reports `No description available.`.',
      'Source quality blocker: no spell mechanics survive in the extraction.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:castinstone',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAST IN STONE (docs/dnd35e/corpus/compendium/spells/C/Cast in Stone.md; Drd 9 Transmutation, Personal, 1 rd/level, Fort negates): grants permanent petrifying gaze attack within 30 ft (round-start passive check + active standard-action target, avert 50% miss / close eyes total concealment, command-word reversal).',
      'Runtime check: no Tier 3 spell artifact exists; gaze-attack combat lifecycle with avert-eyes/close-eyes target choices, round-start automatic gaze triggers, and permanent statue reversal command words is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:castleofearth',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CASTLE OF EARTH (docs/dnd35e/corpus/compendium/spells/C/Castle of Earth.md; Shugenja 9 Conjuration, 1 hr, Medium, 1,500 XP, 25 tons rock M): conjures a permanent 25-50 room galley keep with arcane/masterwork locks (unique instance cap; unmade cleanly by second cast).',
      'Runtime check: no Tier 3 spell artifact exists; persistent multi-room keep construction with lock selection, single-instance uniqueness cap, and second-cast demolition is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:castleofwater',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'magic:metamagic-concentration-dispel', 'spatial:senses-cover-stealth'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:concentration-maintenance-damage-pipeline', 'cartridge:spell-created-cover-geometry-and-total-cover-thresholds'],
    evidence: [
      'First review (lane spells-f01-01): CASTLE OF WATER (docs/dnd35e/corpus/compendium/spells/C/Castle of Water.md; Drd/Shugenja 1 Conjuration [Water], Concentration + 1 rd/level): encircling water wall hurling entrants back prone (Ref or 1d4 nonlethal), giving projectile cover and absorbing 5 fire dmg/rd before vaporizing (partial half damage to occupants). Note: extraction ends with truncated trailing `Cat Grace` header.',
      'Runtime check: no Tier 3 spell artifact exists; concentration maintenance (`cartridge:concentration-maintenance-damage-pipeline`), spell-created directional cover geometry (`cartridge:spell-created-cover-geometry-and-total-cover-thresholds`), and fire-threshold wall destruction are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:castoutdevil',
    mechanicFamilies: ['magic:spellcasting', 'combat:saving-throws', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAST OUT DEVIL (docs/dnd35e/corpus/compendium/spells/C/Cast Out Devil.md; Clr 4 Abjuration, 1 day, Close, Will negates): 1-day exorcism expelling a possessing entity (save modified by +creature HD - CL); counters `imprison mind`.',
      'Runtime check: no Tier 3 spell artifact exists; host possession state and HD-vs-CL adjusted exorcism checks are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:castoutshan',
    mechanicFamilies: ['magic:spellcasting', 'combat:saving-throws', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAST OUT SHAN (docs/dnd35e/corpus/compendium/spells/C/Cast Out Shan.md; Sor/Wiz 3 Abjuration, 1 hr, Medium, Will negates): expels shan parasite from victim inside pentagram with permanent 1 Con drain on caster & target plus 12-hour intrusion ward (sunlight kills). Note: Description appends unrelated `Castigate` text at tail.',
      'Runtime check: no Tier 3 spell artifact exists; spatial pentagram ward expulsion, symmetric permanent Con drain on victim and caster, and sunlight kill trigger are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:catapult',
    mechanicFamilies: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'inventory:equipment'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:ranged-weapon-attack-pipeline'],
    evidence: [
      'First review (lane spells-f01-01): CATAPULT (docs/dnd35e/corpus/compendium/spells/C/Catapult.md; Brd/Sor/Wiz 2 Transmutation, Touch, held object <= 5 lb): flings held object with normal ranged attack (no ability mods; +CL/3 max +5 competence damage; 30-ft range increment; -4 if non-thrown object; 1d6 base dmg >= 1 lb).',
      'Runtime check: no Tier 3 spell artifact exists; general ranged-weapon throwing pipeline (`cartridge:ranged-weapon-attack-pipeline`) plus spell-launched held-object substitution rules are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:caterwaul',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CATERWAUL (docs/dnd35e/corpus/compendium/spells/C/Caterwaul.md; Brd 2 Enchantment [Mind-Affecting, Sonic], Cone-shaped burst, 1 rd, Will partial): targets in cone become nauseated for 1 round, or sickened for 1 round on a successful Will save.',
      'Runtime check: no Tier 3 spell artifact exists; `DnD35SpellEffectUnitSchema` `condition` units cannot apply a distinct lesser `onSavedConditionId` (`sickened`) when the primary `Will` save against `nauseated` succeeds (`onSavedConditionId` exists only on `item_overlay.triggerDescriptor`). No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:catsfeet',
    mechanicFamilies: ['magic:spellcasting', 'combat:action-economy', 'skills:skill-checks'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-01): CATSFEET (docs/dnd35e/corpus/compendium/spells/C/Catsfeet.md; Asn/Brd/Hex 1 Transmutation, 1 immediate action, Personal): immediately reroll a just-made Balance, Climb, Jump, or Move Silently check at +5 insight bonus and abide by the second result.',
      'Runtime check: no Tier 3 spell artifact exists; immediate-action post-roll reaction windows (`cartridge:action-taxonomy-orchestrator`) and forced-keep skill reroll interrupts are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:catsgrace',
    mechanicFamilies: ['magic:spellcasting', 'composition:declarative-effects', 'abilities:ability-scores-hp', 'state:stat-dag-projection'],
    readiness: 'declared-only',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CATS GRACE (docs/dnd35e/corpus/compendium/spells/C/CAT\'S GRACE.md; Brd/Drd/Rgr/Sor/Wiz 2 Transmutation, Touch, 1 min/level, Will harmless): grants +4 enhancement bonus to Dexterity.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cats_grace.json` declares `effectBundle` +4 `enhancement` modifier on `dex` (with `all` class lists). `tests/dnd35e/magic/srd_grimoire_and_domains.test.ts` schema-validates it, but no live cast or item-use test exercises `cats_grace` in runtime execution.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:catsgracemass',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-targeting', 'composition:declarative-effects', 'abilities:ability-scores-hp'],
    readiness: 'authorable-now',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CATS GRACE, MASS (docs/dnd35e/corpus/compendium/spells/C/CAT\'S GRACE MASS.md; Brd/Drd/Sor/Wiz 6 Transmutation, Close, 1 creature/level <= 30 ft apart, 1 min/level, Will harmless): functions like Cat\'s Grace across multiple clustered creatures.',
      'Authorability check: no Tier 3 artifact yet, but `DnD35SpellTargetingSchema` (`multi_creature`, `maxTargetsScaling` per CL, `maxClusterSpanFt: 30`) plus `stat_bundle` `+4 enhancement` to `dex` directly express the spell (`bullsstrengthmass` equivalent). No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:causefear',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'declared-only',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAUSE FEAR (docs/dnd35e/corpus/compendium/spells/C/Cause Fear.md; Brd/Clr/Sor/Wiz 1 Necromancy [Fear, Mind-Affecting], <= 5 HD living creature, 1d4 rd or 1 rd, Will partial): target becomes frightened 1d4 rd (or shaken 1 rd on save); counters/dispels `remove fear`.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cause_fear.json` declares `maxTargetHitDice: 5` and static `baseValue: 2` rounds of `frightened`, omitting `1d4` random duration, `shaken` 1 rd on successful save, and `remove fear` countering. `tests/dnd35e/character_builder/multiclass_builder.test.ts` only lists `cause_fear` in `knownSpellIds`; no live cast test exists.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:causefeargreater',
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAUSE FEAR, GREATER (docs/dnd35e/corpus/compendium/spells/C/Cause Fear Greater.md): omits Level line, sets `Range: --` and `SR: ---`, sets `Duration: Instantaneous` / `Saving Throw: None` (contradicting `cause fear`), and reports `No description available.`.',
      'Source quality blocker: corrupted stat block lacks class levels, range, duration, saving throw, and Description text.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:causticbile',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:saving-throws'],
    readiness: 'authorable-now',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAUSTIC BILE (docs/dnd35e/corpus/compendium/spells/C/Caustic Bile.md; Hunger 4 Evocation [Acid], Close, 5-ft spread, Instantaneous, Reflex half, SR yes): deals 1d6/CL acid damage (max 10d6) to all creatures in a 5-ft-radius spread.',
      'Authorability check: expressible directly in `DnD35SpellDefinitionSchema` (`aoeShape: "spread"`, `aoeRadiusFt: 5`, `damage` unit with `dice: "1d6"`, `diceCountScaling: { baseValue: 0, perCL: 1, maxCap: 10 }`, `damageType: "acid"`, `savingThrow: { saveType: "ref", effect: "half" }`), resolved via `computeAoEAffectedSquares` and `executeDnD35eSpellCast`. No artifact yet.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:causticdisdain',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAUSTIC DISDAIN (docs/dnd35e/corpus/compendium/spells/C/Caustic Disdain.md; Level 4, School listed as `Unknown`, Medium, 1 creature, 1 rd/level, Fort partial): deals 1d6 acid/rd for duration (1 Fort half save covers entire duration) and forces any caster attempting a harmless spell on target to pass a Will save or lose that spell.',
      'Runtime check: no Tier 3 spell artifact exists; single initial save halving ongoing multi-round acid ticks and reactive Will-save interception gating allies\' harmless casts are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:causticmire',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:movement-reach', 'combat:damage-vitality'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAUSTIC MIRE (docs/dnd35e/corpus/compendium/spells/C/Caustic Mire.md; Sor/Wiz 4 Conjuration [Acid], Medium, 20-ft spread, 1 rd/level): sticky sludge doubles movement cost, deals 1d6 acid per square entered plus 1d6 at turn end if stationary, and boosts fire effects in area by +1 damage/die.',
      'Runtime check: no Tier 3 spell artifact exists; per-square movement entry damage ticks, stationary end-of-turn field damage, and area-scoped `+1/die` fire empowerment synergy are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:causticsmoke',
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CAUSTIC SMOKE (docs/dnd35e/corpus/compendium/spells/C/Caustic Smoke.md): corrupted `Target/Effect/Area` lists `One creature touched` instead of cloud dimensions, omits area size from Description, and concatenates `Celerity, Lesser` and `Cavalry Call` text at tail.',
      'Source quality blocker: AoE cloud radius/dimensions were replaced by `One creature touched` and trailing spells contaminated the extraction.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:cavalrycall',
    mechanicFamilies: ['magic:spellcasting', 'creatures:summons-companions', 'skills:ride-and-mount-handling'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:summon-composition-live-verification'],
    evidence: [
      'First review (lane spells-f01-01): CAVALRY CALL (docs/dnd35e/corpus/compendium/spells/C/Cavalry Call.md; Sor/Wiz 2 Conjuration [War], 1 min, Medium, 2 hr/level, 1,000 gp M): as `mount`, summoning up to 25 light horses or ponies per caster level.',
      'Runtime check: no Tier 3 spell artifact exists; scaled mass-mount summoning (25 mounts/CL) and summon composition lifecycle (`cartridge:summon-composition-live-verification`) lack live parity. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celebration',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'combat:action-economy'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CELEBRATION (docs/dnd35e/corpus/compendium/spells/C/Celebration.md; Brd 4 Enchantment [Mind-Affecting, Sonic], 15-ft burst, 1 rd/level, Will negates): progressively escalates failed targets from -2 Dex/Int/Wis (rd 1) to `nauseated` (rd 2) to `unconscious`/`helpless` (rd 3) only if caster spends consecutive standard actions performing.',
      'Runtime check: no Tier 3 spell artifact exists; multi-round active standard-action sustainment escalating debuff stages per round is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celerity',
    mechanicFamilies: ['magic:spellcasting', 'combat:action-economy', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-01): CELERITY (docs/dnd35e/corpus/compendium/spells/C/Celerity.md; Brd/Sor/Wiz 4 Transmutation, Personal; note header prints `1 standard action` while Description specifies immediate turn interruption like `lesser celerity`): grants an immediate readied-like standard action interrupting another creature\'s turn, leaving caster dazed until end of next turn.',
      'Runtime check: no Tier 3 spell artifact exists; turn-interrupting extra-action injection paired with next-turn self-daze (`cartridge:action-taxonomy-orchestrator`) is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celeritygreater',
    mechanicFamilies: ['magic:spellcasting', 'combat:action-economy', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-01): CELERITY, GREATER (docs/dnd35e/corpus/compendium/spells/C/Celerity Greater.md; Sor/Wiz 8 Transmutation; `Range: --`, header says `1 standard action` while functioning like immediate `celerity`): grants an immediate full-round action (or standard+move / 2 moves), dazing caster until end of next turn.',
      'Runtime check: no Tier 3 spell artifact exists; turn-interrupting full-round action injection (`cartridge:action-taxonomy-orchestrator`) is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celeritylesser',
    mechanicFamilies: ['magic:spellcasting', 'combat:action-economy', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-01): CELERITY, LESSER (docs/dnd35e/corpus/compendium/spells/C/Celerity Lesser.md; Brd/Sor/Wiz 2 Transmutation, 1 immediate action, Personal): grants an immediate move action while dazing caster until end of next turn.',
      'Runtime check: no Tier 3 spell artifact exists; immediate-action extra move injection (`cartridge:action-taxonomy-orchestrator`) plus deferred next-turn daze penalty is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celestialaspect',
    mechanicFamilies: ['magic:spellcasting', 'combat:action-economy', 'combat:attack-resolution', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CELESTIAL ASPECT (docs/dnd35e/corpus/compendium/spells/C/Celestial Aspect.md; Sanctified 3 Transmutation [Good], Sacrifice component): target chooses 1/round free-action among armblade (`+1 flaming/holy longsword` or short sword), `2d6 fire` 60-ft gaze, `1d8 + 1.5x Str` charge gore that dismisses summoned/called targets, or 100-ft flight.',
      'Runtime check: no Tier 3 spell artifact exists; 1/round modal form-trait switching with armblade creation, no-roll gaze attack, and charge-hit dismissal riders is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celestialblood',
    mechanicFamilies: ['magic:spellcasting', 'composition:declarative-effects', 'combat:immunities-resistances', 'combat:saving-throws', 'state:stat-dag-projection'],
    readiness: 'authorable-now',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CELESTIAL BLOOD (docs/dnd35e/corpus/compendium/spells/C/CELESTIAL BLOOD.md; Apostle of Peace/Clr/Pleasure 6 Abjuration [Good], 1 rd, Touch, Nonevil creature touched, 1 min/level, SR yes): grants resistance 10 to acid/cold/electricity, +4 save vs poison, and DR 10/evil.',
      'Authorability check: expressible directly in `DnD35SpellDefinitionSchema` (`stat_bundle` with `condition: { targetTagsNone: ["alignment:evil"] }`, `energyResistances: { acid: 10, cold: 10, electricity: 10 }`, `save:all` `+4` for `effectTagsAny: ["poison", "descriptor:poison"]`, and `dr: 10` + `dr_bypass_tags: "evil"` per `stoneskin.json`). No artifact yet.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celestialbrilliance',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CELESTIAL BRILLIANCE (docs/dnd35e/corpus/compendium/spells/C/Celestial Brilliance.md; Clr/Sor/Wiz 4 Evocation [Good, Light], Touch object, 1 day/level): sheds 60-ft bright / +60-ft dim light doubling light sensitivity, dealing 1d6/rd to undead and 2d6/rd to evil outsiders/sunlight-vulnerable undead inside bright zone, and countering/dispelling <= 4th darkness spells.',
      'Runtime check: no Tier 3 spell artifact exists; portable object-anchored multi-zone aura dealing aligned/sunlight-type periodic damage and active illumination counter/dispel duel logic is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celestialfortress',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CELESTIAL FORTRESS (docs/dnd35e/corpus/compendium/spells/C/Celestial Fortress.md; Sanctified 4 Conjuration, 1d2 Con Sacrifice; Range `--` omitted while Target text merged): conjures a fortified flat-roofed keep protected by `consecrate` and `magic circle against evil`.',
      'Runtime check: no Tier 3 spell artifact exists; structural fortress conjuration with embedded consecrate/magic-circle spatial wards is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'spells:celestialrefuge',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'skills:skill-checks'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f01-01): CELESTIAL REFUGE (docs/dnd35e/corpus/compendium/spells/C/Celestial Refuge.md; Clr 3 Abjuration [Chaotic, Good], Personal, 1 min/level, 20 gp M): compels nearby nonlawful onlookers in crowds to challenge and physically obstruct hostile pursuers.',
      'Runtime check: no Tier 3 spell artifact exists; alignment-filtered crowd bystander AI social/obstruction reaction against pursuers is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  }
];

const inputs: InputRow[] = fs
  .readFileSync('.staging/lanes/spells-f01-01.input.jsonl', 'utf8')
  .trim()
  .split('\n')
  .map((l) => JSON.parse(l) as InputRow);

if (inputs.length !== SPELLS_F01_01.length) {
  throw new Error(`Count mismatch: ${inputs.length} vs ${SPELLS_F01_01.length}`);
}

const byId = new Map(inputs.map((r) => [r.entryId, r]));
const outLines: string[] = [];
for (const spec of SPELLS_F01_01) {
  const inp = byId.get(spec.entryId);
  if (!inp) throw new Error(`Missing input row ${spec.entryId}`);
  const fams = [...new Set(spec.mechanicFamilies)].sort();
  for (const f of fams) {
    if (!fps[f]) throw new Error(`Unknown family ${f} on ${spec.entryId}`);
  }
  for (const g of spec.primitiveGapIds) {
    if (!registeredGaps.has(g)) throw new Error(`Unknown gapId ${g} on ${spec.entryId}`);
  }
  const fp = fams.length === 0 ? inv.runtimeFingerprint : fams.map((f) => fps[f]).join(',');
  outLines.push(
    JSON.stringify({
      entryId: spec.entryId,
      mechanicFamilies: fams,
      readiness: spec.readiness,
      reviewedSourceBlob: inp.sourceBlob,
      reviewedRuntimeFingerprint: fp,
      primitiveGapIds: spec.primitiveGapIds,
      evidence: spec.evidence,
      confidence: spec.confidence,
      reviewStatus: 'complete'
    })
  );
}

fs.writeFileSync('docs/dnd35e/corpus/catalogue/audit/lane-patches/spells-f01-01.jsonl', outLines.join('\n') + '\n');
console.log(`Wrote ${outLines.length} rows to spells-f01-01.jsonl`);
