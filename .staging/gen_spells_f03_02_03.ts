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

const SPELLS_F03_02: Record<string, Spec> = {
  'spells:divinefavor': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-02): DIVINE FAVOR (docs/dnd35e/corpus/compendium/spells/D/Divine Favor.md; PHB 224 Evocation, V/S/DF, 1 std, Personal, 1 min, None, SR No): grants +1 luck bonus on attack and weapon damage rolls per 3 CL (min +1, max +3), not applying to spell damage.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/divine_favor.json (`spell:divine_favor` luck modifiers). Live-pipeline tests: `tests/ui/active_buffs_duration_ui.test.ts::3. Friendly buffs stacking & duration countdown: Divine Favor (+2 luck) + Magic Weapon (+1 enh) stack on weapon strikes without false detriment auto-pause alerts` proves live application, DAG strike aggregation, and turn advancement expiration.'
    ]
  },
  'spells:divineflame': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DIVINE FLAME (docs/dnd35e/corpus/compendium/spells/D/Divine Flame.md; Clr 2 Evocation [Fire, Good], V/S/DF, 1 std, Close, Instantaneous, Reflex half, SR Yes): deals 1d8 + 1/CL (max 1d8+5) holy fire damage to evil creatures, with undead taking 1d8 + 2/CL (max 1d8+10).',
      'Runtime check: no Tier 3 spell artifact exists; undead-specific scaled holy fire damage formula is unmodeled in spell resolution. No live cast test exists.'
    ]
  },
  'spells:divineinsight': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-02): DIVINE INSIGHT (docs/dnd35e/corpus/compendium/spells/D/DIVINE INSIGHT.md; Clr/Pal 2 Divination, V/S/DF, 1 std, Personal, 1 hr/level or until discharged, None, SR No): grants insight bonus of 5 + CL (max +15) on single chosen skill check, discharged upon use.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/divine_insight.json (`spell:divine_insight` discharged insight modifier). Live-pipeline tests: `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts::Track 6.4 Offensive, Utility & Sanctified Spells: Ice Slick + Grease, Lava Missile, Shivering Touch, Irians Light, Divine Insight, Valiant Steed` verifies casting, skill check discharge hook, and buff removal.'
    ]
  },
  'spells:divineinspiration': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-02): DIVINE INSPIRATION (docs/dnd35e/corpus/compendium/spells/D/Divine Inspiration.md; Clr 3 Divination, V/S/DF, 1 std, Personal, 1 min/level, None, SR No): grants +3 sacred bonus to one chosen mental ability score or skill category.',
      'Runtime check: no Tier 3 spell artifact exists; chosen mental ability score / skill sacred bonus selector is unmodeled. No live cast test exists.'
    ]
  },
  'spells:divineinterdiction': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'divine:turning-domain-powers', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-02): DIVINE INTERDICTION (docs/dnd35e/corpus/compendium/spells/D/Divine Interdiction.md; Clr 2 Abjuration, V/S/DF, 1 std, Close 10-ft radius emanation, 1 rd/level, Will negates, SR Yes): blocks turn or rebuke undead attempts within the area.',
      'Runtime check: no Tier 3 spell artifact exists; area-gated suppression of turn/rebuke undead attempts is unmodeled. No live cast test exists.'
    ]
  },
  'spells:divinepower': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'abilities:ability-scores-hp'],
    ev: [
      'First review (lane spells-f03-02): DIVINE POWER (docs/dnd35e/corpus/compendium/spells/D/Divine Power.md; Clr 4 / War 4 Evocation, V/S/DF, 1 std, Personal, 1 rd/level, None, SR No): BAB becomes equal to character level, +6 enhancement to Strength, and 1 temp HP per CL.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/divine_power.json declares `bab_equals_character_level` ruleOverride and temp HP unit; however, `bab_equals_character_level` has zero runtime consumers in `src/`, so full BAB override is unconsumed in the attack pipeline. No live test verifies BAB override.'
    ]
  },
  'spells:divinepresence': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DIVINE PRESENCE (docs/dnd35e/corpus/compendium/spells/D/Divine Presence.md; CC 119 Enchantment): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:divineprotection': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DIVINE PROTECTION (docs/dnd35e/corpus/compendium/spells/D/Divine Protection.md; Clr 2 Abjuration, V/S/DF, 1 std, Close allies emanation, 1 min/level, Will negates, SR Yes): grants allies +1 morale bonus to AC and saving throws.',
      'Runtime check: no Tier 3 spell artifact exists; Close-range ally emanation granting +1 morale AC/saves requires composition of existing aura and bonus primitives. No live cast test exists.'
    ]
  },
  'spells:divineretaliation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:reactions-auras', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-02): DIVINE RETALIATION (docs/dnd35e/corpus/compendium/spells/D/Divine Retaliation.md; Clr 3 Conjuration (Creation), V/S/DF, 1 swift action, Personal, 1 round, None, SR No): summons deity favored weapon that retaliates once against each opponent who successfully attacks caster.',
      'Runtime check: no Tier 3 spell artifact exists; reactive off-turn weapon strike counter against all attackers is unmodeled. No live cast test exists.'
    ]
  },
  'spells:divineretribution': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:reactions-auras'],
    ev: [
      'First review (lane spells-f03-02): DIVINE RETRIBUTION (docs/dnd35e/corpus/compendium/spells/D/Divine Retribution.md; Clr 5 Evocation, V/S/DF, 1 std, Touch, 1 min/level, Fort negates, SR Yes): marks target so half of any damage it deals to others is reflected back as holy damage.',
      'Runtime check: no Tier 3 spell artifact exists; outgoing damage reflection back onto attacker is unmodeled in damage pipeline. No live cast test exists.'
    ]
  },
  'spells:divinesacrifice': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-02): DIVINE SACRIFICE (docs/dnd35e/corpus/compendium/spells/D/Divine Sacrifice.md; Pal 1 Evocation, V/S, 1 std, Personal, 1 rd/level, None, SR No): sacrifice up to 10 HP per round to deal +1d6 extra damage per 2 HP sacrificed on first successful melee hit.',
      'Runtime check: no Tier 3 spell artifact exists; per-round self-HP sacrifice allocating extra melee damage dice on next hit is unmodeled. No live cast test exists.'
    ]
  },
  'spells:divinestasis': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DIVINE STASIS (docs/dnd35e/corpus/compendium/spells/D/Divine Stasis.md; Clr 9 Transmutation, V/S/DF, 1 full round, Touch, Permanent, Fort negates, SR Yes): places target in suspended animation as temporal stasis.',
      'Runtime check: no Tier 3 spell artifact exists; permanent suspended animation condition is unmodeled. No live cast test exists.'
    ]
  },
  'spells:divinestorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-02): DIVINE STORM (docs/dnd35e/corpus/compendium/spells/D/Divine Storm.md; Clr 2 Evocation, V/S/DF, 1 std, 20-ft radius centered on caster, Instantaneous, Reflex half, SR Yes): holy energy whirls around caster dealing 2d6 damage to enemies, bypassing allies.',
      'Runtime check: no Tier 3 spell artifact exists; caster-centered enemy-discriminating burst is unmodeled in spell resolution. No live cast test exists.'
    ]
  },
  'spells:divinethefuture': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:skill-checks'],
    ev: [
      'First review (lane spells-f03-02): DIVINE THE FUTURE (docs/dnd35e/corpus/compendium/spells/D/Divine the Future.md; Clr 1 Divination, V/S/DF, 1 std, Personal, 1 hour, None, SR No): provides insight into impending events within the next hour.',
      'Runtime check: no Tier 3 spell artifact exists; narrative divination event forecasting is unmodeled. No live cast test exists.'
    ]
  },
  'spells:divinezephyr': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-02): DIVINE ZEPHYR (docs/dnd35e/corpus/compendium/spells/D/Divine Zephyr.md; Clr 2 Evocation [Air], V/S/DF, 1 std, 30-ft line, Instantaneous, Fort negates, SR Yes): creates gentle wind dispersing fog/gases and pushing light creatures back.',
      'Runtime check: no Tier 3 spell artifact exists; line-shaped gas dispersion and knockback push require spatial zone composition. No live cast test exists.'
    ]
  },
  'spells:dolor': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DOLOR (docs/dnd35e/corpus/compendium/spells/D/Dolor.md; BoVD 93 Enchantment): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:dolorousblow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-02): DOLOROUS BLOW (docs/dnd35e/corpus/compendium/spells/D/Dolorous Blow.md; Sor/Wiz 3 Transmutation, V/S, 1 std, Touch, 1 min/level, None, SR No): weapon critical threats automatically confirm and threat range doubles.',
      'Runtime check: no Tier 3 spell artifact exists; auto-confirming critical threat rider on weapon attacks is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dolorousmotes': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-02): DOLOROUS MOTES (docs/dnd35e/corpus/compendium/spells/D/Dolorous Motes.md; Brd/Sor/Wiz 3 Enchantment (Compulsion) [Mind-Affecting], V/S/M, 1 std, Long, 1 rd/level, Will negates, SR Yes): flickering cloud of motes dazes creatures in area on failed Will save.',
      'Runtime check: no Tier 3 spell artifact exists; persistent dazing cloud area is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dominateanimal': {
    readiness: 'declared-only',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE ANIMAL (docs/dnd35e/corpus/compendium/spells/D/Dominate Animal.md; Drd 3 Enchantment (Compulsion) [Mind-Affecting], V/S, 1 round, Close, 1 round/level, Will negates, SR Yes): enchant animal and direct it telepathically with simple or complex commands.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/dominate_animal.json exists; telepathic puppet commanding and mental link verbs lack live test coverage.'
    ]
  },
  'spells:dominatelivingconstruct': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE LIVING CONSTRUCT (docs/dnd35e/corpus/compendium/spells/D/Dominate Living Construct.md; Sor/Wiz 5 Enchantment (Compulsion) [Mind-Affecting], V/S, 1 round, Close, 1 day/level, Will negates, SR Yes): functions like dominate person, except affecting living constructs.',
      'Runtime check: no Tier 3 spell artifact exists; living construct domination requires target type gating on compulsion primitives. No live cast test exists.'
    ]
  },
  'spells:dominatemonster': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE MONSTER (docs/dnd35e/corpus/compendium/spells/D/Dominate Monster.md; Sor/Wiz 9 Enchantment (Compulsion) [Mind-Affecting], V/S, 1 round, Close, 1 day/level, Will negates, SR Yes): functions like dominate person, but affecting any creature regardless of type.',
      'Runtime check: no Tier 3 spell artifact exists; unrestricted creature domination telepathic link is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dominateperson': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE PERSON (docs/dnd35e/corpus/compendium/spells/D/Dominate Person.md; Brd 4 / Sor/Wiz 5 Enchantment (Compulsion) [Mind-Affecting], V/S, 1 round, Close, 1 day/level, Will negates, SR Yes): control humanoid actions telepathically with move-action redirection and new saving throw against opposing nature.',
      'Runtime check: no Tier 3 spell artifact exists; telepathic command loop with retried saving throws on contrary orders is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dominatepersonmass': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE PERSON, MASS (docs/dnd35e/corpus/compendium/spells/D/Dominate Person Mass.md; MoF 89 Enchantment): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:dominatepersonorghost': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE PERSON OR GHOST (docs/dnd35e/corpus/compendium/spells/D/Dominate Person or Ghost.md; Ghostwalk 52 Enchantment): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:dominatethemind': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE THE MIND (docs/dnd35e/corpus/compendium/spells/D/Dominate the Mind.md; OA 101 Enchantment): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:dominatevermin': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOMINATE VERMIN (docs/dnd35e/corpus/compendium/spells/D/Dominate Vermin.md; Drd/Clr 3 Transmutation, V/S/DF, 1 std, Close, 1 min/level, Will negates, SR Yes): controls single vermin creature granting caster Intelligence, move action to redirect commands, deals 1d4 Wis damage to caster if vermin is slain.',
      'Runtime check: no Tier 3 spell artifact exists; psychic vermin control with backlash Wisdom damage upon minion death is unmodeled. No live cast test exists.'
    ]
  },
  'spells:doom': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOOM (docs/dnd35e/corpus/compendium/spells/D/Doom.md; Clr 1 Necromancy [Fear, Mind-Affecting], V/S/DF, 1 std, Medium, 1 min/level, Will negates, SR Yes): single subject becomes shaken (-2 on attacks, damage, saves, checks).',
      'Runtime check: no Tier 3 spell artifact exists; shaken condition exists but spell definition is absent. No live cast test exists.'
    ]
  },
  'spells:doomoffulengthetwelveblackscrolls': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DOOM OF FU LENG (docs/dnd35e/corpus/compendium/spells/D/Doom of Fu Leng (The Twelve Black Scrolls).md; Maho 9 Necromancy [Evil], V/S, 1 std, Close, Instantaneous, Fort partial, SR Yes): ray of shadow deals 10 points of damage per CL (Fortitude half).',
      'Runtime check: no Tier 3 spell artifact exists; uncapped 10/CL high-tier death damage ray is unmodeled. No live cast test exists.'
    ]
  },
  'spells:doomoftheseas': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-02): DOOM OF THE SEAS (docs/dnd35e/corpus/compendium/spells/D/Doom of the Seas.md; Clr 9 Conjuration (Summoning) [Evil, Water], V/S/DF, 1 rd, Touch, 1 rd/level, None, SR No): summons deep-sea kraken to fight on behalf of caster in water.',
      'Runtime check: no Tier 3 spell artifact exists; aquatic-restricted high-CR kraken summoning is unmodeled. No live cast test exists.'
    ]
  },
  'spells:doomscarabs': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    gaps: ['cartridge:delivery-and-temporal-spell-damage-conditions'],
    ev: [
      'First review (lane spells-f03-02): DOOM SCARABS (docs/dnd35e/corpus/compendium/spells/D/Doom Scarabs.md; Sor/Wiz 4 / Duskblade 3 Conjuration/Necromancy, V/S, 1 std, 60-ft cone burst, Instantaneous, Will half, SR See text): deals 1d6 damage per 2 CL (max 10d6) ignoring SR, plus overcoming SR on each living foe grants 1d4 temp HP lasting 1 hour.',
      'Runtime check: no Tier 3 spell artifact exists; secondary SR-check temp-HP bleed pipeline requires temporal spell damage condition primitives. Gap: cartridge:delivery-and-temporal-spell-damage-conditions. No live cast test exists.'
    ]
  },
  'spells:doomtide': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-02): DOOMTIDE (docs/dnd35e/corpus/compendium/spells/D/Doomtide.md; Clr 4 Illusion (Pattern), V/S/DF, 1 std, 80 ft, 1 rd/level, Will negates, SR Yes): illusory mist grants total concealment to those within and dazes foes entering it.',
      'Runtime check: no Tier 3 spell artifact exists; area concealment mist with movement-triggered daze is unmodeled. No live cast test exists.'
    ]
  },
  'spells:doorofdecay': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DOOR OF DECAY (docs/dnd35e/corpus/compendium/spells/D/Door of Decay.md; Clr 5 Conjuration (Teleportation)): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:doortogreatevil': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-02): DOOR TO GREAT EVIL (docs/dnd35e/corpus/compendium/spells/D/Door to Great Evil.md; Clr 9 Transmutation [Teleportation], V/S/DF, 1 std, Touch, Instantaneous, None, SR No): teleports caster and allies directly into presence of an active evil power or lair.',
      'Runtime check: no Tier 3 spell artifact exists; alignment/entity-directed macro teleportation is unmodeled. No live cast test exists.'
    ]
  },
  'spells:doppelgangertransformation': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'state:stat-dag-projection'],
    ev: [
      'First review (lane spells-f03-02): DOPPELGANGER TRANSFORMATION (docs/dnd35e/corpus/compendium/spells/D/Doppelganger Transformation.md; Sor/Wiz 4 Transmutation, V/S, 1 std, Personal, 10 min/level, Will negates, SR Yes): transforms caster into a doppelganger with detect thoughts and shapechanger traits.',
      'Runtime check: no Tier 3 spell artifact exists; doppelganger shape overlay with passive mind-reading is unmodeled. No live cast test exists.'
    ]
  },
  'spells:doublespeak': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:languages'],
    ev: [
      'First review (lane spells-f03-02): DOUBLESPEAK (docs/dnd35e/corpus/compendium/spells/D/Doublespeak.md; Brd 2 Illusion (Glamer), V/S, 1 std, Touch, 10 min/level, Will disbelief, SR Yes): caster speaks two messages simultaneously, one heard by allies and another harmless cover message heard by others.',
      'Runtime check: no Tier 3 spell artifact exists; dual-channel speech encryption is unmodeled in dialogue/social systems. No live cast test exists.'
    ]
  },
  'spells:doublestrikearrow': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-02): DOUBLESTRIKE ARROW (docs/dnd35e/corpus/compendium/spells/D/Doublestrike Arrow.md; Rgr 4 Transmutation, V/S, 1 swift action, Touch arrow/bolt, 1 round, None, SR No): fired projectile duplicates upon striking first target to attack a second target within 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; projectile branching on impact into secondary attack roll is unmodeled. No live cast test exists.'
    ]
  },
  'spells:downdraft': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-02): DOWNDRAFT (docs/dnd35e/corpus/compendium/spells/D/Downdraft.md; Drd/Clr 2 Evocation [Air], V/S/M, 1 std, Long, 20-ft radius 100-ft high cylinder, Instantaneous, Reflex partial, SR Yes): column of air forces flying creatures down and knocks ground creatures prone.',
      'Runtime check: no Tier 3 spell artifact exists; vertical air column forcing flyers down and ground trip is unmodeled. No live cast test exists.'
    ]
  },
  'spells:draconicmight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f03-02): DRACONIC MIGHT (docs/dnd35e/corpus/compendium/spells/D/Draconic Might.md; Pal 4 / Sor/Wiz 5 Transmutation, V/S, 1 std, Touch, 1 min/level, Fort negates, SR Yes): grants +4 enhancement to Str, Con, Cha, +4 natural armor bonus, and immunity to magic sleep and paralysis.',
      'Runtime check: no Tier 3 spell artifact exists; multi-attribute enhancement buff with sleep/paralysis immunities requires composition of existing stat and immunity primitives. No live cast test exists.'
    ]
  },
  'spells:draconicpolymorph': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'state:stat-dag-projection'],
    ev: [
      'First review (lane spells-f03-02): DRACONIC POLYMORPH (docs/dnd35e/corpus/compendium/spells/D/Draconic Polymorph.md; Sor/Wiz 5 Transmutation, V/S, 1 std, Personal, 1 min/level, None, SR No): polymorphs into assumed form up to CL + 2 HD (max 20), granting extra +8 Str and +4 Con over base form.',
      'Runtime check: no Tier 3 spell artifact exists; polymorph overlay augmented with bonus Str/Con stat modifiers requires template composition. No live cast test exists.'
    ]
  },
  'spells:dragonally': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DRAGON ALLY (docs/dnd35e/corpus/compendium/spells/D/Dragon Ally.md; Drac 111 Conjuration): Range is literal dash `-`, Effect line wraps brokenly into Description ("than 18 HD...").',
      'Source quality blocker: range and effect clauses are corrupted and fragmented.'
    ]
  },
  'spells:dragonallygreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-02): DRAGON ALLY, GREATER (docs/dnd35e/corpus/compendium/spells/D/Dragon Ally Greater.md; Drac 111 Conjuration): Range is literal dash `-`, Effect line wraps brokenly into Description ("than 27 HD...").',
      'Source quality blocker: range and effect clauses are corrupted and fragmented.'
    ]
  },
  'spells:dragonallylesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-02): DRAGON ALLY, LESSER (docs/dnd35e/corpus/compendium/spells/D/Dragon Ally Lesser.md; Sor/Wiz 5 Conjuration (Calling), V/S, 1 std, Close, Instantaneous, None, SR No): calls a dragon of up to 15 HD for negotiation and service in exchange for payment (XP cost 100).',
      'Runtime check: no Tier 3 spell artifact exists; calling negotiation lifecycle with treasure valuation and XP cost is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonbane': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-02): DRAGONBANE (docs/dnd35e/corpus/compendium/spells/D/Dragonbane.md; Pal 4 / Clr 4 / Sor/Wiz 3 Transmutation, V/S/M, 1 std, Touch, 1 rd/level, Fort negates, SR No): weapon bypasses dragon damage reduction, increases critical multiplier by 1 step against dragons, and protects against draconian death throes.',
      'Runtime check: no Tier 3 spell artifact exists; conditional critical multiplier increase and draconian death-throes immunity are unmodeled (entry also embeds trailing Dragonblood Affinity text). No live cast test exists.'
    ]
  },
  'spells:dragonblight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-02): DRAGON BLIGHT (docs/dnd35e/corpus/compendium/spells/D/Dragon Blight.md; Clr/Sor/Wiz 4 Evocation, V/S, 1 std, Medium 20-ft radius spread, 1 rd/level, Fort partial, SR Yes): green cloud deals 1d6/2 CL (max 5d6) damage each round to dragons and suppresses dragon breath weapon.',
      'Runtime check: no Tier 3 spell artifact exists; dragon-specific lingering area cloud with breath-weapon suppression is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonbloodbeast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates'],
    ev: [
      'First review (lane spells-f03-02): DRAGONBLOOD BEAST (docs/dnd35e/corpus/compendium/spells/D/Dragonblood Beast.md; Drd 3 Transmutation, V/S/M, 1 std, Close, 1 min/level, Fort negates, SR Yes): transforms animal into a dragonblood creature granting breath weapon and energy resistance.',
      'Runtime check: no Tier 3 spell artifact exists; draconic template overlay on target animal is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonbloodspellpact': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'progression:resource-pools-class-features'],
    ev: [
      'First review (lane spells-f03-02): DRAGONBLOOD SPELL-PACT (docs/dnd35e/corpus/compendium/spells/D/Dragonblood Spell-Pact.md; Sor 5 Transmutation, V/S, 10 min, Touch, Permanent, None, SR No): allows two spontaneous casters with dragonblood subtype to swap known spells permanently.',
      'Runtime check: no Tier 3 spell artifact exists; permanent cross-actor known-spell ledger swap is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonbreath': {
    readiness: 'verified-implemented',
    fams: ['magic:spellcasting', 'combat:special-attacks-breath', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-02): DRAGON BREATH (docs/dnd35e/corpus/compendium/spells/D/Dragon Breath.md; Clr 5 / Sor/Wiz 4 Transmutation, V/S, 1 std, Personal, 10 min/level, None, SR No): grants breath weapon in chosen energy type (line or cone) dealing 3d6 damage + 1d6/2 levels above 5th (max 10d6) with 1d4+1 round recharge.',
      'Exact Tier 3 artifact: public/data/rulesets/dnd35e/spells/dragon_breath.json. Live-pipeline tests: `tests/dnd35e/magic/spells_track_6_3_6_4.test.ts::Track 6.3 Dragon Breath SPOC Pipeline: Dragon Breath spell grants active breath weapon quickcast / hotbar slot, deals energy damage, and applies cooldown` proves casting with chosen mode, quickcast/hotbar slot hydration, damage delivery, and cooldown management.'
    ]
  },
  'spells:dragoncall': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-02): DRAGONCALL (docs/dnd35e/corpus/compendium/spells/D/Dragoncall.md; Brd 4 Enchantment (Compulsion) [Mind-Affecting], V/S, 10 min, 1 mile/level, Will negates, SR Yes): compels nearest dragon within range to fly to caster and investigate.',
      'Runtime check: no Tier 3 spell artifact exists; long-range macro attraction targeting dragon type is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragoncloud': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-02): DRAGON CLOUD (docs/dnd35e/corpus/compendium/spells/D/Dragon Cloud.md; Drd 8 Conjuration (Calling) [Air], V/S, 1 full round, Special, 1 min/level, None, SR No): summons dragon-shaped storm cloud that attacks with lightning and claws.',
      'Runtime check: no Tier 3 spell artifact exists; outdoor-only cloud-elemental summoning is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragoneyerune': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-02): DRAGONEYE RUNE (docs/dnd35e/corpus/compendium/spells/D/Dragoneye Rune.md; Sor/Wiz 2 Universal, V/S, 1 std, Touch, Permanent, None, SR No): inscribe invisible rune that can be tracked across distance and senses when someone touches the marked object.',
      'Runtime check: no Tier 3 spell artifact exists; permanent object-tracking sensor rune is unmodeled. No live cast test exists.'
    ]
  }
};

const SPELLS_F03_03: Record<string, Spec> = {
  'spells:dragonmarkbeast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARK BEAST (docs/dnd35e/corpus/compendium/spells/D/Dragonmark Beast.md; Rgr 2 / Drd 2 Transmutation, V/S, 1 std, Close, 1 min/level, Fort negates, SR Yes): grants target animal a minor dragonmark ability and bonus HP.',
      'Runtime check: no Tier 3 spell artifact exists; granting dragonmark abilities to animal targets is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonmarkdemesne': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARK DEMESNE (docs/dnd35e/corpus/compendium/spells/D/Dragonmark Demesne.md; Sor/Wiz 3 Abjuration, V/S, 10 min, 0 ft, 24 hours, None, SR No): protects a structure against scrying and divination matching house dragonmark.',
      'Runtime check: no Tier 3 spell artifact exists; structure-anchored divination ward is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonmarkedweapon': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARKED WEAPON (docs/dnd35e/corpus/compendium/spells/D/Dragonmarked Weapon.md; Pal 1 / Clr 1 Transmutation, V/S, 1 std, Touch, 1 min/level, Fort negates, SR No): grants weapon +1 enhancement and special bane bonus against creatures opposing dragonmark house.',
      'Runtime check: no Tier 3 spell artifact exists; dragonmark-keyed bane weapon enchantment is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonmarkedweapongreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARKED WEAPON, GREATER (docs/dnd35e/corpus/compendium/spells/D/Dragonmarked Weapon Greater.md; Dragonmarked 151 Transmutation): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:dragonmarkshield': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARK SHIELD (docs/dnd35e/corpus/compendium/spells/D/Dragonmark Shield.md; Dragonmarked 151 Abjuration): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:dragonmarksymbol': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARK SYMBOL (docs/dnd35e/corpus/compendium/spells/D/Dragonmark Symbol.md; Sor/Wiz 4 Abjuration, V/S/M, 10 min, 0 ft, Permanent, None, SR No): inscribes invisible dragonmark symbol that alerts house members when breached.',
      'Runtime check: no Tier 3 spell artifact exists; permanent faction-keyed warning ward is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonmarkwhip': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:attack-resolution'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARK WHIP (docs/dnd35e/corpus/compendium/spells/D/Dragonmark Whip.md; Sor/Wiz 2 Evocation, V/S, 1 std, Personal, 1 min/level, None, SR Yes): creates whip of energy extending from dragonmark that can grapple and trip.',
      'Runtime check: no Tier 3 spell artifact exists; energy whip weapon conjuration with grapple/trip riders is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonmarkwhipgreater': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DRAGONMARK WHIP, GREATER (docs/dnd35e/corpus/compendium/spells/D/Dragonmark Whip Greater.md; Dragonmarked 151 Evocation): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:dragonradar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DRAGON RADAR (docs/dnd35e/corpus/compendium/spells/D/Dragon Radar.md; Sor/Wiz 3 Divination, V/S, 1 std, Personal, 10 min/level, None, SR No): detects distance and direction of all dragons within 1 mile/level.',
      'Runtime check: no Tier 3 spell artifact exists; macro dragon-type sensor radar is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dragonshape': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'composition:declarative-effects', 'state:stat-dag-projection'],
    ev: [
      'First review (lane spells-f03-03): DRAGONSHAPE (docs/dnd35e/corpus/compendium/spells/D/Dragonshape.md; Sor/Wiz 9 Transmutation (Polymorph), V/S, 1 swift action, Personal, 1 rd/level, None, SR No): assumes form and abilities of mature adult red dragon, gaining 150 temporary hit points.',
      'Runtime check: no Tier 3 spell artifact exists; full adult red dragon polymorph body overlay with 150 temp HP requires composition of template and stat projection primitives. No live cast test exists.'
    ]
  },
  'spells:dragonshapeleast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'composition:declarative-effects'],
    ev: [
      'First review (lane spells-f03-03): DRAGONSHAPE, LEAST (docs/dnd35e/corpus/compendium/spells/D/Dragonshape Least.md; Sor/Wiz 3 Transmutation (Polymorph), V/S, 1 swift action, Personal, 1 rd/level, None, SR No): assumes form of very young dragon with 30 temp HP.',
      'Runtime check: no Tier 3 spell artifact exists; juvenile dragon polymorph overlay requires template composition. No live cast test exists.'
    ]
  },
  'spells:dragonshapelesser': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'composition:declarative-effects'],
    ev: [
      'First review (lane spells-f03-03): DRAGONSHAPE, LESSER (docs/dnd35e/corpus/compendium/spells/D/Dragonshape Lesser.md; Sor/Wiz 6 Transmutation (Polymorph), V/S, 1 swift action, Personal, 1 rd/level, None, SR No): assumes form of young adult dragon with 70 temp HP.',
      'Runtime check: no Tier 3 spell artifact exists; young adult dragon polymorph overlay requires template composition. No live cast test exists.'
    ]
  },
  'spells:dragonsight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DRAGONSIGHT (docs/dnd35e/corpus/compendium/spells/D/Dragonsight.md; Sor/Wiz 5 Transmutation, V/S, 1 std, Personal, 1 hr/level, None, SR No): grants darkvision 120 ft, low-light vision (4x normal), and blindsense 60 ft.',
      'Runtime check: no Tier 3 spell artifact exists; combined quad low-light, 120-ft darkvision, and blindsense requires senses composition. No live cast test exists.'
    ]
  },
  'spells:dragonskin': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f03-03): DRAGONSKIN (docs/dnd35e/corpus/compendium/spells/D/Dragonskin.md; Sor/Wiz 3 Transmutation, V/S/M, 1 std, Personal, 10 min/level, None, SR No): grants +4 enhancement to natural armor and energy resistance 10 to chosen dragon energy type.',
      'Runtime check: no Tier 3 spell artifact exists; combined natural armor enhancement and energy resistance requires stat bundle composition. No live cast test exists.'
    ]
  },
  'spells:dragonwise': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DRAGONWISE (docs/dnd35e/corpus/compendium/spells/D/Dragonwise.md; Dragons of Faerun 114 Divination): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:drainsoul': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DRAIN SOUL (docs/dnd35e/corpus/compendium/spells/D/Drain Soul.md; Sor/Wiz 7 Necromancy [Evil], V/S, 1 std, Close, Instantaneous, Fort negates, SR Yes): deals 1d4 Con drain and traps soul in dark gem.',
      'Runtime check: no Tier 3 spell artifact exists; permanent Constitution drain and soul-capturing gem container are unmodeled. No live cast test exists.'
    ]
  },
  'spells:drawforththeoakspirit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-03): DRAW FORTH THE OAK SPIRIT (docs/dnd35e/corpus/compendium/spells/D/Draw Forth the Oak Spirit.md; Drd 6 Conjuration (Calling), V/S/DF, 1 round, Touch oak tree, 1 hr/level, None, SR No): calls nature spirit from living oak to advise caster or fight as treant.',
      'Runtime check: no Tier 3 spell artifact exists; tree-anchored spirit calling is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drawingoutthevoid': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DRAWING OUT THE VOID (docs/dnd35e/corpus/compendium/spells/D/Drawing Out the Void.md; Shugenja 0 (Void) Divination, V/S/DF/XP, 1 std, Touch, Instantaneous, None, SR Yes): reveals active magical effects and sentience/Void feats on touched target.',
      'Runtime check: no Tier 3 spell artifact exists; touch diagnostic inspecting lowest-CL active effect and Void feats is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drawingthevoid': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'progression:resource-pools-class-features'],
    ev: [
      'First review (lane spells-f03-03): DRAWING THE VOID (docs/dnd35e/corpus/compendium/spells/D/Drawing the Void.md; Void 2 Evocation, S/DF, 1 std, Personal, Instantaneous, None, SR No): obtains 1 additional Void point up to double normal maximum (file also embeds trailing Drawmij text).',
      'Runtime check: no Tier 3 spell artifact exists; Void point resource pool expansion is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drawmijsinstantsummons': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'inventory:equipment'],
    ev: [
      'First review (lane spells-f03-03): DRAWMIJ’S INSTANT SUMMONS (docs/dnd35e/corpus/compendium/spells/D/Drawmijs_Instant_Summons.md; Sor/Wiz 7 Conjuration (Summoning), V/S/M 1000gp gem, 1 std, See text, Permanent until discharged, None, SR No): inscribe arcane mark on item and summon it across planes by crushing sapphire.',
      'Runtime check: no Tier 3 spell artifact exists; interplanar item summoning from inscribed gemstone focus is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreadblast': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DREAD BLAST (docs/dnd35e/corpus/compendium/spells/D/Dread Blast.md; Sor/Wiz 3 Evocation [Evil], V/S, 1 std, Close, Instantaneous, Reflex half, SR Yes): ray of dark energy deals 1d6/CL (max 10d6) unholy damage.',
      'Runtime check: no Tier 3 spell artifact exists; unholy energy damage ray is unmodeled in spell resolution. No live cast test exists.'
    ]
  },
  'spells:dreadcurseofazathoth': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DREAD CURSE OF AZATHOTH (docs/dnd35e/corpus/compendium/spells/D/Dread Curse of Azathoth.md; Clr 7 / Sor/Wiz 6 Necromancy [Evil], V, 1 std, Close, Instantaneous, Fort negates, SR Yes): permanently drains 1d3 Charisma from target upon uttering the Last Syllable.',
      'Runtime check: no Tier 3 spell artifact exists; verbal-only permanent Charisma drain spell is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreadedformoftheeyetyrant': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DREADED FORM OF THE EYE TYRANT (docs/dnd35e/corpus/compendium/spells/D/Dreaded Form of the Eye Tyrant.md; CM 102 Transmutation): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:dreadword': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DREAD WORD (docs/dnd35e/corpus/compendium/spells/D/Dread Word.md; Clr 3 / Sor/Wiz 3 Evocation [Evil], V, 1 std, Close, Instantaneous, Fort negates, SR Yes): speaks word of pure malevolence dealing 1d3 Charisma damage to target.',
      'Runtime check: no Tier 3 spell artifact exists; single-target Charisma damage evocation is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dream': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'skills:languages'],
    ev: [
      'First review (lane spells-f03-03): DREAM (docs/dnd35e/corpus/compendium/spells/D/Dream.md; Brd 5 / Sor/Wiz 5 Illusion (Phantasm) [Mind-Affecting], V/S, 1 min, Unlimited, See text, None, SR Yes): sends phantasmal messenger into dreams of sleeping creature anywhere on same plane.',
      'Runtime check: no Tier 3 spell artifact exists; inter-actor dream messaging across unlimited distance is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreamcasting': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DREAM CASTING (docs/dnd35e/corpus/compendium/spells/D/Dream Casting.md; Savage Species 65): School is listed as Unknown, description section contains Dream Image text, and multiple foreign spells are jammed into the entry.',
      'Source quality blocker: header corruption, foreign spell contamination, and displaced description prevent reliable mechanic extraction.'
    ]
  },
  'spells:dreamconduit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DREAM CONDUIT (docs/dnd35e/corpus/compendium/spells/D/Dream Conduit.md; Clr 8 / Sor/Wiz 8 Illusion (Phantasm) [Mind-Affecting], V/F, 1 min, Unlimited, See text, Yes, SR Yes): accesses Region of Dreams to project mind and interact with or deliver nondamaging spells to a sleeping target.',
      'Runtime check: no Tier 3 spell artifact exists; dreamscape projection and dream spell delivery are unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreamimage': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DREAM IMAGE (docs/dnd35e/corpus/compendium/spells/D/Dream Image.md; Bastion of Broken Souls 45): Description section contains text of Dream Lock, Mass instead of Dream Image.',
      'Source quality blocker: canonical description of Dream Image is completely absent from its file, displaced by text from another spell.'
    ]
  },
  'spells:dreamingpuppet': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DREAMING PUPPET (docs/dnd35e/corpus/compendium/spells/D/Dreaming Puppet.md; Sor/Wiz 8 Enchantment (Compulsion) [Mind-Affecting], V/S, 1 hour, Unlimited, 1 hr/level, Will negates, SR Yes): takes direct physical control over the body of a sleeping target.',
      'Runtime check: no Tier 3 spell artifact exists; physical body puppet control of sleeping target is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreamlock': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DREAM LOCK (docs/dnd35e/corpus/compendium/spells/D/Dream Lock.md; Brd/Sor/Wiz 2 Enchantment (Charm) [Mind-Affecting], V/S, 1 std, Close, 1 min/level, Will negates, SR Yes): target enters waking dream state, dazed for 1 round, then shaken with opponents gaining concealment.',
      'Runtime check: no Tier 3 spell artifact exists; progressive dazed-then-shaken condition with opponent concealment rider is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreamsight': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DREAM SIGHT (docs/dnd35e/corpus/compendium/spells/D/Dream Sight.md; Clr/Drd/Sor/Wiz 6 Divination, V/S, 1 round, See text, 1 min/level, None, SR No): spirit projects from sleeping body to view surroundings and move freely while asleep.',
      'Runtime check: no Tier 3 spell artifact exists; spirit projection sensor from sleeping body is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreamspirit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:summons-companions'],
    ev: [
      'First review (lane spells-f03-03): DREAM SPIRIT (docs/dnd35e/corpus/compendium/spells/D/Dream Spirit.md; Sor/Wiz 4 Conjuration (Creation), V/S, 1 std, Medium, 1 rd/level, None, SR No): summons multilegged nightmare creature with dream attacks.',
      'Runtime check: no Tier 3 spell artifact exists; dream spirit summon entity is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dreamwalk': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-03): DREAM WALK (docs/dnd35e/corpus/compendium/spells/D/Dream Walk.md; Sor/Wiz 6 Conjuration (Teleportation), V/S, 1 std, Touch, Instantaneous, Will negates, SR Yes): transports target or caster bodily into dreamscape of a nearby sleeping creature.',
      'Runtime check: no Tier 3 spell artifact exists; dreamscape plane traversal is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dridershape': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'creatures:templates', 'state:stat-dag-projection'],
    ev: [
      'First review (lane spells-f03-03): DRIDERSHAPE (docs/dnd35e/corpus/compendium/spells/D/Dridershape.md; Sor/Wiz 5 Transmutation (Polymorph), V/S, 1 swift action, Personal, 1 rd/level, None, SR No): lower body transforms into drider arachnid form, granting +4 natural armor, climb speed, and bite attack with poison.',
      'Runtime check: no Tier 3 spell artifact exists; drider polymorph template overlay with climb speed and poison bite requires template composition. No live cast test exists.'
    ]
  },
  'spells:driftsoftheshalm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:movement-reach', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-03): DRIFTS OF THE SHALM (docs/dnd35e/corpus/compendium/spells/D/Drifts of the Shalm.md; Drd 2 Evocation, V/S/DF, 1 std, Medium 20-ft radius, 1 min/level, None, SR No): deep drifts of snow/leaves impede movement, costing 4 squares per 5 ft moved and concealing terrain.',
      'Runtime check: no Tier 3 spell artifact exists; area terrain movement cost multiplier is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drown': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DROWN (docs/dnd35e/corpus/compendium/spells/D/Drown.md; BoVD 93 / Magic of Faerun 90): Level line is completely omitted from the extraction header.',
      'Source quality blocker: omitting the Level header prevents deterministically identifying which class list or spell slot level governs the spell.'
    ]
  },
  'spells:drownmass': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DROWN, MASS (docs/dnd35e/corpus/compendium/spells/D/Drown Mass.md; Und 61 Conjuration): Range is literal dash `-`, description field states "No description available."',
      'Source quality blocker: range and mechanics are absent from the extraction.'
    ]
  },
  'spells:drownondryland': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'combat:damage-vitality'],
    ev: [
      'First review (lane spells-f03-03): DROWN ON DRY LAND (docs/dnd35e/corpus/compendium/spells/D/Drown on Dry Land.md; Clr/Drd 9 Transmutation, V/S/M, 1 std, Close, 1 rd/level, Fort negates, SR Yes): lungs fill with saltwater, causing progressive drowning rules as if failing to hold breath.',
      'Runtime check: no Tier 3 spell artifact exists; suffocation/drowning state progression on dry land is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drownthespirit': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'abilities:ability-scores-hp', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DROWN THE SPIRIT (docs/dnd35e/corpus/compendium/spells/D/Drown the Spirit.md; Clr 4 Necromancy, V/S, 1 std, Touch, Instantaneous, Fort negates, SR Yes): suppresses internal element in target, dealing 1d6 ability damage to an ability score tied to opposing element.',
      'Runtime check: no Tier 3 spell artifact exists; elemental-inversion ability damage touch attack is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drugresistance': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:immunities-resistances'],
    ev: [
      'First review (lane spells-f03-03): DRUG RESISTANCE (docs/dnd35e/corpus/compendium/spells/D/Drug Resistance.md; Sor/Wiz 1 Enchantment, V/S/DF, 1 std, Touch, 1 hr/level, Fort negates, SR Yes): recipient becomes immune to addiction and overdose effects of drugs.',
      'Runtime check: no Tier 3 spell artifact exists; drug addiction immunity condition tag is unmodeled. No live cast test exists.'
    ]
  },
  'spells:druidgrove': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'magic:spell-duration-components'],
    ev: [
      'First review (lane spells-f03-03): DRUID GROVE (docs/dnd35e/corpus/compendium/spells/D/Druid Grove.md; Drd 5 Transmutation, V/S/DF, 10 min, Close, 1 year, None, SR No): reshapes living tree to store a 3rd-level or lower spell triggered when specific conditions are met.',
      'Runtime check: no Tier 3 spell artifact exists; contingent tree spell-storing anchor is unmodeled. No live cast test exists.'
    ]
  },
  'spells:drumsofwar': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-03): DRUMS OF WAR (docs/dnd35e/corpus/compendium/spells/D/Drums of War.md; Brd 4 Enchantment (Compulsion) [Mind-Affecting], V/S, 1 round, Medium, 1 min/level, None, SR Yes): drumbeats cause all enemies in area to take -2 morale penalty on attacks, damage, and saves.',
      'Runtime check: no Tier 3 spell artifact exists; sonic bardic compulsion aura applying -2 morale penalty to enemies is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dry': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'composition:declarative-effects'],
    ev: [
      'First review (lane spells-f03-03): DRY (docs/dnd35e/corpus/compendium/spells/D/Dry.md; Sor/Wiz 0 Transmutation, V/S, 1 std, Touch, Instantaneous, Will negates, SR Yes): instantly dries one wet creature or object, removing water-based vulnerability or dampness penalties.',
      'Runtime check: no Tier 3 spell artifact exists; instantaneous wet status removal cantrip is unmodeled. No live cast test exists.'
    ]
  },
  'spells:duelward': {
    readiness: 'source-blocked',
    fams: ['magic:spellcasting'],
    ev: [
      'First review (lane spells-f03-03): DUELWARD (docs/dnd35e/corpus/compendium/spells/D/Duelward.md; CArc 104 Abjuration): description field states "No description available."',
      'Source quality blocker: canonical description and mechanics are absent from the extraction.'
    ]
  },
  'spells:dunetomb': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:conditions', 'spatial:movement-reach'],
    ev: [
      'First review (lane spells-f03-03): DUNE TOMB (docs/dnd35e/corpus/compendium/spells/D/Dune Tomb.md; Sand 115 Abjuration, V/S/DF, 1 std, Long, 1 rd/level, Will negates, SR Yes): sand dune draws target beneath surface, immobilizing and suffocating it.',
      'Runtime check: no Tier 3 spell artifact exists; sand immersion immobilize and suffocation trap is unmodeled. No live cast test exists.'
    ]
  },
  'spells:durability': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'console:structural-durability-maintenance'],
    ev: [
      'First review (lane spells-f03-03): DURABILITY (docs/dnd35e/corpus/compendium/spells/D/Durability.md; Sor/Wiz 2 Transmutation, V/S, 1 std, Touch, 1 hr/level, Fort negates, SR Yes): single object gains hardness of 10 without changing weight or appearance.',
      'Runtime check: no Tier 3 spell artifact exists; temporary hardness override buff on attended/unattended items requires durability primitives. No live cast test exists.'
    ]
  },
  'spells:dusk': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    ev: [
      'First review (lane spells-f03-03): DUSK (docs/dnd35e/corpus/compendium/spells/D/Dusk.md; Brd 1 / Sor/Wiz 1 Transmutation, V/S, 1 std, 100 ft, 1 hr/level, None, SR No): lowers ambient lighting in 100-ft area to shadowy illumination.',
      'Runtime check: no Tier 3 spell artifact exists; wide-area ambient light level reduction is unmodeled. No live cast test exists.'
    ]
  },
  'spells:duststorm': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'spatial:senses-cover-stealth', 'magic:spell-aoe'],
    ev: [
      'First review (lane spells-f03-03): DUST STORM (docs/dnd35e/corpus/compendium/spells/D/Dust Storm.md; Drd 3 Conjuration (Creation), V/S/DF, 1 std, Medium 20-ft radius spread, 1 rd/level, No, SR No): whirling dust obscures vision, grants concealment, and forces Fortitude save vs choking.',
      'Runtime check: no Tier 3 spell artifact exists; blinding dust storm zone with concealment and choking checks is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dusttodust': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:damage-vitality', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DUST TO DUST (docs/dnd35e/corpus/compendium/spells/D/Dust to Dust.md; Clr 7 Transmutation, V/S/DF, 1 std, Close ranged touch ray, Instantaneous, Fort partial, SR Yes): golden ray disintegrates undead, dealing 1d6/CL (max 20d6) damage or destroys on failed Fort save.',
      'Runtime check: no Tier 3 spell artifact exists; ranged touch ray dealing heavy destruction damage specifically against undead targets is unmodeled. No live cast test exists.'
    ]
  },
  'spells:dwarvenconstitution': {
    readiness: 'composition-required',
    fams: ['magic:spellcasting', 'combat:saving-throws'],
    ev: [
      'First review (lane spells-f03-03): DWARVEN CONSTITUTION (docs/dnd35e/corpus/compendium/spells/D/Dwarven Constitution.md; Clr 2 Transmutation, V/S/DF, 1 std, Touch, 1 hr/level, None, SR No): grants non-dwarf recipient dwarf racial bonus (+2) on saving throws against poison and spells.',
      'Runtime check: no Tier 3 spell artifact exists; granting racial saving throw traits to non-racial targets is unmodeled. No live cast test exists.'
    ]
  }
};

emitLane('spells-f03-02', SPELLS_F03_02);
emitLane('spells-f03-03', SPELLS_F03_03);
