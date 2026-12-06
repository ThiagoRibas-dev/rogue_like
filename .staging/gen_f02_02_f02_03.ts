import fs from 'fs';

interface InputRow {
  entryId: string;
  sourcePath: string;
  sourceBlob: string;
}

interface PatchDecision {
  readiness:
    | 'verified-implemented'
    | 'declared-only'
    | 'authorable-now'
    | 'composition-required'
    | 'blocked-by-console-primitive'
    | 'blocked-by-cartridge-primitive'
    | 'blocked-by-both'
    | 'source-blocked';
  mechanicFamilies: string[];
  primitiveGapIds: string[];
  evidence: string[];
  confidence?: 'high' | 'medium';
}

const familyFps = JSON.parse(fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')) as Record<string, string>;
const knownGaps = new Set<string>([
  ...fs
    .readFileSync('docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { gapId: string }).gapId),
  ...fs
    .readFileSync('docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((l) => (JSON.parse(l) as { gapId: string }).gapId),
]);

const f0202: Record<string, PatchDecision> = {
  'spells:deathlock': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'console:corpse-lifecycle'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH LOCK (docs/dnd35e/corpus/compendium/spells/D/Death Lock.md; Ghostwalk Clr 3 / Sor/Wiz 4 Necromancy [Ectomancy], V/S, Close, One creature, 10 min/level, Will negates, SR Yes): prevents a slain subject from manifesting spontaneously as a Ghostwalk ghost, sending the soul straight to the True Afterlife while still allowing magic raising.',
      'Runtime check: no Tier 3 spell artifact exists; no Ghostwalk afterlife/ghost-spontaneous-manifestation lifecycle exists in the cartridge.',
    ],
  },
  'spells:deathmark': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'state:stat-dag-projection'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH MARK (docs/dnd35e/corpus/compendium/spells/D/Death Mark.md; Dark Sun 3.5 Wiz 2 / Soul Slayer 2, V/S/M, Medium, One creature, 1 min/level, Will negates, SR Yes): renders target sickened and causes loss of Dexterity bonus to AC (note School is marked Unknown and Saving Throw line duplicates description/SR formatting).',
      'Runtime check: no Tier 3 spell artifact exists; condition unit applies only one conditionId per unit without bundling lose-Dex-to-AC alongside sickened in a single Will save.',
    ],
  },
  'spells:deathofflame': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'abilities:ability-scores-hp'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH OF FLAME (docs/dnd35e/corpus/compendium/spells/D/Death of Flame.md; Rokugan Shugenja 7 Enchantment [Fire], V/S/DF, Close, One creature, 1 rd/level, Will negates, SR Yes): simultaneously bestows the effects of feeblemind, slow, and confusion.',
      'Runtime check: no Tier 3 spell artifact exists; feeblemind cognition/Int=Cha=1 suppression and composite slow+confusion multi-spell imposition on one save require composed units.',
    ],
  },
  'spells:deathpact': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'creatures:summons-companions', 'combat:damage-vitality'],
    primitiveGapIds: ['cartridge:spell-specific-summon-control-budget'],
    evidence: [
      'First review (lane spells-f02-02): DEATH PACT (docs/dnd35e/corpus/compendium/spells/D/Death Pact.md; Warcraft Necromancer 5 Necromancy [Evil], V/S, Touch, One controlled undead, Instantaneous, Will negates, SR Yes): destroys a controlled undead creature and heals caster 1 HP per remaining HP; successful Will save breaks caster control.',
      'Runtime check: no Tier 3 spell artifact exists; HP-transfer-from-sacrificed-controlled-undead and control revocation on Will save exceed current effect units (`cartridge:spell-specific-summon-control-budget`).',
    ],
  },
  'spells:deathsightcompletemage': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:attack-resolution'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH SIGHT (Complete Mage) (docs/dnd35e/corpus/compendium/spells/D/Death Sight Complete Mage.md; Asn 4 Divination, S, Personal, You, One attack, None, No): makes next attack before end of next turn qualify as Assassin death attack without 3 rounds of study.',
      'Runtime check: no Tier 3 spell artifact exists; Assassin 3-round study bypass and single-next-attack consumption before end of next turn require dedicated death-attack hook wiring.',
    ],
  },
  'spells:deathsightravenloft': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH SIGHT (Ravenloft) (docs/dnd35e/corpus/compendium/spells/D/Death Sight Ravenloft.md; Sor/Wiz 3 Illusion (Phantasm), S, Close, One humanoid, 6 rds, Will negates; see text, SR Yes): target perceives everyone as undead and must make a fear save round 1 and horror save round 2.',
      'Runtime check: no Tier 3 spell artifact exists; Ravenloft horror-save table and staggered multi-round fear->horror trigger are not modeled.',
    ],
  },
  'spells:deaththroes': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH THROES (docs/dnd35e/corpus/compendium/spells/D/Death Throes.md; Clr/Sor/Wiz 5 Necromancy [Force], V/S, Personal, You, 1 hr/level or until killed, None, No): on caster death, body explodes for 1d8/CL force damage in a 30-ft burst and is annihilated (only wish/miracle/true resurrection restores).',
      'Runtime check: no Tier 3 spell artifact exists; death-triggered AoE explosion and corpse-annihilation resurrection lockout lack spell trigger primitives.',
    ],
  },
  'spells:deathward': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'combat:immunities-resistances', 'state:stat-dag-projection'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH WARD (docs/dnd35e/corpus/compendium/spells/D/Death Ward.md; Clr/Pal 4 / Drd 5 Necromancy, V/S/DF, Touch, Creature touched, 1 min/level, Will harmless, SR Yes): grants immunity to death spells, magical death effects, energy drain, and negative energy effects.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/death_ward.json` uses legacy top-level `effectBundle` and sets `immunities: ["death_effects", "energy_drain", "negative_energy"]` (note `"negative_energy"` mismatches canonical `protocol_keys` `"negative"`). Zero live cast tests exist.',
    ],
  },
  'spells:deathwardmass': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-targeting', 'combat:immunities-resistances'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH WARD, MASS (docs/dnd35e/corpus/compendium/spells/D/Death Ward Mass.md; Libris Mortis/SpC Clr 8 / Drd 9 Necromancy, V/S/DF, Close, 1 creature/level no two >30 ft apart, 1 min/level, Will harmless, SR Yes): applies Death Ward protections to clustered creatures.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/mass_death_ward.json` uses centered 30-ft burst (`aoeShape: "burst"`, `aoeRadiusFt: 30`) instead of `multi_creature` 30-ft pairwise span (`maxClusterSpanFt`). `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` casts `mass_death_ward` and asserts `death_effects`/`energy_drain` immunity + `slay_living` blocking, though negative-energy damage immunity is unexercised and targeting geometry diverges.',
    ],
  },
  'spells:deathwatch': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-02): DEATHWATCH (docs/dnd35e/corpus/compendium/spells/D/Deathwatch.md; Clr 1 Necromancy [Evil], V/S, 30 ft cone, 10 min/level, None, No): reveals creature vital states (dead, fragile <=3 HP, fighting >=4 HP, undead, neither alive nor dead), piercing feign death (note appended Warcraft Necromancer 2 list note).',
      'Runtime check: no Tier 3 spell artifact exists; directional HP-bracket/creature-state inspection overlay piercing feign death has no active sense consumer (`cartridge:feat-granted-sense-activation-and-overlay`).',
    ],
  },
  'spells:deathwatchvariant': {
    readiness: 'source-blocked',
    mechanicFamilies: ['magic:spellcasting'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATHWATCH VARIANT (docs/dnd35e/corpus/compendium/spells/D/Deathwatch variant.md; Warcraft 157): omits Level list, sets Range to `-`, leaves Spell Resistance empty, and `## Description` states `"No description available."`',
      'Source quality blocker: standalone entry carries zero class levels or description rules.',
    ],
  },
  'spells:deathwhip': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:combat-maneuvers'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEATH WHIP (docs/dnd35e/corpus/compendium/spells/D/Death Whip.md; Dark Sun Sor/Wiz 1 Necromancy, V/S/F, Touch, Whip touched, Conc up to 1 rd/level, None, SR Yes): imbued whip inflicts 1d2 temporary Strength damage on melee damage or trip.',
      'Runtime check: no Tier 3 spell artifact exists; weapon overlay triggering ability damage on combat damage or successful trip maneuver exceeds sub-target overlay schema.',
    ],
  },
  'spells:debunk': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'console:social-relationship-graph'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEBUNK (docs/dnd35e/corpus/compendium/spells/D/Debunk.md; Planescape Clr 4 Divination, V/S/M, Close, 1 religious target, 1 hr, Will negates, No): pulls caster toward physical evidence damaging a religious target\'s reputation on the same plane.',
      'Runtime check: no Tier 3 spell artifact exists; narrative investigative evidence-locating compass is outside combat simulation.',
    ],
  },
  'spells:decapitatingscarf': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:attack-resolution', 'combat:immunities-resistances'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DECAPITATING SCARF (docs/dnd35e/corpus/compendium/spells/D/Decapitating Scarf.md; CArc/OA Wu Jen 7 Transmutation, V/S/F, Close, 1 creature, Instantaneous, Fort partial, No): ranged attack; Fort fail decapitates (kills), Fort success deals 1d4/CL (max 20d4), while constructs/most undead take 6d4 and headless/oozes/aberrations are immune.',
      'Runtime check: no Tier 3 spell artifact exists; weapon-like normal ranged attack roll gated with anatomy-based instant decapitation vs 6d4 override requires bespoke resolution.',
    ],
  },
  'spells:decastave': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:attack-resolution', 'inventory:equipment'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DECASTAVE (docs/dnd35e/corpus/compendium/spells/D/Decastave.md; Unapproachable East Sor/Wiz 2 Conjuration [Force], V/S/M, 0 ft, Quarterstaff of force, 1 rd/level, None, SR Yes): conjures 1d6 melee-touch force staff (affects incorporeal/ethereal, thundering +1d8 sonic + Fort DC 14 permanent deafen on crit; vanishes if dropped/transferred).',
      'Runtime check: no Tier 3 spell artifact exists; spell-conjured temporary weapon resolved as melee touch with fixed-DC crit deafening and drop-destruction lacks conjured-weapon item lifecycle.',
    ],
  },
  'spells:deceptivefacade': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'console:disguise-identity-masking', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DECEPTIVE FACADE (docs/dnd35e/corpus/compendium/spells/D/Deceptive Facade.md; Complete Mage Brd 2 / Sor/Wiz 3 Illusion (Glamer), V/S, Touch, Creature or object <=1 cu ft/level, 10 min/level, Will harmless/disbelief, SR Yes): disguises another creature (as disguise self) or alters object appearance/size +/-10% (note Target line carries stray pasted emanation text).',
      'Runtime check: no Tier 3 spell artifact exists; illusion appearance masking and Will disbelief interaction lack illusion/disguise inspection runtime.',
    ],
  },
  'spells:deconstruct': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:immunities-resistances'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DECONSTRUCT (docs/dnd35e/corpus/compendium/spells/D/Deconstruct.md; Ravenloft Sor/Wiz 4 Abjuration, V/S, Touch, 1 creature, 1 rd/level, Fort negates (object), SR Yes): reduces construct/target DR by 10/+1 down to minimum 5/+1.',
      'Runtime check: no Tier 3 spell artifact exists; dynamic 3.0-style DR value+bypass stepping modifier on target actor is not supported by static `StatModifier`s.',
    ],
  },
  'spells:decoyimage': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'creatures:summons-companions'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DECOY IMAGE (docs/dnd35e/corpus/compendium/spells/D/Decoy Image.md; MoF/SpC Rgr 3 Illusion (Figment), V/S, Long, Figment of caster + allies within 50 ft, 8 hr, Will disbelief, No): projects sensory duplicate group ahead of party to draw ambushes.',
      'Runtime check: no Tier 3 spell artifact exists; synchronized figment entity group and tactical AI ambush-baiting / disbelief triggers have no runtime support.',
    ],
  },
  'spells:decrepify': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:action-economy'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DECREPIFY (docs/dnd35e/corpus/compendium/spells/D/Decrepify.md; Diablo II Clr/Necro 5 Enchantment [Curse], V/S, Medium, One living creature, 2 rd/level, None, SR Yes): no-save slow-like restriction to one action/round plus -2 AC, melee attack/damage, Reflex saves, and half jump distance for targets susceptible to mind-influencing effects.',
      'Runtime check: no Tier 3 spell artifact exists; single-action turn restriction plus jump multiplier modifier alongside `stat_bundle` conditioned on `mind_affecting` susceptibility requires combined slow+debuff resolution.',
    ],
  },
  'spells:dedication': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'abilities:ability-scores-hp'],
    primitiveGapIds: ['cartridge:healing-rest-spoc-unification'],
    evidence: [
      'First review (lane spells-f02-02): DEDICATION (docs/dnd35e/corpus/compendium/spells/D/Dedication.md; Dark Sun 3.5 Wiz/Templar 3 Enchantment (Compulsion), V/S/M, Touch, One creature, 24 hr, Will harmless, SR Yes): suppresses sleep/fatigue/exhaustion & halves rations with +1 morale bonus for one named task, followed by mandatory 8h rest or exhausted + 1d4 Con dmg (72h cooldown; note trailing Deep Breath text concatenated in source).',
      'Runtime check: no Tier 3 spell artifact exists; named-activity scoping, rest-obligation backlash, and 72-hour recast penalty cooldown lack spell lifecycle support (`cartridge:healing-rest-spoc-unification`).',
    ],
  },
  'spells:deeperdarkness': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'console:dynamic-light-emission'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEEPER DARKNESS (docs/dnd35e/corpus/compendium/spells/D/Deeper Darkness.md; Clr 3 Evocation [Darkness], V/M/DF, Touch, Object touched, 1 day/level, None, No): radiates 60-ft shadowy illumination from touched object, temporarily negates overlapping daylight, and counters <=3rd light spells.',
      'Runtime check: no Tier 3 spell artifact exists; Console lighting supports `spatial_field` illumination overrides, but touched-object anchoring, lightproof covering suppression, and mutual light/darkness overlap cancellation/countering lack full spell interaction support.',
    ],
  },
  'spells:deeperdarkvision': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-02): DEEPER DARKVISION (docs/dnd35e/corpus/compendium/spells/D/Deeper Darkvision.md; SpC Rgr 4 / Sor/Wiz 3 Transmutation, V/S/M, Touch, Creature touched, 1 hr/level, Will harmless, SR Yes): grants 90-ft darkvision AND bypasses the 20% shadowy-illumination miss chance (such as from magical darkness).',
      'Runtime check: no Tier 3 spell artifact exists; while 60-ft darkvision tags exist, parameterized 90-ft darkvision range and magical-shadowy-concealment bypass lack sense-range + concealment immunity hooks (`cartridge:feat-granted-sense-activation-and-overlay`).',
    ],
  },
  'spells:deepestnight': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'console:dynamic-light-emission', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:spell-xp-cost-and-penance-assignment'],
    evidence: [
      'First review (lane spells-f02-02): DEEPEST NIGHT (docs/dnd35e/corpus/compendium/spells/D/Deepest Night.md; Birthright Night 9 Evocation [Darkness], V/S/XP, 2 miles, 2-mile radius, 10 min/level or 1 min/level daytime, None, No): thickens darkness over 1 minute inflicting -10 Spot/Listen and 40% concealment bypassing darkvision/blindsight/tremorsense/scent, dimming <5th light, with conditional 500 XP daytime cost.',
      'Runtime check: no Tier 3 spell artifact exists; blindsight/tremorsense-piercing supernatural concealment, time-of-day conditional XP fee (`cartridge:spell-xp-cost-and-penance-assignment`), and dim-light suppression are unimplemented.',
    ],
  },
  'spells:deepfreeze': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    primitiveGapIds: ['cartridge:delivery-and-temporal-spell-damage-conditions'],
    evidence: [
      'First review (lane spells-f02-02): DEEP FREEZE (docs/dnd35e/corpus/compendium/spells/D/Deep Freeze.md; Dragonlance Sor/Wiz 7 Evocation [Cold], V/S/M, Touch, Creature touched, 1 rd/level, Fort negates, SR Yes): melee touch inflicts 6d6 nonlethal cold/round and -4 atk/saves/checks; target knocked unconscious becomes frozen in suspended animation removable only via break enchantment/wish/miracle.',
      'Runtime check: no Tier 3 spell artifact exists; recurring 6d6 nonlethal DoT + unconscious-triggered suspended-animation petrification state requires temporal multi-unit composition (`cartridge:delivery-and-temporal-spell-damage-conditions`).',
    ],
  },
  'spells:deepslumber': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-targeting', 'combat:conditions'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEEP SLUMBER (docs/dnd35e/corpus/compendium/spells/D/Deep Slumber.md; PHB Brd/Sor/Wiz 3 Enchantment (Compulsion) [Mind-Affecting], V/S/M/DF, Close, 10-ft burst, 1 min/level, Will negates, SR Yes): functions as sleep affecting up to 10 HD of living creatures lowest-HD-first.',
      'Runtime check: no Tier 3 spell artifact exists; although `DnD35SpellTargetingSchema` declares `totalHitDicePool`, `spell_cast_resolver.ts` has no ascending-HD greedy allocation pool consumer (`sleep`-style HD-pool selection).',
    ],
  },
  'spells:deepsong': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEEPSONG (docs/dnd35e/corpus/compendium/spells/D/Deepsong.md; Drd 7 Divination, V/S/F, 1 min, Personal, You, 1 min/level, None, No): inflicts -4 morale on checks/attacks above ground or grants +2 morale underground plus stone-tell lore interrogation.',
      'Runtime check: no Tier 3 spell artifact exists; underground vs surface environment tag conditional modifiers plus interactive stone-memory queries lack dungeon-depth context.',
    ],
  },
  'spells:defenestratingsphere': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:combat-maneuvers', 'console:gravity-falling'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFENESTRATING SPHERE (docs/dnd35e/corpus/compendium/spells/D/Defenestrating Sphere.md; CArc/SpC Sor/Wiz 4 Evocation [Air], V/S/F, Medium, 2-ft sphere, 1 rd/level, Fort partial, SR Yes): move-directed air orb strikes for 3d6 force/wind, knocks Medium-or-smaller prone, then launches up 1d8x10 ft toward windows / falls 1d6 squares away.',
      'Runtime check: no Tier 3 spell artifact exists; move-action controlled orb entity, two-stage prone->vertical launch physics, and ceiling-impact vs fall damage calculation lack spatial vertical-displacement primitives.',
    ],
  },
  'spells:defianceoffire': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:reactions-auras', 'combat:damage-vitality'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFIANCE OF FIRE (docs/dnd35e/corpus/compendium/spells/D/Defiance of Fire.md; Rokugan Drd/Shu 5 Abjuration [Fire], V/S/DF, Personal, You, See text, Ref half, SR Yes): move-action activation erupts flame in adjacent square for 1d6/CL and bars struck foe from making AoOs this round (1/rd per foe; note Defiance of Stone text concatenated below).',
      'Runtime check: no Tier 3 spell artifact exists; sustained move-action reactive square burst with per-target AoO suppression is unsupported.',
    ],
  },
  'spells:defianceofstone': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'console:structural-durability-maintenance'],
    primitiveGapIds: ['cartridge:spell-created-cover-geometry-and-total-cover-thresholds'],
    evidence: [
      'First review (lane spells-f02-02): DEFIANCE OF STONE (docs/dnd35e/corpus/compendium/spells/D/Defiance of Stone.md; Rokugan Drd/Shu 4 Abjuration [Earth], V/S/DF, Personal, You, 1 min/level, None, No): move action raises/repositions directional stone wall granting full cover (+10 cover AC, +4 cover Ref half->0) with hardness 8 and 15 HP/inch (drops if caster moves).',
      'Runtime check: no Tier 3 spell artifact exists; directional spell-created destructible cover breaking on caster movement requires `cartridge:spell-created-cover-geometry-and-total-cover-thresholds`.',
    ],
  },
  'spells:defilerscent': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFILER SCENT (docs/dnd35e/corpus/compendium/spells/D/Defiler Scent.md; Dark Sun Drd 0 Divination, V/S, 20-ft burst, Instantaneous, None, No): smells binary presence/absence of arcane defilers within 20 ft.',
      'Runtime check: no Tier 3 spell artifact exists; Dark Sun defiling/defiler trait tagging and sense pulse have no cartridge implementation.',
    ],
  },
  'spells:defilesnowandice': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'divine:turning-domain-powers', 'magic:metamagic-concentration-dispel'],
    primitiveGapIds: ['cartridge:descriptor-conditional-spell-resistance-modifier'],
    evidence: [
      'First review (lane spells-f02-02): DEFILE SNOW AND ICE (docs/dnd35e/corpus/compendium/spells/D/Defile Snow and Ice.md; Frostburn Clr 3 Evocation [Cold, Evil], V/S, Medium, 10-ft/level spread, 1 min/level, None, SR Yes): grants undead +4 profane turn resistance and gives `[cold]` creatures SR 15 vs `[fire]` effects in snow/ice area.',
      'Runtime check: no Tier 3 spell artifact exists; terrain-gated spread aura conferring `[fire]`-descriptor-only SR (`cartridge:descriptor-conditional-spell-resistance-modifier`) and turn resistance zone bonuses need runtime aura consumers.',
    ],
  },
  'spells:deflect': {
    readiness: 'source-blocked',
    mechanicFamilies: ['magic:spellcasting'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFLECT (docs/dnd35e/corpus/compendium/spells/D/Deflect.md; PHB II 109 Abjuration [Force]): corrupted header sets Casting Time to `1 standard action`, Range to `-`, Duration to `Instantaneous`, leaves Target missing and Spell Resistance empty (` `), while text references `lesser deflect` with `1/2 CL shield bonus`.',
      'Source quality blocker: corrupted Range (`-`), missing Target, wrong Duration/Casting Time, and blank Spell Resistance prevent standalone authoring.',
    ],
  },
  'spells:deflectharm': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:reactions-auras', 'abilities:ability-scores-hp'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFLECT HARM (docs/dnd35e/corpus/compendium/spells/D/Deflect Harm.md; Call of Cthulhu d20 Brd 4 / Sor/Wiz 3 Abjuration, V/S, Personal, You): deflects up to CL incoming physical attacks at a cost of 2 temporary Int damage per deflected hit chosen after attack rolls succeed but before damage is rolled (rules embedded in `Duration` line, SR blank on Personal spell).',
      'Runtime check: no Tier 3 spell artifact exists; post-hit/pre-damage interactive attack negation paid with per-deflection ability damage is unsupported.',
    ],
  },
  'spells:deflectlesser': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:reactions-auras', 'combat:action-economy'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFLECT, LESSER (docs/dnd35e/corpus/compendium/spells/D/Deflect Lesser.md; PHB II 109 Sor/Wiz/Duskblade 1 Abjuration [Force], V, 1 immediate action, Personal, You, 1 rd or until discharged, None, SR blank/none): grants +1/3 CL (max +5) deflection AC against a single incoming attack cast before opponent rolls.',
      'Runtime check: no Tier 3 spell artifact exists; pre-attack-roll immediate reaction trigger window (`on_incoming_attack_roll`) and single-attack AC discharge are not implemented in `immediateReaction.triggerWindows`.',
    ],
  },
  'spells:deftness': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEFTNESS (docs/dnd35e/corpus/compendium/spells/D/Deftness.md; Dragon 302 Sor/Wiz 0 Divination, V/S, Touch, Creature touched, 1 min or until discharged, No, SR Yes harmless): grants +2 insight bonus to the target\'s next skill check.',
      'Runtime check: no Tier 3 spell artifact exists; single-next-skill-check charge consumption and auto-discharge on skill resolution lack buff-discharge hooks.',
    ],
  },
  'spells:dehydrate': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'abilities:ability-scores-hp'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEHYDRATE (docs/dnd35e/corpus/compendium/spells/D/Dehydrate.md; Underdark/SpC Drd 3 Necromancy, V/S/DF, Medium, One living creature, Instantaneous, Fort negates, SR Yes): inflicts 1d6 + 1/3 CL (max +5) Con damage, rising to 1d8 + 1/3 CL against oozes, plants, and aquatic creatures.',
      'Runtime check: no Tier 3 spell artifact exists; `ability_harm` unit lacks stepped per-3-CL flatBonusScaling caps matching creature-type conditional dice upgrade (`1d8` vs `1d6`).',
    ],
  },
  'spells:deificbastion': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'inventory:equipment', 'divine:religious-class-patron-enforcement'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEIFIC BASTION (docs/dnd35e/corpus/compendium/spells/D/Deific Bastion.md; Complete Champion Clr/Pal/Blk 3 Transmutation, V/S/DF, Touch, Shield or heavy armor touched, 1 rd/level, Fort harmless object, SR Yes): grants +1 defensive enhancement plus patron-deity-keyed special armor/shield ability (`Res 5`, `SR 13`, `Arrow Deflection`, `DR 2/magic`, `50% Fort`, `Shadow+Silent Moves`; note trailing Deific Vengeance text concatenated).',
      'Runtime check: no Tier 3 spell artifact exists; deity-keyed dynamic armor property grant + shield-bash exclusion require patron-lookup overlay dispatch.',
    ],
  },
  'spells:delaydeath': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:action-economy'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DELAY DEATH (docs/dnd35e/corpus/compendium/spells/D/Delay Death.md; MH/RoD/SpC Clr 4 Necromancy, V/S/DF, Touch, Living creature touched, 1 rd/level, Will harmless, SR Yes): prevents HP-loss death below -9 HP until duration expires (still dying at <=-1, dies immediately if <=-10 on expiration).',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/delay_death.json` (`castingTime: "immediate"` per SpC vs `.md` MH `standard`, and `range: "close"` diverging from canonical `Touch`). End-to-end tests in `spells_track_6_1_6_2.test.ts`, `reactive_and_spell_audit_regressions.test.ts`, `reactive_interception.test.tsx`, and `l20_triel_remi_myn_benchmark.test.tsx` verify `suppress_hp_death_threshold` and expiration lethality, but range divergence keeps row `declared-only`.',
    ],
  },
  'spells:delayedblastfireball': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DELAYED BLAST FIREBALL (docs/dnd35e/corpus/compendium/spells/D/Delayed Blast Fireball.md; PHB Sor/Wiz 7 Evocation [Fire], V/S/M, Long, 20-ft spread, 5 rds or less, Ref half, SR Yes): explodes on delay up to 5 rounds for 1d6/CL (max 20d6) fire; quiescent bead can be handled/thrown (25% premature blast risk within 1 rd).',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/delayed_blast_fireball.json` models an immediate `duration: "instantaneous"` 1d6/CL (max 20d6) spread, omitting the configurable 0-5 round delay timer, dormant bead object, throwing, and mishap detonation. Zero tests exist.',
    ],
  },
  'spells:delaymanifestation': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'console:corpse-lifecycle'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DELAY MANIFESTATION (docs/dnd35e/corpus/compendium/spells/D/Delay Manifestation.md; Ghostwalk Clr 2 / Sor/Wiz 3 Abjuration [Ectomancy], V/S, Touch, One living creature, 1 hr/level, Will negates, SR Yes): blocks subject from manifesting from Ethereal Plane onto Material Plane as a ghost upon death.',
      'Runtime check: no Tier 3 spell artifact exists; Ghostwalk planar ghost-manifestation gating does not exist in cartridge.',
    ],
  },
  'spells:delaypoison': {
    readiness: 'verified-implemented',
    mechanicFamilies: ['magic:spellcasting', 'combat:immunities-resistances', 'console:status-suspension-semantics'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DELAY POISON (docs/dnd35e/corpus/compendium/spells/D/Delay Poison.md; Brd/Clr/Drd/Pal 2 / Rgr 1 Conjuration (Healing), V/S/DF, Touch, Creature touched, 1 hr/level, Fort harmless, SR Yes): grants temporary poison immunity suspending existing and new poison progression until expiration.',
      'Exact Tier 3 artifact & live verification: `public/data/rulesets/dnd35e/spells/delay_poison.json` matches canonical parameters and applies `immunities: ["poison"]` + `suspend_status_tag:effect:poison`. Live-pipeline tests in `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts` and `tests/dnd35e/combat/reactive_and_spell_audit_regressions.test.ts` (Test 10) verify cast resolution, poison immunity projection, and full freeze/resume of poison DoT + secondary save timer.',
    ],
  },
  'spells:delayspells': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:metamagic-concentration-dispel'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DELAY SPELLS (docs/dnd35e/corpus/compendium/spells/D/Delay Spells.md; Kalamar VDH Sor/Wiz 5 Abjuration, V/S, Medium, One creature, 2 rd/level, Will negates, SR Yes): blocks target from casting spells and negates active/in-progress casting while magic items still function.',
      'Runtime check: no Tier 3 spell artifact exists; per-actor spellcasting-silenced gate (exempting magic items) plus ongoing-cast interruption lacks runtime rule hook.',
    ],
  },
  'spells:delusionsofgrandeur': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:action-economy'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DELUSIONS OF GRANDEUR (docs/dnd35e/corpus/compendium/spells/D/Delusions of Grandeur.md; Dragon 324 / SpC Brd/Sor/Wiz 2 Illusion (Phantasm) [Mind-Affecting] (header Unknown), V, Medium, One creature, 10 min/level, Will negates, SR Yes): inflicts -2 on attacks, saves, ability checks, skill checks, and Wisdom (min 1) and forbids fighting defensively or total defense.',
      'Runtime check: no Tier 3 spell artifact exists; while penalties are expressible via `stat_bundle`, forbidding defensive stances (`fight_defensively` / `total_defense`) and min-1 clamped dynamic Wisdom drain lack rule enforcement.',
    ],
  },
  'spells:demand': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks', 'console:social-relationship-graph'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMAND (docs/dnd35e/corpus/compendium/spells/D/Demand.md; PHB Sor/Wiz 8 Enchantment (Compulsion), V/S/M/DF, 10 min, See text, One creature, 1 rd, Will partial, SR Yes): long-distance 25-word telepathic sending delivering an embedded `suggestion` directive.',
      'Runtime check: no Tier 3 spell artifact exists; planetary-range messaging combined with NPC directive compulsion (`suggestion`) has no simulation surface.',
    ],
  },
  'spells:demoncall': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMONCALL (docs/dnd35e/corpus/compendium/spells/D/Demoncall.md; BoVD/FC1 Blk 2 Divination [Evil], V/S, 1 swift action, Personal, You, Instantaneous, None, SR ---): grants +10 profane bonus on a single Knowledge (arcana/planes/religion) check made immediately on the same turn (note Spells v6.0 folds body into Duration line).',
      'Runtime check: no Tier 3 spell artifact exists; immediate-turn single Knowledge-check prompt/discharge trigger does not exist.',
    ],
  },
  'spells:demondirge': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMON DIRGE (docs/dnd35e/corpus/compendium/spells/D/Demon Dirge.md; PlH/SpC Clr/Sor/Wiz 3 Transmutation, V/S/DF, Close, Living creature, Instantaneous or 1d4 rds, Fort negates/partial, SR Yes/No): deals 3d6 vs Chaotic Evil creatures (Fort negates); vs tanar\'ri stuns 1d4 rds and deals 3d6/rd (Fort removes stun & reduces to 1 rd, ignoring tanar\'ri SR).',
      'Runtime check: no Tier 3 spell artifact exists; subtype-conditional SR bypass (`No` vs `tanar\'ri`), stun->1-rd partial-save escalation, and recurring 3d6 per-round damage require multi-branch runtime logic.',
    ],
  },
  'spells:demonflesh': {
    readiness: 'authorable-now',
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMONFLESH (docs/dnd35e/corpus/compendium/spells/D/Demonflesh.md; BoVD/FC1 Blk 1 Transmutation [Evil], V/S, 1 min, Personal, You, 1 min/level, None, SR ---): grants +1 enhancement bonus to natural armor per 5 CL (min +1, max +4; base +0 if target lacks natural armor; note Spells v6.0 folds body into Duration line).',
      'Authorability check: expressible directly in `DnD35SpellDefinitionSchema` via `stat_bundle` (`targetRole: "caster"`, `bonusType: "enhancement"`, `targetStat: "natural_armor"`, `statScalingRules: { baseValue: 0, perCL: 1, clStepInterval: 5, minCap: 1, maxCap: 4 }`), matching `barkskin`-style natural armor enhancement handling. No Tier 3 `.json` artifact yet.',
    ],
  },
  'spells:demonhide': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:immunities-resistances'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMONHIDE (docs/dnd35e/corpus/compendium/spells/D/Demonhide.md; MH/SpC Blk 2 Abjuration [Evil], V/S/DF, Touch, Evil creature touched, 1 rd/level, Will harmless, SR Yes harmless): grants DR 5/cold iron or good to an evil subject.',
      'Runtime check: no Tier 3 spell artifact exists; disjunctive DR bypass (`cold_iron` OR `good` alignment bypass in a single `damageReduction` entry) is not supported by fixed single-bypass DR modifier keys.',
    ],
  },
  'spells:demonicbloodinfusion': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'creatures:templates', 'combat:conditions'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMONIC BLOOD INFUSION (docs/dnd35e/corpus/compendium/spells/D/Demonic Blood Infusion.md; Ghostwalk Clr/Sor/Wiz 6 Transmutation [Chaotic, Evil], V/S/M, 1 action, Touch, Willing creature, 1 hr/level, None, SR Yes): applies fiendish template + Chaotic Evil alignment + outsider type for effects (banishment ends spell instead of planar expulsion), followed by 1d4 rds nauseated on end + alignment drift.',
      'Runtime check: no Tier 3 spell artifact exists; runtime template overlay (`fiendish`), temporary type override with banishment-to-dispel hook, and expiration nauseated rider are unimplemented.',
    ],
  },
  'spells:demonwings': {
    readiness: 'source-blocked',
    mechanicFamilies: ['magic:spellcasting'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-02): DEMON WINGS (docs/dnd35e/corpus/compendium/spells/D/Demon Wings.md; BoVD/FC1 Blk 3 Transmutation [Evil]): sets Duration to `Instantaneous`, leaves Spell Resistance empty, and `## Description` states `"No description available."`',
      'Source quality blocker: zero effect description survives in the extracted entry.',
    ],
  },
};

const f0203: Record<string, PatchDecision> = {
  'spells:denounce': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:action-economy'],
    primitiveGapIds: ['cartridge:delayed-secondary-save-rider'],
    evidence: [
      'First review (lane spells-f02-03): DENOUNCE (docs/dnd35e/corpus/compendium/spells/D/Denounce.md; FC II Clr/Pal 2 Enchantment [Mind-Affecting], V/S, Close, One outsider, 1 min/level, Will negates, SR Yes): imposes -4 insight penalty on target outsider\'s attacks, saves, and checks, allowing move-action repeat Will save each round to shake off.',
      'Runtime check: no Tier 3 spell artifact exists; outsider-only target gating plus voluntary move-action recurring Will save termination needs save-retry action integration (`cartridge:delayed-secondary-save-rider`).',
    ],
  },
  'spells:depression': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DEPRESSION (docs/dnd35e/corpus/compendium/spells/D/Depression.md; Dragon 339 Brd/Sor/Wiz 3 Necromancy, V/S, 0 ft, 20-ft burst on caster, 1 rd/level, Will negates, SR Yes): enemies suffer fatigue (1 rd/level, non-escalating to exhaustion) plus -1/3 CL (max -5) penalty to Will saves.',
      'Runtime check: no Tier 3 spell artifact exists; non-escalating fatigue flag (ignoring already-fatigued exhaustion upgrade) plus stepped negative Will penalty scaling require bespoke condition + negative-scaling rules.',
    ],
  },
  'spells:depthsurge': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:combat-maneuvers'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DEPTHSURGE (docs/dnd35e/corpus/compendium/spells/D/Depthsurge.md; Stormwrack Drd/Sor/Wiz 8 Evocation [Water], V/S/M, Long, 20-ft emanation, Instantaneous, Fort partial, SR Yes): water-submerged AoE deals 2d6+CL damage, pushes 10 ft on failed Fort save, and forces Stormwrack ship sinking check.',
      'Runtime check: no Tier 3 spell artifact exists; water-volume requirement (>=50% AoE), `2d6 + CL` flat scaling without cap, radial forced knockback, and naval ship sinking check are unimplemented.',
    ],
  },
  'spells:desecrate': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'console:field-aura-exposure', 'divine:turning-domain-powers'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESECRATE (docs/dnd35e/corpus/compendium/spells/D/Desecrate.md; Clr/Evil 2 Evocation [Evil], V/S/M/DF, Close, 20-ft emanation, 2 hr/level, None, SR Yes): imposes -3 profane to turn checks, grants undead +1 profane atk/dmg/saves and +1 HP/HD summoned/created inside (doubled with altar to own deity), and counters consecrate.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/desecrate.json` declares `field_desecrate` `spatial_field` (`aoeRadiusFt: 20`, 25 gp unholy water cost, `allowsSpellResistance: false` matching PHB errata), but no runtime system in `src/rulesets/dnd35e/` reads `field_desecrate` for undead bonuses, turning penalties, summoned undead HP, or consecrate cancellation. Zero tests exist.',
    ],
  },
  'spells:desecratebattlefield': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'console:field-aura-exposure', 'divine:turning-domain-powers'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESECRATE BATTLEFIELD (docs/dnd35e/corpus/compendium/spells/D/Desecrate Battlefield.md; Heroes of Battle Clr 6 Evocation [Evil], V/S/M/DF, 10 min, Medium, 100-ft emanation, 1 day/level, None): expands `desecrate` to 100-ft radius for 1 day/level (500 gp platinum dust + unholy water) and counters/dispels `consecrate`/`consecrate battlefield` (note SR blank in extraction).',
      'Runtime check: no Tier 3 spell artifact exists; `field_desecrate` lacks runtime aura consumers, altar detection, and spell-vs-spell area counter/dispel logic.',
    ],
  },
  'spells:desertbinding': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESERT BINDING (docs/dnd35e/corpus/compendium/spells/D/Desert Binding.md; Sandstorm Sor/Wiz 8 Enchantment (Compulsion) [Mind-Affecting], V/S/M, 1 min, Close, One living creature, See text, Will negates, SR Yes): functions as `binding` except target becomes aware hourglass sand (`-4` save DC in waste).',
      'Runtime check: no Tier 3 spell artifact exists; long-term `binding` prison-vessel containment, terrain-based save DC delta, and form transformation into hourglass sand have no engine support.',
    ],
  },
  'spells:desertburial': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESERT BURIAL (docs/dnd35e/corpus/compendium/spells/D/Desert Burial.md; Dragon 331 Drd/Sor/Wiz 4 Evocation, V/S/M, Medium, 20-ft spread, Instantaneous, Ref negates, SR Yes): buries creatures in loose earth/sand up to neck rendering them `helpless` (blocks V+S/M unless in hand) until Str or Escape Artist DC 15 + CL/2.',
      'Runtime check: no Tier 3 spell artifact exists; terrain-restricted burial helplessness with full-round Str/Escape Artist DC scaling and ally aid-another rescue has no terrain-entrapment state.',
    ],
  },
  'spells:desertdiversion': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach'],
    primitiveGapIds: ['cartridge:planar-transit-action-surface'],
    evidence: [
      'First review (lane spells-f02-03): DESERT DIVERSION (docs/dnd35e/corpus/compendium/spells/D/Desert Diversion.md; Sandstorm Sor/Wiz 4 Conjuration (Teleportation), V/S, Medium, Ray, 1 min/level, None, SR Yes): ranged touch ray hijacks target\'s teleport/planar spells, redirecting travelers into barren waste until spell expires and returning them.',
      'Runtime check: no Tier 3 spell artifact exists; teleportation-interception & delayed snapback destination redirection (`cartridge:planar-transit-action-surface`) is unimplemented.',
    ],
  },
  'spells:desiccate': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESICCATE (docs/dnd35e/corpus/compendium/spells/D/Desiccate.md; Sandstorm Clr/Drd/Sor/Wiz 2 Necromancy, V/S/M, Close, One living creature, Instantaneous, Fort partial, SR Yes): deals 1d6/2 CL (max 5d6) desiccation damage + dehydrated condition (Fort half, negates dehydration), escalating to 1d8/CL (max 10d8) vs plants/water elementals or 1d4/2 CL vs earth elementals.',
      'Runtime check: no Tier 3 spell artifact exists; Sandstorm `desiccation` damage/dehydration condition and three-tier creature-type/subtype damage overrides (`plant`, `water`, `earth`) require multi-branch units.',
    ],
  },
  'spells:desiccatemass': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESICCATE, MASS (docs/dnd35e/corpus/compendium/spells/D/Desiccate Mass.md; Sandstorm Clr/Drd/Sor/Wiz 6 Necromancy, V/S/M, Close, 1 living creature/level within 30 ft, Instantaneous, Fort partial, SR Yes): functions as `desiccate` across multiple clustered targets.',
      'Runtime check: no Tier 3 spell artifact exists; inherits `desiccate` three-tier creature-type scaling and dehydration condition.',
    ],
  },
  'spells:desiccatingbubble': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'spatial:movement-reach'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESICCATING BUBBLE (docs/dnd35e/corpus/compendium/spells/D/Desiccating Bubble.md; SS/SpC Sor/Wiz 2 Necromancy, S/M/DF, Medium, 3-ft sphere, 1 rd/level, Ref negates, SR Yes): move-directed air globe moving 30 ft/rd (leaps 30 ft) dealing 2d4 desiccation (2d6 vs oozes/water/aquatic) on space entry.',
      'Runtime check: no Tier 3 spell artifact exists; persistent move-directed mobile spell sphere with leap movement and subtype-conditional damage does not exist.',
    ],
  },
  'spells:despoil': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'abilities:ability-scores-hp', 'console:structural-durability-maintenance'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESPOIL (docs/dnd35e/corpus/compendium/spells/D/Despoil.md; BoVD/FC1 Clr 9 Transmutation [Evil], V/S/M, 1 min, Touch, 100 ft/level radius, Instantaneous, Fort negates/partial, SR Yes): slays <=1 HD plants, blights >1 HD plants (death or 5d6), deals 1d4 Str to living creatures, and drops unattended object hardness by 1 + 1d6 damage permanently.',
      'Runtime check: no Tier 3 spell artifact exists; multi-mile permanent terrain blight, HD-gated plant death, and unattended object hardness erosion are unimplemented.',
    ],
  },
  'spells:destroybloodline': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'progression:class-levels', 'combat:saving-throws'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DESTROY BLOODLINE (docs/dnd35e/corpus/compendium/spells/D/Destroy Bloodline.md; Birthright Clr 6 Transmutation, V/S/M, 1 full-round, Touch, One scion touched, Permanent, Fort negates, SR Yes): permanently severs Birthright scion bloodline & blood powers (save uses bloodline bonus instead of Con).',
      'Runtime check: no Tier 3 spell artifact exists; Birthright bloodline progression & custom bloodline-bonus Fort save substitution do not exist.',
    ],
  },
  'spells:destruction': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'console:corpse-lifecycle'],
    primitiveGapIds: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f02-03): DESTRUCTION (docs/dnd35e/corpus/compendium/spells/D/Destruction.md; Clr/Death 7 Necromancy [Death], V/S/F, Close, One creature, Instantaneous, Fort partial, SR Yes): slays subject and annihilates corpse (requiring true resurrection/miracle/wish), or deals 10d6 on successful save; 500 gp silver holy symbol focus.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/destruction.json` models `save_or_die` + `10d6` partial damage (`cleric: 7`), but omits `death: 7` domain, corpse-annihilation resurrection barrier (`dead` only), and 500 gp focus enforcement (`cartridge:spell-material-focus-enforcement`). Zero live cast tests exist.',
    ],
  },
  'spells:detectaberration': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT ABERRATION (docs/dnd35e/corpus/compendium/spells/D/Detect Aberration.md; ECS Drd 1 Divination, V/S/DF, 60-ft cone, Conc up to 1 min/level, None, No): 3-round concentration aberration aura scanner (stuns on overwhelming aura >=2x CL, Aberration Blood feat reads Faint, barrier thickness blocks).',
      'Runtime check: no Tier 3 spell artifact exists; directional 3-round concentration scanning overlay with aura-strength stun & barrier attenuation is unimplemented (`cartridge:feat-granted-sense-activation-and-overlay`).',
    ],
  },
  'spells:detectanimalsorplants': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT ANIMALS OR PLANTS (docs/dnd35e/corpus/compendium/spells/D/Detect Animals or Plants.md; Drd/Rgr 1 Divination, V/S, Long 400+40/level, Quarter-circle cone, Conc up to 10 min/level, None, No): scans chosen animal/plant kind across 3 concentration rounds reporting count & Normal/Fair/Poor/Weak HP-disease health.',
      'Runtime check: no Tier 3 spell artifact exists; multi-round directional cone scanning with sub-kind prompt and health-bracket projection is unimplemented (`cartridge:feat-granted-sense-activation-and-overlay`).',
    ],
  },
  'spells:detectattitude': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'console:social-relationship-graph'],
    primitiveGapIds: ['console:incoming-social-edge-query'],
    evidence: [
      'First review (lane spells-f02-03): DETECT ATTITUDE (docs/dnd35e/corpus/compendium/spells/D/Detect Attitude.md; Dragon 323 Clr/Brd/Pal 1 Divination, V/S/DF, Close, 1 creature, Conc up to 1 rd/level, None, SR Yes): displays color-coded NPC attitude aura (`friendly` white, `indifferent` blue, `unfriendly` black, `hostile` red; note trailing Detect Bloodline text appended).',
      'Runtime check: no Tier 3 spell artifact exists; querying live NPC social disposition toward the caster and projecting color UI aura requires `console:incoming-social-edge-query`.',
    ],
  },
  'spells:detectchaos': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT CHAOS (docs/dnd35e/corpus/compendium/spells/D/Detect Chaos.md; Clr 1 Divination, V/S/DF, 60-ft cone, Conc up to 10 min/level, None, No): functions as `detect evil` for chaotic creatures/clerics/spells/items (stunning lawful casters on overwhelming >=2x level chaos auras).',
      'Runtime check: no Tier 3 spell artifact exists; alignment-aura concentration progression, barrier penetration rules, and opposing-alignment overwhelm stun lack runtime support (`cartridge:feat-granted-sense-activation-and-overlay`).',
    ],
  },
  'spells:detectcrossroads': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT CROSSROADS (docs/dnd35e/corpus/compendium/spells/D/Detect Crossroads.md; Magic of Faerun Brd/Drd 0 Divination, V/S, 60 ft or 1 mile, Quarter-circle cone, Conc up to 10 min/level, None, No): spots fey crossroads within 60 ft visually and senses blocked crossroads directions within 1 mile.',
      'Runtime check: no Tier 3 spell artifact exists; fey-crossroad world landmarks and 1-mile directional sensing are not implemented.',
    ],
  },
  'spells:detectcurrents': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'console:cellular-fluid-physics'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT CURRENTS (docs/dnd35e/corpus/compendium/spells/D/Detect Currents.md; Kalamar Brd/Sor/Wiz 1 Divination, V/S, 60 ft, Quarter-circle cone, Conc up to 1 min/level, None, No): 3-round scan revealing water current presence, strength, direction, and size through barriers.',
      'Runtime check: no Tier 3 spell artifact exists; directional ocean/river current velocity vector simulation is outside current terrain.',
    ],
  },
  'spells:detectcurse': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks', 'magic:metamagic-concentration-dispel'],
    primitiveGapIds: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f02-03): DETECT CURSE (docs/dnd35e/corpus/compendium/spells/D/Detect Curse.md; OA Shaman 3 Divination, V/S/M, 1 rd, Close, Creature/object/5-ft cube, Instantaneous, None, No): detects curses, allows DC 20 Spellcraft for general nature, and grants +4 CL on subsequent `remove curse` (10 gp gem material).',
      'Runtime check: no Tier 3 spell artifact exists; object/target curse inspection state feeding a follow-up +4 CL bonus specifically to `remove_curse` plus 10 gp component is unimplemented.',
    ],
  },
  'spells:detectdefiler': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT DEFILER (docs/dnd35e/corpus/compendium/spells/D/Detect Defiler.md; Dragon 315 Drd 1 Divination, V/S, 60-ft cone, Conc up to 10 min/level, None, No): 3-round aura scan for Dark Sun defiler score/points with overwhelming-aura 1-round stun and barrier thickness blocks.',
      'Runtime check: no Tier 3 spell artifact exists; Dark Sun defiler score telemetry and multi-round cone scanning are unsupported.',
    ],
  },
  'spells:detectdisease': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT DISEASE (docs/dnd35e/corpus/compendium/spells/D/Detect Disease.md; OA Shaman 0 Divination, V/S, Close, Creature/object/5-ft cube, Instantaneous, None, No): detects disease infection/carriers and identifies exact disease on DC 20 Wisdom or Heal check (penetrates standard thin barriers).',
      'Runtime check: no Tier 3 spell artifact exists; disease identification diagnostic check via Wis/Heal DC 20 lacks inspection surface.',
    ],
  },
  'spells:detectdragon': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT DRAGON (docs/dnd35e/corpus/compendium/spells/D/Detect Dragon.md; Dragonlance Clr/Drd/Rgr/Sor/Wiz 3 Divination, V/S/M/DF, Long 400+40/level, Cone emanation, Conc up to 1 min/level, None, No): 5-round progression piercing illusions/polymorph to locate `type:dragon` creatures, health, breed, and age category.',
      'Runtime check: no Tier 3 spell artifact exists; 5-round concentration true-dragon scanner piercing illusions lacks sense state.',
    ],
  },
  'spells:detectdragonblood': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT DRAGONBLOOD (docs/dnd35e/corpus/compendium/spells/D/Detect Dragonblood.md; Dragon Magic Sor/Wiz 1 Divination, V/S, 60-ft cone, Conc up to 10 min/level, None, No): 3-round concentration detector distinguishing `dragon` type vs `dragonblood` subtype HD aura tiers plus Knowledge (arcana) DC 10+HD identification.',
      'Runtime check: no Tier 3 spell artifact exists; subtype-tiered cone scanner and interactive Knowledge follow-up check lack runtime support.',
    ],
  },
  'spells:detectelement': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT ELEMENT (docs/dnd35e/corpus/compendium/spells/D/Detect Element.md; Dark Sun Clr 0 Divination, V/S, 60-ft cone, Conc up to 1 min/level, None, No): detects chosen elemental type (air/earth/fire/magma/rain/silt/sun/water) across 3 rounds with Spellcraft DC 20/25/30 material identification.',
      'Runtime check: no Tier 3 spell artifact exists; element-filter cone scanner and tiered Spellcraft interrogation are unimplemented.',
    ],
  },
  'spells:detectelveninfluence': {
    readiness: 'source-blocked',
    mechanicFamilies: ['magic:spellcasting'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT ELVEN INFLUENCE (docs/dnd35e/corpus/compendium/spells/D/Detect Elven Influence.md; Birthright Clr 1 Divination, Medium): `Target/Effect/Area` is corrupted to literal `0` rather than a valid detection area/shape.',
      'Source quality blocker: corrupted `Target/Effect/Area: 0` destroys canonical target/area declaration (matching `spells:crusade` and `spells:danceofthebee`).',
    ],
  },
  'spells:detectevil': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT EVIL (docs/dnd35e/corpus/compendium/spells/D/Detect Evil.md; Clr 1 Divination, V/S/DF, 60-ft cone, Conc up to 10 min/level, None, No): 3-round concentration detector of evil creature/undead/outsider/cleric/item/spell auras, stunning good casters on overwhelming (>=2x level) auras.',
      'Runtime check: no Tier 3 spell artifact exists; directional concentration aura progression, alignment-power table, barrier attenuation, and overwhelm stun are unimplemented.',
    ],
  },
  'spells:detectfamiliar': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT FAMILIAR (docs/dnd35e/corpus/compendium/spells/D/Detect Familiar.md; Dragonlance Sor/Wiz 1 Divination, V/S, 60-ft cone, Conc up to 1 min/level, None, No): detects familiars, animal companions, and special mounts with Spellcraft identification and lingering aura trails (note trailing Detect Favored Enemy text concatenated).',
      'Runtime check: no Tier 3 spell artifact exists; companion-link aura detection and lingering trail decay have no runtime scanner.',
    ],
  },
  'spells:detectfire': {
    readiness: 'source-blocked',
    mechanicFamilies: ['magic:spellcasting'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT FIRE (docs/dnd35e/corpus/compendium/spells/D/Detect Fire.md; Frostburn Clr 1 Divination [Cold]): corrupted metadata sets Range to `-`, omits Target/Area, corrupts Duration to `Instantaneous`, and leaves Spell Resistance empty (` `).',
      'Source quality blocker: corrupted Range, missing Area, wrong Duration, and blank Spell Resistance prevent standalone canonical authoring.',
    ],
  },
  'spells:detectghost': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT GHOST (docs/dnd35e/corpus/compendium/spells/D/Detect Ghost.md; Ghostwalk Brd/Clr/Drd/Sor/Wiz 0 Divination [Ectomancy], V/S, 60 ft, 1 creature, Conc up to 1 min/level, None, No): 3-round concentration detector of ghosts (presence -> count -> locations).',
      'Runtime check: no Tier 3 spell artifact exists; multi-round concentration ghost aura scanner is unimplemented.',
    ],
  },
  'spells:detectgood': {
    readiness: 'source-blocked',
    mechanicFamilies: ['magic:spellcasting'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT GOOD (docs/dnd35e/corpus/compendium/spells/D/Detect Good.md; Clr 1 Divination): corrupted metadata sets Range to `-`, omits Target/Area, corrupts Duration to `Instantaneous`, and leaves Spell Resistance empty (` `).',
      'Source quality blocker: corrupted Range, missing Area, wrong Duration, and blank Spell Resistance prevent standalone canonical authoring.',
    ],
  },
  'spells:detectguilt': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'console:social-relationship-graph'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT GUILT (docs/dnd35e/corpus/compendium/spells/D/Detect Guilt.md; Dragon 323 Clr/Pal 1 Enchantment [Mind-Affecting], V/S/DF, Close, One creature, Instantaneous, None, No): reads subjective guilt aura severity (requiring Int>=3, Wis>=1, Cha>=1; note trailing Detect Heresy text concatenated).',
      'Runtime check: no Tier 3 spell artifact exists; NPC psychological guilt-state tracking is outside simulation.',
    ],
  },
  'spells:detectincarnum': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'creatures:statblock-hydration', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT INCARNUM (docs/dnd35e/corpus/compendium/spells/D/Detect Incarnum.md; MoI Brd/Clr/Blk/Pal/Sor/Wiz 1 Divination, V/S/DF, 60-ft cone, Conc up to 10 min/level, None, No): 3-round scanner rating essentia pools, incarnum subtype HD, shaped soulmelds, and essentia-invested items.',
      'Runtime check: no Tier 3 spell artifact exists; multi-round cone scanning over `IncarnumComponent` soulmelds and essentia totals has no runtime scanner.',
    ],
  },
  'spells:detectlaw': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT LAW (docs/dnd35e/corpus/compendium/spells/D/Detect Law.md; Clr 1 Divination, V/S/DF, 60-ft cone, Conc up to 10 min/level, None, No): functions as `detect evil` for lawful creatures/clerics/spells/items (stunning chaotic casters on overwhelming >=2x level lawful auras).',
      'Runtime check: no Tier 3 spell artifact exists; alignment-aura concentration progression, barrier penetration rules, and overwhelm stun are unimplemented.',
    ],
  },
  'spells:detectlife': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT LIFE (docs/dnd35e/corpus/compendium/spells/D/Detect Life.md; Call of Cthulhu Clr/Sor/Wiz 1 / Drd 0 Divination, V/S, 60 ft, Quarter-circle cone, Conc up to 1 min/level, None, No): 3-round scanner detecting living creature presence, count, and description through barriers.',
      'Runtime check: no Tier 3 spell artifact exists; directional 3-round concentration living-target scanner is unimplemented.',
    ],
  },
  'spells:detectlifeshaped': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT LIFE-SHAPED (docs/dnd35e/corpus/compendium/spells/D/Detect Life-Shaped.md; Dark Sun Wiz 1 Divination, V/S, 120-ft cone, Conc up to 1 min/level, None, No): scans life-shaped constructs and equipped life-shaped items over 3 rounds reporting condition brackets (Normal/Fair/Poor/Weak).',
      'Runtime check: no Tier 3 spell artifact exists; Dark Sun life-shaped subtype and multi-round health cone scanner lack engine support.',
    ],
  },
  'spells:detectlycanthrope': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT LYCANTHROPE (docs/dnd35e/corpus/compendium/spells/D/Detect Lycanthrope.md; Kalamar Clr 3 Divination, V/S/DF, 60 ft, Quarter-circle cone, Conc up to 1 rd/level, None, No): 3+ round scan determining presence, count/direction, and one lycanthrope species per round.',
      'Runtime check: no Tier 3 spell artifact exists; directional lycanthrope-template aura progression is unimplemented.',
    ],
  },
  'spells:detectmagic': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT MAGIC (docs/dnd35e/corpus/compendium/spells/D/Detect Magic.md; Brd/Clr/Drd/Sor/Wiz 0 Divination, V/S, 60-ft cone, Conc up to 1 min/level (D), None, No): 3-round magic aura scan identifying aura count, potency (faint/moderate/strong/overwhelming + lingering dim), and school via Spellcraft DC 15+SL.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/detect_magic.json` (`range: "close"`, `ruleOverrides: [{ ruleKey: "detect_magic_active", value: true }]`), but zero runtime code in `src/rulesets/dnd35e/` reads `detect_magic_active` (`senses:detect_magic`), 3-round Spellcraft identification and lingering-aura scanning are unimplemented, and zero live cast tests exist.',
    ],
  },
  'spells:detectmagnostorm': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT MAGNOSTORM (docs/dnd35e/corpus/compendium/spells/D/Detect Magnostorm.md; Kalamar VDH Brd/Sor/Wiz 4 Divination, V/S, 1 full rd, Long, Radius to range, Conc up to 10 min/level, None, No): detects Tellene magnetic storms that disrupt teleportation and stonecunning/direction sense.',
      'Runtime check: no Tier 3 spell artifact exists; regional magnostorm weather hazard and anti-teleport interference are not modeled.',
    ],
  },
  'spells:detectmanifestzone': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT MANIFEST ZONE (docs/dnd35e/corpus/compendium/spells/D/Detect Manifest Zone.md; Eberron Clr/Pal/Sor/Wiz 1 Divination, V/S/DF, 120-ft emanation, Conc up to 10 min/level, None, No): detects Eberron manifest zones, age band, fading within 24h, and linked plane over 3 rounds (note trailing Detect Metal and Minerals text appended).',
      'Runtime check: no Tier 3 spell artifact exists; planar manifest-zone world topology and multi-round inspection do not exist.',
    ],
  },
  'spells:detectnightcreature': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT NIGHT CREATURE (docs/dnd35e/corpus/compendium/spells/D/Detect Night Creature.md; Dragon 340 Clr/Pal 1 Divination, V/S/DF, 60-ft cone, Conc up to 10 min/level, None, No): 3-round scanner detecting evil outsiders, undead, and sunlight-vulnerable creatures even past nondetection-of-alignment (`undetectable alignment`).',
      'Runtime check: no Tier 3 spell artifact exists; trait-based multi-round aura scan bypassing alignment masking lacks runtime consumer.',
    ],
  },
  'spells:detectpassage': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT PASSAGE (docs/dnd35e/corpus/compendium/spells/D/Detect Passage.md; Rokugan Shu 6 / Sor/Wiz 7 Divination, V/S, 1 rd, Medium, Quarter-circle cone, Conc up to 5 min/level, None, No): 3-round scan locating natural Spirit-realm portals and naming destination realm.',
      'Runtime check: no Tier 3 spell artifact exists; Spirit-realm portal nodes and multi-round directional sensing are outside current map model.',
    ],
  },
  'spells:detectpoison': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT POISON (docs/dnd35e/corpus/compendium/spells/D/Detect Poison.md; Clr/Drd/Sor/Wiz 0 / Pal/Rgr 1 Divination, V/S, Close, 1 creature/object/5-ft cube, Instantaneous, None, No): detects poisonous subjects/items/tiles and identifies exact poison on DC 20 Wis or Craft (alchemy) check through barriers.',
      'Runtime check: no Tier 3 spell artifact exists; targeted object/tile/creature poison inspection and DC 20 Wis/Craft (alchemy) identification UI/handler do not exist.',
    ],
  },
  'spells:detectscrying': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT SCRYING (docs/dnd35e/corpus/compendium/spells/D/Detect Scrying.md; Brd/Sor/Wiz 4 Divination, V/S/M, 40-ft emanation on caster, 24 hr, None, No): alerts caster to scrying sensors inside 40 ft and grants opposed caster-level check to perceive scrier.',
      'Runtime check: no Tier 3 spell artifact exists; scrying-sensor entity class and opposed CL scrier-scryback pipeline are unimplemented.',
    ],
  },
  'spells:detectsecretdoors': {
    readiness: 'declared-only',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT SECRET DOORS (docs/dnd35e/corpus/compendium/spells/D/Detect Secret Doors.md; Brd/Sor/Wiz 1 Divination, V/S, 60-ft cone, Conc up to 1 min/level (D), None, No): reveals secret doors, caches, and triggers over 1st/2nd/3rd+ concentration rounds through <1 ft stone / <1 in metal / <3 ft wood barriers.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/detect_secret_doors.json` grants a non-canonical flat `+10` insight to `skill:search` and `ruleKey: "detect_secret_doors_active"` with `duration: "concentration"` (omitting `up to 1 min/level`). Zero runtime code reads `detect_secret_doors_active` and zero live cast tests exist.',
    ],
  },
  'spells:detectship': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    primitiveGapIds: [],
    evidence: [
      'First review (lane spells-f02-03): DETECT SHIP (docs/dnd35e/corpus/compendium/spells/D/Detect Ship.md; Stormwrack Brd/Sor/Wiz 3 Divination, V/S/F, Special 1 mi/CL radius, You, 24 hr, None, No): alerts caster to ships within 1 mi/CL (`DC 15` Profession (sailor) if unseen, tiered `DC 10-25` tables when in sight; 50 gp glass focus).',
      'Runtime check: no Tier 3 spell artifact exists; overworld naval vessel detection radius and tiered Profession (sailor) inspection tables are unimplemented.',
    ],
  },
  'spells:detectsnaresandpits': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'console:physical-trap-triggering'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay', 'console:trap-state-schema-and-runaway-tests'],
    evidence: [
      'First review (lane spells-f02-03): DETECT SNARES AND PITS (docs/dnd35e/corpus/compendium/spells/D/Detect Snares and Pits.md; Drd/Rgr 1 Divination, V/S, 60-ft cone, Conc up to 10 min/level (D), None, No): 3+ round scanner revealing natural/simple pits, snares, deadfalls, quicksand, and triggers (excluding magic/complex mechanical traps).',
      'Runtime check: no Tier 3 spell artifact exists; trap-material/complexity filtering in multi-round directional cone overlay lacks `cartridge:feat-granted-sense-activation-and-overlay` wiring over Console traps.',
    ],
  },
  'spells:detectspellalteration': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'magic:metamagic-concentration-dispel'],
    primitiveGapIds: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f02-03): DETECT SPELL ALTERATION (docs/dnd35e/corpus/compendium/spells/D/Detect Spell Alteration.md; Planescape Magic Sor/Wiz/Clr/Drd/Brd 2 Divination, V/S/M, Personal, You, Instantaneous, None, No): inspects how local planar traits alter one memorized/prepared spell (100 gp magnifying glass component).',
      'Runtime check: no Tier 3 spell artifact exists; planar spell-trait alteration telemetry and single-slot diagnostic inspection are unimplemented (`cartridge:spell-material-focus-enforcement`).',
    ],
  },
  'spells:detectswag': {
    readiness: 'composition-required',
    mechanicFamilies: ['magic:spellcasting', 'inventory:equipment'],
    primitiveGapIds: ['cartridge:feat-granted-sense-activation-and-overlay'],
    evidence: [
      'First review (lane spells-f02-03): DETECT SWAG (docs/dnd35e/corpus/compendium/spells/D/Detect Swag.md; Kalamar Brd/Sor/Wiz 1 Divination, V/S, 60 ft, Quarter-circle cone, Conc up to 1 min/level, None, No): 3-round scanner filtering gold/valuables by gp threshold or type and reporting approximate count, relative value, and value within 10%.',
      'Runtime check: no Tier 3 spell artifact exists; item-value-filtered 3-round treasure detection cone has no runtime sense support.',
    ],
  },
};

function emitPatch(inputFile: string, decisions: Record<string, PatchDecision>, outFile: string) {
  const inputs = fs
    .readFileSync(inputFile, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as InputRow);

  if (inputs.length !== Object.keys(decisions).length) {
    throw new Error(`Count mismatch for ${inputFile}: inputs=${inputs.length}, decisions=${Object.keys(decisions).length}`);
  }

  const lines: string[] = [];
  for (const inp of inputs) {
    const d = decisions[inp.entryId];
    if (!d) {
      throw new Error(`Missing decision for ${inp.entryId} in ${inputFile}`);
    }
    if (d.mechanicFamilies.length === 0) {
      throw new Error(`Empty mechanicFamilies on ${inp.entryId}`);
    }
    for (const fam of d.mechanicFamilies) {
      if (!(fam in familyFps)) {
        throw new Error(`Unknown mechanicFamily "${fam}" on ${inp.entryId}`);
      }
    }
    for (const gid of d.primitiveGapIds) {
      if (!knownGaps.has(gid)) {
        throw new Error(`Unknown primitiveGapId "${gid}" on ${inp.entryId}`);
      }
    }
    if (d.evidence.length === 0) {
      throw new Error(`Empty evidence on ${inp.entryId}`);
    }

    const fpList = [...new Set(d.mechanicFamilies.map((fam) => familyFps[fam]).filter(Boolean))].sort();
    const row = {
      entryId: inp.entryId,
      mechanicFamilies: d.mechanicFamilies,
      readiness: d.readiness,
      reviewedSourceBlob: inp.sourceBlob,
      reviewedRuntimeFingerprint: fpList.join(','),
      primitiveGapIds: d.primitiveGapIds,
      evidence: d.evidence,
      confidence: d.confidence ?? 'high',
      reviewStatus: 'complete',
    };
    lines.push(JSON.stringify(row));
  }

  fs.mkdirSync('docs/dnd35e/corpus/catalogue/audit/lane-patches', { recursive: true });
  fs.writeFileSync(outFile, lines.join('\n') + '\n');
  console.log(`Wrote ${lines.length} rows -> ${outFile}`);
}

emitPatch(
  '.staging/lanes/spells-f02-02.input.jsonl',
  f0202,
  'docs/dnd35e/corpus/catalogue/audit/lane-patches/spells-f02-02.jsonl',
);
emitPatch(
  '.staging/lanes/spells-f02-03.input.jsonl',
  f0203,
  'docs/dnd35e/corpus/catalogue/audit/lane-patches/spells-f02-03.jsonl',
);
