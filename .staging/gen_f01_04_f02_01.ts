import { readFileSync, writeFileSync } from 'node:fs';

interface InputRow {
  entryId: string;
  title: string;
  sourcePath: string;
  sourceBlob: string;
  presence: string;
  gameArtifacts: Array<{ artifactPath: string; artifactId: string }>;
}

interface ReviewSpec {
  mechanicFamilies: string[];
  readiness: string;
  primitiveGapIds?: string[];
  evidence: string[];
  confidence?: 'high' | 'medium' | 'low';
}

const familyFps = JSON.parse(
  readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')
) as Record<string, string>;

const validGaps = new Set<string>();
for (const file of [
  'docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl',
  'docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl'
]) {
  for (const line of readFileSync(file, 'utf8').trim().split('\n')) {
    if (!line) continue;
    validGaps.add((JSON.parse(line) as { gapId: string }).gapId);
  }
}

const F01_04: Record<string, ReviewSpec> = {
  'spells:cursedblade': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:attack-resolution'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSED BLADE (docs/dnd35e/corpus/compendium/spells/C/Cursed Blade.md; Asn 4 / Hex 4 Necromancy, V, 1 swift action, Touch, 1 melee weapon, 1 min/level, Save None, SR No): weapon damage cannot be healed by any means until recipient receives remove curse, and slain creatures cannot be raised unless remove curse is cast on the body or true resurrection is used.',
      'Runtime check: no Tier 3 spell artifact exists; per-wound curse tagging on weapon hit damage to block normal/magical healing and resurrection gating is unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseddragonmark': {
    mechanicFamilies: ['magic:spellcasting', 'progression:resource-pools-class-features', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSED DRAGONMARK (docs/dnd35e/corpus/compendium/spells/C/Cursed Dragonmark.md; Clr 3 / Sor/Wiz 4 Necromancy, V/S/Dragonmark, 1 std, Close, Permanent, Will negates, SR Yes): imposes a 50% failure chance (wasting the daily use) on any dragonmark power attempt until restored via break enchantment, remove curse, limited wish, miracle, or wish.',
      'Runtime check: no Tier 3 spell artifact exists; dragonmark power activation failure rolls and curse-only removal locks are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofarrowattraction': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:attack-resolution'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF ARROW ATTRACTION (docs/dnd35e/corpus/compendium/spells/C/Curse of Arrow Attraction.md; Clr/Sor/Wiz 3 / Rgr 2 Transmutation, V/S/M, 1 std, Medium, 1 rd/level, Will negates, SR Yes): imposes -5 AC against all ranged attacks (including ranged touch) and auto-confirms critical threats from ranged attacks.',
      'Runtime check: no Tier 3 spell artifact exists; ranged-attack-scoped AC penalty plus automatic critical confirmation rider is unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofblood': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF BLOOD (docs/dnd35e/corpus/compendium/spells/C/Curse of Blood.md; Maho-Tsukai/Necromancer 5 Necromancy [Mortal Curse], V or S, 1 action, Special trigger on caster violent death, Permanent, None, SR No): inflicts cumulative 1/rd bleeding per unbound wound, internal bleeding on >12 damage (Fort DC 17), suppression under ring of regeneration, and deity/quest-only removal surviving resurrection.',
      'Runtime check: no Tier 3 spell artifact exists; post-mortem delayed trigger binding, per-wound cumulative bleed stacks, and mortal-curse persistence are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofchaugnar': {
    mechanicFamilies: ['magic:spellcasting', 'abilities:ability-scores-hp', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF CHAUGNAR (docs/dnd35e/corpus/compendium/spells/C/Curse of Chaugnar.md; Clr 5 Necromancy [Evil], V/S/M, Touch, Instantaneous, Fort negates, SR Yes): requires weekly 12-hour maintenance chanting (3 temp Int dmg + 1d3 Sanity loss) while inflicting nightly 1d4 Cha damage, blocking natural healing, and forcing nightly Fortitude saves until 0 Cha compulsion.',
      'Runtime check: no Tier 3 spell artifact exists; multi-week caster upkeep, Call of Cthulhu Sanity costs, nightly sleep-triggered ability drain, and healing lockout are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofillfortunecurseofpettyfailing': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF ILL FORTUNE / CURSE OF PETTY FAILING (docs/dnd35e/corpus/compendium/spells/C/Curse of Ill Fortune _ Curse of Petty Failing.md; Clr 2 Transmutation, V/S/DF, Medium, 1 min/level, Will negates, SR Yes): inflicts -3 penalty on attacks, saves, ability checks, and skill checks negated only by bestow curse-removing effects (entry also embeds Curse of Ill Fortune, Mass).',
      'Runtime check: no Tier 3 spell artifact exists; ability-check penalty alongside bestow-curse removal routing and dual-entry handling is unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofimpendingblades': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF IMPENDING BLADES (docs/dnd35e/corpus/compendium/spells/C/Curse of Impending Blades.md; Brd/Rgr/Sor/Wiz 2 Necromancy, V/S/M/DF, Medium, 1 min/level, Save None, SR Yes): imposes a -2 penalty to AC that cannot be dispelled and requires break enchantment, remove curse, limited wish, miracle, or wish.',
      'Runtime check: no Tier 3 spell artifact exists; although -2 untyped AC is expressible in stat_bundle, non-dispellable curse-removal-only persistence metadata is unmodeled in DnD35SpellDefinitionSchema. No live cast test exists.'
    ]
  },
  'spells:curseofimpendingbladeslegions': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF IMPENDING BLADES, LEGION\'S (docs/dnd35e/corpus/compendium/spells/C/Curse of Impending Blades Legions.md; Miniatures Handbook Brd/Rgr/Sor/Wiz 3 Necromancy): SRD stub omits Casting Time, Components, Duration, Saving Throw, and Spell Resistance while stating only "This spell functions like curse of impending blades, except that it affects multiple enemies."',
      'Source quality blocker: missing Casting Time, Components, Duration, Saving Throw, and Spell Resistance prevent standalone canonical authoring.'
    ]
  },
  'spells:curseofimpendingbladesmass': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF IMPENDING BLADES, MASS (docs/dnd35e/corpus/compendium/spells/C/Curse of Impending Blades Mass.md; Miniatures Handbook 35 / SpC 57): omits Level list, sets Range to `-`, Duration to `Instantaneous`, Saving Throw to `None`, leaves Spell Resistance missing, and states only "This spell functions like curse of impending blades, except that it affects multiple enemies."',
      'Source quality blocker: missing Level list, corrupted Range/Duration, and missing Spell Resistance prevent standalone authoring.'
    ]
  },
  'spells:curseoflycanthropy': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'creatures:summons-companions'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:summon-composition-live-verification'],
    evidence: [
      'First review (lane spells-f01-04): CURSE OF LYCANTHROPY (docs/dnd35e/corpus/compendium/spells/C/Curse of Lycanthropy.md; Pestilence 6 Necromancy, V/S/M/DF, Touch, Instantaneous, Fort negates, SR Yes): kills a humanoid that fails its Fortitude save and spawns 1d6 wererats from the corpse that do not attack the caster or allies.',
      'Runtime check: no Tier 3 spell artifact exists; conditional save-or-die corpse-to-random-count wererat spawning with non-hostile target preference lacks summon-composition wiring. Gap: cartridge:summon-composition-live-verification. No live cast test exists.'
    ]
  },
  'spells:curseofpaineternal': {
    mechanicFamilies: ['magic:spellcasting', 'combat:immunities-resistances', 'combat:conditions'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:healing-subschool-healing-denial'],
    evidence: [
      'First review (lane spells-f01-04): CURSE OF PAIN ETERNAL (docs/dnd35e/corpus/compendium/spells/C/Curse of Pain Eternal.md; Corrupt 7 Enchantment [Evil], 1d6 Cha drain, Close, 10 min/level, Fort negates, SR Yes): strips all natural and magical wound healing (granting masochism fetish auto-fail and post-spell permanent fetish + conditional pain bonus); page also embeds Curse of Split Water.',
      'Runtime check: no Tier 3 spell artifact exists; blocking HP healing requires healing-subschool denial plus fetish conditional save bypass and post-expiry permanent grant. Gap: cartridge:healing-subschool-healing-denial. No live cast test exists.'
    ]
  },
  'spells:curseofpettyfailing': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF PETTY FAILING (docs/dnd35e/corpus/compendium/spells/C/CURSE OF PETTY FAILING.md; Clr 3 Necromancy, V/S/DF, Close, 1 min/level, Save None, SR Yes): imposes a -2 penalty on attack rolls and saving throws that cannot be dispelled and requires break enchantment, remove curse, limited wish, miracle, or wish.',
      'Runtime check: no Tier 3 spell artifact exists; -2 attack/save modifiers exist in stat_bundle, but non-dispellable curse-removal-only persistence is unmodeled in DnD35SpellDefinitionSchema. No live cast test exists.'
    ]
  },
  'spells:curseofpettyfailinglegions': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF PETTY FAILING, LEGION\'S (docs/dnd35e/corpus/compendium/spells/C/CURSE OF PETTY FAILING LEGIONS.md; Miniatures Handbook Clr 5): explicitly marks Components, Casting Time, Duration, Saving Throw, and Spell Resistance as `"Not specified in source."` and delegates effect to *curse of petty failing*.',
      'Source quality blocker: five required stat-block fields are explicitly absent (`Not specified in source.`).'
    ]
  },
  'spells:curseoftheblacksands': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE BLACK SANDS (docs/dnd35e/corpus/compendium/spells/C/Curse of the Black Sands.md; Drd 3 / Clr 4 Transmutation, V/S, Close, 1 day/level, Will negates, SR Yes): causes target to leave erasable-immune oily black tracks on earth/silt (DC -10 Survival tracking, per-target distinguishable trails, suppressed when flying/climbing).',
      'Runtime check: no Tier 3 spell artifact exists; surface-contact persistent trail decals with Survival tracking DC reduction are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofthebrute': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE BRUTE (docs/dnd35e/corpus/compendium/spells/C/Curse of the Brute.md; Clr 3 / Pal 2 Transmutation, V/S/DF, Touch, 1 rd/level, Fort negates, SR Yes): grants an interactive enhancement bonus up to +CL to Str, Con, or Dex while equally suppressing Int and Cha (spell fails if either drops below 3); page also embeds Curse of the Burning Hand.',
      'Runtime check: no Tier 3 spell artifact exists; caster-chosen X up to CL with dual Int/Cha suppression threshold validation (`score >= 3`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofthechokingsands': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE CHOKING SANDS (docs/dnd35e/corpus/compendium/spells/C/Curse of the Choking Sands.md; Desert Mirage 3 Transmutation, V/S/DF, Close, 1 day/level, Will negates, SR Yes): turns water drunk by victim to sand causing dehydration, ending early if fully immersed or broken as a divine curse.',
      'Runtime check: no Tier 3 spell artifact exists; drink-consumable sand transmutation, dehydration progression, and full-water immersion cancellation are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseoftheelementallords': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE ELEMENTAL LORDS (docs/dnd35e/corpus/compendium/spells/C/Curse of the Elemental Lords.md; Sor/Wiz 4 Necromancy, 1 swift action, Medium, 1 creature/4 CL, 24 hr, Will negates, SR Yes): target takes +1d6 energy damage from caster\'s own spells (and dragonblood breath) of chosen element, augmentable (+1/slot level) by burning an extra sorcerer slot, undispellable.',
      'Runtime check: no Tier 3 spell artifact exists; extra sorcerer slot sacrifice scaling, caster-attributed elemental bonus damage, and dragonblood breath hook are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofthegypsies': {
    mechanicFamilies: ['magic:spellcasting', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE GYPSIES (docs/dnd35e/corpus/compendium/spells/C/Curse of the Gypsies.md; Brd/Clr/Drd 2 / Sor/Wiz 3 Necromancy, V, Close, Permanent, Will negates, SR Yes): offers Bad Luck (must reroll any natural 20 d20 roll once), Mark of the Gypsies, or Wasting (weekly Save-or-1 Str/Con drain until dead).',
      'Runtime check: no Tier 3 spell artifact exists; natural-20 forced d20 reroll trigger and multi-mode weekly wasting curses are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseoftheputridhusk': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE PUTRID HUSK (docs/dnd35e/corpus/compendium/spells/C/Curse of the Putrid Husk.md; Sor/Wiz 2 Illusion (Phantasm) [Mind-Affecting], V/S, Close, 1 round, Will negates, SR Yes): inflicts 1d10 Call of Cthulhu Sanity loss and causes unconsciousness for 1d10 minutes delayed by 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; Call of Cthulhu Sanity damage, 1-round delayed unconsciousness onset, and 1d10-minute rolled duration are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseoftheratthing': {
    mechanicFamilies: ['magic:spellcasting', 'creatures:templates', 'creatures:summons-companions'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:template-eligibility-matrix'],
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE RAT-THING (docs/dnd35e/corpus/compendium/spells/C/Curse of the Rat-Thing.md; Sor/Wiz 5, 1 min, Touch, Corpse <=24h, Fort negates, SR Yes, 800 XP): permanently transforms a recent corpse and its soul into a rat-thing costing all remaining Sanity points.',
      'Runtime check: no Tier 3 spell artifact exists; corpse-to-transformed-creature rebirth, Sanity depletion, and 800 XP cost are unmodeled. Gap: cartridge:template-eligibility-matrix. No live cast test exists.'
    ]
  },
  'spells:curseofthestone': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF THE STONE (docs/dnd35e/corpus/compendium/spells/C/Curse of the Stone.md; Brd/Clr/Drd/Sor/Wiz 3 Illusion (Phantasm) [Mind-Affecting], Close, Concentration, Will negates, SR Yes): freezes an intelligent target (no actions, 1/rd save, 1d4 Sanity loss) followed by ongoing nightly 1-Sanity nightmares preventing natural healing until caster dies or a nightly Will save succeeds.',
      'Runtime check: no Tier 3 spell artifact exists; CoC Sanity loss, concentration lock with per-round saves, and persistent post-spell nightly nightmare saving throws are unmodeled. No live cast test exists.'
    ]
  },
  'spells:curseofweakness': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE OF WEAKNESS (docs/dnd35e/corpus/compendium/spells/C/Curse of Weakness.md; Maho-Tsukai 3 Transmutation, V/S/M, Touch, Permanent, Will negates, SR Yes): imposes a -2 profane penalty to all six ability scores and a -1 profane penalty to all skill checks, attack rolls, and shugenja spell save DCs.',
      'Runtime check: no Tier 3 spell artifact exists; spellcasting-tradition-filtered save DC penalties (shugenja spells only) alongside permanent six-ability profane penalties are unmodeled. No live cast test exists.'
    ]
  },
  'spells:cursethemagi': {
    mechanicFamilies: ['magic:spellcasting', 'abilities:ability-scores-hp', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE THE MAGI (docs/dnd35e/corpus/compendium/spells/C/Curse the Magi.md; Sor/Wiz 5 Necromancy, V/S/M, Touch, Special duration, Will negates, SR Yes): forces an arcane caster failing their initial save to make a new Will save on every subsequent spellcast or fail the cast and suffer 4 Con drain (minimum Con 1), removable only by CL 15+ remove curse or wish/miracle.',
      'Runtime check: no Tier 3 spell artifact exists; per-spellcast failure triggers with minimum-1 Constitution drain and CL-gated remove curse thresholds are unmodeled. No live cast test exists.'
    ]
  },
  'spells:cursewater': {
    mechanicFamilies: ['magic:spellcasting', 'inventory:crafting-economy'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CURSE WATER (docs/dnd35e/corpus/compendium/spells/C/Curse Water.md; Clr 1 Necromancy/Transmutation [Evil], 1 min, Touch on water flask, Will negates (object), SR Yes (object), 25 gp silver): converts a pint flask of normal water into unholy water.',
      'Runtime check: no Tier 3 spell artifact exists; targeting mundane flask items to transmute them into unholy-water consumable items is unmodeled. No live cast test exists.'
    ]
  },
  'spells:curstword': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach', 'combat:saving-throws'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:planar-transit-action-surface'],
    evidence: [
      'First review (lane spells-f01-04): CURST WORD (docs/dnd35e/corpus/compendium/spells/C/Curst Word.md; Clr 9 Abjuration, V/S/DF/XP, Close, One creature < HD limit, Permanent, Will negates, SR Yes): banishes target to Carceri while trapping teleport/portal escape attempts on the prison plane until freedom/miracle/disjunction/wish (note: HD ceiling clause in truncated description requires full Carceri plane transit).',
      'Runtime check: no Tier 3 spell artifact exists; interplanar prison-plane banishment and portal-intercept locking require planar transit primitives. Gap: cartridge:planar-transit-action-surface. No live cast test exists.'
    ]
  },
  'spells:curtainoflight': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'composition:declarative-effects', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:spell-created-cover-geometry-and-total-cover-thresholds'],
    evidence: [
      'First review (lane spells-f01-04): CURTAIN OF LIGHT (docs/dnd35e/corpus/compendium/spells/C/Curtain of Light.md; Sanctified 5 Evocation [Light], V/S/Sacrifice 1d4 Str dmg, Medium, one 5-ft square/level, 1 rd/level, Save See text, SR No): raises an impervious vertical light curtain radiating one-sided evil damage (2d4 within 10 ft, 1d4 within 20 ft/rd), 2d6+CL crossing damage (double vs undead), permanency reformation, and <=5th-level darkness countering.',
      'Runtime check: no Tier 3 spell artifact exists; custom tile-wall shape placement, directional one-sided aura bands, and light/darkness counter rules are unmodeled. Gap: cartridge:spell-created-cover-geometry-and-total-cover-thresholds. No live cast test exists.'
    ]
  },
  'spells:customspellbladetempestinvocation': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:reactions-auras', 'combat:attack-resolution', 'combat:action-economy'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-04): CUSTOM SPELL: BLADE TEMPEST INVOCATION (docs/dnd35e/corpus/compendium/spells/homebrew/blade_tempest_invocation.md; Clr 5 Transmutation [Good, Light], 30-ft emanation centered on you, 1 rd/level): twilight field (`Night\'s Battlefield`), evil-foe -1 debuff (`Hindered Malice`), ally +1 sacred AC/Atk/Ref +10ft speed +60ft darkvision +2 flanking (`Coordinated Host`), 1d8 force retaliation (`Lesser Divine Retaliation`), and free-action `Battle Cadence` stances (`Spectral Assault`, `Flurry of Steel`, `Divine Celerity`).',
      'Exact homebrew Tier 3 artifact (currently unlinked in `spells.jsonl` / listed as `reverse-gaps.jsonl` `blade_tempest_invocation`): `public/data/rulesets/dnd35e/spells/blade_tempest_invocation.json` declares all 6 effect units, though `.json` uses `range: "close"` rather than fixed `30 ft.`',
      'Existing M125 unit tests (`tests/dnd35e/combat/stances_auras_retaliation.test.ts` and `tests/dnd35e/combat/lifecycle_combat_exchange.test.ts`) verify schema validity, Console stance toggles, retaliation riders, iterative Spectral Assault spell strikes, illumination precedence, and mobile field first-entry saves, while full `executeDnD35eSpellCast` end-to-end execution is not yet tested.'
    ]
  },
  'spells:cyclonicblast': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:combat-maneuvers', 'magic:spell-aoe'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): CYCLONIC BLAST (docs/dnd35e/corpus/compendium/spells/C/Cyclonic Blast.md; Sor/Wiz 5 Evocation [Air], V/S/F, 120 ft line, Instantaneous, Reflex half, SR Yes): deals 1d6/level (max 15d6) damage in a 120-ft line (Large+ objects take half) and knocks back creatures failing their Reflex save.',
      'Runtime check: no Tier 3 spell artifact exists; 120-ft line force/wind object-size damage scaling paired with Reflex-gated bull-rush knockback is unmodeled. No live cast test exists.'
    ]
  },
  'spells:cynosure': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:planar-transit-action-surface'],
    evidence: [
      'First review (lane spells-f01-04): CYNOSURE (docs/dnd35e/corpus/compendium/spells/C/Cynosure.md; Sor/Wiz 4 Conjuration (Teleportation), V/S, Touch, 1 round, Will negates, SR Yes): allows the subject to reroll random arrival deviation on their next teleportation or plane shift effect.',
      'Runtime check: no Tier 3 spell artifact exists; teleport/plane-shift arrival mishap reroll buffs require planar transit integration. Gap: cartridge:planar-transit-action-surface. No live cast test exists.'
    ]
  },
  'spells:daggerspellstance': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-04): DAGGERSPELL STANCE (docs/dnd35e/corpus/compendium/spells/D/Daggerspell Stance.md; Complete Adventurer 145 / SpC 57): while duration folds Daggerspell Stance text, the Saving Throw (`Fortitude half; see text`), Spell Resistance (`Yes`), and entire `## Description` belong to unrelated spells (*Lightning Lance* and *Daltim\'s Fiery Tentacles*).',
      'Source quality blocker: Saving Throw, Spell Resistance, and Description are overwritten by unrelated spell extractions.'
    ]
  },
  'spells:damnation': {
    mechanicFamilies: ['magic:spellcasting', 'combat:saving-throws', 'console:social-relationship-graph'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DAMNATION (docs/dnd35e/corpus/compendium/spells/D/Damnation.md; Maho-Tsukai 2 Necromancy, V/M, 1 action, Close, Permanent, Will negates with +2 DC vs evil/chaotic, SR Yes): implants a spiritual seed forcing an evil act at the next moral dilemma.',
      'Runtime check: no Tier 3 spell artifact exists; alignment-conditional save DC boosts and narrative moral-dilemma compulsion seeds are unmodeled. No live cast test exists.'
    ]
  },
  'spells:damningdarkness': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:aoe-emanation-support', 'cartridge:alignment-differentiated-metamagic-damage-unit'],
    evidence: [
      'First review (lane spells-f01-04): DAMNING DARKNESS (docs/dnd35e/corpus/compendium/spells/D/Damning Darkness.md; Clr/Sor/Wiz 4 / Darkness 4 Evocation [Darkness, Evil], Touch on object, 10 min/level (D), Save None, SR on damage only): creates a 20-ft darkness emanation (object-coverable, counters <=4th light) dealing 2d6/rd to Good creatures and 1d6/rd to Neutral creatures.',
      'Runtime check: no Tier 3 spell artifact exists; object-anchored light-countering darkness fields paired with alignment-tiered periodic damage and SR-on-damage-only split require emanation and alignment damage primitives. Gaps: cartridge:aoe-emanation-support, cartridge:alignment-differentiated-metamagic-damage-unit. No live cast test exists.'
    ]
  },
  'spells:dampenmagic': {
    mechanicFamilies: ['magic:spellcasting', 'combat:immunities-resistances', 'inventory:equipment'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DAMPEN MAGIC (docs/dnd35e/corpus/compendium/spells/D/Dampen Magic.md; Clr 4 Abjuration, V/S/DF, Touch, 1 rd/level or until discharged (D), Will negates harmless, SR Yes harmless): reduces effective enhancement bonuses of magic weapons/spells targeting the subject.',
      'Runtime check: no Tier 3 spell artifact exists; defender-side dynamic suppression of attacker weapon enhancement bonuses and incoming spell effects is unmodeled. No live cast test exists.'
    ]
  },
  'spells:danceofhope': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'skills:skill-checks'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:performance-eligibility-and-duration-modifiers'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF HOPE (docs/dnd35e/corpus/compendium/spells/D/Dance of Hope.md; Basiran Dancer 4 Enchantment (Compulsion) [Mind-Affecting], 1 rd, 30-ft radius, allies, Dancing +2 rd/level): grants allies +2 morale to saves, attacks, ability checks, skill checks, and weapon damage while dispelling despair and fear.',
      'Runtime check: no Tier 3 spell artifact exists; active dance-maintained `Dancing + X` duration coupling and despair/fear dispelling require performance duration primitives. Gap: cartridge:performance-eligibility-and-duration-modifiers. No live cast test exists.'
    ]
  },
  'spells:danceofprotection': {
    mechanicFamilies: ['magic:spellcasting', 'combat:reactions-auras', 'progression:resource-pools-class-features'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:performance-eligibility-and-duration-modifiers', 'cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF PROTECTION (docs/dnd35e/corpus/compendium/spells/D/Dance of Protection.md; Basiran Dancer 6 Abjuration, V/S/M 100 gp, 1 min, 30-ft moving aura on allies, Dancing +2 rds): grants Sanctuary plus +2 luck bonus to AC and saves while keeping formation, breaking individually per ally attack or globally if dancer attacks.',
      'Runtime check: no Tier 3 spell artifact exists; dance-maintained aura, per-ally sanctuary break, and caster-attack cancellation require performance and emanation primitives. Gaps: cartridge:performance-eligibility-and-duration-modifiers, cartridge:aoe-emanation-support. No live cast test exists.'
    ]
  },
  'spells:danceofrenewal': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'progression:resource-pools-class-features'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:performance-eligibility-and-duration-modifiers'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF RENEWAL (docs/dnd35e/corpus/compendium/spells/D/Dance of Renewal.md; Basiran Dancer 5 Conjuration (Healing), V/S/M 25 gp, 1 min, 30-ft allies, Instantaneous, Fort negates, SR Yes): heals allies 1d8 + CL (uncapped in Kalamar) and removes paralysis, fatigue, staggered, and stunned.',
      'Runtime check: no Tier 3 spell artifact exists; Basiran Dancer 1-minute dance-gated ally mass heal without cap plus stunned/staggered removal is unmodeled. Gap: cartridge:performance-eligibility-and-duration-modifiers. No live cast test exists.'
    ]
  },
  'spells:danceofruin': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DANCE OF RUIN (docs/dnd35e/corpus/compendium/spells/D/Dance of Ruin.md; Brd/Clr/Sor/Wiz 2 Necromancy [Evil], V/S, 1 full round, Close-radius spread centered on caster, Instantaneous, Reflex partial, SR Yes): deals 2d20 damage to all non-demon creatures in range.',
      'Runtime check: no Tier 3 spell artifact exists; caster-centered spread equal to Close range (`25+5*CL` ft scaling radius) excluding subtype:demon targets is unmodeled. No live cast test exists.'
    ]
  },
  'spells:danceofthebee': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE BEE (docs/dnd35e/corpus/compendium/spells/D/Dance of the Bee.md; Basiran Dancer 2 Divination, 1 min, 1 mile + 1 mile/level): `Target/Effect/Area` is corrupted to literal `0` rather than a canonical target/effect declaration.',
      'Source quality blocker: corrupted `Target/Effect/Area: 0` destroys canonical target specification (matching `spells:crusade`).'
    ]
  },
  'spells:danceofthebull': {
    mechanicFamilies: ['magic:spellcasting', 'console:structural-durability-maintenance', 'progression:resource-pools-class-features'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:performance-eligibility-and-duration-modifiers', 'cartridge:break-object-ability-check-action'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE BULL (docs/dnd35e/corpus/compendium/spells/D/Dance of the Bull.md; Basiran Dancer 6 Evocation, V/S/M, 1 rd, Touch, Dancer, Dancing): caster drops held gear and auto-staggers into objects with Strength check `10 + level + Cha mod` to smash/overturn them.',
      'Runtime check: no Tier 3 spell artifact exists; forced object-ramming movement with formula Strength checks and dance maintenance requires performance and break-object primitives. Gaps: cartridge:performance-eligibility-and-duration-modifiers, cartridge:break-object-ability-check-action. No live cast test exists.'
    ]
  },
  'spells:danceofthecat': {
    mechanicFamilies: ['magic:spellcasting', 'abilities:ability-scores-hp', 'progression:resource-pools-class-features'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:performance-eligibility-and-duration-modifiers'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE CAT (docs/dnd35e/corpus/compendium/spells/D/Dance of the Cat.md; Basiran Dancer 1 Transmutation, S, 1 std, Touch, Dancer, Dancing +2 rds, Save None, SR Yes): grants caster +1d3 Dexterity while dancing plus 2 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; rolled ability score buff tied to active dance maintenance requires performance duration primitives. Gap: cartridge:performance-eligibility-and-duration-modifiers. No live cast test exists.'
    ]
  },
  'spells:danceoftheelements': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'skills:skill-checks'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:multiplicative-range-modifiers'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE ELEMENTS (docs/dnd35e/corpus/compendium/spells/D/Dance of the Elements.md; Shugenja 1 (Air) Divination, V/S/DF, 1 std, Personal, You, Save None; Duration folds rule text and leaves `Description: No description available.` and `SR: ---` on Personal): extends `sense elements` range to 50 ft + 20 ft/rd concentrating and grants +10 perception bonus on Spellcraft checks.',
      'Runtime check: no Tier 3 spell artifact exists; augmenting Shugenja `sense elements` class ability range dynamically by rounds of concentration (plus `perception` bonus type) is unmodeled. Gap: cartridge:multiplicative-range-modifiers. No live cast test exists.'
    ]
  },
  'spells:danceoftheferret': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'skills:skill-checks', 'progression:resource-pools-class-features'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:performance-eligibility-and-duration-modifiers'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE FERRET (docs/dnd35e/corpus/compendium/spells/D/Dance of the Ferret.md; Basiran Dancer 3 Transmutation, V/S/M, 1 std, Dancer, Dancing +2 rds): grants +10 ft base speed, +2 enhancement to AC/Init/Ref, and +2 luck to Climb/Jump/Tumble (file also embeds Dance of the Hornet).',
      'Runtime check: no Tier 3 spell artifact exists; `Dancing +2 rounds` concentration/dance upkeep requires performance duration primitives. Gap: cartridge:performance-eligibility-and-duration-modifiers. No live cast test exists.'
    ]
  },
  'spells:danceofthekami': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:action-economy'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE KAMI (docs/dnd35e/corpus/compendium/spells/D/Dance of the Kami.md; Sor/Wiz/Shg 5 Enchantment [Mind-Affecting], V/S/DF, Medium, 24 hr, Will negates, SR Yes): compels target to work singing and dancing into every action, hindering stealth and complex actions.',
      'Runtime check: no Tier 3 spell artifact exists; 24-hour compulsory performance-infusion hindrance on stealth/speech actions is unmodeled. No live cast test exists.'
    ]
  },
  'spells:danceoftheunicorn': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:immunities-resistances'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f01-04): DANCE OF THE UNICORN (docs/dnd35e/corpus/compendium/spells/D/Dance of the Unicorn.md; Drd 5 Abjuration, V/S, Range 5 ft/level, Dancer + 1 being, 1 min/level (D)): creates a cleansing mist around caster negating nonmagical inhaled poisons/contaminants and granting +4 saves vs magical gas effects (file also embeds Dancer\'s Stamina).',
      'Runtime check: no Tier 3 spell artifact exists; environmental inhaled-poison scrubbing mist with gas-effect conditional save bonus requires mobile emanation support. Gap: cartridge:aoe-emanation-support. No live cast test exists.'
    ]
  },
  'spells:dancingblade': {
    mechanicFamilies: ['magic:spellcasting', 'combat:attack-resolution', 'combat:action-economy', 'inventory:equipment'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-04): DANCING BLADE (docs/dnd35e/corpus/compendium/spells/D/Dancing Blade.md; Brd/Sor/Wiz 5 / Wu Jen 4 Transmutation, V/S/F, Touch on melee weapon, 1 rd/level, None, No): animates held melee weapon to attack once/round as free action using CL + key ability + weapon enhancement while disarm-immune and leaving caster unarmed.',
      'Runtime check: no Tier 3 spell artifact exists; free-action animated-weapon independent strikes referencing weapon enhancement while disarming wielder hand is unmodeled. Gap: cartridge:action-taxonomy-orchestrator. No live cast test exists.'
    ]
  },
  'spells:dancingchains': {
    mechanicFamilies: ['magic:spellcasting', 'combat:attack-resolution', 'combat:combat-maneuvers', 'inventory:equipment'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:maneuver-state-orchestration', 'cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-04): DANCING CHAINS (docs/dnd35e/corpus/compendium/spells/D/Dancing Chains.md; Sor/Wiz 4 / Demonologist 3 Transmutation, V/S, Close, 1 chain/level, 1 min/level, None, No): animates 1 chain/CL extending +15 ft with spiked-chain barbs attacking or grappling using caster ranged attack bonus as a standard action.',
      'Runtime check: no Tier 3 spell artifact exists; multi-object animated chain proxies using caster ranged BAB for spiked-chain attacks/grapples require maneuver and action orchestration. Gaps: cartridge:maneuver-state-orchestration, cartridge:action-taxonomy-orchestrator. No live cast test exists.'
    ]
  },
  'spells:dancingdragonmark': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DANCING DRAGONMARK (docs/dnd35e/corpus/compendium/spells/D/Dancing Dragonmark.md; Brd 2 Transmutation, V/Dragonmark, Close, up to 1 dragonmarked creature/level within 30 ft, Concentration, Will negates, SR Yes): nauseates dragonmarked targets with +2/+4 save bonus based on dragonmark tier difference.',
      'Runtime check: no Tier 3 spell artifact exists; multi-creature cluster targeting (`maxTargetsScaling` per CL), dragonmark tier comparison, and relative-tier save bonuses are unmodeled. No live cast test exists.'
    ]
  },
  'spells:dancinglights': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DANCING LIGHTS (docs/dnd35e/corpus/compendium/spells/D/Dancing Lights.md; Brd/Sor/Wiz 0 Evocation [Light], V/S, Medium, up to 4 lights in 10-ft radius, 1 min (D), None, No): spawns up to four controllable movable light entities or glowing humanoid within 10 ft of each other.',
      'Runtime check: no Tier 3 spell artifact exists; spawning multiple steerable mobile LightEmitter entities constrained by mutual separation and caster range is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dancingweb': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DANCING WEB (docs/dnd35e/corpus/compendium/spells/D/Dancing Web.md; Sor/Wiz 4 / Clr/Drd 5 Evocation [Good], V/S/M/DF, Medium 20-ft burst, Instantaneous, Reflex half/see text, SR Yes): deals 1d6/level (max 10d6) nonlethal burst damage to creatures only and entangles evil failures for 1d6 rounds.',
      'Runtime check: no Tier 3 spell artifact exists; nonlethal spell-damage subdual flag paired with alignment-gated variable-die (`1d6`) entangled condition is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dancingwithdemons': {
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-04): DANCING WITH DEMONS (docs/dnd35e/corpus/compendium/spells/D/Dancing with Demons.md; Maho-Tsukai 2 Transmutation, V/S/M, 1 hr, Medium, 1 week/level, Will negates, SR Yes): requires an hour-long Perform (dance) DC 18 check either to grant +1d4+1 Cha enhancement or inflict 1d4+1 Cha damage.',
      'Runtime check: no Tier 3 spell artifact exists; skill-check-gated variable-die (`1d4+1`) buff/damage dual branch with 1-hour cast is unmodeled. No live cast test exists.'
    ]
  }
};

const F02_01: Record<string, ReviewSpec> = {
  'spells:dansemacabre': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DANSE MACABRE (docs/dnd35e/corpus/compendium/spells/D/Danse Macabre.md; Ravenloft Clr/Brd 6 Evocation, 60-ft emanation): Duration, Saving Throw, and Spell Resistance all read `"See text"` while Description states `"No description available."`',
      'Source quality blocker: zero effect rules survive in the extracted entry.'
    ]
  },
  'spells:darkbolt': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:attack-resolution'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:ranged-weapon-attack-pipeline'],
    evidence: [
      'First review (lane spells-f02-01): DARKBOLT (docs/dnd35e/corpus/compendium/spells/D/Darkbolt.md; Clr/Sor/Wiz 2 / Darkness 5 Evocation [Darkness], V/S, Medium, 1 ray/2 CL max 7, Instantaneous/see text, Will partial, SR Yes): fires up to 7 ranged-touch rays all at once or 1/rd as free action (2d8 dmg to living + 1-rd daze Will negates; undead take no damage but save vs daze).',
      'Runtime check: no Tier 3 spell artifact exists; `enumerateSpellTargets` ignores `ray` multi-ray distribution and held-bolt per-round free-action discharge, and non-stacking multi-bolt daze duration is unmodeled. Gap: cartridge:ranged-weapon-attack-pipeline. No live cast test exists.'
    ]
  },
  'spells:darkdivinationthetwelveblackscrolls': {
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARK DIVINATION (THE TWELVE BLACK SCROLLS) (docs/dnd35e/corpus/compendium/spells/D/Dark Divination (The Twelve Black Scrolls).md; All 9 Divination [Evil], 10 min, Personal, Instantaneous, Save None; Duration folds rule text leaving `Description: No description available.` and `SR: ---` on Personal): poses 3 one-word truth questions or grants Lost-to-Taint threat foresight.',
      'Runtime check: no Tier 3 spell artifact exists; divination question oracle and Taint-loss gated foresight vision are unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkentheveilofsleep': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARKEN THE VEIL OF SLEEP (docs/dnd35e/corpus/compendium/spells/D/Darken the Veil of Sleep.md; Sor/Wiz 1 Enchantment (Compulsion) [Air, Mind-Affecting], S, Touch, One sleeping creature, 1 hour, Save None, SR Yes): traps a sleeping target in deep sleep immune to noise, awakened only by lethal normal damage.',
      'Runtime check: no Tier 3 spell artifact exists; condition-gated target lock (`sleeping` prerequisite) that prevents noise/timed wakeup until lethal damage is dealt is unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkfavors': {
    mechanicFamilies: ['magic:spellcasting', 'progression:class-levels'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARK FAVORS (docs/dnd35e/corpus/compendium/spells/D/Dark Favors.md; Maho-Tsukai 6, V/S/XP 500-3000/lvl, 5 rds, Touch, Instantaneous, Will negates, SR Yes): permanently transfers a known maho spell <=4th level onto recipient (+10 Taint) as known spell or 1/day SLA.',
      'Runtime check: no Tier 3 spell artifact exists; permanent cross-character spell-known/1-day SLA transfer with Taint penalty and scaled XP split is unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkfire': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:attack-resolution'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:ranged-weapon-attack-pipeline'],
    evidence: [
      'First review (lane spells-f02-01): DARKFIRE (docs/dnd35e/corpus/compendium/spells/D/Darkfire.md; Clr 3 Evocation [Fire], V/S, 0 ft palm flame, 1 rd/level (D), Save None, SR Yes): produces darkvision-visible invisible flames usable starting next round for melee or 120-ft no-range-penalty ranged touch (`1d6/2 CL`, max `5d6` fire), failing underwater.',
      'Runtime check: no Tier 3 spell artifact exists; multi-turn held-charge melee/120-ft thrown touch weapon replacement with underwater suppression is unmodeled. Gap: cartridge:ranged-weapon-attack-pipeline. No live cast test exists.'
    ]
  },
  'spells:darkflamearrow': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:attack-resolution'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:delivery-and-temporal-spell-damage-conditions'],
    evidence: [
      'First review (lane spells-f02-01): DARKFLAME ARROW (docs/dnd35e/corpus/compendium/spells/D/Darkflame Arrow.md; Asn/Rgr 3 Evocation, V/M, 1 swift action, Touch on masterwork arrow/bolt, Instantaneous/see text, Save None, SR Yes): wreaths ammo (must be fired same round) to deal +2d6 unresisted black-flame damage on hit plus 2d6/rd for 2 more rounds piercing fire resistance/immunity.',
      'Runtime check: no Tier 3 spell artifact exists; single-round ammo buff with fire-immunity-bypassing black flame DoT requires temporal spell damage primitives. Gap: cartridge:delivery-and-temporal-spell-damage-conditions. No live cast test exists.'
    ]
  },
  'spells:darklight': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'magic:spell-aoe'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f02-01): DARKLIGHT (docs/dnd35e/corpus/compendium/spells/D/Darklight.md; Sor/Wiz 1 / Asn 2 Evocation [Darkness], V/S, Touch on creature/object, 1 min/level, None, No): creates a 5-ft sphere invisible in normal light inside which sighted creatures can see cleanly in natural darkness without outward visibility; also embeds Darkness.',
      'Runtime check: no Tier 3 spell artifact exists; asymmetric one-way FOV light-bubble only valid in natural darkness requires emanation and spatial light extensions. Gap: cartridge:aoe-emanation-support. No live cast test exists.'
    ]
  },
  'spells:darkness': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    readiness: 'declared-only',
    primitiveGapIds: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f02-01): DARKNESS (docs/dnd35e/corpus/compendium/spells/D/Darkness.md; Brd/Clr/Sor/Wiz 2 Evocation [Darkness], V/M/DF, Touch on object, 10 min/level (D), None, No): radiates shadowy illumination (20% miss chance ignoring darkvision/low-light) in a 20-ft radius around the touched object, suppressible by lightproof covering and countering/dispelling <=2nd light.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/darkness.json` defines the 20-ft shadowy `spatial_field` (`anchorToCaster: true`, `yieldsToDescriptors: ["daylight"]`), omitting touched-object anchoring, lightproof-covering suppression, and active equal/lower light countering.',
      'Unit test check: `tests/world/day_night_environment.test.ts` exercises `applySpecialSpellUnit` directly to clear sunlight-blindness and `tests/combat/acoustics_light_stealth.test.ts` tests manual `FieldComponent` light readings, while no test executes full `executeDnD35eSpellCast` for `darkness`.'
    ]
  },
  'spells:darknessrising': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARKNESS RISING (docs/dnd35e/corpus/compendium/spells/D/Darkness Rising.md; Maho-Tsukai 2 Enchantment (Compulsion), V/S/M, 1 min, Close, Permanent, Will negates, SR Yes): binds a kansen forcing a daily DC 15 Will save to prevent compelled impulsive acts (file also embeds Darkness\' Blessing).',
      'Runtime check: no Tier 3 spell artifact exists; daily compelled-behavior takeover checks and kansen attachment are unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkphoenixfire': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARK PHOENIX FIRE (docs/dnd35e/corpus/compendium/spells/D/Dark Phoenix Fire.md; Maho-Tsukai 3 Evocation, V/S/M, 1 action, Medium 20-ft diameter cloud, Instantaneous, Reflex half/Fort Taint, SR Yes): deals 1d4/level untyped damage (Reflex half) plus failed-Reflex secondary Fortitude save vs 1 point of Taint.',
      'Runtime check: no Tier 3 spell artifact exists; 10-ft radius (`20-ft diameter`) blast plus Taint secondary save gated on failed primary Reflex save is unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkresurrection': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARK RESURRECTION (docs/dnd35e/corpus/compendium/spells/D/Dark Resurrection.md; Sor/Wiz 7 Necromancy, V/S/M/XP 3000, 10 min, Close, Will negates, SR Yes): restores a corpse from essential salts via Knowledge (chemistry) DC 20 check, inflicting -1 level, 1d4 permanent drain to every ability score, and 1d20 Sanity loss.',
      'Runtime check: no Tier 3 spell artifact exists; corpse-resurrection rituals gated by Chemistry DC 20 failure backlash, random per-ability permanent drain, and Sanity cost are unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkseed': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARKSEED (docs/dnd35e/corpus/compendium/spells/D/Darkseed.md; Drd 0 Transmutation, V/DF, 1 std, Close, One normal plant or mindless plant creature, 1 day, Will/Reflex negates, SR Yes): deals 1 hardness-ignoring damage immediately plus 1 damage per hour for 24 hours.',
      'Runtime check: no Tier 3 spell artifact exists; hour-interval sustained damage against non-sentient plant creatures (excluding plants with Wis/Cha scores) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:darksentinels': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARK SENTINELS (docs/dnd35e/corpus/compendium/spells/D/Dark Sentinels.md; Sor/Wiz/Drd 5 Divination [Mind-Affecting]) monitors area trespass telepathically; note text was validated.',
      'Runtime check: no Tier 3 spell artifact exists; telepathic sentry alert binding across area patrols is unmodeled. No live cast test exists.'
    ]
  },
  'spells:darktide': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARK TIDE (docs/dnd35e/corpus/compendium/spells/D/Dark Tide.md; Blackwater 7 Necromancy [Evil, Water], V/S/DF, 1 full round, Long 0.5-mile spread growing 100 ft/rd, 1 hr/level, Fort half, SR Yes): deals 1 Str damage on entry (Fort save) plus 1d6 negative energy/hr (no save) and applies `shaken` while damaged in the tide.',
      'Runtime check: no Tier 3 spell artifact exists; expanding 0.5-mile blackwater zones, first-entry ability damage blocked by negative-energy protection, and hour-interval damage are unmodeled. No live cast test exists.'
    ]
  },
  'spells:darkvision': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARKVISION (docs/dnd35e/corpus/compendium/spells/D/Darkvision.md; Sor/Wiz 2 / Rgr 3 Transmutation, V/S/M, Touch, Creature touched, 1 hr/level, None, No): grants 60-ft black-and-white darkvision (useless in magical darkness); Permanency-eligible.',
      'Runtime check: no Tier 3 spell artifact exists; although `effectBundle.grantedSenses.darkvisionRangeFt` exists for `spatial_field` aura contributions (`spell_aura_resolver.ts`), `spell_cast_units.ts` does not project `grantedSenses` from a direct single-target `stat_bundle` onto actor spatial FOV/vision sensing. No live cast test exists.'
    ]
  },
  'spells:darkvisionmass': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DARKVISION, MASS (docs/dnd35e/corpus/compendium/spells/D/Darkvision Mass.md; Tome and Blood 93): while header/Target say `Allies in a 10ft-radius burst`, Saving Throw (`Fortitude partial`), Spell Resistance (`Yes`), and `## Description` belong to an unrelated extreme-heat cold-vulnerability spell (+ Darternae\'s Sword).',
      'Source quality blocker: Save, SR, and entire Description are overwritten by an unrelated heat spell.'
    ]
  },
  'spells:darkway': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach', 'composition:declarative-effects'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:spell-created-cover-geometry-and-total-cover-thresholds'],
    evidence: [
      'First review (lane spells-f02-01): DARK WAY (docs/dnd35e/corpus/compendium/spells/D/Dark Way.md; Brd/Clr/Sor/Wiz 2 Illusion (Shadow), V/S/DF, Close, anchored force bridge 5ft x up to 20ft/CL, 1 rd/level, None, Yes): spans solid chasm edges holding up to 200 lb/CL.',
      'Runtime check: no Tier 3 spell artifact exists; bridge terrain tiles with cumulative weight-capacity collapse require spell-created geometry primitives. Gap: cartridge:spell-created-cover-geometry-and-total-cover-thresholds. No live cast test exists.'
    ]
  },
  'spells:darkwings': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:movement-reach', 'combat:attack-resolution'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:movement-mode-speed-modifier-and-prerequisite'],
    evidence: [
      'First review (lane spells-f02-01): DARK WINGS (docs/dnd35e/corpus/compendium/spells/D/Dark Wings.md; Maho-Tsukai 3 Transmutation, V/S/M, 2 std actions, Personal, 2 min/level, None, No): grants fly speed equal to 2x ground speed (poor maneuverability) and natural wing strikes (unarmed + d4 at -2 attack).',
      'Runtime check: no Tier 3 spell artifact exists; 2x ground-speed flight mode with poor maneuverability and wing natural weapon grants require movement-mode primitives. Gap: cartridge:movement-mode-speed-modifier-and-prerequisite. No live cast test exists.'
    ]
  },
  'spells:dartsoflife': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DARTS OF LIFE (docs/dnd35e/corpus/compendium/spells/D/Darts of Life.md; Clr 5 Conjuration (Healing), V/S, Close, 10 flying orbs, up to 1 rd/level, Will half/harm vs undead, SR Yes vs undead): spawns 10 orbs launchable as 1 free/rd, up to 3/std, or all/full-round to heal allies 1d8 or range-touch harm undead.',
      'Runtime check: no Tier 3 spell artifact exists; pooled multi-charge healing projectiles with tiered free/standard/full-round discharge and undead inversion are unmodeled. No live cast test exists.'
    ]
  },
  'spells:dawn': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DAWN (docs/dnd35e/corpus/compendium/spells/D/Dawn.md; Drd 0 / Rgr 1 Abjuration, V, 1 swift action, 15-ft burst centered on caster, Instantaneous, Fort negates harmless, SR Yes harmless): wakes all sleeping creatures and awakens nonlethal-unconscious creatures as staggered.',
      'Runtime check: no Tier 3 spell artifact exists; condition-cleansing waking wave leaving nonlethal-KO victims `staggered` instead of fully recovered is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dawnburst': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DAWNBURST (docs/dnd35e/corpus/compendium/spells/D/Dawnburst.md; Sor/Wiz 1 Evocation [Light], V/S, Close 10-ft burst, 1 rd/level (D), Reflex partial, SR Yes): makes creatures glow like torches revealing invisible positions while damaging undead and light-sensitive/blind creatures 1d6+CL (max +5).',
      'Runtime check: no Tier 3 spell artifact exists; invisibility outline reveal plus light-sensitivity trait-gated burst damage is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dawnshroud': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:reactions-auras'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f02-01): DAWNSHROUD (docs/dnd35e/corpus/compendium/spells/D/Dawnshroud.md; Clr/Drd 5 Evocation [Light], V/S/DF, Touch on willing creature, 10 min/level (D), Will partial, SR Yes): radiates daylight plus 1d6/rd (60-ft bright) and 1/rd (60-120ft dim) turn-start damage to oozes/undead, 1d6+CL (max +15, Will half) melee retaliation, and free-action suppress/restore.',
      'Runtime check: no Tier 3 spell artifact exists; two-ring radial light-damage aura with free-action suppress toggle and type-filtered retaliation requires emanation support. Gap: cartridge:aoe-emanation-support. No live cast test exists.'
    ]
  },
  'spells:daydream': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DAYDREAM (docs/dnd35e/corpus/compendium/spells/D/Daydream.md; Sor/Wiz 0 / Basiran Dancer 1 Enchantment (Charm) [Mind-Affecting], S, Close, 1 min, Will negates, SR Yes): inflicts a -2 penalty to skill checks that automatically ends if threatened with immediate danger.',
      'Runtime check: no Tier 3 spell artifact exists; threat/combat-entry auto-termination trigger on an active penalty is unmodeled. No live cast test exists.'
    ]
  },
  'spells:daylight': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'magic:metamagic-concentration-dispel'],
    readiness: 'declared-only',
    primitiveGapIds: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f02-01): DAYLIGHT (docs/dnd35e/corpus/compendium/spells/D/Daylight.md; Brd/Clr/Drd/Pal/Sor/Wiz 3 Evocation [Light], V/S, Touch on object, 10 min/level (D), None, No): sheds bright light in 60 ft plus dim light in 60-120 ft (triggering Light Blindness/Sensitivity without vampire sunlight harm), suppressible by lightproof covering, countering <=3rd darkness or temporarily negating overlapping deeper darkness.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/daylight.json` models a single 60-ft bright `spatial_field` (`anchorToCaster: true`), omitting touched-object anchoring, the outer 60-120 ft dim ring, lightproof covering, and active darkness countering/suppression.',
      'Live test evidence: `tests/dnd35e/character_builder/classes_smites_companions.test.ts` (executeDnD35eSpellCast with KotR Light Focus doubling radius to 120 ft) and `tests/world/day_night_environment.test.ts` (Light Blindness & Sensitivity) pass, leaving parity incomplete (`declared-only`).'
    ]
  },
  'spells:daze': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f02-01): DAZE (docs/dnd35e/corpus/compendium/spells/D/Daze.md; Brd/Sor/Wiz 0 Enchantment (Compulsion) [Mind-Affecting], V/S/M, Close, One humanoid <=4 HD, 1 round, Will negates, SR Yes): applies `dazed` condition for 1 round to humanoids of 4 HD or fewer.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/daze.json` declares `targetTagsAll: ["type:humanoid"]`, `maxTargetHitDice: 4`, `conditionId: "dazed"`, 1 round, Will negates, SR yes.',
      'Test check: referenced only by spell ID string in `tests/dnd35e/character_builder/multiclass_builder.test.ts`; zero live spell-casting or HD/humanoid-tag enforcement tests exist (`declared-only`).'
    ]
  },
  'spells:dazeanimal': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'authorable-now',
    evidence: [
      'First review (lane spells-f02-01): DAZE ANIMAL (docs/dnd35e/corpus/compendium/spells/D/Daze Animal.md; Drd 0 Enchantment (Compulsion) [Mind-Affecting], V/S/DF, Close, One Medium-or-smaller animal <5 HD, 1 round, Will negates, SR Yes): applies `dazed` for 1 round.',
      'Runtime check: no Tier 3 spell artifact exists; expressible directly via `DnD35SpellDefinitionSchema` `condition` unit (`conditionId: "dazed"`, `maxTargetHitDice: 4`, `targetTagsAll: ["type:animal"]`, `targetTagsNone: ["size:large", "size:huge", "size:gargantuan", "size:colossal"]`, 1 round, Will negates, SR yes) enforced in `src/rulesets/dnd35e/magic/spell_effects.ts`. No live cast test exists.'
    ]
  },
  'spells:dazemonster': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'magic:spell-targeting'],
    readiness: 'authorable-now',
    evidence: [
      'First review (lane spells-f02-01): DAZE MONSTER (docs/dnd35e/corpus/compendium/spells/D/Daze Monster.md; Brd/Sor/Wiz 2 Enchantment (Compulsion) [Mind-Affecting], V/S/M, Medium, One living creature <=6 HD, 1 round, Will negates, SR Yes): applies `dazed` for 1 round to any living creature of 6 HD or fewer.',
      'Runtime check: no Tier 3 spell artifact exists; expressible directly via `DnD35SpellDefinitionSchema` `condition` unit (`conditionId: "dazed"`, `maxTargetHitDice: 6`, `targetTagsNone: ["type:undead", "type:construct"]`, 1 round, Will negates, SR yes) enforced in `src/rulesets/dnd35e/magic/spell_effects.ts`. No live cast test exists.'
    ]
  },
  'spells:deadend': {
    mechanicFamilies: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEAD END (docs/dnd35e/corpus/compendium/spells/D/Dead End.md; Asn/Brd/Sor/Wiz 1 Illusion (Shadow), V/S/M, Touch, 1 creature/level, 10 min/level (D), Will negates harmless / Will disbelief on interaction, SR Yes): conceals tracks, scent, and spoor against Search/Survival/Scent with sensory-interaction disbelief saves.',
      'Runtime check: no Tier 3 spell artifact exists; scent-suppression spoor trails and reactive Will disbelief when searched/tracked are unmodeled. No live cast test exists.'
    ]
  },
  'spells:deadfall': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'composition:declarative-effects'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:spell-created-cover-geometry-and-total-cover-thresholds'],
    evidence: [
      'First review (lane spells-f02-01): DEADFALL (docs/dnd35e/corpus/compendium/spells/D/Deadfall.md; Drd 8 Conjuration (Creation), V/S, Long 20-ft-radius 40-ft-high cylinder, Instantaneous/see text, Reflex partial, SR No): deals 1d6/level (max 20d6) crushing damage, knocks prone on failed Reflex save, and leaves persistent 5-ft high dense rubble terrain.',
      'Runtime check: no Tier 3 spell artifact exists; Reflex-gated prone on blast plus permanent dense-rubble terrain creation requires spell-created geometry primitives. Gap: cartridge:spell-created-cover-geometry-and-total-cover-thresholds. No live cast test exists.'
    ]
  },
  'spells:deadlife': {
    mechanicFamilies: ['magic:spellcasting', 'creatures:templates', 'combat:immunities-resistances'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:template-eligibility-matrix'],
    evidence: [
      'First review (lane spells-f02-01): DEAD LIFE (docs/dnd35e/corpus/compendium/spells/D/Dead Life.md; Clr 8 Necromancy [Death, Evil], V/S/M/XP 1000, Touch, One humanoid, Instantaneous, dual Fort/Will partial, SR Yes): failed Fortitude converts healing polarity to negative-energy-only plus partial undead immunities, and failed Will changes soul type to undead, shifts alignment evil, and blocks raise/reincarnate (also embeds Dead Man\'s Tell).',
      'Runtime check: no Tier 3 spell artifact exists; split Fortitude-vs-Will undead body/soul overlays require template eligibility primitives. Gap: cartridge:template-eligibility-matrix. No live cast test exists.'
    ]
  },
  'spells:deadlyfeast': {
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEADLY FEAST (docs/dnd35e/corpus/compendium/spells/D/Deadly Feast.md; Sor/Wiz 5 Necromancy, S/M, 1 min, Close range food & drink, 1 hr, Fort negates ingested poison, SR Yes): imbues food/drink with DC `15 + ability mod` ingested poison dealing 1d6 initial and 2d6 secondary damage to chosen abilities undetectable by detect poison.',
      'Runtime check: no Tier 3 spell artifact exists; area-imbuing consumable food items with custom-DC dual-ability ingested poison invisible to detect poison is unmodeled. No live cast test exists.'
    ]
  },
  'spells:deadlylahar': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:delivery-and-temporal-spell-damage-conditions'],
    evidence: [
      'First review (lane spells-f02-01): DEADLY LAHAR (docs/dnd35e/corpus/compendium/spells/D/Deadly Lahar.md; Drd/Sor/Wiz/Wu Jen 8 Conjuration [Earth, Fire], V/S, 60-ft cone spread, Instantaneous, Reflex partial, SR No): deals 10d6 fire damage initially (Reflex half) plus coating victims in molten rock (slow + 5d6 fire/rd for 3 rounds, negated by Reflex save).',
      'Runtime check: no Tier 3 spell artifact exists; Reflex-halved initial damage coupled with Reflex-negated 3-round fire DoT + slow requires temporal spell damage primitives. Gap: cartridge:delivery-and-temporal-spell-damage-conditions. No live cast test exists.'
    ]
  },
  'spells:deadlyspray': {
    mechanicFamilies: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-aoe'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:metamagic-descriptor-extensions'],
    evidence: [
      'First review (lane spells-f02-01): DEADLY SPRAY (docs/dnd35e/corpus/compendium/spells/D/Deadly Spray.md; Clr/Sor/Wiz 3 Transmutation, V/S/Dragon Magic, Personal, 1 min/level, Save None; Duration folds rule text leaving `Description: No description available.` and `SR: ---` on Personal): lets caster toggle any line spell between line and cone shape each round.',
      'Runtime check: no Tier 3 spell artifact exists; ongoing buff rewriting subsequent cast AoE geometry from line to cone requires metamagic/shape-rewrite primitives. Gap: cartridge:metamagic-descriptor-extensions. No live cast test exists.'
    ]
  },
  'spells:deadlysunstroke': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEADLY SUNSTROKE (docs/dnd35e/corpus/compendium/spells/D/Deadly Sunstroke.md; Sor/Wiz 9 / Wu Jen 9, V/S, Long, 1 creature/CL max 60ft apart, Instantaneous, Fort partial, SR Yes): deals 1d6/level (max 25d6) fire (+50% vs undead/plants) + fatigue, escalating to 1d8/level (max 25d8) + exhausted when ambient temp >90F.',
      'Runtime check: no Tier 3 spell artifact exists; multi-creature cluster targeting, undead/plant +50% fire bonus, and >90F ambient temperature dice/condition escalation are unmodeled. No live cast test exists.'
    ]
  },
  'spells:deafeningblast': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DEAFENING BLAST (docs/dnd35e/corpus/compendium/spells/D/Deafening Blast.md; Complete Mage 101 Brd/Vig 3 Evocation [Sonic]): `Target/Effect/Area` is corrupted to `"Your weapon"` (copied from embedded *Deafening Clang*), erasing the canonical area/shape for *Deafening Blast*.',
      'Source quality blocker: corrupted Target (`Your weapon`) omits the canonical burst/area specification.'
    ]
  },
  'spells:deafeningbreath': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DEAFENING BREATH (docs/dnd35e/corpus/compendium/spells/D/DEAFENING BREATH.md; Draconomicon Sor/Wiz 9): header school (`Enchantment`) contradicts subtitle (`Transmutation [Sonic]`), `Range` is `--`, no Target is given, and text only says `"As breath weapon admixture, but you add sonic energy..."`',
      'Source quality blocker: corrupted Range (`--`), contradictory School headers, and stub reference omit casting scope/target rules.'
    ]
  },
  'spells:deatharmor': {
    mechanicFamilies: ['magic:spellcasting', 'combat:reactions-auras', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEATH ARMOR (docs/dnd35e/corpus/compendium/spells/D/Death Armor.md; Sor/Wiz 2 Necromancy, V/S/M/F 50gp onyx, Personal, 1 rd/level, None, SR Yes per inline text; Duration folds text leaving `Description: No description available.`): surrounds caster with black flames dealing `1d4 + floor(CL/2)` (max +10) damage to non-reach melee attackers (with SR check).',
      'Runtime check: no Tier 3 spell artifact exists; `retaliation_rider` schema currently supports fixed dice only (`dice`, no half-caster-level flat bonus scaling +10 cap or per-attacker SR gating on melee retaliation). No live cast test exists.'
    ]
  },
  'spells:deathbyflames': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    primitiveGapIds: ['cartridge:delivery-and-temporal-spell-damage-conditions', 'cartridge:concentration-maintenance-damage-pipeline'],
    evidence: [
      'First review (lane spells-f02-01): DEATH BY FLAMES (docs/dnd35e/corpus/compendium/spells/D/Death by Flames.md; Sor/Wiz 2 / Drd 3 Evocation [Fire], V/S, Close, One creature, Concentration, Fort negates, SR Yes): builds up over 1d3 rounds of concentration then escalates 1d3 -> 1d6 -> 1d10/rd internal combustion unquenchable by normal water.',
      'Runtime check: no Tier 3 spell artifact exists; random 1d3-round onset ramp plus concentration-sustained escalating DoT requires temporal damage and concentration maintenance primitives. Gaps: cartridge:delivery-and-temporal-spell-damage-conditions, cartridge:concentration-maintenance-damage-pipeline. No live cast test exists.'
    ]
  },
  'spells:deathbythorns': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEATH BY THORNS (docs/dnd35e/corpus/compendium/spells/D/Death by Thorns.md; Corrupt 7 Conjuration (Creation) [Death, Evil], V/S/Corrupt 1d3 Wis drain, Touch up to 3 creatures <=15ft apart, Instantaneous, Fort partial, SR Yes): incapacitates victims in agony for 1d4 rounds before delayed death unless cured by wish/miracle (or 1d6/rd on save).',
      'Runtime check: no Tier 3 spell artifact exists; multi-touch <=15ft targeting and delayed 1d4-round agony execution removable only by wish/miracle are unmodeled. No live cast test exists.'
    ]
  },
  'spells:deathcoil': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'authorable-now',
    evidence: [
      'First review (lane spells-f02-01): DEATH COIL (docs/dnd35e/corpus/compendium/spells/D/Death Coil.md; Warcraft Healer/Necromancer 3 Necromancy, V/S, Close, One creature, Instantaneous, Will half, SR Yes): unerringly hits living target for 2d8 + CL (max +10) negative energy damage (Will half) or heals undead by the same amount.',
      'Runtime check: no Tier 3 spell artifact exists; expressible in `DnD35SpellDefinitionSchema` as an auto-hit single-target negative-energy `damage` / `healing` inversion unit (`flatBonusScaling` capped +10, `damageType: "negative"`, inverted for undead) matching `cure_*`/`inflict_*` semantics. No live cast test exists.'
    ]
  },
  'spells:deathcoilgreater': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DEATH COIL, GREATER (docs/dnd35e/corpus/compendium/spells/D/Death Coil Greater.md; Warcraft 161 Necromancy): omits Level list, sets Range to `-`, leaves SR blank, and Description states `"No description available."`',
      'Source quality blocker: zero level or effect rules survive.'
    ]
  },
  'spells:deathcoillesser': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DEATH COIL, LESSER (docs/dnd35e/corpus/compendium/spells/D/Death Coil Lesser.md; Warcraft 161 Necromancy): omits Level list, sets Range to `-`, leaves SR blank, and Description states `"No description available."`',
      'Source quality blocker: zero level or effect rules survive.'
    ]
  },
  'spells:deathdeduction': {
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEATH DEDUCTION (docs/dnd35e/corpus/compendium/spells/D/Death Deduction.md; Sor/Wiz 2 / Brd/Magic 3, V/S/M, 10 min, Touch on corpse, Instantaneous, None, No): identifies physical weapon/object of killing blow on corpses not killed by magic/death/undeath; file embeds Greater Death Deduction, Death Knell, Death Dragon.',
      'Runtime check: no Tier 3 spell artifact exists; forensic cause-of-death query over corpse death-metadata logs is unmodeled. No live cast test exists.'
    ]
  },
  'spells:deathdeductiongreater': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DEATH DEDUCTION, GREATER (docs/dnd35e/corpus/compendium/spells/D/Death Deduction Greater.md; Kalamar Secrets of Alubelok Coast 65 Divination): omits Level list, sets Range to `-`, leaves SR blank, and Description states `"No description available."`',
      'Source quality blocker: zero level or effect rules survive.'
    ]
  },
  'spells:deathdragon': {
    mechanicFamilies: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:attack-resolution', 'magic:metamagic-concentration-dispel'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEATH DRAGON (docs/dnd35e/corpus/compendium/spells/D/Death Dragon.md; Clr 7 Necromancy [Evil, Fear, Mind-Affecting], V/S/DF, 1 rd, Personal, 1 rd/level (D), None): grants +4 natural armor enh, +4 deflection AC, +1/CL (max 20) temp HP, armed short-sword unarmed TWF, blocks S/M/F casting (not DF), and grants standard-action Fear cone / Inflict Critical Wounds touch at own DC.',
      'Runtime check: no Tier 3 spell artifact exists; S/M/F-only spell component lockout (preserving DF), CL-capped temp HP, TWF unarmed sword damage override, and dual SLA action grants are unmodeled. No live cast test exists.'
    ]
  },
  'spells:deathgrimace': {
    mechanicFamilies: ['magic:spellcasting', 'console:social-relationship-graph'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEATH GRIMACE (docs/dnd35e/corpus/compendium/spells/D/Death Grimace.md; Sor/Wiz/Asn/Blk 1 Necromancy [Evil], S, Touch on corpse, Permanent, None, No): marks a corpse with a magical killer signature (truthful or false); file embeds Death Hail and Death Knell variant.',
      'Runtime check: no Tier 3 spell artifact exists; forensic signature tampering metadata on corpses is unmodeled. No live cast test exists.'
    ]
  },
  'spells:deathhail': {
    mechanicFamilies: ['magic:spellcasting', 'magic:spell-aoe', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f02-01): DEATH HAIL (docs/dnd35e/corpus/compendium/spells/D/Death Hail.md; Drd/Winter 6 Conjuration (Creation) [Cold, Death], V/S/DF, 1 rd, Medium 40ft-r/20ft-h cylinder, 1 rd/level, Fort half, SR No): inflicts 1d2 Str and 1d2 Con damage to creatures in the storm (note text truncates before clarified saving-throw half/per-round timing details).',
      'Runtime check: no Tier 3 spell artifact exists; persistent 40-ft radius cylinder storm dealing sustained dual Str+Con ability damage is unmodeled. No live cast test exists.'
    ]
  },
  'spells:deathknell': {
    mechanicFamilies: ['magic:spellcasting', 'combat:damage-vitality', 'state:stat-dag-projection'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f02-01): DEATH KNELL (docs/dnd35e/corpus/compendium/spells/D/Death Knell.md; Clr/Blk/Death 2 Necromancy (Ectomancy) [Death, Evil], V/S, Touch on living creature <=-1 HP, Instantaneous/10 min per subject HD, Will negates, SR Yes): slays dying target and grants caster 1d8 temp HP, +2 Str (type unspecified, usually enhancement), and +1 effective CL for 10 min/HD of victim.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/death_knell.json` implements `save_or_die` (`maxTargetCurrentHp: 0`) and caster `+2 Str` enhancement + `+1 caster_level` (`death_knell_energized`), but OMITS the `1d8` temporary HP roll and hardcodes `10 min/level` rather than scaling duration by the victim\'s HD.',
      'Test check: zero references to `death_knell` appear anywhere in `tests/` (`declared-only`).'
    ]
  },
  'spells:deathknellvariant': {
    mechanicFamilies: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f02-01): DEATH KNELL VARIANT (docs/dnd35e/corpus/compendium/spells/D/Death Knell variant.md; Warcraft 157): omits Level list, sets Range to `-`, leaves SR blank, and Description states `"No description available."` (note rules-list swap is only present in Warcraft addendum embedded elsewhere).',
      'Source quality blocker: standalone entry carries zero spell levels or description rules.'
    ]
  }
};

function emitPatch(inputPath: string, outputPath: string, specs: Record<string, ReviewSpec>): void {
  const inputRows = readFileSync(inputPath, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as InputRow);

  if (Object.keys(specs).length !== inputRows.length) {
    throw new Error(`Count mismatch for ${inputPath}: specs=${Object.keys(specs).length} input=${inputRows.length}`);
  }

  const outLines: string[] = [];
  for (const row of inputRows) {
    const spec = specs[row.entryId];
    if (!spec) throw new Error(`Missing spec for ${row.entryId}`);
    const fps: string[] = [];
    for (const fam of spec.mechanicFamilies) {
      const fp = familyFps[fam];
      if (!fp) throw new Error(`Unknown mechanicFamily "${fam}" on ${row.entryId}`);
      if (!fps.includes(fp)) fps.push(fp);
    }
    for (const gapId of spec.primitiveGapIds ?? []) {
      if (!validGaps.has(gapId)) throw new Error(`Unknown gapId "${gapId}" on ${row.entryId}`);
    }
    const patchObj = {
      entryId: row.entryId,
      mechanicFamilies: spec.mechanicFamilies,
      readiness: spec.readiness,
      reviewedSourceBlob: row.sourceBlob,
      reviewedRuntimeFingerprint: fps.join(','),
      primitiveGapIds: spec.primitiveGapIds ?? [],
      evidence: spec.evidence,
      confidence: spec.confidence ?? 'high',
      reviewStatus: 'complete'
    };
    outLines.push(JSON.stringify(patchObj));
  }
  writeFileSync(outputPath, outLines.join('\n') + '\n', 'utf8');
  console.log(`Wrote ${outLines.length} rows to ${outputPath}`);
}

emitPatch(
  '.staging/lanes/spells-f01-04.input.jsonl',
  'docs/dnd35e/corpus/catalogue/audit/lane-patches/spells-f01-04.jsonl',
  F01_04
);
emitPatch(
  '.staging/lanes/spells-f02-01.input.jsonl',
  'docs/dnd35e/corpus/catalogue/audit/lane-patches/spells-f02-01.jsonl',
  F02_01
);
