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

const F03_01: ReadonlyArray<PatchSpec> = [
  {
    entryId: 'feats:tigerblooded',
    mechanicFamilies: ['combat:attack-resolution', 'combat:special-attacks-breath', 'spatial:movement-reach'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TIGER BLOODED [GENERAL] (docs/dnd35e/corpus/compendium/feats/tome_of_battle/TIGER_BLOODED_GENERAL.md; prereqs one Tiger Claw maneuver, ability to rage, frenzy, shift, or wild shape): while raging/frenzied/shifted/wild shaped, striking a smaller/equal foe with a Tiger Claw strike pushes them 5 ft back on a failed Fort save (DC 10 + 1/2 char level + Str mod) without provoking AoOs (or knocks prone against wall).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Tiger Claw strike-gated conditional knockback triggered off rage/shift/wild-shape active form states is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:titanfighting',
    mechanicFamilies: ['combat:conditions', 'combat:immunities-resistances'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:designated-opponent-conditional-dodge-ac'],
    evidence: [
      'First review (lane feats-f03-01): TITAN FIGHTING [RACIAL] (docs/dnd35e/corpus/compendium/feats/races_of_stone/TITAN_FIGHTING_RACIAL.md; prereqs Dodge, racial dodge bonus to AC against giant type): when designating a foe at least one size category larger as Dodge target, apply racial giant-dodge AC bonus (+4) against that opponent regardless of creature type instead of Dodge +1.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; conditional modifiers lack per-designated-opponent target AC gating (`cartridge:designated-opponent-conditional-dodge-ac`) and size-differential dodge scaling. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tombbornfortitude',
    mechanicFamilies: ['combat:immunities-resistances', 'rules:prerequisites', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOMB-BORN FORTITUDE [GENERAL] (docs/dnd35e/corpus/compendium/feats/libris_mortis/TOMB-BORN_FORTITUDE_GENERAL.md; prereqs nongood alignment, Tomb-Tainted Soul): 25% chance critical hit or sneak attack deals normal damage only (stacks up to 100% with fortification armor), plus immune to death from massive damage.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; although `fortification` StatModifiers exist, massive-damage death immunity is unmodeled and prerequisite `Tomb-Tainted Soul` is absent from runtime feats. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tombbornresilience',
    mechanicFamilies: ['combat:saving-throws', 'rules:prerequisites', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOMB-BORN RESILIENCE [GENERAL] (docs/dnd35e/corpus/compendium/feats/libris_mortis/TOMB-BORN_RESILIENCE_GENERAL.md; prereqs nongood alignment, Tomb-Tainted Soul): +2 bonus on saving throws against mind-affecting spells/abilities, poison, and disease.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; prerequisite `Tomb-Tainted Soul` has no runtime feat entry and save effect-tag projection does not uniformly tag all non-spell abilities as mind-affecting/poison/disease. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tombbornvitality',
    mechanicFamilies: ['combat:immunities-resistances', 'console:actor-hunger-satiation', 'console:rest-safety-evaluation'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOMB-BORN VITALITY [GENERAL] (docs/dnd35e/corpus/compendium/feats/libris_mortis/TOMB-BORN_VITALITY_GENERAL.md; prereqs nongood alignment, Tomb-Tainted Soul): no longer needs sleep, immune to magic sleep effects, and does not need to eat (spellcasters still need 8 hours quiet rest).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; sleep-requirement suppression and magic sleep immunity alongside prerequisite `Tomb-Tainted Soul` are not authored/wired as feat bundles. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tombtaintedsoul',
    mechanicFamilies: ['combat:damage-vitality', 'magic:spellcasting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOMB-TAINTED SOUL [GENERAL] (docs/dnd35e/corpus/compendium/feats/libris_mortis/TOMB-TAINTED_SOUL_GENERAL.md; prereq nongood alignment): healed by negative energy and harmed by positive energy as if undead, with no other undead type traits.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; energy affinity reversal (positive harms / negative heals) without applying full `type:undead` immunities is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:toothedblow',
    mechanicFamilies: ['combat:damage-vitality', 'combat:attack-resolution'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOOTHED BLOW (docs/dnd35e/corpus/compendium/feats/stormwrack/TOOTHED_BLOW.md; prereqs Improved Unarmed Strike or natural slam/bludgeoning attack, BAB +3): unarmed strikes/slam/tail attacks deal piercing and bludgeoning damage simultaneously, avoiding underwater bludgeoning penalties.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; multi-damage-type toggling on unarmed/natural strikes alongside underwater combat penalty suppression is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tormtorschool',
    mechanicFamilies: ['combat:action-economy', 'combat:attack-resolution', 'combat:damage-vitality', 'inventory:equipment'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:ranged-weapon-attack-pipeline'],
    evidence: [
      'First review (lane feats-f03-01): TORMTOR SCHOOL [STYLE] (docs/dnd35e/corpus/compendium/feats/drow_underdark/TORMTOR_SCHOOL_STYLE.md; prereqs Dex 13, Point Blank Shot, Weapon Focus (javelin)): removes nonproficiency-like -4 melee penalty when wielding a javelin in melee, +1 javelin melee/ranged damage, and swift-action thrown javelin at foe within 30 ft after a melee javelin hit.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; ranged thrown-weapon attack pipeline (`cartridge:ranged-weapon-attack-pipeline`) plus melee-use suppression of ranged-javelin penalty and hit-triggered swift throw are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:touchofdistraction',
    mechanicFamilies: ['combat:action-economy', 'combat:conditions', 'magic:spellcasting'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:reserve-gated-save-or-condition-activation'],
    evidence: [
      'First review (lane feats-f03-01): TOUCH OF DISTRACTION [RESERVE] (docs/dnd35e/corpus/compendium/feats/complete_mage/TOUCH_OF_DISTRACTION_RESERVE.md; prereq ability to cast 3rd-level spells): with an available 3rd+ enchantment spell, standard-action 30-ft mind-affecting compulsion gives target -2 on next single attack roll or Reflex save within level rounds; +1 competence CL on enchantment spells.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; reserve-slot-gated active debuff powers (`cartridge:reserve-gated-save-or-condition-activation`) and single-next-roll consumption triggers are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:touchofgoldenice',
    mechanicFamilies: ['combat:attack-resolution', 'combat:conditions', 'combat:saving-throws'],
    readiness: 'verified-implemented',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOUCH OF GOLDEN ICE [EXALTED] (docs/dnd35e/corpus/compendium/feats/boed/TOUCH_OF_GOLDEN_ICE_EXALTED.md; prereq Con 13): bare-hand touch ravishes evil targets with golden ice (Fort DC 14 initial 1d6 Dex, secondary 2d6 Dex; evil creatures immune to poison are not immune; evil outsiders take extra damage).',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/touch_of_golden_ice.json` (`onHitRavage`). Live-pipeline test: `tests/dnd35e/morality_vows/vows_sanctified_invariants.test.tsx::Sanctified Creature template, Aura of Menace, Light Ray, Touch of Golden Ice, Shatter Weapons, VoN +4 DC, Lliira & Stigmata` verifies initial Dex damage bypassing poison immunity and secondary save progression.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:touchofhealing',
    mechanicFamilies: ['combat:action-economy', 'combat:damage-vitality', 'magic:spellcasting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOUCH OF HEALING [RESERVE] (docs/dnd35e/corpus/compendium/feats/complete_champion/TOUCH_OF_HEALING_RESERVE.md; prereq cast 2nd-level spells): with a 2nd+ conjuration (healing) spell available, standard-action touch heals 3 x highest available healing spell level HP capped at half target max HP; +1 competence CL on conjuration (healing) spells.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; reserve-gated healing power with a half-max-HP cap on the target and subschool-scoped CL bonus are not composed on feats. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:touchoftaint',
    mechanicFamilies: ['combat:attack-resolution', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:taint-subsystem'],
    evidence: [
      'First review (lane feats-f03-01): TOUCH OF TAINT [MONSTROUS] (docs/dnd35e/corpus/compendium/feats/heroes_of_horror/TOUCH_OF_TAINT_MONSTROUS.md; prereq natural attack dealing ability damage/drain or energy drain): victim of qualifying natural attack takes +1 (1 point per 3 HD if natural taint score > 10) corruption or depravity point on failed Fort save (DC 10 + 1/2 HD + Cha mod).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; corruption and depravity taint subsystem (`cartridge:taint-subsystem`) does not exist. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:touchspellspecialization',
    mechanicFamilies: ['combat:damage-vitality', 'magic:spellcasting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOUCH SPELL SPECIALIZATION (docs/dnd35e/corpus/compendium/feats/complete_arcane/TOUCH_SPELL_SPECIALIZATION.md; prereqs Weapon Focus (touch spell), cast 2nd-level spells): +2 bonus HP damage (or +4 on crit) on first successful attack of a spell-delivered melee touch attack dealing HP damage.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; neither `Weapon Focus (touch spell)` target selection nor first-strike spell-delivered touch damage riders exist. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:touchstone',
    mechanicFamilies: ['progression:resource-pools-class-features', 'magic:spellcasting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOUCHSTONE (docs/dnd35e/corpus/compendium/feats/sandstorm/TOUCHSTONE.md; prereq Knowledge (local) or Knowledge (the planes) 8 ranks + 250 gp / site key): grants base ability of a linked Sandstorm touchstone site plus recharge-by-revisit higher-order ability; repeatable per site.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; touchstone-site link registries and site-visit recharge charges are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tougheningtransmutation',
    mechanicFamilies: ['combat:damage-vitality', 'magic:spellcasting'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOUGHENING TRANSMUTATION (docs/dnd35e/corpus/compendium/feats/complete_mage/TOUGHENING_TRANSMUTATION.md; prereqs Spell Focus (transmutation), cast 3rd-level transmutation spells): target of a cast transmutation spell gains DR 5/magic (or +5 existing DR) for 1 round.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; cast-school-triggered temporary DR riders applied to spell targets are not modeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:toughness',
    mechanicFamilies: ['composition:declarative-effects', 'combat:damage-vitality'],
    readiness: 'verified-implemented',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOUGHNESS [GENERAL] (docs/dnd35e/corpus/compendium/feats/core/TOUGHNESS_GENERAL.md): grants +3 hit points; repeatable multiple times with stacking effects.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/toughness.json` (`max_hp` +3 `untyped`, `repeatable: true`). Live-pipeline test: `tests/dnd35e/character_builder/feats_registry_and_mechanics.test.ts::evaluates passive feat modifiers and stacking repeatable Toughness with feat:<id> provenance` verifies initial +3 max HP and second-selection stacking.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:towershieldproficiency',
    mechanicFamilies: ['rules:prerequisites', 'inventory:equipment'],
    readiness: 'declared-only',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOWER SHIELD PROFICIENCY [GENERAL] (docs/dnd35e/corpus/compendium/feats/core/TOWER_SHIELD_PROFICIENCY_GENERAL.md; prereq Shield Proficiency): avoid tower shield ACP on attacks/skills and unlock standard-action total cover mode (with -2 attack penalty in combat).',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/tower_shield_proficiency.json` grants `proficiency:shield:tower`. Builder prereqs recognize `proficiency:shield:tower`, and `tests/dnd35e/character_builder/primitives_chassis_templates.test.ts::projects chassis proficiencies onto class features cleanly` only verifies Fighter grant presence; no live attack/skill/total-cover test verifies Tower Shield Proficiency gameplay behavior.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:toxicmucus',
    mechanicFamilies: ['combat:conditions', 'combat:reactions-auras'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TOXIC MUCUS (docs/dnd35e/corpus/compendium/feats/lords_of_madness/TOXIC_MUCUS.md; prereq mucus cloud ability): enhances aboleth mucus cloud with swift-triggered 1/day toxic Dex-damage (1d4/2d4) contact poison.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; monster-ability mucus-cloud poison enhancement with swift activation is unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:track',
    mechanicFamilies: ['skills:skill-checks'],
    readiness: 'declared-only',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRACK [GENERAL] (docs/dnd35e/corpus/compendium/feats/core/TRACK_GENERAL.md): allows Survival checks to follow tracks above DC 10 across ground surfaces with speed/circumstance modifiers.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/track.json` grants `trait:track` semantic tag (`DND35E_TRAIT_TAG.Track`). Grep confirms zero live Survival track-following resolver or DC-table consumer reads `trait:track`. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trample',
    mechanicFamilies: ['combat:combat-maneuvers', 'skills:ride-and-mount-handling'],
    readiness: 'declared-only',
    primitiveGapIds: ['cartridge:mounted-combat-lifecycle', 'cartridge:maneuver-state-orchestration'],
    evidence: [
      'First review (lane feats-f03-01): TRAMPLE [GENERAL] (docs/dnd35e/corpus/compendium/feats/core/TRAMPLE_GENERAL.md; prereqs Ride 1 rank, Mounted Combat): when attempting to overrun while mounted, target cannot avoid overrun and mount makes a hoof attack (+4 hit) if knocked prone.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/trample.json` emits `ruleOverride` `mounted_trample_overrun: true` which has zero runtime consumers (`cartridge:mounted-combat-lifecycle`, `cartridge:maneuver-state-orchestration`). No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:transdimensionalpower',
    mechanicFamilies: ['magic:psionic-manifestation', 'magic:psionic-augmentation'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:psionic-interplanar-resolution', 'cartridge:psionic-focus-economy', 'cartridge:psionic-focus-subsystem'],
    evidence: [
      'First review (lane feats-f03-01): TRANSDIMENSIONAL POWER [METAPSIONIC] (docs/dnd35e/corpus/compendium/feats/complete_psionic/TRANSDIMENSIONAL_POWER_METAPSIONIC.md): expend psionic focus + +2 PP cost (metapsionic fee) to make a power affect incorporeal without miss chance plus Ethereal, Shadow, and extradimensional creatures sharing the area.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; metapsionic focus expenditure (`cartridge:psionic-focus-subsystem`, `cartridge:psionic-focus-economy`) and interplanar coexistent plane targeting (`cartridge:psionic-interplanar-resolution`) are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:transdimensionalspell',
    mechanicFamilies: ['magic:metamagic-concentration-dispel'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:metamagic-descriptor-extensions'],
    evidence: [
      'First review (lane feats-f03-01): TRANSDIMENSIONAL SPELL [METAMAGIC] (docs/dnd35e/corpus/compendium/feats/complete_arcane/TRANSDIMENSIONAL_SPELL_METAMAGIC.md): +1 spell level; spell has full normal effect against incorporeal, ethereal, and plane of shadow/extradimensional targets overlapping its area.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; `DnD35MetamagicDescriptorSchema` (`cartridge:metamagic-descriptor-extensions`) cannot express transdimensional/incorporeal-miss-bypass flags on spell resolution. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:transdimensionalspell:metamagic-complete-divine',
    mechanicFamilies: ['magic:metamagic-concentration-dispel'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:metamagic-descriptor-extensions'],
    evidence: [
      'First review (lane feats-f03-01): TRANSDIMENSIONAL SPELL [METAMAGIC] (docs/dnd35e/corpus/compendium/feats/complete_divine/TRANSDIMENSIONAL_SPELL_METAMAGIC.md): Complete Divine printing; +1 spell level; affects incorporeal, ethereal, and shadow/extradimensional space targets.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; `DnD35MetamagicDescriptorSchema` (`cartridge:metamagic-descriptor-extensions`) cannot express transdimensional plane-bridging or incorporeal miss-chance suppression. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:transferlegacy',
    mechanicFamilies: ['inventory:equipment', 'progression:resource-pools-class-features'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRANSFER LEGACY [LEGACY] (docs/dnd35e/corpus/compendium/feats/weapons_of_legacy/TRANSFER_LEGACY_LEGACY.md; prereq Least Legacy): transfer one daily-use legacy item ability onto another held/worn magic item for 24 hours.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Weapons of Legacy item bonding and cross-item legacy ability transfer are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trapengineer',
    mechanicFamilies: ['combat:saving-throws', 'skills:skill-checks', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRAP ENGINEER (docs/dnd35e/corpus/compendium/feats/dungeonscape/TRAP_ENGINEER.md; prereq Search 8 ranks, Disable Device 8 ranks): after triggering/finding/disabling one trap in a dungeon, grants +2 Search/Disable vs traps and +4 Reflex & +4 dodge AC against traps within that dungeon.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; per-dungeon trap-encounter state tracking and trap-scoped Reflex/dodge AC modifiers are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trapsense',
    mechanicFamilies: ['skills:skill-checks', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRAP SENSE [EPIC] (docs/dnd35e/corpus/compendium/feats/epic/TRAP_SENSE_EPIC.md; prereq Search 25 ranks, Spot 25 ranks): automatically makes a Search check when passing within 5 ft of any trap as if actively searching.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; passive proximity-triggered active Search rolls against traps are not implemented. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trapsensitivity',
    mechanicFamilies: ['skills:skill-checks', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRAP SENSITIVITY (docs/dnd35e/corpus/compendium/feats/dungeonscape/TRAP_SENSITIVITY.md; prereq trap sense class feature, Search 6 ranks): passive Search check whenever coming within 5 ft of a mechanical trap.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; proximity-triggered passive Search rolls for mechanical traps are not implemented. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:traveldevotion',
    mechanicFamilies: ['divine:turning-domain-powers', 'progression:resource-pools-class-features', 'spatial:movement-reach'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRAVEL DEVOTION [DOMAIN] (docs/dnd35e/corpus/compendium/feats/complete_champion/TRAVEL_DEVOTION_DOMAIN.md): 1/day (plus 2-turn expenditure recharges) swift-action activate for 1 minute, allowing move up to speed as a swift action each round while disallowing 5-ft steps.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; turn-expendable domain devotion pools granting recurring swift-action movement while locking out 5-ft steps are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trickerydevotion',
    mechanicFamilies: ['divine:turning-domain-powers', 'progression:resource-pools-class-features', 'creatures:summons-companions'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRICKERY DEVOTION [DOMAIN] (docs/dnd35e/corpus/compendium/feats/complete_champion/TRICKERY_DEVOTION_DOMAIN.md): 1/day (rechargeable via 3 turn attempts) projects a level-scaled controllable simulacrum with sensory transfer, illusory gear, and higher-level spell origination.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; controllable illusory duplicate projections scaling by character level across turn-attempt spends are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trivialknowledge',
    mechanicFamilies: ['skills:skill-checks'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRIVIAL KNOWLEDGE [RACIAL] (docs/dnd35e/corpus/compendium/feats/races_of_stone/TRIVIAL_KNOWLEDGE_RACIAL.md; prereqs Gnome, Int 13): roll twice and take the better result on Knowledge and bardic knowledge checks.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; advantage/roll-twice-take-better overrides scoped to Knowledge and bardic knowledge skill checks are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:trophycollector',
    mechanicFamilies: ['skills:skill-checks', 'combat:conditions', 'inventory:equipment'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TROPHY COLLECTOR [GENERAL] (docs/dnd35e/corpus/compendium/feats/players_handbook_2/TROPHY_COLLECTOR_General.md; prereqs Craft (taxidermy) 4 ranks, Survival 4 ranks; minor OCR typo "spend lime" does not affect mechanics): wear monster trophies occupying throat/waist slots for +2 Intimidate vs creature type (up to +6), +1 save vs fear, -4 Diplomacy, and 1/day Will save morale surge.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; trophy-crafting from slain creature types and dynamic slot-occupied type-keyed bonus ladders are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:truebeliever',
    mechanicFamilies: ['divine:religious-class-patron-enforcement', 'combat:saving-throws', 'inventory:equipment'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TRUE BELIEVER [GENERAL] (docs/dnd35e/corpus/compendium/feats/complete_divine/TRUE_BELIEVER_GENERAL.md; prereq patron deity alignment match): 1/day +2 insight bonus declared before a saving throw, plus qualifies wearer to activate divine relics.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; pre-roll 1/day declared saving-throw boosts and divine relic activation gating are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:truenamerebuttal',
    mechanicFamilies: ['magic:spellcasting', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:truename-utterance-recitation-resolution'],
    evidence: [
      'First review (lane feats-f03-01): TRUENAME REBUTTAL [GENERAL] (docs/dnd35e/corpus/compendium/feats/tome_of_magic/TRUENAME_REBUTTAL_GENERAL.md; prereq Truespeak 9 ranks): immediate-action Truespeak vs Truespeak check (+10 enemy personal truename) to counter an opponent utterance.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; the Truename/Truespeak utterance resolution subsystem (`cartridge:truename-utterance-recitation-resolution`) is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:truenameresearch',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:truename-utterance-recitation-resolution'],
    evidence: [
      'First review (lane feats-f03-01): TRUENAME RESEARCH [GENERAL] (docs/dnd35e/corpus/compendium/feats/tome_of_magic/TRUENAME_RESEARCH_GENERAL.md; prereq Knowledge (any) 6 ranks, Truespeak 6 ranks): +2 research bonus to uncover personal truenames and halves research time/cost.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Truename utterance/personal-truename research subsystem (`cartridge:truename-utterance-recitation-resolution`) is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:truenametraining',
    mechanicFamilies: ['magic:spellcasting', 'skills:skill-checks'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:truename-utterance-recitation-resolution'],
    evidence: [
      'First review (lane feats-f03-01): TRUENAME TRAINING [GENERAL] (docs/dnd35e/corpus/compendium/feats/tome_of_magic/TRUENAME_TRAINING_GENERAL.md; prereq Int 13): treats Truespeak as a class skill for all classes.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Truespeak skill and truename utterance resolution subsystem (`cartridge:truename-utterance-recitation-resolution`) are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tumblingfeint',
    mechanicFamilies: ['skills:skill-checks', 'combat:action-economy', 'combat:reactions-auras'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TUMBLING FEINT [GENERAL] (docs/dnd35e/corpus/compendium/feats/players_handbook_2/TUMBLING_FEINT_General.md; prereqs Bluff 4 ranks, Tumble 4 ranks): swift action designates foe; if you successfully Tumble past/through that foe without AoO this turn, gain +5 on Bluff feint check against them until your next turn.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; swift target designation paired with AoO-avoidance Tumble outcome triggers granting subsequent Bluff feint bonuses are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tunnelfighting',
    mechanicFamilies: ['spatial:movement-reach', 'combat:attack-resolution', 'combat:conditions'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TUNNEL FIGHTING (docs/dnd35e/corpus/compendium/feats/dungeonscape/TUNNEL_FIGHTING.md; prereq BAB +1): removes squeezing -4 attack and -4 AC penalties and lets you still flank/threaten while squeezing (double movement cost still applies).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; narrow-space squeezing state penalties and squeezing threat/flanking suppression are not modeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tunnelfighting:general-races-of-stone',
    mechanicFamilies: [],
    readiness: 'source-blocked',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TUNNEL FIGHTING [GENERAL] (docs/dnd35e/corpus/compendium/feats/races_of_stone/TUNNEL_FIGHTING_GENERAL.md): canonical Normal clause has destroyed minus signs (`takes a 4 penalty on attack rolls and a 4 penalty to AC`) and encoding corruption (`Players`).',
      'Source quality blocker: replacement glyphs (``) destroy numeric signs on mechanical squeezing penalties in the Races of Stone extraction, preventing exact canonical comparison until fixed at source.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:tunnelriding',
    mechanicFamilies: ['skills:ride-and-mount-handling', 'spatial:movement-reach'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:mounted-combat-lifecycle'],
    evidence: [
      'First review (lane feats-f03-01): TUNNEL RIDING [GENERAL] (docs/dnd35e/corpus/compendium/feats/races_of_stone/TUNNEL_RIDING_GENERAL.md; prereqs Mounted Combat, Tunnel Fighting, Ride 4 ranks): mount and rider do not suffer squeezing attack/AC penalties or double movement cost in narrow passages matching rider size.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; full mounted combat lifecycle (`cartridge:mounted-combat-lifecycle`) and mounted squeezing exemptions are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:turtledart',
    mechanicFamilies: ['combat:reactions-auras', 'inventory:equipment'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TURTLE DART [STYLE] (docs/dnd35e/corpus/compendium/feats/races_of_stone/TURTLE_DART_STYLE.md; prereqs Armor Proficiency (heavy), Exotic Armor/Shield Proficiency, Weapon Focus (short sword)): wearing exotic heavy armor with extreme/tower shield while striking with a short sword prevents the struck opponent from making AoOs for moving away that round.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; exotic armor/shield proficiency gates plus strike-hit-triggered per-target AoO suppression are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twinpower',
    mechanicFamilies: ['magic:psionic-manifestation', 'magic:psionic-augmentation'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:metapsionic-fee-economy', 'cartridge:psionic-focus-subsystem'],
    evidence: [
      'First review (lane feats-f03-01): TWIN POWER [METAPSIONIC] (docs/dnd35e/corpus/compendium/feats/psionic/TWIN_POWER_METAPSIONIC.md): expend psionic focus + +6 PP fee to manifest the same power twice simultaneously at the same target/area.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; psionic focus expenditure (`cartridge:psionic-focus-subsystem`), metapsionic PP fee economy (`cartridge:metapsionic-fee-economy`), and simultaneous dual manifestation are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twinspell',
    mechanicFamilies: ['magic:metamagic-concentration-dispel'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:metamagic-descriptor-extensions'],
    evidence: [
      'First review (lane feats-f03-01): TWIN SPELL [METAMAGIC] (docs/dnd35e/corpus/compendium/feats/complete_arcane/TWIN_SPELL_METAMAGIC.md): +4 spell level; spell takes effect twice in the same area or on the same target simultaneously.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; `DnD35MetamagicDescriptorSchema` (`cartridge:metamagic-descriptor-extensions`) cannot express simultaneous dual-cast metamagic duplication. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twobladedmindblade',
    mechanicFamilies: ['combat:attack-resolution', 'combat:full-attack-routines', 'magic:psionic-manifestation'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:soulknife-mind-blade-and-essentia-investment'],
    evidence: [
      'First review (lane feats-f03-01): TWO-BLADED MIND BLADE [PSIONIC] (docs/dnd35e/corpus/compendium/feats/complete_psionic/TWO-BLADED_MIND_BLADE_PSIONIC.md; prereqs Mind Blade, shape mind blade, Two-Weapon Fighting): adds two-bladed sword option to Soulknife `shape mind blade` feature (treat both ends as light if thrown, otherwise normal double weapon).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Soulknife mind-blade chassis (`cartridge:soulknife-mind-blade-and-essentia-investment`) is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twoweapondefense',
    mechanicFamilies: ['composition:declarative-effects', 'combat:full-attack-routines', 'state:stat-dag-projection'],
    readiness: 'verified-implemented',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TWO-WEAPON DEFENSE [GENERAL] (docs/dnd35e/corpus/compendium/feats/core/TWO-WEAPON_DEFENSE_GENERAL.md; prereqs Dex 15, Two-Weapon Fighting): +1 shield bonus to AC while wielding a double weapon or two weapons (increases to +2 when fighting defensively or total defense).',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/two_weapon_defense.json` (authors +1 base shield modifier under `wielding:two_weapons` and +2 upgrade under `combat:fighting_defensively`/`combat:total_defense`). Live-pipeline test: `tests/dnd35e/character_builder/feats_registry_and_mechanics.test.ts::evaluates Two-Weapon Defense (+1/+2 shield AC when dual-wielding) and Improved/Greater TWF extra off-hand attacks` verifies +1 shield AC when dual-wielding.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twoweaponfighting',
    mechanicFamilies: ['combat:full-attack-routines', 'composition:declarative-effects', 'combat:attack-resolution'],
    readiness: 'verified-implemented',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TWO-WEAPON FIGHTING [GENERAL] (docs/dnd35e/corpus/compendium/feats/core/TWO-WEAPON_FIGHTING_GENERAL.md; prereq Dex 15): reduces primary-hand TWF penalty by 2 (from -6 to -4) and off-hand penalty by 6 (from -10 to -4), becoming -2/-2 with a light off-hand weapon.',
      'Exact Tier 3 artifact: `public/data/rulesets/dnd35e/feats/two_weapon_fighting.json` (`twf_penalty_reduction`). Live-pipeline tests: `tests/dnd35e/combat/equipment_and_strike_modifiers.test.ts::buildCombatRuleOverridesFromActiveRules resolves combat parameters without hardcoded feat IDs` proves `-2/-2` penalties and `tests/dnd35e/character_builder/feats_registry_and_mechanics.test.ts::evaluates Two-Weapon Defense (+1/+2 shield AC when dual-wielding) and Improved/Greater TWF extra off-hand attacks` exercises live dual-wielding strike evaluation.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twoweaponpounce',
    mechanicFamilies: [],
    readiness: 'source-blocked',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TWO-WEAPON POUNCE [General] (docs/dnd35e/corpus/compendium/feats/players_handbook_2/TWO-WEAPON_POUNCE_General.md): canonical Benefit clause has a destroyed minus sign on the AC penalty (`The 2 penalty to AC from charging till applies.`).',
      'Source quality blocker: replacement glyph (``) destroys the numeric sign on the charge AC penalty in the PHB2 extraction, blocking canonical fidelity verification until repaired.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twoweaponrend',
    mechanicFamilies: ['combat:damage-vitality', 'combat:full-attack-routines'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TWO-WEAPON REND [EPIC] (docs/dnd35e/corpus/compendium/feats/epic/TWO-WEAPON_REND_EPIC.md; prereqs Dex 15, BAB +9, Improved Two-Weapon Fighting, Two-Weapon Fighting): once per round when hitting an opponent with both primary and off-hand weapons, deal automatic extra damage equal to base damage of smaller weapon + 1.5x Str mod.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; cross-hand strike-ledger tracking (both hands hit same target in same round) triggering automatic rend damage from smaller-weapon die + 1.5x Str is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:twoweaponrend:general-players-handbook-2',
    mechanicFamilies: ['combat:damage-vitality', 'combat:full-attack-routines'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-01): TWO-WEAPON REND [General] (docs/dnd35e/corpus/compendium/feats/players_handbook_2/TWO-WEAPON_REND_General.md; prereqs Dex 17, BAB +11, Two-Weapon Fighting; minor OCR noise "In-has" readable): once per round when hitting an opponent with both weapons, deal automatic extra 1d6 + 1.5x Str mod slashing damage.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; same-target same-round dual-hit tracking triggering 1d6 + 1.5x Str rend damage is absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:umbralshroud',
    mechanicFamilies: ['combat:action-economy', 'combat:conditions', 'spatial:senses-cover-stealth'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:reserve-gated-save-or-condition-activation'],
    evidence: [
      'First review (lane feats-f03-01): UMBRAL SHROUD [RESERVE] (docs/dnd35e/corpus/compendium/feats/complete_champion/UMBRAL_SHROUD_RESERVE.md; prereq cast 3rd-level spells): with an available 3rd+ darkness spell, standard-action 30-ft Will-negates grants foe 5% x highest available darkness spell level miss chance until next turn (ignores sightless/Blind-Fight); secondary +10 ft darkvision.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; reserve-slot-gated save-or-condition active powers (`cartridge:reserve-gated-save-or-condition-activation`) and attacker-specific miss-chance debuffs are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:umbralspell',
    mechanicFamilies: ['magic:metamagic-concentration-dispel'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:metamagic-descriptor-extensions'],
    evidence: [
      'First review (lane feats-f03-01): UMBRAL SPELL [METAMAGIC] (docs/dnd35e/corpus/compendium/feats/drow_underdark/UMBRAL_SPELL_METAMAGIC.md; prereq Spellcraft 4 ranks): +1 spell level; adds `[darkness]` descriptor to modified spell.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; `DnD35MetamagicDescriptorSchema` (`cartridge:metamagic-descriptor-extensions`) cannot inject spell descriptor mutations such as `[darkness]` onto metamagic casts. No live-pipeline test cited.'
    ],
    confidence: 'high'
  }
];

const F03_02: ReadonlyArray<PatchSpec> = [
  {
    entryId: 'feats:unavoidablestrike',
    mechanicFamilies: ['combat:attack-resolution', 'magic:psionic-augmentation'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:psionic-focus-economy', 'cartridge:psionic-focus-subsystem'],
    evidence: [
      'First review (lane feats-f03-02): UNAVOIDABLE STRIKE [PSIONIC] (docs/dnd35e/corpus/compendium/feats/psionic/UNAVOIDABLE_STRIKE_PSIONIC.md; prereqs Str 13, Psionic Fist, BAB +5): expend psionic focus to resolve next unarmed strike or natural weapon attack as a melee touch attack.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; psionic focus expenditure (`cartridge:psionic-focus-subsystem`) and focus-gated touch-attack resolution overrides (`cartridge:psionic-focus-economy`) are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unbelievableluck',
    mechanicFamilies: ['combat:saving-throws', 'progression:resource-pools-class-features', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNBELIEVABLE LUCK [LUCK] (docs/dnd35e/corpus/compendium/feats/complete_scoundrel/UNBELIEVABLE_LUCK_LUCK.md; prereq any other luck feat): +2 luck bonus to lowest base saving throw (choice on ties) while >= 1 luck reroll remains, plus +2 daily luck rerolls.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Complete Scoundrel luck-reroll pool tracking and reserve-conditional dynamic lowest-base-save bonus selection are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:uncannyaccuracy',
    mechanicFamilies: ['combat:attack-resolution', 'spatial:senses-cover-stealth'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:ranged-weapon-attack-pipeline'],
    evidence: [
      'First review (lane feats-f03-02): UNCANNY ACCURACY [EPIC] (docs/dnd35e/corpus/compendium/feats/epic/UNCANNY_ACCURACY_EPIC.md; prereqs Dex 21, Point Blank Shot, Precise Shot, Improved Precise Shot, Spot 20 ranks): ranged attacks ignore all cover (including total cover if arrow can reach) and concealment miss chances other than total concealment.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; the ranged weapon attack pipeline (`cartridge:ranged-weapon-attack-pipeline`) and total-cover bypasses are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unconditionalpower',
    mechanicFamilies: ['magic:psionic-manifestation', 'magic:psionic-augmentation', 'combat:conditions'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:metapsionic-fee-economy', 'cartridge:psionic-focus-subsystem'],
    evidence: [
      'First review (lane feats-f03-02): UNCONDITIONAL POWER [METAPSIONIC] (docs/dnd35e/corpus/compendium/feats/psionic/UNCONDITIONAL_POWER_METAPSIONIC.md): expend psionic focus + +8 PP metapsionic fee to manifest a power despite dazed, confused, nauseated, stunned, or similar mind-disabling conditions.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; psionic focus expenditure (`cartridge:psionic-focus-subsystem`), metapsionic PP fees (`cartridge:metapsionic-fee-economy`), and action-incapacity condition bypass are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:undeadleadership',
    mechanicFamilies: ['skills:leadership-and-command-authority'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:leadership-cohort-recruitment-lifecycle', 'cartridge:leadership-follower-capacity-modifiers'],
    evidence: [
      'First review (lane feats-f03-02): UNDEAD LEADERSHIP [GENERAL] (docs/dnd35e/corpus/compendium/feats/libris_mortis/UNDEAD_LEADERSHIP_GENERAL.md; prereqs Char level 6+, nongood alignment): grants an undead cohort and undead followers with +2/+4 Leadership modifiers for undead, negative energy affinity, or base-of-operations tombs.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; cohort/follower recruitment lifecycle (`cartridge:leadership-cohort-recruitment-lifecycle`) and race/type-scoped follower/leadership modifiers (`cartridge:leadership-follower-capacity-modifiers`) are incomplete. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:undeadmastery',
    mechanicFamilies: ['divine:turning-domain-powers', 'creatures:summons-companions'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNDEAD MASTERY [DIVINE][EPIC] (docs/dnd35e/corpus/compendium/feats/epic/UNDEAD_MASTERY_DIVINEEPIC.md; prereqs Cha 21, rebuke/command undead): raises maximum controlled undead HD cap via rebuke/command undead to 10 x character/cleric level.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; general rebuke/command undead minion HD cap tracking and 10x multiplier overrides are not implemented. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:undeadmeldshaper',
    mechanicFamilies: ['magic:spellcasting', 'progression:resource-pools-class-features', 'combat:saving-throws', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNDEAD MELDSHAPER [MONSTROUS] (docs/dnd35e/corpus/compendium/feats/magic_of_incarnum/UNDEAD_MELDSHAPER_MONSTROUS.md; prereqs undead type, meldshaper level 1st): replaces Constitution with Wisdom for determining maximum shaped soulmelds and soulmeld save DCs.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; `incarnum.ts` soulmeld capacity and DC calculations assume Constitution without a feat-side ability-substitution override to Wisdom. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:underfootcombat',
    mechanicFamilies: ['spatial:movement-reach', 'combat:reactions-auras', 'spatial:senses-cover-stealth'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNDERFOOT COMBAT [General] (docs/dnd35e/corpus/compendium/feats/races_of_the_wild/UNDERFOOT_COMBAT_General.md; prereqs Small or smaller size, Tumble 10 ranks): enter/move through space of foes >= 2 size categories larger without provoking AoOs and gain +4 soft-cover AC while sharing their space.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; multi-size square-sharing without AoO and dynamic occupancy-scoped +4 soft-cover AC projection are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:undermountaintactics',
    mechanicFamilies: ['combat:attack-resolution', 'combat:conditions', 'spatial:movement-reach'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:feat-authored-tactical-option-sets'],
    evidence: [
      'First review (lane feats-f03-02): UNDERMOUNTAIN TACTICS [TACTICAL] (docs/dnd35e/corpus/compendium/feats/dungeonscape/UNDERMOUNTAIN_TACTICS_TACTICAL.md; prereq BAB +6): grants three dungeon-combat tactical options (Doorway Blocking double AoOs, Tunnel Crushing squeezing bull rush, Wall Fighting corner AC/flank denial).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; feat-authored tactical option sets with spatial/turn-state triggers (`cartridge:feat-authored-tactical-option-sets`) are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:undoresistance',
    mechanicFamilies: ['combat:immunities-resistances', 'combat:attack-resolution'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNDO RESISTANCE (docs/dnd35e/corpus/compendium/feats/fiendish_codex_2/UNDO_RESISTANCE.md; prereqs sneak attack/sudden strike/skirmish, BAB +4): hitting a creature with a cold iron weapon on a sneak/skirmish/sudden-strike attack reduces target SR by 1 per precision die for 1 hour (stacking down to SR 0).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; precision-damage + cold-iron material on-hit debuffs applying stacking timed Spell Resistance reductions are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:undyingfate',
    mechanicFamilies: ['magic:spellcasting', 'divine:religious-class-patron-enforcement', 'combat:action-economy'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:feat-granted-class-domain-spell-list-expansion'],
    evidence: [
      'First review (lane feats-f03-02): UNDYING FATE [INITIATE] (docs/dnd35e/corpus/compendium/feats/races_of_destiny/UNDYING_FATE_INITIATE.md; prereqs Cleric level 3rd, patron deity Wee Jas): use `deathwatch` at will as a swift Ex ability and add False Life, Halt Undead, Blight, and Finger of Death to cleric spell list.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; declarative feat-granted class spell-list expansion (`cartridge:feat-granted-class-domain-spell-list-expansion`) plus patron-deity prereq gating and swift Ex deathwatch are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unholystrike',
    mechanicFamilies: ['combat:attack-resolution', 'combat:damage-vitality', 'composition:declarative-effects'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:feat-granted-aligned-weapon-damage-riders'],
    evidence: [
      'First review (lane feats-f03-02): UNHOLY STRIKE [EPIC] (docs/dnd35e/corpus/compendium/feats/epic/UNHOLY_STRIKE_EPIC.md; prereq any evil alignment, +2d6 sneak attack or smite good): unarmed/natural/manufactured weapons count as evil-aligned for DR and deal +2d6 unholy damage against good creatures (bestows 1 negative level on good wielders).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; feat-granted aligned on-hit damage riders and evil alignment DR tags (`cartridge:feat-granted-aligned-weapon-damage-riders`) are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unnaturalwill',
    mechanicFamilies: ['composition:declarative-effects', 'combat:saving-throws', 'rules:prerequisites', 'state:stat-dag-projection'],
    readiness: 'authorable-now',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNNATURAL WILL (docs/dnd35e/corpus/compendium/feats/heroes_of_horror/UNNATURAL_WILL.md; prereqs Cha 12, Iron Will): adds Charisma modifier as an untyped bonus to all Will saving throws against fear effects (stacks with Wisdom).',
      'Authorability check: no Tier 3 feat JSON yet, but Cha >= 12 and `iron_will` prerequisites exist (`prerequisites.ts`), `DnD35DeclarativeModifierSchema` supports `valueFormula: { kind: "ability_modifier", ability: "cha" }` on `target: "save:will"`, `type: "untyped"` (`dynamic_formulas.ts`), and `dag_helpers.ts` / `magic_items_and_spell_parity.test.ts` match `condition.effectTagsAny: ["fear", "descriptor:fear"]`. No feat-specific live test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unnervingcalm',
    mechanicFamilies: ['combat:action-economy', 'skills:skill-checks'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNNERVING CALM [GENERAL] (docs/dnd35e/corpus/compendium/feats/tome_of_battle/UNNERVING_CALM_GENERAL.md; prereq one Diamond Mind maneuver): substitutes Concentration (at +4) for Intimidate in Tome of Battle `duel of wills` exchanges, granting +2 morale attack if declined.',
      'Runtime/artifact check: no Tier 3 feat artifact exists; Tome of Battle `duel of wills` encounter exchange and skill-substitution duel trigger are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unquenchableflameoflife',
    mechanicFamilies: ['combat:saving-throws', 'state:stat-dag-projection'],
    readiness: 'composition-required',
    primitiveGapIds: [],
    evidence: [
      'First review (lane feats-f03-02): UNQUENCHABLE FLAME OF LIFE [GENERAL] (docs/dnd35e/corpus/compendium/feats/libris_mortis/UNQUENCHABLE_FLAME_OF_LIFE_GENERAL.md): +2 bonus on saving throws against supernatural and extraordinary special abilities of undead (or use favored enemy (undead) bonus if higher).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; attacker-type + ability-category (`Ex`/`Su` from undead) save conditions and max-with-favored-enemy substitution are unmodeled. No live-pipeline test cited.'
    ],
    confidence: 'high'
  },
  {
    entryId: 'feats:unseenarrow',
    mechanicFamilies: ['combat:attack-resolution', 'combat:damage-vitality', 'magic:spellcasting'],
    readiness: 'cartridge-primitive-missing',
    primitiveGapIds: ['cartridge:ranged-weapon-attack-pipeline'],
    evidence: [
      'First review (lane feats-f03-02): UNSEEN ARROW [GENERAL] (docs/dnd35e/corpus/compendium/feats/tome_of_magic/UNSEEN_ARROW_GENERAL.md; prereq unseen weapon class feature): extends shadowblade `unseen weapon` surprise/damage feature to ranged/thrown weapons within 30 ft (+30 ft extra reach vs normal).',
      'Runtime/artifact check: no Tier 3 feat artifact exists; the ranged weapon attack pipeline (`cartridge:ranged-weapon-attack-pipeline`) plus Tome of Magic shadowblade `unseen weapon` class feature are absent. No live-pipeline test cited.'
    ],
    confidence: 'high'
  }
];

function emit(inputPath: string, outPath: string, specs: ReadonlyArray<PatchSpec>): void {
  const inputs: InputRow[] = fs
    .readFileSync(inputPath, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as InputRow);
  if (inputs.length !== specs.length) {
    throw new Error(`Count mismatch on ${inputPath}: ${inputs.length} vs ${specs.length}`);
  }
  const byId = new Map(inputs.map((r) => [r.entryId, r]));
  const lines: string[] = [];
  for (const spec of specs) {
    const inp = byId.get(spec.entryId);
    if (!inp) throw new Error(`Missing input row ${spec.entryId} in ${inputPath}`);
    for (const fam of spec.mechanicFamilies) {
      if (!fps[fam]) throw new Error(`Unknown family ${fam} on ${spec.entryId}`);
    }
    for (const gid of spec.primitiveGapIds) {
      if (!registeredGaps.has(gid)) throw new Error(`Unknown gapId ${gid} on ${spec.entryId}`);
    }
    const fams = [...spec.mechanicFamilies].sort();
    const fp = fams.length === 0 ? inv.runtimeFingerprint : fams.map((f) => fps[f]).join(',');
    const out = {
      entryId: spec.entryId,
      mechanicFamilies: fams,
      readiness: spec.readiness,
      reviewedSourceBlob: inp.sourceBlob,
      reviewedRuntimeFingerprint: fp,
      primitiveGapIds: spec.primitiveGapIds,
      evidence: spec.evidence,
      confidence: spec.confidence,
      reviewStatus: 'complete'
    };
    lines.push(JSON.stringify(out));
  }
  fs.writeFileSync(outPath, lines.join('\n') + '\n');
  console.log(`Wrote ${lines.length} rows to ${outPath}`);
}

emit('.staging/lanes/feats-f03-01.input.jsonl', 'docs/dnd35e/corpus/catalogue/audit/lane-patches/feats-f03-01.jsonl', F03_01);
emit('.staging/lanes/feats-f03-02.input.jsonl', 'docs/dnd35e/corpus/catalogue/audit/lane-patches/feats-f03-02.jsonl', F03_02);
