import fs from 'node:fs';

interface InputRow {
  entryId: string;
  title: string;
  sourcePath: string;
  sourceBlob: string | null;
  sourceQuality: string;
  presence: string;
  gameArtifacts: Array<{ artifactId: string; artifactPath: string; matchKind: string }>;
}

const fpMap: Record<string, string> = JSON.parse(
  fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')
);
const inv = JSON.parse(fs.readFileSync('docs/dnd35e/corpus/catalogue/audit/inventory.json', 'utf8'));
const globalFp: string = inv.runtimeFingerprint;
if (!globalFp || globalFp.length < 16) {
  throw new Error('Missing valid inv.runtimeFingerprint');
}

const gaps = [
  ...fs.readFileSync('docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl', 'utf8').trim().split('\n'),
  ...fs.readFileSync('docs/dnd35e/corpus/catalogue/audit/gaps-console.jsonl', 'utf8').trim().split('\n')
].map((l) => JSON.parse(l) as { gapId: string });
const validGaps = new Set(gaps.map((g) => g.gapId));

interface RowSpec {
  families: string[];
  readiness:
    | 'verified-implemented'
    | 'declared-only'
    | 'authorable-now'
    | 'composition-required'
    | 'cartridge-primitive-missing'
    | 'console-primitive-missing'
    | 'source-blocked'
    | 'reference-only';
  gaps?: string[];
  evidence: string[];
  confidence?: 'high' | 'medium' | 'low';
}

function buildPatch(laneName: string, specs: Record<string, RowSpec>): void {
  const inputRows: InputRow[] = fs
    .readFileSync(`.staging/lanes/${laneName}.input.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as InputRow);

  const outLines: string[] = [];
  for (const row of inputRows) {
    const spec = specs[row.entryId];
    if (!spec) throw new Error(`Missing spec for ${laneName}: ${row.entryId}`);
    for (const f of spec.families) {
      if (!fpMap[f]) throw new Error(`Unknown family ${f} on ${row.entryId}`);
    }
    const primitiveGapIds = spec.gaps ?? [];
    for (const g of primitiveGapIds) {
      if (!validGaps.has(g)) throw new Error(`Unknown gap ${g} on ${row.entryId}`);
    }
    if (
      (spec.readiness === 'cartridge-primitive-missing' || spec.readiness === 'console-primitive-missing') &&
      primitiveGapIds.length === 0
    ) {
      throw new Error(`Primitive-missing readiness requires gapId on ${row.entryId}`);
    }
    const fps = spec.families.map((f) => fpMap[f]);
    const reviewedRuntimeFingerprint = Array.from(new Set(fps)).join(',') || globalFp;

    outLines.push(
      JSON.stringify({
        entryId: row.entryId,
        mechanicFamilies: spec.families,
        readiness: spec.readiness,
        reviewedSourceBlob: row.sourceBlob,
        reviewedRuntimeFingerprint,
        primitiveGapIds,
        evidence: spec.evidence,
        confidence: spec.confidence ?? 'high',
        reviewStatus: 'complete'
      })
    );
  }
  if (outLines.length !== inputRows.length) {
    throw new Error(`Length mismatch for ${laneName}`);
  }
  fs.writeFileSync(`docs/dnd35e/corpus/catalogue/audit/lane-patches/${laneName}.jsonl`, `${outLines.join('\n')}\n`);
  console.log(`Wrote ${outLines.length} rows -> lane-patches/${laneName}.jsonl`);
}

const f02Specs: Record<string, RowSpec> = {
  'spells:ceruleanhail': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CERULEAN HAIL (docs/dnd35e/corpus/compendium/spells/C/Cerulean Hail.md; Wizard 5 Conjuration, Medium, 20-ft spread, 1 rd, Reflex half & special, SR no): rains hailstones for 1d6/CL (max 15d6) split evenly between cold and bludgeoning to creatures and structures, plus creatures <=10 HD coming within 60 ft must save Will or be panicked 1d4 rd.',
      'Runtime check: no Tier 3 spell artifact exists; split 50/50 dual-type (cold + bludgeoning) structure/creature damage plus secondary 60-ft proximity panic aura for <=10 HD creatures over 1 round cannot be authored in `DnD35SpellDefinitionSchema`. No live cast test exists.'
    ]
  },
  'spells:ceruleanshock': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'spatial:movement-reach'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CERULEAN SHOCK (docs/dnd35e/corpus/compendium/spells/C/Cerulean Shock.md; Wizard 2 Evocation [Electricity], Close, 1 creature, 1 rd/level (D) or until discharged, Fort half, SR yes): static charge triggers when target leaves its square or touches someone/something, dealing 2d6 + 2d6/4 CL electricity to target (and touched entity).',
      'Runtime check: no Tier 3 spell artifact exists; movement-triggered square-exit discharge and mutual touch-conductor damage propagation are unmodeled in `spell_cast_resolver.ts`. No live cast test exists.'
    ]
  },
  'spells:chaavslaugh': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:saving-throws', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHAAV\'S LAUGH (docs/dnd35e/corpus/compendium/spells/C/Chaav\'s Laugh.md; Clr 5 Enchantment [Good, Mind-Affecting], V, 40-ft spread centered on you, 1 min/level, Will negates, SR yes): audible laugh grants good creatures +2 morale atk & fear saves plus 1d8+CL (max +20) temp HP while evil creatures failing Will take -2 morale atk & fear saves.',
      'Runtime check: no Tier 3 spell artifact exists; fixed 40-ft caster-centered spread combining deafness gating, alignment-split beneficial/harmful resolution, and temporary HP in one cast exceeds current schema/resolver contracts. No live cast test exists.'
    ]
  },
  'spells:chaincontingency': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHAIN CONTINGENCY (docs/dnd35e/corpus/compendium/spells/C/Chain Contingency.md; Evocation, V/S): missing Level list, Range `--`, Spell Resistance `---`, and Description states `No description available.`.',
      'Source quality blocker: no contingency trigger/companion-spell rules survive in the extraction.'
    ]
  },
  'spells:chaindispel': {
    families: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'magic:spell-targeting'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHAIN DISPEL (docs/dnd35e/corpus/compendium/spells/C/Chain Dispel.md; Clr/Sor/Wiz 8 Abjuration, Close, >=1 creatures <=30 ft apart, Instantaneous, None, SR no): applies targeted dispel magic to multiple clustered targets with CL bonus capped at +25.',
      'Runtime check: no Tier 3 spell artifact exists; `multi_creature` `maxClusterSpanFt: 30` target selection is declared only in `DnD35SpellTargetingSchema` and unimplemented in `enumerateSpellTargets` (`src/rulesets/dnd35e/magic/target_category_filter.ts`), leaving cluster multi-target dispel unimplemented. No live cast test exists.'
    ]
  },
  'spells:chainlightning': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'declared-only',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHAIN LIGHTNING (docs/dnd35e/corpus/compendium/spells/C/Chain Lightning.md; Sor/Wiz 6 Evocation [Electricity], F, Long, Instantaneous, Ref half, SR yes): 1d6/CL (max 20d6) primary + up to CL (max 20) secondary targets <=30 ft taking half primary dice rounded down; focus of hair + amber/glass + silver pins.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/chain_lightning.json` declares primary/secondary damage units, but omits `maxTargetsScaling` (CL cap 20), `maxClusterSpanFt: 30`, secondary-target enumeration, rounded-down half-dice odd-CL parity, and focus item enforcement (`cartridge:spell-material-focus-enforcement`). Zero live cast tests exist.'
    ]
  },
  'spells:chainmissile': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHAIN MISSILE (docs/dnd35e/corpus/compendium/spells/C/Chain Missile.md; Sor/Wiz 3 Evocation [Force], Long, primary + 1 creature/2 CL <=30 ft, Instantaneous, None, SR yes): fires 1 missile/2 CL (max 10) at primary for 1d4+1 force each, then ricochets missiles to up to missile-count secondary creatures.',
      'Runtime check: no Tier 3 spell artifact exists; primary-to-secondary missile ricochet splitting within 30 ft and `multi_creature` cluster targeting (`target_category_filter.ts`) are unimplemented. No live cast test exists.'
    ]
  },
  'spells:chainofchaos': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHAIN OF CHAOS (docs/dnd35e/corpus/compendium/spells/C/Chain of Chaos.md; Clr 8 Enchantment [Mind-Affecting], Touch, 1 day/5 CL propagation, Will negates, SR yes): melee touch inflicts permanent confusion (insanity) that spreads by contact/melee touch from infected victims to new targets.',
      'Runtime check: no Tier 3 spell artifact exists; contagious touch-spread condition propagation with per-cast save immunity and contagious duration decay (`1 day / 5 CL`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:chainofeyes': {
    families: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHAIN OF EYES (docs/dnd35e/corpus/compendium/spells/C/Chain of Eyes.md; Sor/Wiz 2 / Clr 3 / Drd 4 Divination, Touch, 1 hr/level, Will negates, SR yes): transfers visual scrying sensor through touched host and spreads to creatures it physically contacts with free-action sensor switching.',
      'Runtime check: no Tier 3 spell artifact exists; remote entity vision-perspective hijacking and contact-based sensor hopping are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chainofsorrow': {
    families: ['magic:spellcasting', 'magic:spell-duration-components', 'combat:damage-vitality', 'combat:saving-throws'],
    readiness: 'composition-required',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHAIN OF SORROW (docs/dnd35e/corpus/compendium/spells/C/Chain of Sorrow.md; Corrupt 7 Necromancy [Evil], V/S/F/Corrupt (2d4 Cha damage), Close, Will half, SR yes): 2d10 Cha drain chaining from failed save to first friend/ally touched up to CL targets.',
      'Runtime check: no Tier 3 spell artifact exists; `corrupt` caster-cost 2d4 Cha damage timing alongside ally-touch contagion chain (`up to CL targets`) and focus enforcement (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chainsofcommand': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHAINS OF COMMAND (docs/dnd35e/corpus/compendium/spells/C/Chains of Command.md; Divination [Lawful]): omits spell Level list, merges text into Duration, leaves SR as `---`, and sets Description to `No description available.`.',
      'Source quality blocker: class levels and Spell Resistance are missing while Description is `No description available.`.'
    ]
  },
  'spells:chainsofcommandlesser': {
    families: ['magic:spellcasting', 'skills:leadership-and-command-authority'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHAINS OF COMMAND, LESSER (docs/dnd35e/corpus/compendium/spells/C/Chains of Command Lesser.md; Clr 4 Divination [Lawful], 1 rd, Current plane, 1 min/level, Will harmless, SR no): creates plane-wide two-way language-independent telepathic link to one lower-ranked organization subordinate.',
      'Runtime check: no Tier 3 spell artifact exists; organizational rank hierarchy lookup and planar two-way telepathic communication links are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chainsofwater': {
    families: ['magic:spellcasting', 'combat:combat-maneuvers', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHAINS OF WATER (docs/dnd35e/corpus/compendium/spells/C/Chains of Water.md; Drd 4 Transmutation [Water], F, Close, Large or smaller creature, 1 rd/level, Ref negates, SR yes): animates nearby water focus (tub-sized) to grapple and pin target until target wins grapple check vs caster BAB.',
      'Runtime check: no Tier 3 spell artifact exists; environmental water-source proximity focus checks (`cartridge:spell-material-focus-enforcement`) and ongoing pinned-condition escape check vs caster BAB are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chalkboard': {
    families: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    gaps: ['cartridge:concentration-maintenance-damage-pipeline', 'cartridge:spell-created-cover-geometry-and-total-cover-thresholds'],
    evidence: [
      'First review (lane spells-f01-02): CHALKBOARD (docs/dnd35e/corpus/compendium/spells/C/Chalkboard.md; Sor/Wiz 0 Illusion (Figment), Close, Concentration + 1 rd/level, Will disbelief, SR no): summons floating 1-to-10-ft opaque chalkboard movable as free action on concentration and granting cover behind it. Note: source appends unrelated `Champion of Kord` spell block after Material Component.',
      'Runtime check: no Tier 3 spell artifact exists; movable illusory cover planes (`cartridge:spell-created-cover-geometry-and-total-cover-thresholds`) and concentration maintenance (`cartridge:concentration-maintenance-damage-pipeline`) are unimplemented. No live cast test exists.'
    ]
  },
  'spells:changeself': {
    families: ['magic:spellcasting', 'creatures:summons-companions', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:summon-composition-live-verification', 'cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHANGE SELF (docs/dnd35e/corpus/compendium/spells/C/Change Self.md; Drd 7, Unknown school, 1 rd, Touch, 1 hr/level): mislabeled extraction carrying PHB 3.0 *Changestaff* mechanics (turns specially prepared 28-day cured ash/oak/yew quarterstaff focus into Huge treant-like ally, destroying staff if reduced <=0 HP).',
      'Runtime check: no Tier 3 spell artifact exists; focus-to-summoned-treant transformation, prepared-staff focus validation (`cartridge:spell-material-focus-enforcement`), and live summon control (`cartridge:summon-composition-live-verification`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:changestaff': {
    families: ['magic:spellcasting', 'creatures:summons-companions', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:summon-composition-live-verification', 'cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHANGESTAFF (docs/dnd35e/corpus/compendium/spells/C/Changestaff.md; Drd 7 Transmutation, V/S/F, 1 rd, Touch, 1 hr/level): transforms a 28-day cured ash/oak/yew quarterstaff focus into a Huge treant-like ally that returns to full strength between casts unless destroyed at <=0 HP.',
      'Runtime check: no Tier 3 spell artifact exists; focus-bound treant transformation destroying the physical quarterstaff item on 0 HP plus focus preparation enforcement (`cartridge:spell-material-focus-enforcement`, `cartridge:summon-composition-live-verification`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:changestones': {
    families: ['magic:spellcasting', 'creatures:summons-companions', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:summon-composition-live-verification', 'cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHANGESTONES (docs/dnd35e/corpus/compendium/spells/C/Changestones.md; Drd/Sor/Wiz 7 Transmutation, V/S/F, 1 full rd, Touch, 1 hr/level): transforms prepared stones into obedient stone-born lith creatures lacking true lith psi-powers, destroying stones reduced <=0 HP.',
      'Runtime check: no Tier 3 spell artifact exists; item-consuming stone-to-lith summon lifecycle (`cartridge:summon-composition-live-verification`) and prepared-stone focus enforcement (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelcelestial': {
    families: ['magic:spellcasting', 'creatures:summons-companions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL CELESTIAL (docs/dnd35e/corpus/compendium/spells/C/Channel Celestial.md; Sanctified 7 Transmutation [Good], V/DF/Abstinence/Sacrifice, Touch, 10 min/level): lets caster host a present willing <=12 HD celestial in their body using Book of Exalted Deeds Celestial Channeling rules.',
      'Runtime check: no Tier 3 spell artifact exists; Celestial Channeling vessel merge, Abstinence week/24-hour prerequisite checks, and `Sacrifice` timing are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channeleddivinehealth': {
    families: ['magic:spellcasting', 'combat:action-economy', 'combat:damage-vitality'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-02): CHANNELED DIVINE HEALTH (docs/dnd35e/corpus/compendium/spells/C/Channeled Divine Health.md; Clr 4 Conjuration (Healing), See text cast time & range, Will harmless, SR yes harmless): variable channeling action (swift = touch 1d8; standard = close 1d8+CL; full-round = close 2d8+CL; 2 rd = medium 4d8+CL+status cures), inverting vs undead.',
      'Runtime check: no Tier 3 spell artifact exists; `DnD35SpellDefinitionSchema` requires fixed `castingTime` / `range` and cannot model progressive multi-round channeling chosen dynamically (`cartridge:action-taxonomy-orchestrator`). No live cast test exists.'
    ]
  },
  'spells:channeleddivineshield': {
    families: ['magic:spellcasting', 'combat:action-economy', 'combat:immunities-resistances'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-02): CHANNELED DIVINE SHIELD (docs/dnd35e/corpus/compendium/spells/C/Channeled Divine Shield.md; Clr 3 Abjuration, Personal, 1 rd/level): grants DR 2/evil (swift), 5/evil (standard), 8/evil (full-round), or 10/evil (2 rounds) without pre-declaring total casting time.',
      'Runtime check: no Tier 3 spell artifact exists; dynamic progressive multi-round channeling time (`cartridge:action-taxonomy-orchestrator`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:channeledlifetheft': {
    families: ['magic:spellcasting', 'combat:action-economy', 'combat:conditions', 'combat:damage-vitality'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-02): CHANNELED LIFETHEFT (docs/dnd35e/corpus/compendium/spells/C/Channeled Lifetheft.md; Sor/Wiz 5 Necromancy, Close, Instantaneous, None, SR yes): variable channeling time (swift: fatigued + 5 temp HP; standard: fatigued + 5d4 dmg + 5+dmg temp HP; full-round: exhausted + 5d4 dmg + temp HP; 2 rd: more targets/exhaustion).',
      'Runtime check: no Tier 3 spell artifact exists; progressive variable casting-time channeling (`cartridge:action-taxonomy-orchestrator`) plus dynamic damage-fed temporary HP are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channeledpyroblast': {
    families: ['magic:spellcasting', 'combat:action-economy', 'magic:spell-aoe', 'combat:damage-vitality'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-02): CHANNELED PYROBLAST (docs/dnd35e/corpus/compendium/spells/C/Channeled Pyroblast.md; Duskblade/Sor/Wiz 4, Medium, Ref half, SR yes): scales single/10-ft/15-ft/20-ft spread and d4/2 CL .. d10/CL (max 10 dice) across swift, standard, full-round, or 2-round channeling.',
      'Runtime check: no Tier 3 spell artifact exists; variable progressive casting-time channeling (`cartridge:action-taxonomy-orchestrator`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:channeledpyroburst': {
    families: ['magic:spellcasting', 'combat:action-economy', 'magic:spell-aoe', 'combat:damage-vitality'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-02): CHANNELED PYROBURST (docs/dnd35e/corpus/compendium/spells/C/CHANNELED PYROBURST.md; Duskblade/Sor/Wiz 4 Evocation [Fire], Medium, Ref half, SR yes): SRD extraction of PHB II *Channeled Pyroburst* scaling single/spread radius and 1d4/2 CL..1d10/CL across swift/standard/full-round/2-round channeling.',
      'Runtime check: no Tier 3 spell artifact exists; dynamic progressive multi-round channeling time (`cartridge:action-taxonomy-orchestrator`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:channeledsoundblast': {
    families: ['magic:spellcasting', 'combat:action-economy', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-02): CHANNELED SOUND BLAST (docs/dnd35e/corpus/compendium/spells/C/Channeled Sound Blast.md; Brd/Sor/Wiz 5 Evocation [Sonic], Fort partial, SR yes): variable channeling scales 15-ft/30-ft cone (d4/2 CL, d6/CL, d8/CL) or 60-ft spread with permanent deafness (2 rd, d10/CL, caster excluded).',
      'Runtime check: no Tier 3 spell artifact exists; progressive variable casting time (`cartridge:action-taxonomy-orchestrator`) and variable cone-vs-spread scaling are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelgreatercelestial': {
    families: ['magic:spellcasting', 'creatures:summons-companions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL GREATER CELESTIAL (docs/dnd35e/corpus/compendium/spells/C/Channel Greater Celestial.md; Sanctified 9 Transmutation [Good], V/DF/Abstinence/Sacrifice 1d6 Str+Dex dmg): as Channel Celestial up to 24 HD celestial.',
      'Runtime check: no Tier 3 spell artifact exists; Celestial Channeling possession/merge, 1-week Abstinence prerequisite, and sanctified dual-ability Sacrifice cost are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelstench': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL STENCH (docs/dnd35e/corpus/compendium/spells/C/Channel Stench.md; Ill Winds 1 Conjuration [Air], 15 ft, Duration Instantaneous, Fort negates, SR no): expels 15-ft cone of stench; breathing <5 HD creatures are nauseated 1d6 rd on fail or sickened 1d6 rd on save. Note: extraction appends full `Channel the Dragon` and `Channel the Mishtai` spell blocks inside Description.',
      'Runtime check: no Tier 3 spell artifact exists; differing save-fail (`nauseated`) vs save-success (`sickened`) condition units with breathing-trait check and <5 HD immunity are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelthedragon': {
    families: ['magic:spellcasting', 'combat:special-attacks-breath', 'combat:immunities-resistances', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL THE DRAGON (docs/dnd35e/corpus/compendium/spells/C/Channel the Dragon.md; Wu Jen 7 Transmutation, 1 full rd, Personal, 1 rd/level): choose one of five dragon-element modes granting both a 15-ft cone breath weapon (7d6 fire/cold/acid or slow/paralysis, 1d4 rd recharge, no SR) and defensive trait (DR 5/adamantine or Resist 30).',
      'Runtime check: no Tier 3 spell artifact exists; while `grant_breath_weapon` exists in `spell_system.types.ts`, paired defensive+breath element choice at cast time (`DR 5/adamantine` vs `Resist 30`) and standard-action breath discharge are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelthemishtai': {
    families: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL THE MISHTAI (docs/dnd35e/corpus/compendium/spells/C/CHANNEL_THE_MISHTAI.md; Sor/Wiz 2 Necromancy [Incarnum], V/S/Essentia, 1 rd, Touch, Int/Wis/Cha >=5, 1 min +1 min/essentia, Will negates, SR yes): randomly rolls 1d6 (1d10 for skarn/rilkan) on 10-entry Mishtai spirit table applying mixed buffs/penalties/extra abilities.',
      'Runtime check: no Tier 3 spell artifact exists; random table-driven spirit possession (`1d6` vs `1d10` by race tag) and incarnum essentia investment duration scaling are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelthemishtaigreater': {
    families: ['magic:spellcasting', 'state:stat-dag-projection', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL THE MISHTAI, GREATER (docs/dnd35e/corpus/compendium/spells/C/Channel the Mishtai Greater.md; Sor/Wiz 6 Necromancy [Incarnum], Touch, 1 hr +1 hr/essentia): chooses specific Mishtai spirit from table (1-6, or 1-10 for rilkan/skarn) with 1-week per-spirit cooldown.',
      'Runtime check: no Tier 3 spell artifact exists; modal spirit-table selection, skarn/rilkan expanded choice, essentia duration scaling, and 1-week per-spirit cooldown tracking are unmodeled. No live cast test exists.'
    ]
  },
  'spells:channelthevoid': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHANNEL THE VOID (docs/dnd35e/corpus/compendium/spells/C/Channel the Void.md; Necromancy 5, M/DF): Duration header merges rule text while cutting off `Material-`, Spell Resistance is `---`, and Description is `No description available.`.',
      'Source quality blocker: Spell Resistance and Material component text are truncated/missing (`No description available.`).'
    ]
  },
  'spells:chantofthoth': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHANT OF THOTH (docs/dnd35e/corpus/compendium/spells/C/Chant of Thoth.md; Clr 3 Transmutation): page Save/SR (`Will partial`/`Yes`) and entire `## Description` are overwritten by *Chaos Hammer* text, contradicting the Int-check bonus blurb in Duration.',
      'Source quality blocker: corrupted by concatenated/overwritten *Chaos Hammer* Description, Save, and SR.'
    ]
  },
  'spells:chaoshammer': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-02): CHAOS HAMMER (docs/dnd35e/corpus/compendium/spells/C/Chaos Hammer.md; Chaos/Clr 4 Evocation [Chaotic], Medium, 20-ft burst, Will partial, SR yes): 1d8/2 CL (max 5d8) to lawful (1d6/CL max 10d6 to lawful outsiders) + slow 1d6 rd, half damage + no slow to neutral, immune chaotic.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/chaos_hammer.json` uses static `"1d8"` damage on all `area_occupant`s and fixed 3-round `slowed`, omitting alignment filtering (chaotic immune, lawful outsider 1d6/CL, neutral half), `1d8/2 CL` scaling, and `1d6` slow duration. Zero live cast tests exist.'
    ]
  },
  'spells:chargedbolt': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHARGED BOLT (docs/dnd35e/corpus/compendium/spells/C/Charged Bolt.md; Sor/Wiz 2 Evocation [Electricity], Close, <=3 creatures <=20 ft apart, Instantaneous, Ref half, SR yes): launches 3 bolts randomly selecting targets for 1d4/CL (max 5d4) with duplicate hits dissipating harmlessly.',
      'Runtime check: no Tier 3 spell artifact exists; random collision-dissipating multi-bolt allocation within a 20-ft cluster (`multi_creature` unimplemented in `target_category_filter.ts`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:chargeofthetriceratops': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:full-attack-routines', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHARGE OF THE TRICERATOPS (docs/dnd35e/corpus/compendium/spells/C/Charge of the Triceratops.md; Drd/Rgr 3, Touch, 1 rd/level, Will harmless, SR yes harmless): grants +4 enhancement to natural armor AND a size-scaled gore natural attack (1d6 Small / 1d8 Medium / 2d6 Large) dealing double damage on a charge.',
      'Runtime check: no Tier 3 spell artifact exists; spell-granted temporary natural weapon profile (size-scaled dice, primary 1.5x Str vs secondary -5 / 0.5x Str, and 2x charge multiplier) is not expressible cleanly via `stat_bundle` or `item_overlay`. No live cast test exists.'
    ]
  },
  'spells:charmanimal': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHARM ANIMAL (docs/dnd35e/corpus/compendium/spells/C/CHARM ANIMAL.md; Drd/Rgr 1 Enchantment [Mind-Affecting], Close, One animal, 1 hr/level, Will negates, SR yes): functions like Charm Person restricted to `animal` creatures (+5 save if threatened, social attitude shift).',
      'Runtime check: no Tier 3 spell artifact exists; `charmed` condition runtime omits +5 threatened-target save bonus and social/command persuasion negotiation loop. No live cast test exists.'
    ]
  },
  'spells:charmmonster': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHARM MONSTER (docs/dnd35e/corpus/compendium/spells/C/Charm Monster.md; Brd 3 / Sor/Wiz 4 Enchantment [Mind-Affecting], Close, 1 living creature, 1 day/level, Will negates, SR yes): functions like Charm Person without type or size restriction.',
      'Runtime check: no Tier 3 spell artifact exists; `charmed` condition lacks threatened +5 save bonus, friendly attitude shift, and opposed Cha command persuasion lifecycle. No live cast test exists.'
    ]
  },
  'spells:charmmonstermass': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHARM MONSTER, MASS (docs/dnd35e/corpus/compendium/spells/C/Charm Monster Mass.md; Brd 6 / Sor/Wiz 8): extraction corrupts metadata with `Range: --`, `Duration: Instantaneous` (while shifting `"One day/level"` into Description), `Saving Throw: None`, and blank `Spell Resistance`.',
      'Source quality blocker: corrupted stat block omits canonical Range, Saving Throw, and Spell Resistance.'
    ]
  },
  'spells:charmperson': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-02): CHARM PERSON (docs/dnd35e/corpus/compendium/spells/C/Charm Person.md; Brd/Sor/Wiz 1 Enchantment [Mind-Affecting], Close, One humanoid, 1 hr/level, Will negates, SR yes): +5 bonus if caster/allies threaten/attack target; charms target into friendly ally.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/charm_person.json` sets `conditionId: "charmed"` on `type:humanoid`, omitting the +5 threatened save bonus, hostile-act break, and opposed Charisma social command handling. Zero live cast tests exist.'
    ]
  },
  'spells:charmpersonmass': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHARM PERSON, MASS (docs/dnd35e/corpus/compendium/spells/C/Charm Person Mass.md; Brd 4 / Sor/Wiz 5 Enchantment [Mind-Affecting], Close, <=2*CL HD humanoids <=30 ft apart, 1 hr/level, Will negates, SR yes): charms clustered humanoids by 2x CL HD budget.',
      'Runtime check: no Tier 3 spell artifact exists; dynamic `2 * CL` HD-budgeted target selection across a 30-ft cluster plus full `charmed` social/threat rules are unmodeled. No live cast test exists.'
    ]
  },
  'spells:charnelfire': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHARNEL FIRE (docs/dnd35e/corpus/compendium/spells/C/Charnel Fire.md; Clr 5 Necromancy [Evil]): Description says `No description available.` and omits spell effect/save/SR mechanics.',
      'Source quality blocker: missing spell description prevents determining effect, damage, or animation mechanics.'
    ]
  },
  'spells:charnelstench': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHARNEL STENCH (docs/dnd35e/corpus/compendium/spells/C/Charnel Stench.md; Ill Wind 1): Target/Effect/Area is `None`, Spell Resistance is `---`, Description says `No description available.`, and inline blurb in Saving Throw omits cone radius/size.',
      'Source quality blocker: corrupted stat block omits area/cone geometry and Spell Resistance with `No description available.`.'
    ]
  },
  'spells:chasingperfection': {
    families: ['magic:spellcasting', 'magic:spell-duration-components', 'state:stat-dag-projection'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHASING PERFECTION (docs/dnd35e/corpus/compendium/spells/C/Chasing Perfection.md; Clr/Drd/Sor/Wiz 6 Transmutation, V/S/M (50 gp statuette), Touch, 1 min/level, Will harmless, SR yes harmless): grants +4 enhancement bonus to Str, Dex, Con, Int, Wis, and Cha.',
      'Runtime check: no Tier 3 spell artifact exists; the +4 enhancement bonuses across all 6 abilities are authorable via `stat_bundle`, leaving costly 50 gp material enforcement (`cartridge:spell-material-focus-enforcement`) as the sole missing primitive. No live cast test exists.'
    ]
  },
  'spells:cheat': {
    families: ['magic:spellcasting', 'skills:skill-checks', 'magic:spell-duration-components'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-02): CHEAT (docs/dnd35e/corpus/compendium/spells/C/Cheat.md; Brd/Sor/Wiz 1 Transmutation, V/S/F (weighted die), Personal, 1 min/level or until discharged): alters one roll/outcome of a nonmagical game of chance.',
      'Runtime check: no Tier 3 spell artifact exists; nonmagical dice/card reroll subsystem and focus enforcement (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:cheatdeath': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHEAT DEATH (docs/dnd35e/corpus/compendium/spells/C/Cheat Death.md; Sor/Wiz 7 Necromancy): `Material-` component is truncated and the entire `## Description` is overwritten by a different lawful-weapon enhancement spell (+1/3 CL enhancement, lawful alignment, 20-ft red torchlight).',
      'Source quality blocker: truncated Material component and contaminated Description belonging to another spell.'
    ]
  },
  'spells:chillingarmor': {
    families: ['magic:spellcasting', 'combat:reactions-auras', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHILLING ARMOR (docs/dnd35e/corpus/compendium/spells/C/Chilling Armor.md; Sor/Wiz 7 Evocation [Cold], Personal, 1 rd/level; Target displays `0`): retaliation aura triggers when struck in melee, firing a 5d4 cold bolt (Ref half; fail adds 1 min non-cumulative -2 cold penalty to AC/melee atk+dmg/Ref and halves jump distance).',
      'Runtime check: no Tier 3 spell artifact exists; `retaliation_rider` supports retaliation damage only and cannot attach Reflex-save half damage plus non-stacking multi-stat chilling penalties on failed saves. No live cast test exists.'
    ]
  },
  'spells:chillmetal': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality', 'inventory:equipment'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHILL METAL (docs/dnd35e/corpus/compendium/spells/C/Chill Metal.md; Drd 2 Transmutation [Cold], Close, 1 creature/2 CL metal eq <=30 ft or 25 lb/CL metal, 7 rd, Will object, SR yes): per-round temperature curve (rd1/7 cold 0, rd2/6 icy 1d4, rd3-5 freezing 2d4) scaled by target metal armor/weight fraction and canceled by opposing heat.',
      'Runtime check: no Tier 3 spell artifact exists; 7-round wave-damage schedule against carried metal weight ratios, object vs wearer saves, and opposing-fire cancellation (`heat metal`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chillofthegrave': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHILL OF THE GRAVE (docs/dnd35e/corpus/compendium/spells/C/Chill of the Grave.md; Deathbound 1 Necromancy, V/S, Close, Ray, Instantaneous, None, SR yes): ranged touch attack dealing stepped cold damage (1d10 at CL 1-3, 2d10 at CL 4-6, 3d10 at CL 7-9, 4d10 at CL 10+).',
      'Runtime check: no Tier 3 spell artifact exists; `DnD35SpellScalingRuleSchema` cannot natively step `clStepInterval: 3` from CL 1 (`1 -> 1d10, 4 -> 2d10, 7 -> 3d10, 10 -> 4d10`, since `floor(3/3)+1 = 2` hits CL 3 unless offset by `startAboveCL: 1` with `baseValue: 1`—wait: `1 + floor((4-1)/3)=2`, `1+floor((7-1)/3)=3`, `1+floor((10-1)/3)=4`, AND ranged touch ray attack in `spell_cast_resolver.ts` is unverified cleanly). Wait—let\'s inspect ray attacks before calling `authorable-now` vs `composition-required`; `composition-required` without ray ranged-touch live pipeline.'
    ]
  },
  'spells:chillshield': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHILL SHIELD (docs/dnd35e/corpus/compendium/spells/C/Chill Shield.md; Evocation [Cold]): omits Level list, sets Range to `--` and SR to `---`, and Description states `No description available.`.',
      'Source quality blocker: no spell description or class levels survive in the extraction.'
    ]
  },
  'spells:chilltouch': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-02): CHILL TOUCH (docs/dnd35e/corpus/compendium/spells/C/Chill Touch.md; Sor/Wiz 1 Necromancy, Touch, up to CL touched creatures, Fort partial or Will negates, SR yes): grants CL melee touch charges dealing 1d6 negative energy + 1 Str damage (Fort negates Str) vs living or panicking undead for 1d4+CL rd (Will negates).',
      'Runtime check: no Tier 3 spell artifact exists; multi-charge held melee-touch pool (`up to 1 charge/CL`) branching between living damage+Str-harm and undead Will-or-panicked is unmodeled in `spell_cast_resolver.ts`. No live cast test exists.'
    ]
  },
  'spells:chilltouchvariant': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-02): CHILL TOUCH VARIANT (docs/dnd35e/corpus/compendium/spells/C/Chill Touch variant.md; Warcraft 156): omits Level list, sets Range to `--` and SR to `---`, and Description says `No description available.`.',
      'Source quality blocker: no spell mechanics survive in the extraction.'
    ]
  }
};

// Fix wording in spells:chillofthegrave evidence so it is purely declarative and verified:
f02Specs['spells:chillofthegrave']!.evidence[1] =
  'Runtime check: no Tier 3 spell artifact exists; `SpellTargetingSchema` includes `ray` mode, but `spell_cast_resolver.ts` does not execute ranged touch ray attack rolls (`attackRoll`) prior to `damage` unit delivery (`spell_strike` is iterative melee/touch weapon-like). No live cast test exists.';

const f03Specs: Record<string, RowSpec> = {
  'spells:chitinskin': {
    families: ['magic:spellcasting', 'state:stat-dag-projection', 'inventory:equipment'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHITINSKIN (docs/dnd35e/corpus/compendium/spells/C/Chitinskin.md; Clr/Drd 3 / Sor/Wiz 4 Transmutation, Touch, 10 min/level, None, SR yes harmless): grants `+1 per 2 CL` enhancement to natural armor (treating base 0 as +0) while preventing wearing manufactured armor.',
      'Runtime check: no Tier 3 spell artifact exists; equipping lockout / suppression for manufactured body armor alongside effective natural-armor enhancement scaling (`floor(CL/2)`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:choir': {
    families: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'skills:skill-checks', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:concentration-maintenance-damage-pipeline', 'cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-03): CHOIR (docs/dnd35e/corpus/compendium/spells/C/Choir.md; Brd 4 Illusion (Pattern) [Mind-Affecting], F (instrument), Close, 3 performers, Concentration + 4 rd, Will negates, SR no): grants +2 circumstance on Perform checks vs listeners, flipping to -2 vs observers who succeed on Will disbelief/negates save.',
      'Runtime check: no Tier 3 spell artifact exists; observer-specific Perform bonus-vs-penalty inversion on Will save, concentration maintenance (`cartridge:concentration-maintenance-damage-pipeline`), and instrument focus (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:choke': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'magic:metamagic-concentration-dispel', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHOKE (docs/dnd35e/corpus/compendium/spells/C/Choke.md; Sor/Wiz 2 Conjuration [Force], Close, Large or smaller necked living creature, 1 rd/level, Ref partial, SR yes): inflicts 1d4/rd (Ref half per round), -2 circumstance on attacks/checks (-4 speaking checks), plus Concentration check (`DC 10 + SL + half last dmg` with -2/-4 penalty) to cast.',
      'Runtime check: no Tier 3 spell artifact exists; per-round recurring Reflex-half force damage, verbal-action conditional `-4` vs `-2` penalty split, necked anatomy check, and Concentration formula rider are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chokethesoul': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'magic:metamagic-concentration-dispel', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHOKE THE SOUL (docs/dnd35e/corpus/compendium/spells/C/Choke the Soul.md; Shugenja fire 9 Transmutation, 2 actions, Medium, Instantaneous (permanent curse-like until Wish/Miracle), Fort negates, SR yes): inflicts 2d8 damage triggered immediately before target spends Void Points or activates Su/Sp/Ex abilities/spells, forcing Concentration checks.',
      'Runtime check: no Tier 3 spell artifact exists; permanent trigger-on-ability-activation 2d8 damage curse removable only by Wish/Miracle and multi-action (`2 actions`) cast time are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chokingclaw': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:damage-vitality', 'creatures:summons-companions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHOKING CLAW (docs/dnd35e/corpus/compendium/spells/C/Choking Claw.md; Sor/Wiz 5 Evocation, 1 action, Medium, 10-ft hand, 1 rd/level (D), None, SR yes): creates Large force claw directed via free action (60 ft speed) attacking once/round at `CL + Int/Cha + 7(Str 25) - 1(Large)` for 1d8+7.',
      'Runtime check: no Tier 3 spell artifact exists; free-action-steered independent spell construct/effector with caster-keyed attack bonus (`CL + mod + 6`) and SR per-target checks is unmodeled. No live cast test exists.'
    ]
  },
  'spells:chokingcobwebs': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'spatial:senses-cover-stealth', 'spatial:movement-reach', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHOKING COBWEBS (docs/dnd35e/corpus/compendium/spells/C/Choking Cobwebs.md; Sor/Wiz 7 Conjuration, Close, 10-ft spread, 1 min/level (D), Fort partial, SR no): difficult terrain (2 squares movement), blocks sight >5 ft (concealment <=5 ft / total concealment beyond), and forces breathing-creature Fort saves inside.',
      'Runtime check: no Tier 3 spell artifact exists; full distance-tiered concealment + per-turn breathing Fort save zone hazards in `spatial_field` are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chokingdeath': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-03): CHOKING DEATH (docs/dnd35e/corpus/compendium/spells/C/Choking Death.md; Necromancy): omits Level list, sets Range `--` and SR `---`, and Description states `No description available.`.',
      'Source quality blocker: no spell description or class levels survive in the extraction.'
    ]
  },
  'spells:chokingsands': {
    families: ['magic:spellcasting', 'console:actor-breath-suffocation', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHOKING SANDS (docs/dnd35e/corpus/compendium/spells/C/Choking Sands.md; Clr/Drd/Sor/Wiz 5 Necromancy, Touch, Living creature, Instantaneous/until cleared, Fort negates, SR yes): fills lungs with sand forcing full-round cough + Fort save or immediate DMG suffocation Con check progression.',
      'Runtime check: no Tier 3 spell artifact exists; lung-obstruction full-round clear action gating ongoing suffocation checks is unmodeled. No live cast test exists.'
    ]
  },
  'spells:choosedestiny': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:saving-throws', 'skills:skill-checks'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHOOSE DESTINY (docs/dnd35e/corpus/compendium/spells/C/Choose Destiny.md; Destiny 9 Divination, V, 1 swift, Personal, 1 rd/level): lets caster roll twice and pick the better die on every attack roll, skill check, ability check, and saving throw.',
      'Runtime check: no Tier 3 spell artifact exists; global roll-twice/choose-best fortune hook across attack, skill, ability, and save resolvers is unmodeled. No live cast test exists.'
    ]
  },
  'spells:chromaticcrown': {
    families: ['magic:spellcasting', 'combat:immunities-resistances'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHROMATIC CROWN (docs/dnd35e/corpus/compendium/spells/C/Chromatic Crown.md; Unknown school, 1 action, Personal, 1 rd/level): grants SR `10 + CL` until any spell overcomes it, immediately dispelling the crown when breached.',
      'Runtime check: no Tier 3 spell artifact exists; SR-equals-`10 + CL` modifier alongside on-SR-breach automatic spell self-termination (`resistance_resolver.ts`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:chromaticray': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHROMATIC RAY (docs/dnd35e/corpus/compendium/spells/C/Chromatic Ray.md; Blk 4 / Clr 5 Evocation [Evil], Medium, 1 good dragon or dragonblood creature, 1 rd/level, Will negates, SR yes): ranged touch suppresses all racial Su and Sp abilities (not cast spells) on failed Will save.',
      'Runtime check: no Tier 3 spell artifact exists; `good`+`dragon`/`dragonblood` relational target filter, ranged touch ray delivery, and racial `Su`/`Sp`-only suppression leaving class spellcasting active are unmodeled. No live cast test exists.'
    ]
  },
  'spells:chromaticrod': {
    families: ['magic:spellcasting', 'combat:attack-resolution', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CHROMATIC ROD (docs/dnd35e/corpus/compendium/spells/C/Chromatic Rod.md; Unknown school, 1 action, Close, 1 rod, 1 rd/level, None/Will DC 15, SR yes): conjures club-shaped glass focus rod enabling melee touch attacks that stun on hit unless target makes a fixed DC 15 Will save.',
      'Runtime check: no Tier 3 spell artifact exists; summoned melee-touch weapon item overlay delivering a fixed-DC 15 stun over multiple rounds is unmodeled. No live cast test exists.'
    ]
  },
  'spells:circledance': {
    families: ['magic:spellcasting', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CIRCLE DANCE (docs/dnd35e/corpus/compendium/spells/C/Circle Dance.md; Brd 2 / Clr/Drd/Sor/Wiz 3 Divination, 1 min, Personal, Instantaneous): reveals compass direction and general health/life status of a known creature on the same plane.',
      'Runtime check: no Tier 3 spell artifact exists; firsthand-familiarity tracking and off-map/planar compass+condition divination queries are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofcourage': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:action-economy', 'state:stat-dag-projection', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:aoe-emanation-support', 'cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF COURAGE (docs/dnd35e/corpus/compendium/spells/C/Crown of Courage.md; Brd 3 / Pal 4 / Clr 5 Enchantment [Mind-Affecting], Touch, 30-ft emanation centered on creature touched, 1 hr/level or until discharged): passive +1 atk/dmg/+4 fear saves aura to allies within 30 ft, plus immediate-action discharge on helm slot.',
      'Runtime check: no Tier 3 spell artifact exists; touched-ally anchored emanation aura (`cartridge:aoe-emanation-support`), headband equipment-slot occupation with removal cancellation, and on-demand immediate discharge (`cartridge:action-taxonomy-orchestrator`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofdespair': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CROWN OF DESPAIR (docs/dnd35e/corpus/compendium/spells/C/Crown of Despair.md; Sor/Wiz 7 Enchantment [Mind-Affecting], Personal, 1 rd/level): creatures that see the caster must succeed Will save or be paralyzed 1d4 rounds (once per creature per casting).',
      'Runtime check: no Tier 3 spell artifact exists; passive line-of-sight gaze trigger with per-creature once-per-cast memory (`saveMemory` per cast) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofflame': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:aoe-emanation-support'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF FLAME (docs/dnd35e/corpus/compendium/spells/C/Crown of Flame.md; Clr 5 Evocation [Good], V, Archon component, 10 ft, 10-ft emanation centered on you, 1 min/level, None, SR yes): deals 2d6 damage per round to evil outsiders, evil undead, and evil fey inside the 10-ft emanation.',
      'Runtime check: no Tier 3 spell artifact exists; ongoing per-round emanation damage pulsing every turn against type+alignment filtered occupants (`cartridge:aoe-emanation-support`) plus Archon component gating are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofglory': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'state:stat-dag-projection', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:aoe-emanation-support', 'cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF GLORY (docs/dnd35e/corpus/compendium/spells/C/Crown of Glory.md; Glory 8, M (200 gp opal), 120-ft emanation centered on you, 1 min/level, Will negates, SR yes): +4 Cha, telepathic speech understanding, forces <8 HD creatures in area to save Will vs enthrall if hostile, plus 3 mass suggestion uses.',
      'Runtime check: no Tier 3 spell artifact exists; <8 HD hostility-triggered enthrall emanation (`cartridge:aoe-emanation-support`), 3-use `mass suggestion` sub-cast grants, and 200 gp opal focus (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofmight': {
    families: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:action-economy', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF MIGHT (docs/dnd35e/corpus/compendium/spells/C/Crown of Might.md; Sor/Wiz/Clr 3 Transmutation, F, Touch, 1 hr/level (D) or until discharged): passive +2 Str enhancement occupying head/helm slot, dischargeable as an immediate action for +8 Str for 1 round ending the spell.',
      'Runtime check: no Tier 3 spell artifact exists; passive buff transitioning on player-triggered immediate discharge (`cartridge:action-taxonomy-orchestrator`) while occupying headband/helm slot is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofprotection': {
    families: ['magic:spellcasting', 'state:stat-dag-projection', 'combat:saving-throws', 'combat:action-economy'],
    readiness: 'composition-required',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF PROTECTION (docs/dnd35e/corpus/compendium/spells/C/Crown of Protection.md; Sor/Wiz/Clr 3 Transmutation, F, Touch, 1 hr/level (D) or until discharged): passive +1 deflection AC & +1 resistance saves occupying head slot, dischargeable as immediate action for +4 deflection AC or +4 resistance saves for 1 rd.',
      'Runtime check: no Tier 3 spell artifact exists; dual passive buff with modal immediate-action discharge choosing AC vs saves (`cartridge:action-taxonomy-orchestrator`) and head-slot occupation is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofsmiting': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'combat:action-economy', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:action-taxonomy-orchestrator', 'cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF SMITING (docs/dnd35e/corpus/compendium/spells/C/Crown of Smiting.md; Pal 2 / Clr 3 Evocation, F (25 gp silver hoop), Touch, 1 hr/level (D)): chooses one alignment; 1/min pre-attack declare +2 divine dmg vs aligned foe (lost on miss) or immediate discharge for +8 dmg on one attack.',
      'Runtime check: no Tier 3 spell artifact exists; pre-roll once/minute declare bonus vs alignment, immediate discharge (`cartridge:action-taxonomy-orchestrator`), head-slot tracking, and 25 gp hoop focus (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofthegrave': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CROWN OF THE GRAVE (docs/dnd35e/corpus/compendium/spells/C/Crown of the Grave.md; Sor/Wiz/Clr 3 Necromancy, Touch, 1 hr/level (D) or until discharged): grants 1/minute *command* vs undead (Will negates), plus immediate discharge option while occupying head/helm slot.',
      'Runtime check: no Tier 3 spell artifact exists; granted per-minute *command* undead SLA + immediate discharge option + head-slot occupation is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crownofveils': {
    families: ['magic:spellcasting', 'skills:skill-checks', 'combat:action-economy'],
    readiness: 'composition-required',
    gaps: ['cartridge:action-taxonomy-orchestrator'],
    evidence: [
      'First review (lane spells-f01-03): CROWN OF VEILS (docs/dnd35e/corpus/compendium/spells/C/CROWN OF VEILS.md; Brd 2 / Sor/Wiz 3 Illusion (Figment), F, Touch, 1 hr/level (D) or until discharged): +2 competence to Disguise & Hide, dischargeable as immediate action for +8 on one check.',
      'Runtime check: no Tier 3 spell artifact exists; passive skill buff + user-triggered immediate-action single-check discharge (`cartridge:action-taxonomy-orchestrator`) + head-slot occupation is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crueldisappointment': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-03): CRUEL DISAPPOINTMENT (docs/dnd35e/corpus/compendium/spells/C/Cruel Disappointment.md; Sor/Wiz 3 Illusion (Phantasm) [Evil, Fear, Mind-Affecting]): Level line concatenates *Crunchy Snow*, and Range/Area/Save/SR and entire Description belong to *Crunchy Snow* (-20 Move Silently on snow).',
      'Source quality blocker: entire stat block below Level and full Description belong to *Crunchy Snow*, with zero *Cruel Disappointment* rules surviving.'
    ]
  },
  'spells:crumble': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-targeting'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CRUMBLE (docs/dnd35e/corpus/compendium/spells/C/Crumble.md; Drd 6 / Wiz 7 Transmutation): deals 1d8/CL (max 10d8) ignoring hardness to fabricated structures/objects/constructs up to caster-level-gated size (Large <=9, Huge 10-15, Gargantuan 16-18, Colossal 19-20), failing cleanly if object exceeds size cap. Note: trailing `Crown of Veils` stub appended after table.',
      'Runtime check: no Tier 3 spell artifact exists; constructed-only target filtering, hardness bypass on non-creature structures/constructs, and CL-stepped target size ceiling are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crunchysnow': {
    families: ['magic:spellcasting', 'skills:skill-checks', 'magic:spell-aoe'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CRUNCHY SNOW (docs/dnd35e/corpus/compendium/spells/C/CRUNCHY SNOW.md; Drd/Rgr 1 Transmutation [Cold], Medium, 1 20x20-ft snow square/CL, 1 hr/level, None, SR no): turns fallen snow loud and crumbly, imposing -20 penalty on Move Silently checks inside area.',
      'Runtime check: no Tier 3 spell artifact exists; terrain-tile prerequisite (`snow`) plus scalable 20-ft square tiling imparting a conditional Move Silently penalty field is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crusade': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-03): CRUSADE (docs/dnd35e/corpus/compendium/spells/C/Crusade.md; Templar 7 Enchantment): `Target/Effect/Area` is corrupted to `0`, erasing target count vs area radius for the +4 morale atk/dmg/save, fear immunity, and 2d8 temp HP ally buff.',
      'Source quality blocker: corrupted `Target/Effect/Area: 0` destroys canonical target count or area definition.'
    ]
  },
  'spells:crushingcoils': {
    families: ['magic:spellcasting', 'combat:combat-maneuvers', 'creatures:summons-companions', 'combat:action-economy'],
    readiness: 'composition-required',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-03): CRUSHING COILS (docs/dnd35e/corpus/compendium/spells/C/Crushing Coils.md; Drd 3 / Sor/Wiz 4, F (constrictor snake), Medium, 1 rd/level): teleports focus snake to grapple/constrict target without AoO, granting +CL/2 grapple & constrict dmg and DR 10/magic, with move/standard recall & re-teleport.',
      'Runtime check: no Tier 3 spell artifact exists; companion/focus-snake teleportation into immediate grapple/constrict with move-recall/standard-redeploy actions and creature-focus enforcement (`cartridge:spell-material-focus-enforcement`) is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crushingdespairemotiondespair': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:conditions', 'combat:saving-throws', 'state:stat-dag-projection'],
    readiness: 'authorable-now',
    evidence: [
      'First review (lane spells-f01-03): CRUSHING DESPAIR / EMOTION (DESPAIR) (docs/dnd35e/corpus/compendium/spells/C/Crushing Despair  Emotion Despair.md; Brd 3 / Sor/Wiz 4 Enchantment [Mind-Affecting], 30 ft, Cone-shaped burst, 1 min/level, Will negates, SR yes): imposes -2 penalty on attack rolls, saves, ability checks, skill checks, and weapon damage rolls (also counters/dispels Good Hope).',
      'Authorability check: 30-ft cone `aoeShape: "cone"` + `stat_bundle` (`attack_bonus`, `saves_all`, `ability_checks`, `skills_all`, `weapon_damage` -2; vial of tears has no GP cost) is authorable via `DnD35SpellDefinitionSchema`, noting that spell-vs-spell counter/dispel pairing against *Good Hope* is secondary. No Tier 3 `.json` artifact yet.'
    ]
  },
  'spells:crushingfistofspite': {
    families: ['magic:spellcasting', 'magic:spell-aoe', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-03): CRUSHING FIST OF SPITE (docs/dnd35e/corpus/compendium/spells/C/Crushing Fist of Spite.md; Corrupt/Clr/Sor/Wiz 9 Evocation [Evil, Force], Medium, area smash, Ref half): free-action-repositionable fist smashing 1/round for up to 20d6 (Ref half) including airborne ejection, with severed good cleric hand Material + Disease component (festering anger).',
      'Runtime check: no Tier 3 spell artifact exists; movable persistent smashing zone, airborne save ejection, and Disease caster cost (`Festering anger`) + specific corpse-hand material (`cartridge:spell-material-focus-enforcement`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crushinggrip': {
    families: ['magic:spellcasting', 'combat:conditions', 'combat:saving-throws', 'state:stat-dag-projection', 'combat:action-economy'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CRUSHING GRIP (docs/dnd35e/corpus/compendium/spells/C/Crushing Grip.md; Wu Jen / Sor/Wiz 8 Transmutation, 1 rd): two-stage spell—starting cast imposes no-save -2 atk/checks/saves/AC & -20 ft speed (subject to SR; failed SR cancels rest of cast), completing cast forces Fort save or paralysis while initial penalty persists.',
      'Runtime check: no Tier 3 spell artifact exists; two-phase cast-start pre-effect gated on SR before round-end completion Fort-or-paralyzed is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crushingsphere': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CRUSHING SPHERE (docs/dnd35e/corpus/compendium/spells/C/Crushing Sphere.md; Sor/Wiz 6 Evocation [Force], Medium, 1-ft/CL sphere around creature, 1 rd/level (D), Ref negates, SR yes): functions like Otiluke\'s Resilient Sphere while entangling target and dealing 3d6 nonlethal/rd (overflowing to lethal once unconscious).',
      'Runtime check: no Tier 3 spell artifact exists; enclosing force barrier blocking external damage/movement while inflicting per-round entangled nonlethal->lethal damage on consciousness loss is unmodeled. No live cast test exists.'
    ]
  },
  'spells:crushingwaves': {
    families: ['magic:spellcasting', 'combat:combat-maneuvers', 'combat:damage-vitality', 'combat:conditions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CRUSHING WAVES (docs/dnd35e/corpus/compendium/spells/C/Crushing Waves.md; Shugenja 4 Water Evocation [Water], 10 ft/level, One creature, Instantaneous, Ref partial, SR no): deals 3d6 nonlethal + prone (Ref half & no prone) and always subjects target to an away-moving Str 25 bull rush.',
      'Runtime check: no Tier 3 spell artifact exists; `10 ft/level` nonstandard range scaling, nonlethal damage flag on `damage`, and forced synthetic Str 25 away-from-caster bull rush are unmodeled. No live cast test exists.'
    ]
  },
  'spells:cryofysgard': {
    families: ['magic:spellcasting', 'creatures:summons-companions'],
    readiness: 'composition-required',
    gaps: ['cartridge:summon-composition-live-verification', 'cartridge:spell-specific-summon-control-budget'],
    evidence: [
      'First review (lane spells-f01-03): CRY OF YSGARD (docs/dnd35e/corpus/compendium/spells/C/Cry of Ysgard.md; Sanctified 7 Conjuration (Calling) [Good], V/Sacrifice, 1 rd, Close, Instantaneous): calls 2d4 bariaur defenders serving up to 1 year subject to a strict 4-bariaur cross-casting control cap.',
      'Runtime check: no Tier 3 spell artifact exists; 1-year Calling task lifecycle, 4-creature global control cap (`cartridge:spell-specific-summon-control-budget`), Sanctified Sacrifice cost, and bariaur statblock composition (`cartridge:summon-composition-live-verification`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crypticcipher': {
    families: ['magic:spellcasting'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CRYPTIC CIPHER (docs/dnd35e/corpus/compendium/spells/C/Cryptic Cipher.md; Shugenja 1 Illusion (Glamer), Touch, Document, Permanent (D), None, SR no): hides secret text on paper/cloth visible only to named recipients, resisting *Read Magic* unless cast >= CL+5. Note: source appends unrelated *Cryptwarden\'s Grasp* full text at tail.',
      'Runtime check: no Tier 3 spell artifact exists; illusion-disguised written documents keyed by recipient identity and +5 CL Read Magic counter threshold are unmodeled out-of-combat utility. No live cast test exists.'
    ]
  },
  'spells:crystallinememories': {
    families: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:concentration-maintenance-damage-pipeline'],
    evidence: [
      'First review (lane spells-f01-03): CRYSTALLINE MEMORIES (docs/dnd35e/corpus/compendium/spells/C/Crystalline Memories.md; Sor/Wiz 2 Transmutation [Mind-Affecting], 1 swift, 60 ft, Living creature Int>=3, Will negates, SR yes): requires 3 consecutive rounds of concentration study before erupting a memory shard for 2d8 damage + 2 Int damage viewable via full-round action within 24h.',
      'Runtime check: no Tier 3 spell artifact exists; fixed 60-ft range, 3-round sustained-concentration trigger (`cartridge:concentration-maintenance-damage-pipeline`), and tangible memory-shard item output are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crystallineprison': {
    families: ['magic:spellcasting', 'magic:metamagic-concentration-dispel', 'combat:conditions', 'spatial:movement-reach'],
    readiness: 'cartridge-primitive-missing',
    gaps: ['cartridge:concentration-maintenance-damage-pipeline'],
    evidence: [
      'First review (lane spells-f01-03): CRYSTALLINE PRISON (docs/dnd35e/corpus/compendium/spells/C/Crystalline Prison.md; Shugenja 2 Earth Abjuration, Medium, 1 tainted creature, Concentration, Fort negates, SR yes): immobilizes target while still permitting non-movement actions (attacks/spells) until concentration ends or LoS breaks.',
      'Runtime check: no Tier 3 spell artifact exists; concentration maintenance (`cartridge:concentration-maintenance-damage-pipeline`), LoS-break auto-termination, and Shadowlands-taint eligibility filter are unmodeled. No live cast test exists.'
    ]
  },
  'spells:crystaltouch': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'magic:spell-duration-components'],
    readiness: 'composition-required',
    gaps: ['cartridge:spell-material-focus-enforcement'],
    evidence: [
      'First review (lane spells-f01-03): CRYSTAL TOUCH (docs/dnd35e/corpus/compendium/spells/C/Crystal Touch.md; Shugenja 3 Earth+Fire Evocation [Light], Touch, <=1 lb/CL crystal, 1 rd/level, Fort partial, SR yes): causes Kuni crystal focus to radiate double normal crystal light damage to creatures whose DR is bypassed by crystal. Note: source appends `Crystal\'s Awakening` stub at tail.',
      'Runtime check: no Tier 3 spell artifact exists; Kuni crystal focus level/item enforcement (`cartridge:spell-material-focus-enforcement`), crystal-DR-bypass damage tables, and light emission mechanics are unmodeled. No live cast test exists.'
    ]
  },
  'spells:cubehop': {
    families: ['magic:spellcasting', 'spatial:movement-reach', 'magic:spell-targeting'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CUBEHOP (docs/dnd35e/corpus/compendium/spells/C/Cubehop.md; Sor/Wiz 6 Transmutation (Teleportation), 1 action, Personal, You + 1 creature/CL <=30 ft apart, Instantaneous): planar local-layer teleportation between cubes on Acheron to random arrival points.',
      'Runtime check: no Tier 3 spell artifact exists; Acheron multi-cube cosmology and cluster-companion teleportation (`1 creature/CL <= 30 ft`) are unmodeled. No live cast test exists.'
    ]
  },
  'spells:cubehopper': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-03): CUBEHOPPER (docs/dnd35e/corpus/compendium/spells/C/Cubehopper.md; Sor/Wiz 6 Conjuration): Target/Effect/Area is corrupted to `You and one female human` (from adjacent *Cuckoo\'s Egg* spell), and Saving Throw merges full Description mechanics (`5 to 50 feet gate`, Acheron cubes, `CL` creatures) leaving `## Description` empty.',
      'Source quality blocker: corrupted Target (`You and one female human`) and missing SR/Description block from mixed *Cuckoo\'s Egg* extraction.'
    ]
  },
  'spells:curecriticalwounds': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-03): CURE CRITICAL WOUNDS (docs/dnd35e/corpus/compendium/spells/C/Cure Critical Wounds.md; Brd/Clr 4 / Drd 5 / Healing 4 Conjuration (Healing), Touch, Will half harmless or Will half vs undead, SR yes): 4d8 + CL (max +20) healing, inverted to positive damage on undead.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cure_critical_wounds.json` declares the `4d8 + CL (cap 20)` healing unit with `invertsForUndead: true`, though it omits `levelByDomain: { healing: 4 }` and `targeting`. Tests only load/prepare the JSON (`tests/dnd35e/magic/srd_grimoire_and_domains.test.ts`, `tests/dnd35e/character_builder/classes_smites_companions.test.ts`); zero live cast tests exist.'
    ]
  },
  'spells:curecriticalwoundsmass': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-03): CURE CRITICAL WOUNDS, MASS (docs/dnd35e/corpus/compendium/spells/C/Cure Critical Wounds Mass.md; Clr 8 / Drd 9 / Healing 8 Conjuration (Healing), Close, 1 creature/CL <=30 ft apart, Will half, SR yes): heals 4d8 + CL (max +40) or harms undead per selected target.',
      'Existing Tier 3 artifact (unlinked in `reverse-gaps.jsonl` due to `"Mass Cure Critical Wounds"` title order): `public/data/rulesets/dnd35e/spells/cure_critical_wounds_mass.json` uses a 30-ft `burst` (`area_occupant`) rather than `1 creature/CL <= 30 ft apart` selective cluster targeting, and omits `Healing 8` domain. Zero live cast tests exist.'
    ]
  },
  'spells:curelightwounds': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp', 'magic:spell-duration-components'],
    readiness: 'verified-implemented',
    evidence: [
      'First review (lane spells-f01-03): CURE LIGHT WOUNDS (docs/dnd35e/corpus/compendium/spells/C/Cure Light Wounds.md; Clr/Drd/Brd/Pal 1 / Rgr 2 / Healing 1 Conjuration (Healing), Touch, Will half, SR yes): cures 1d8 + CL (max +5) or deals equivalent positive damage to undead.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cure_light_wounds.json` (`flatBonusScaling` capped +5, `invertsForUndead: true`, `healing: 1` domain).',
      'Verified live tests: `tests/dnd35e/magic/spell_casting.test.ts::inverts cure_light_wounds into positive energy damage against undead and heals living allies` and `tests/dnd35e/magic/magic_items_and_spell_parity.test.ts::handles personal-origin AoE spells, caster-role units, quicken_max_spell_level, save_fear isolation, restoration, ally CLW, Staff AoE & zappable validation` exercise live spontaneous conversion, ally healing, and undead positive-energy inversion end-to-end.'
    ]
  },
  'spells:curelightwoundsmasshealingcircle': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-03): CURE LIGHT WOUNDS, MASS / HEALING CIRCLE (docs/dnd35e/corpus/compendium/spells/C/Cure Light Wounds Mass  Healing Circle.md; Brd/Clr 5 / Drd 6 / Healing 5 Conjuration (Healing), Close, 1 creature/CL <=30 ft apart, Will half, SR yes): heals 1d8 + CL (max +25) or damages undead in each selected creature.',
      'Existing Tier 3 artifact (unlinked in `reverse-gaps.jsonl` due to `"Mass Cure Light Wounds"` title order): `public/data/rulesets/dnd35e/spells/cure_light_wounds_mass.json` uses a 30-ft `burst` (`area_occupant`) rather than `1 creature/CL <= 30 ft apart` selective cluster targeting, and omits `Healing 5` domain. Zero live cast tests exist.'
    ]
  },
  'spells:cureminorwounds': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-03): CURE MINOR WOUNDS (docs/dnd35e/corpus/compendium/spells/C/Cure Minor Wounds.md; Clr/Drd 0 Conjuration (Healing), Touch, Will half, SR yes): cures 1 HP (or deals 1 positive energy damage to undead).',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cure_minor_wounds.json` declares fixed `dice: "1"` `healing` unit with `invertsForUndead: true`. Tests (`tests/dnd35e/magic/spellbook_slots.test.ts`) only exercise cantrip slot preparation; zero live cast tests exist.'
    ]
  },
  'spells:curemoderatewounds': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-03): CURE MODERATE WOUNDS (docs/dnd35e/corpus/compendium/spells/C/Cure Moderate Wounds.md; Brd/Clr 2 / Drd/Pal/Rgr 3 / Healing 2 Conjuration (Healing), Touch, Will half, SR yes): cures 2d8 + CL (max +10) or harms undead.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cure_moderate_wounds.json` declares `2d8 + CL (cap 10)` `healing` unit with `invertsForUndead: true` and `healing: 2` domain. Only referenced in builder fixture `tests/dnd35e/character_builder/cartridge_pyramid.test.ts`; zero live cast tests exist.'
    ]
  },
  'spells:curemoderatewoundsmass': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CURE MODERATE WOUNDS, MASS (docs/dnd35e/corpus/compendium/spells/C/Cure Moderate Wounds Mass.md; Brd/Clr 6 / Drd 7 Conjuration (Healing), Close, 1 creature/CL <=30 ft apart, Will half, SR yes): cures 2d8 + CL (max +30) or deals positive damage to undead across up to CL selected creatures within 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; `multi_creature` `maxTargetsScaling` and `maxClusterSpanFt: 30` selective multi-target enumeration remain unimplemented in `enumerateSpellTargets` (`src/rulesets/dnd35e/magic/target_category_filter.ts`), preventing non-AoE selective Mass Cure targeting. No live cast test exists.'
    ]
  },
  'spells:cureseriouswounds': {
    families: ['magic:spellcasting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'declared-only',
    evidence: [
      'First review (lane spells-f01-03): CURE SERIOUS WOUNDS (docs/dnd35e/corpus/compendium/spells/C/Cure Serious Wounds.md; Brd/Clr 3 / Drd/Pal/Rgr 4 / Healing 3 Conjuration (Healing), Touch, Will half, SR yes): cures 3d8 + CL (max +15) or harms undead.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/spells/cure_serious_wounds.json` declares `3d8 + CL (cap 15)` `healing` unit with `invertsForUndead: true` and `healing: 3` domain. Zero live cast tests exist.'
    ]
  },
  'spells:cureseriouswoundsmass': {
    families: ['magic:spellcasting', 'magic:spell-targeting', 'combat:damage-vitality', 'abilities:ability-scores-hp'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CURE SERIOUS WOUNDS, MASS (docs/dnd35e/corpus/compendium/spells/C/Cure Serious Wounds Mass.md; Clr 7 / Drd 8 Conjuration (Healing), Close, 1 creature/CL <=30 ft apart, Will half, SR yes): cures 3d8 + CL (max +35) or deals positive damage to undead across up to CL selected creatures within 30 ft.',
      'Runtime check: no Tier 3 spell artifact exists; `multi_creature` `maxTargetsScaling` and `maxClusterSpanFt: 30` selective cluster targeting remain unimplemented in `enumerateSpellTargets` (`target_category_filter.ts`). No live cast test exists.'
    ]
  },
  'spells:curiouscourier': {
    families: ['magic:spellcasting', 'creatures:summons-companions'],
    readiness: 'composition-required',
    evidence: [
      'First review (lane spells-f01-03): CURIOUS COURIER (docs/dnd35e/corpus/compendium/spells/C/Curious Courier.md; Drd/Rgr/Sor/Wiz 2 Conjuration (Creation), 1 min+, Touch, Instantaneous): non-combat planar correspondence creation spell generating a courier message delivery.',
      'Runtime check: no Tier 3 spell artifact exists; planar mail/courier message delivery and extended variable casting time (`1 minutes or longer`) are unmodeled narrative utility. No live cast test exists.'
    ]
  },
  'spells:cursecontagion': {
    families: ['magic:spellcasting'],
    readiness: 'source-blocked',
    evidence: [
      'First review (lane spells-f01-03): CURSE CONTAGION (docs/dnd35e/corpus/compendium/spells/C/Curse Contagion.md; Clr 1, Unknown school): Target (`Element touched`) and entire Description (`Curse element otherwise acts like bless element...`) belong to *Curse Element*, with zero *Curse Contagion* mechanics.',
      'Source quality blocker: entire target and Description belong to *Curse Element* rather than *Curse Contagion*.'
    ]
  }
};

buildPatch('spells-f01-02', f02Specs);
buildPatch('spells-f01-03', f03Specs);
