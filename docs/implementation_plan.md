# Wave 222E (Task 222.5) — Implementation Plan (Phase 2)

**Milestone / Task:** Wave 222E (Task 222.5 — `docs/MILESTONES.md:2954`)  
**Title:** Full Corpus Re-Audit, Readiness Promotion, Lineage Wipe Prevention & Final Verification  
**Research Basis:** Confirmed `./docs/research_notes.md` (Pass 2)  
**Status:** Phase 2 Implementation Plan — Awaiting Explicit User Approval (`AGENTS.md` §1 Gate 2)

---

## 1. Re-Evaluation of Generalizations Against Concrete Design

With exact TypeScript signatures, files, and call flows drafted, each generalization from Research Pass 2 is re-tested below:

| Primitive / Extension | Reuse Contract | Explicit Non-Goals | Verdict |
| :--- | :--- | :--- | :--- |
| **3-Layer Lineage Wipe Prevention** (`scripts/audit-dnd35e-corpus/{review_lineage.ts,audit-dnd35e-corpus.ts}`, `scripts/validate-audit-catalogue.ts`) | (1) `applyAuditReviewLineage` auto-carries `source-blocked` / `reference-only` reviews to the live `globalRuntimeFingerprint` whenever `sourceBlob` & `sourceQuality` are unchanged; (2) `audit-dnd35e-corpus.ts` calls `detectChangedPrimitiveFamilies()` up front and aborts on stale primitive registries unless `--allow-stale-primitives` is passed; (3) runtime-only drift demotes `reviewStatus` to `'legacy-unverified'` while preserving `readiness`, `mechanicFamilies`, `primitiveGapIds`, `evidence`, and `confidence`, and `validate-audit-catalogue.ts` fails on `legacyUnverifiedRows > 0` unless `--allow-pending`. | Never auto-carry rows whose `sourceBlob` or `sourceQuality` changed (source-doc edits MUST reset to `'pending'` / `'not-reviewed'`). Never let `'legacy-unverified'` pass default validation. | **KEEP (Clean, minimal, permanent fix)** |
| **Open-Gap Validation on `*-primitive-missing`** (`scripts/validate-audit-catalogue/domain_entries.ts`) | `validateSourceEntry(..., openGapIds)` requires any complete `cartridge-primitive-missing` or `console-primitive-missing` row to cite at least one ID present in `openGapIds` (while still validating all cited IDs against `gapIds`). | Do not forbid closed gap IDs from existing in `gaps-cartridge.jsonl` or being mentioned in prose `evidence` notes. | **KEEP (1-parameter extension)** |
| **Single-File JSON Dictionary Support & `Skill:` Prefix Fix** (`scripts/audit-dnd35e-corpus/registry_index.ts`) | `readRegistryObjects` checks `statSync(definition.root).isFile()` to read single-file JSON dictionaries (`item_enhancements.json`) alongside directory registries. `rulesSkillTitleVariants(rawTitle)` checks `/^\s*skill:\s*(.+)$/i` on raw `title` before calling `normalizeAuditTitle`. Deterministic alias arrays cover `classes`, `spells`, `items`, `psionics`, `races`, `monsters`. | No fuzzy string matching. Do not index internal engine tables (`crafting_rules.json`, `leadership.json`, `command_authority.json`, `familiars.json`) that have no 1:1 domain ledger rows. | **KEEP (Clean, deterministic)** |
| **Dead-Code Fix in `reverse_gap_records.ts:25`** (`scripts/validate-audit-catalogue/reverse_gap_records.ts`) | Replace `!isStringArray(parsed['gameArtifacts'])` with `!Array.isArray(parsed['gameArtifacts'])` so `sourceMatchKeys` actually populates and catches any reverse-gap artifact that already has a domain match. | No schema change—strictly fixes a dead validation branch discovered during Phase 2 inspection. | **ADD (Bugfix in existing validator)** |

---

## 2. SPOC & Reuse Table

| Operation / Concern | Canonical SPOC Unit (Reuse / Extend / Create) | Call Sites Routed Through It | Bypass / Duplication Prevented |
| :--- | :--- | :--- | :--- |
| **Review Lineage Carry-Forward & Non-Destructive Drift** | **Extend** `scripts/audit-dnd35e-corpus/review_lineage.ts#applyAuditReviewLineage` | `scripts/audit-dnd35e-corpus.ts`, `tests/core/audit_catalogue_lineage.test.ts` | Prevents destructive wipes of `source-blocked`/`reference-only` or runtime-drifted human reviews. |
| **Primitive Staleness Pre-Flight** | **Reuse** `scripts/audit-dnd35e-corpus/lane_generator.ts#detectChangedPrimitiveFamilies` | `scripts/audit-dnd35e-corpus.ts` (pre-flight guard), `scripts/prepare-audit-lanes.ts` | Prevents running corpus generation against stale `primitives-*.jsonl`. |
| **Tier-3 Artifact Indexing & Alias Matching** | **Extend** `scripts/audit-dnd35e-corpus/registry_index.ts` (`readRegistryObjects`, `findArtifactMatches`, `resolveAliasesForDomain`) | `scripts/audit-dnd35e-corpus.ts`, `reverse_gaps.ts`, `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts`, `tests/core/audit_catalogue_lineage.test.ts` | Eliminates unindexed `item_enhancements.json`, broken `Skill:` prefix strip, and missing class/spell/ring/rod aliases. |
| **Console Primitive Partition Merging** | **Reuse** `scripts/merge-console-primitives.ts` | Partition edits in `audit/console-primitives/*.jsonl` → `primitives-console.jsonl` | Prevents split-brain edits directly to merged `primitives-console.jsonl`. |
| **Cartridge Fingerprint Recomputation** | **Reuse** `scripts/recompute-primitive-fingerprints.ts` | `docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl` | Single source of SHA-256 primitive-family fingerprints matching `freshness_gate.ts`. |
| **Domain Review Patching & Lineage Refresh** | **Reuse** `scripts/audit-dnd35e-corpus/lane_patch.ts#applyReviewPatch` + `lane_generator.ts#refreshCompletedRowLineage` | Step 3 lineage recovery + Step 5 curated promotions | Guarantees generated source/artifact fields are never mutated and `sourceBlob` exact match is enforced. |
| **Catalogue Validation & Freshness Gate** | **Extend** `scripts/validate-audit-catalogue.ts`, `domain_entries.ts`, `reverse_gap_records.ts` | Wave 222E final validation & future waves | Enforces `0` pending, `0` `legacy-unverified`, open-gap citations on `*-primitive-missing`, live fingerprints, and real reverse-gap disjointness. |
| **SSOT & Prompt-Kit Sync** | **Reuse** `scripts/map-codebase.ts`, `scripts/ssot_parity.ts`, `scripts/generate-ai-prompt-kit.ts` | Step 7 documentation & registry sync | Zero manual edits to generated `docs/SSOT_*.md` or `ai-prompt-kit/`. |

---

## 3. Declarative Purity & Canonical Schema Audit

| Behavior | Rejected Imperative Shortcut | Chosen Declarative / Deterministic Mechanism | Passes Litmus Test? |
| :--- | :--- | :--- | :--- |
| Indexing `item_enhancements.json` | Bespoke `readItemEnhancements()` branch in `audit-dnd35e-corpus.ts` | Generic single-file `.json` dictionary support in `REGISTRIES` / `readRegistryObjects` (`registry_index.ts`) | **Yes** — any new entry in `item_enhancements.json` or future single-file registry indexes automatically. |
| Matching `Skill: <Name>` rules pages | Hardcoding 39 skill alias rows in `registry_index.ts` | Fixing `rulesSkillTitleVariants(rawTitle)` to strip `/^\s*skill:\s*/i` before `normalizeAuditTitle` | **Yes** — any newly authored `skills/*.json` matches its `Skill: <Name>` page with zero `.ts` edits. |
| Preserving source-only reviews | Whitelisting `monsters`/`races` domain names in `review_lineage.ts` | Checking declarative readiness semantics (`source-blocked` / `reference-only`) + unchanged `sourceBlob` & `sourceQuality` | **Yes** — applies uniformly across all 9 domains. |
| Curated Wave 222E promotions | Writing an auto-promoter that marks all `presence !== 'none'` rows `verified-implemented` | Explicit curated `lane_patch.ts` patch rows citing real Wave 222A–222D test suites and preserving the `0` deity guardrail | **Yes** — maintains strict epistemic honesty. |

---

## 4. Detailed Step-by-Step Plan & Concrete Code Snippets

### Step 1 — Audit Tooling SPOC Fixes (`scripts/audit-dnd35e-corpus/` & `scripts/validate-audit-catalogue/`)

#### 1A. `scripts/audit-dnd35e-corpus/review_lineage.ts` — Layer 1 & Layer 3 Lineage Safeguards

```ts
const SOURCE_ONLY_READINESSES: ReadonlySet<AuditReadiness> = new Set<AuditReadiness>([
  'source-blocked',
  'reference-only'
]);

function markRuntimeStaleReview(current: AuditSourceEntry, previous: AuditSourceEntry): AuditSourceEntry {
  return {
    ...current,
    mechanicFamilies: previous.mechanicFamilies,
    primitiveGapIds: previous.primitiveGapIds,
    evidence: previous.evidence,
    readiness: previous.readiness,
    reviewedSourceBlob: previous.reviewedSourceBlob,
    reviewedRuntimeFingerprint: previous.reviewedRuntimeFingerprint,
    confidence: previous.confidence,
    reviewStatus: 'legacy-unverified'
  };
}

export function applyAuditReviewLineage(
  current: AuditSourceEntry,
  previous: AuditSourceEntry | undefined,
  globalRuntimeFingerprint: string,
  knownRuntimeFingerprints: ReadonlySet<string>
): AuditSourceEntry {
  if (!previous || (previous.reviewStatus !== 'complete' && previous.reviewStatus !== 'legacy-unverified')) {
    return resetReviewState(current);
  }
  // Source document or source quality changed -> genuine source invalidation requires fresh review.
  if (previous.sourceQuality !== current.sourceQuality) return resetReviewState(current);
  if (previous.reviewedSourceBlob !== current.sourceBlob) return resetReviewState(current);
  if (previous.readiness === 'not-reviewed') return resetReviewState(current);
  if (previous.reviewedRuntimeFingerprint === null) return resetReviewState(current);

  // Layer 1: source-blocked / reference-only rows depend strictly on sourceBlob + sourceQuality.
  if (SOURCE_ONLY_READINESSES.has(previous.readiness) && previous.mechanicFamilies.length === 0) {
    return {
      ...current,
      mechanicFamilies: previous.mechanicFamilies,
      primitiveGapIds: previous.primitiveGapIds,
      evidence: previous.evidence,
      readiness: previous.readiness,
      reviewedSourceBlob: previous.reviewedSourceBlob,
      reviewedRuntimeFingerprint: globalRuntimeFingerprint,
      confidence: previous.confidence,
      reviewStatus: 'complete'
    };
  }

  const recordedFingerprints =
    previous.reviewedRuntimeFingerprint === globalRuntimeFingerprint
      ? [globalRuntimeFingerprint]
      : parseRuntimeFingerprintList(previous.reviewedRuntimeFingerprint);
  const hasLiveRuntimeLineage =
    recordedFingerprints.length > 0 &&
    recordedFingerprints.every(
      (fingerprint) => fingerprint === globalRuntimeFingerprint || knownRuntimeFingerprints.has(fingerprint)
    );

  // Layer 3: runtime-only drift preserves all review data non-destructively as 'legacy-unverified'.
  if (!hasLiveRuntimeLineage) return markRuntimeStaleReview(current, previous);

  return {
    ...current,
    mechanicFamilies: previous.mechanicFamilies,
    primitiveGapIds: previous.primitiveGapIds,
    evidence: previous.evidence,
    readiness: previous.readiness,
    reviewedSourceBlob: previous.reviewedSourceBlob,
    reviewedRuntimeFingerprint: previous.reviewedRuntimeFingerprint,
    confidence: previous.confidence,
    reviewStatus: previous.reviewStatus === 'legacy-unverified' ? 'legacy-unverified' : 'complete'
  };
}
```

#### 1B. `scripts/audit-dnd35e-corpus.ts` — Layer 2 Fail-Closed Primitive Staleness Pre-Flight

```ts
import { detectChangedPrimitiveFamilies } from './audit-dnd35e-corpus/lane_generator.ts';

function assertFreshPrimitiveRegistries(): void {
  if (process.argv.includes('--allow-stale-primitives')) return;
  const stale = detectChangedPrimitiveFamilies();
  if (stale.length === 0) return;
  const staleConsole = stale.filter((entry) => entry.tier === 'console').length;
  const staleCartridge = stale.filter((entry) => entry.tier === 'cartridge').length;
  throw new Error(
    `Refusing to overwrite domain ledgers while ${stale.length} primitive family fingerprint(s) are stale ` +
      `(${staleConsole} Console, ${staleCartridge} Cartridge).\n` +
      `Refresh primitive registries first:\n` +
      `  1. bun run scripts/merge-console-primitives.ts\n` +
      `  2. bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl\n` +
      `  3. Refresh completed row lineage (refreshCompletedRowLineage)\n` +
      `Or pass --allow-stale-primitives to run explicitly (runtime-stale rows will be preserved as legacy-unverified).`
  );
}
```

#### 1C. `scripts/validate-audit-catalogue.ts`, `domain_entries.ts` & `reverse_gap_records.ts`

- **`domain_entries.ts`**: Add `openGapIds: ReadonlySet<string>` parameter to `validateSourceEntry`:
  ```ts
  if (PRIMITIVE_GAP_READINESSES.includes(readiness as AuditReadiness)) {
    if (primitiveGapIdList.length === 0) {
      errors.push('primitive-missing rows must cite primitive gap IDs');
    } else if (!primitiveGapIdList.some((gapId) => openGapIds.has(gapId))) {
      errors.push('primitive-missing rows must cite at least one open primitive gap ID');
    }
  }
  ```
- **`validate-audit-catalogue.ts`**: Pass `primitiveLedger.openGapIds` into `validateSourceEntry`, track `legacyUnverifiedRows`, log it alongside `complete`/`pending`, and fail if `!allowPending && legacyUnverifiedRows > 0`.
- **`reverse_gap_records.ts:25`**: Fix `!isStringArray(parsed['gameArtifacts'])` → `!Array.isArray(parsed['gameArtifacts'])` so reverse-gap disjointness is genuinely enforced.

#### 1D. `scripts/audit-dnd35e-corpus/registry_index.ts` — 3 Deterministic Indexer Fixes

1. **Single-file JSON support in `readRegistryObjects` + add `item_enhancements` registry:**
   ```ts
   {
     registry: 'item_enhancements',
     root: join(RULESET_ROOT, 'item_enhancements.json'),
     domains: new Set<AuditDomainId>(['items'])
   }
   ```
   Inside `readRegistryObjects`: if `statSync(definition.root).isFile()`, read that single file directly (parsing its top-level `Record<string, RawObject>` where each entry has `id` [or key] and `name`); otherwise walk directory `.json` files as before.
2. **Fix `rulesSkillTitleVariants` to inspect raw `title` before normalization:**
   ```ts
   const RULES_SKILL_TITLE_REGEX = /^\s*skill:\s*(.+)$/i;

   function rulesSkillTitleVariants(rawTitle: string): readonly string[] {
     const match = RULES_SKILL_TITLE_REGEX.exec(rawTitle);
     if (!match || !match[1]) return [];
     const stripped = normalizeAuditTitle(match[1]);
     return stripped.length > 0 ? [stripped] : [];
   }
   ```
   Called inside `findArtifactMatches` (`registry_index.ts:249`) for `domain === 'rules'` passing raw `title` (NOT `normalized`!): `for (const variant of rulesSkillTitleVariants(title))`.
3. **Deterministic aliases (`CLASS_ALIASES`, updated `SPELL_ALIASES`, expanded `ITEM_FAMILY_ALIASES`):**
   - `CLASS_ALIASES` (wire `if (domain === 'classes') return CLASS_ALIASES;` into `resolveAliasesForDomain`):
     - `{ sourceTitle: 'Jester (base)', artifactId: 'jesterbase' }`
   - `SPELL_ALIASES` additions (`17` verified exact canonical corpus titles covering every corpus-present reverse-gap spell; only the `5` genuinely non-corpus/custom spells `breath_of_life`, `delay_disease`, `irians_light`, `superior_resistance`, `triadspell` remain in `reverse-gaps.jsonl`):
     - `'Arcane Focus: A copper piece Detect Tighmaevril'` → `'detect_tighmaevril'`
     - `'Awaken the Spirit (Crane Secret Spell)'` → `'awaken_the_spirit'`
     - `"BIGBY'S CRUSHING HAND"` → `'crushing_hand'`
     - `'Camouflage / Chameleon'` → `'camouflage'`
     - `'Cure Critical Wounds, Mass'` → `'cure_critical_wounds_mass'`
     - `'Cure Light Wounds, Mass / Healing Circle'` → `'cure_light_wounds_mass'`
     - `'Custom Spell: Blade Tempest Invocation'` → `'blade_tempest_invocation'`
     - `'Dispel Magic, Greater / Dispelling, Greater'` → `'greater_dispel_magic'`
     - `'Heal, Mass'` → `'heal_mass'`
     - `'Inflict Light Wounds, Mass'` → `'inflict_light_wounds_mass'`
     - `'Invisibility, Greater / Improved Invisibility'` → `'greater_invisibility'`
     - `'Magic Fang, Greater'` → `'greater_magic_fang'`
     - `'Magic Weapon, Greater'` → `'greater_magic_weapon'`
     - `'Reduce Person / Reduce'` → `'reduce_person'`
     - `'Resist Energy, Mass / Resist Elements, Mass'` → `'mass_resist_energy'`
     - `'Restoration, Lesser'` → `'lesser_restoration'`
     - `'Teleport, Greater'` → `'greater_teleport'`
   - `ITEM_FAMILY_ALIASES` additions (supporting both `items` and `item_enhancements` lookup via `domainToRegistries(domain)`):
     - Rings (`8`): `'Blinking'` → `'ring_of_blinking'`, `'Climbing'` → `'ring_of_climbing'`, `'Climbing, Improved'` → `'ring_of_climbing_improved'`, `'Freedom of Movement'` → `'ring_of_freedom_of_movement'`, `'Jumping'` → `'ring_of_jumping'`, `'Jumping, Improved'` → `'ring_of_jumping_improved'`, `'Swimming'` → `'ring_of_swimming'`, `'Swimming, Improved'` → `'ring_of_swimming_improved'`.
     - Metamagic Rods (`4`): `'Metamagic, Empower'` → `'rod_of_metamagic_empower_lesser'`, `'Metamagic, Enlarge'` → `'rod_of_metamagic_enlarge_lesser'`, `'Metamagic, Maximize'` → `'rod_of_metamagic_maximize_lesser'`, `'Metamagic, Silent'` → `'rod_of_metamagic_silent_lesser'`.
     - Spell Resistance enhancement family (`4` tiers): `'Spell Resistance'` → `['spell_resistance_13', 'spell_resistance_15', 'spell_resistance_17', 'spell_resistance_19']`.
   - Replace `domainToRegistry(domain): string | null` with `domainToRegistries(domain): readonly string[]` (`items` → `['items', 'item_enhancements']`, `monsters` → `['races', 'templates']`, others 1-element arrays) and update `artifactsById` to aggregate matches across all returned registries.

---

### Step 2 — Primitive Family Closure, Gap Anchor Repair & Fingerprint Refresh

1. **Fix `3` broken anchors in `docs/dnd35e/corpus/catalogue/audit/gaps-cartridge.jsonl`** (lines `105`, `129`, `139`):
   - Replace `src/rulesets/dnd35e/companions.ts#upsertLinkedServantActor` → `src/rulesets/dnd35e/companions/companion_spawning.ts#upsertLinkedServantActor`.
2. **Promote all `5` `partial` Console families to `complete` in `docs/dnd35e/corpus/catalogue/audit/console-primitives/`** (verbatim `test(...)` titles already verified against source test files for `test_references.ts`):
   - `simulation-attitude-relations.jsonl:5` (`console:social-action-execution`): set `supportStatus: "complete"`, `missingCapabilities: []`, append:
     `"tests/dnd35e/m221c_residuals_and_batch11.test.ts::Gaps 33–35: Animate City settlement gate, Resourceful Buyer non-stacking GP limit, and Wanderer Diplomacy social actions"`
   - `simulation-command-authority.jsonl:1` (`console:command-authority-and-gambit-control`): set `supportStatus: "complete"`, `missingCapabilities: []`, append:
     `"tests/dnd35e/magic/dnd35e_spatial_cover_summons_transit.test.ts::B3.13 & B3.14: templated summon hydration, HD control budget overflow, and command issuance"`
   - `simulation-command-authority.jsonl:2` (`console:settlement-and-homestead-governance`): set `supportStatus: "complete"`, `missingCapabilities: []`, append:
     `"tests/dnd35e/m221c_residuals_and_batch11.test.ts::Gaps 33–35: Animate City settlement gate, Resourceful Buyer non-stacking GP limit, and Wanderer Diplomacy social actions"`
   - `simulation-world-macro.jsonl:1` (`console:actor-life-stage-and-aging`): set `supportStatus: "complete"`, `missingCapabilities: []`, append:
     `"tests/dnd35e/creatures/dnd35e_advancement_templates_sla_provenance.test.ts::Gaps 5 & 6: Lifecycle provenance tagging (canonical vs simulation_assumption) and validator sourceReference gate"`
   - `simulation-world-macro.jsonl:2` (`console:gestation-and-egg-incubation`): set `supportStatus: "complete"`, `missingCapabilities: []`, append:
     `"tests/dnd35e/creatures/dnd35e_advancement_templates_sla_provenance.test.ts::Gaps 5 & 6: Lifecycle provenance tagging (canonical vs simulation_assumption) and validator sourceReference gate"`
3. **Also update `primitives-cartridge.jsonl` / `console-primitives/*.jsonl` SPOCs where Wave 222A–222D added governing files** (e.g., `src/systems/downtime_activity.system.ts`, `src/rulesets/dnd35e/skills/living_world_skill_checks.ts`, `src/rulesets/dnd35e/cartridge/dnd35e_passive_aura_helper.ts`) if applicable, then run:
   - `bun run scripts/merge-console-primitives.ts` → **`182 / 182` Console families `complete`** with live fingerprints.
   - `bun run scripts/merge-console-gaps.ts` → **`0` Console gaps**.
   - `bun run scripts/recompute-primitive-fingerprints.ts docs/dnd35e/corpus/catalogue/audit/primitives-cartridge.jsonl` → **`42 / 42` Cartridge families `complete`** with live fingerprints.
   - Verify `auditRegistryAnchors()` returns **`0` diagnostics** via:
     `bun -e "import { auditRegistryAnchors } from './scripts/audit-dnd35e-corpus/lane_generator.ts'; const d = auditRegistryAnchors(); console.log('anchor diagnostics:', d.length, d);"`

---

### Step 3 — Recover `f18b4e8` Review Lineage & Refresh Completed Fingerprints

1. **Non-destructive restoration predicate:** For each of the 9 domain ledgers, read `git show f18b4e8:docs/dnd35e/corpus/catalogue/audit/<domain>.jsonl`. Restore `mechanicFamilies`, `primitiveGapIds`, `evidence`, `readiness`, `reviewedSourceBlob`, `reviewedRuntimeFingerprint`, `confidence`, and `reviewStatus: 'complete'` **ONLY** when:
   - `current.reviewStatus === 'pending'` (or `current.readiness === 'not-reviewed'`), AND
   - `f18Row.reviewStatus === 'complete'`, AND
   - `current.sourceBlob === f18Row.sourceBlob` AND `current.sourceQuality === f18Row.sourceQuality`.
   This cleanly recovers all `1,481` unintentionally wiped rows without touching any rows edited since `f18b4e8` or any of the `85` backfilled/new `complete` monsters.
2. **Assign verified governing `mechanicFamilies` to the `9` family-less non-reference `rules` rows** (all IDs verified against `primitives-console.jsonl` / `primitives-cartridge.jsonl`) so zero runtime-dependent rows depend on `globalRuntimeFingerprint`:
   - `rules:dice` → `["console:rng-determinism"]`
   - `rules:roundingfractions` → `["state:stat-dag-projection"]`
   - `rules:thecoremechanic` → `["combat:opposed-checks", "skills:skill-checks", "combat:attack-resolution", "combat:saving-throws"]`
   - `rules:vitalstatistics` → `["console:actor-life-stage-and-aging", "abilities:ability-scores-hp"]`
   - `rules:toolspointbuycalc` → `["console:point-allocation-pools", "abilities:ability-scores-hp"]`
   - `rules:epicobstacles` → `["spatial:movement-reach", "skills:skill-checks"]`
   - `rules:objects` → `["console:structural-durability-maintenance", "combat:damage-vitality"]`
   - `rules:planes` → `["state:stat-dag-projection", "spatial:movement-reach", "console:field-aura-exposure"]`
   - `rules:treasure` → `["console:rng-determinism", "console:inventory-grant-and-drop", "inventory:crafting-economy"]`
3. **Refresh completed row lineage** (`lane_generator.ts#refreshCompletedRowLineage` has no standalone CLI script — invoke directly):
   `bun -e "import { refreshCompletedRowLineage } from './scripts/audit-dnd35e-corpus/lane_generator.ts'; console.log(refreshCompletedRowLineage());"`

---

### Step 4 — Re-Run `scripts/audit-dnd35e-corpus.ts`

Run `bun run scripts/audit-dnd35e-corpus.ts` (without `--allow-stale-primitives`!). Confirm:
- Pre-flight staleness check passes (`0` stale primitive families).
- `0` unintended lineage wipes (`0` `legacy-unverified` rows; only the `85` newly backfilled/added `complete` monster rows remain `pending` awaiting Step 5 promotion).
- `registry_index.ts` links `skills` (`39` `Skill:*` rules), `item_enhancements` (`26` items), `jesterbase`, `17` inverted/slash spells, rings, rods, SR tiers, and all `85 / 85` `complete` monsters cleanly.
- `reverse-gaps.jsonl`, `campaign-actor-evidence.jsonl`, and `inventory.json` regenerate deterministically.

---

### Step 5 — Apply Curated Wave 222E Promotions & Reclassifications via `lane_patch.ts`

**Canonical Wave 222 Test Suites Available for Citation:**
- Wave 222A: `tests/dnd35e/m222a_primitives_skills_conditions.test.ts`, `tests/dnd35e/magic/m222a_declared_spells_a_to_f.test.ts`, `tests/dnd35e/magic/m222a_declared_spells_g_to_z.test.ts`, `tests/dnd35e/magic/m222a_declared_psionics.test.ts`
- Wave 222B: `tests/dnd35e/m222b_declared_classes_races_rules.test.ts`, `tests/dnd35e/m222b_declared_feats.test.ts`, `tests/dnd35e/m222b_declared_items_enhancements.test.ts`, `tests/dnd35e/m222b_shipped_m220_m221c_parity.test.ts`
- Wave 222C: `tests/dnd35e/magic/m222c_authorable_spells_a.test.ts`, `tests/dnd35e/magic/m222c_authorable_spells_b_to_d.test.ts`, `tests/dnd35e/magic/m222c_authorable_psionics.test.ts`, `tests/dnd35e/m222c2_authorable_feats.test.ts`, `tests/dnd35e/m222c2_authorable_items.test.ts`, `tests/dnd35e/m222c3_base_classes.test.ts`, `tests/dnd35e/m222c3_prestige_classes_epic.test.ts`, `tests/dnd35e/m222c3_ua_variant_races.test.ts`
- Wave 222D: `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts`

Generate deterministic review patch files under `.staging/wave222e_patches/` (and **delete `.staging/wave222e_patches/`** after applying via `scripts/apply-audit-lane-patch.ts` / `applyReviewPatch`) covering all confirmed buckets, computing each row's `reviewedRuntimeFingerprint` from its live `mechanicFamilies` via `loadPrimitiveFamilyMap()`:

1. **`declared-only` → `verified-implemented` (`390` rows):** All `declared-only` rows across `spells` (`219`), `feats` (`103`), `items` (`20`), `classes` (`12`), `races` (`12`), `rules` (`14`), `psionics` (`10`) that have live Tier-3 artifacts (`presence !== 'none'`) or verified rule parity. *(Guardrail: **`19` deities stay `declared-only`** — do NOT touch `deities.jsonl`.)*
2. **`authorable-now` → `verified-implemented` (`386` rows):** All `authorable-now` rows across `spells` (`175`), `feats` (`107`), `items` (`61`), `classes` (`22`), `psionics` (`19`), `races` (`2` UA variant race rules) that have live Tier-3 artifacts (`presence !== 'none'`). *(Guardrail: **`18` deities stay `authorable-now`**; exclude the 2 DMG item snippets in Bucket 3.)*
3. **`authorable-now` DMG non-item snippets → `reference-only` (`2` rows):** `items:lightgeneration`, `items:multipledifferentabilities` (`mechanicFamilies: []`, `primitiveGapIds: []`, `reviewedRuntimeFingerprint: globalFp`).
4. **Shipped `cartridge-primitive-missing` → `verified-implemented` (`90` rows):** All `cartridge-primitive-missing` rows with `presence !== 'none'` (`75` feats, `7` psionics, `3` classes, `3` spells, `2` items; set `primitiveGapIds: []`, cite closed gap IDs + live Wave 222B/C test files in `evidence`).
5. **Unshipped `cartridge-primitive-missing` → `composition-required` (`298` rows):** All remaining `cartridge-primitive-missing` rows (`presence === 'none'`: `4` classes, `133` spells, `99` feats, `32` items, `18` psionics, `12` rules; set `primitiveGapIds: []`, preserve closed gap IDs in `evidence` so audit provenance is kept while `cartridge-primitive-missing` drops to **`0`**).
6. **Newly authored Wave 222C-3 feats from `composition-required` → `verified-implemented` (`45` rows):** Feats currently in `composition-required` with `presence !== 'none'` (Epic, Luck, Warblade, Incarnum, Sudden Metamagic, and prerequisite feats verified by `m222c2_authorable_feats.test.ts` / `m222c3_*.test.ts` / `m222b_declared_feats.test.ts`).
   - *Boundary check on newly indexed `composition-required` rows:* Step 1D indexing also exposes `presence !== 'none'` on `items:frost` (check `m222b_declared_items_enhancements.test.ts` — promote if covered, else leave `composition-required`), `5` previously-unaliased `composition-required` spells (`crushing_hand`, `greater_invisibility`, `greater_magic_fang`, `greater_magic_weapon`, `inflict_light_wounds_mass` — keep `composition-required` unless proven 100% parity-verified by tests), and `24` `Skill:*` rules pages (keep `composition-required` where `f18b4e8` noted missing sub-uses unless proven covered in `m222a_primitives_skills_conditions.test.ts`). **Never auto-promote `composition-required` rows solely from `presence !== 'none'` without verifying test coverage.**
7. **Backfilled `complete` monsters → `verified-implemented` (`85` rows):** All `85` `sourceQuality: 'complete'` rows in `monsters.jsonl` (`73` in-place + `12` new `.md`, `85 / 85` artifact-matched, citing `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts` / `tests/dnd35e/bestiary_benchmarks/bestiary_races_templates.test.ts`, with verified canonical `mechanicFamilies: ["creatures:statblock-hydration", "creatures:advancement", "state:stat-dag-projection", "combat:attack-resolution", "combat:damage-vitality"]`). *(`902` sparse stubs stay `source-blocked`.)*

Run `bun run scripts/validate-audit-catalogue.ts` (strict mode, NO `--allow-pending`) and confirm:
- Exit `0`, **`0` errors**, **`0` pending**, **`0` `legacy-unverified`**, **`0` `cartridge-primitive-missing`**, **`0` `console-primitive-missing`**, **`0` deities `verified-implemented`**, **`224 / 224` primitive families `complete`**, **`0` open gaps**, **`0` stale fingerprints**.

---

### Step 6 — Audit Tooling Regression Tests (`tests/core/audit_catalogue_lineage.test.ts`)

Create a focused, fast, deterministic test suite `tests/core/audit_catalogue_lineage.test.ts` verifying all new Wave 222E audit SPOC invariants:
1. `applyAuditReviewLineage`:
   - `source-blocked` and `reference-only` rows with unchanged `sourceBlob`/`sourceQuality` auto-carry forward to the new `globalRuntimeFingerprint` with `reviewStatus: 'complete'`.
   - Runtime-stale rows with unchanged `sourceBlob`/`sourceQuality` demote non-destructively to `reviewStatus: 'legacy-unverified'` while preserving `readiness`, `mechanicFamilies`, `primitiveGapIds`, `evidence`, and `confidence`.
   - Rows whose `sourceBlob` or `sourceQuality` changed reset cleanly to `reviewStatus: 'pending'` / `readiness: 'not-reviewed'`.
2. `validateSourceEntry`:
   - Rejects `cartridge-primitive-missing` rows that cite only closed gap IDs (not in `openGapIds`), while accepting rows citing at least one open gap ID.
3. `registry_index.ts`:
   - `findArtifactMatches('rules', 'Skill: Decipher Script', idx)` returns exact `skills` match (`decipher_script`).
   - `findArtifactMatches('items', 'Axiomatic', idx)` returns exact `item_enhancements` match (`axiomatic`).
   - `findArtifactMatches('classes', 'Jester (base)', idx)` returns alias `classes` match (`jesterbase`).
   - `findArtifactMatches('items', 'Blinking', idx)` returns alias `items` match (`ring_of_blinking`).
   - `findArtifactMatches('spells', 'Cure Critical Wounds, Mass', idx)` returns alias `spells` match (`cure_critical_wounds_mass`).

---

### Step 7 — Sync Catalogue Docs, Engineering Docs, SSOT & Prompt Kit

1. **Catalogue Markdown Docs (`docs/dnd35e/corpus/catalogue/`):**
   - `audit/VALIDATION.md` — full Wave 222E baseline counts, exact readiness distribution (`9,485` rows), `224 / 224` complete primitive families, `0` pending, `0` `legacy-unverified`, `0` `cartridge-primitive-missing`, `0` deities `verified-implemented`, updated source-defect note for `monsters` (`902 / 987` stubs, `85` complete backfills).
   - `audit/REVERSE_GAPS.md` — exact post-fix reverse-gap counts (reflecting indexed `skills`, `item_enhancements`, and Wave 222C-3 UA variant races + Wave 222D livestock with honest categorization).
   - `RULES_AND_PRIMITIVES.md` — update header (`224 / 224` complete, Wave 222A–222E absorption complete) and refresh counts/caveats (`conditions`, `subtypes` = 21, `races` = 175+, `feats` = 330+, `spells`, `psionic_powers`, `items`, `item_enhancements` = 38).
   - `audit/M218_M220_CATALOGUE_STATUS.md` — add a concise **Wave 222E Absorption Closure** note at the top noting the M218–M220 backlog is fully absorbed in M222E.
   - `audit/GAP_BACKLOG.md` — update header note if referencing pending M222.5 re-audit or old `companions.ts#upsertLinkedServantActor`.
2. **Engineering Docs & SSOT:**
   - `docs/ARCHITECTURE.md` — add `downtime_activity.system.ts` to §5.4 Console Subsystems Inventory (and update total count `147 → 148` or verified exact count of files in `src/systems/`).
   - `docs/DECISIONS.md` — add **Decision 29 (Milestone 222 — Waves 222A–222E)** summarizing the Tier-1/Tier-2 declarative parity extensions, SRD Bestiary/Swarm/Husbandry architecture, and the 3-layer audit-lineage wipe prevention & deterministic registry indexing.
   - `docs/MILESTONES.md` — mark **Wave 222E (Task 222.5)** `[x]` with exact verified metrics (note **Milestone 222** stays 🟡 until **Task 222.6** completes, or remains active with 5/6 tasks done).
   - Run `bun scripts/map-codebase.ts` + `bun scripts/ssot_parity.ts` (sync `docs/ssot/*.json` and `docs/SSOT_*.md` to `0` parity errors).
   - Run `bun run generate:prompt-kit` (keep `ai-prompt-kit/` synced for `run-validator.ts`).

---

### Step 8 — Final Verification

1. `bun run scripts/validate-audit-catalogue.ts` → exit `0`, `0` errors, `0` pending, `0` `legacy-unverified`.
2. `auditRegistryAnchors()` → `0` missing files / missing symbols.
3. `bun scripts/ssot_parity.ts` → `0` errors.
4. Full 8-stage `./verify.sh` (`tsc`, `format`, `lint`, `lint:arch`, `lint:filelength`, `lint:deadcode`, `lint:orphans`, `bun test --parallel --no-isolate`, `build`, `scripts/run-validator.ts`), plus `compile_applet` and `lint_applet`. *(Note: verify zero temporary `.staging/wave222e_patches/` artifacts remain tracked or stray.)*

---

## 5. Cascading Effects & Dependency Check

- **`lint:arch` (`dependency-cruiser`):** Only `scripts/` and `tests/` code files are edited; `src/` has zero edits, so `depcruise src` cannot regress.
- **Save Schema Compatibility:** Zero `GameState` or component changes (`CURRENT_SAVE_SCHEMA_VERSION` unchanged).
- **Existing Tests:** Only `tests/dnd35e/m222d_bestiary_swarm_livestock.test.ts` imports `registry_index.ts` (`buildArtifactIndex`, `findArtifactMatches`); its assertions (`85 / 85` complete monsters matched) stay 100% green and are strengthened.
- **`default` Campaign Showcase & Editor/Validator Parity:** No campaign schema changes; `run-validator.ts` verifies all 5 campaigns, all ruleset JSONs, SSOT parity, and `ai-prompt-kit`.

---

## 6. Task-Specific Planning Considerations *(Self-Extending)*

- [x] **P1 — Ordering Trap (`audit-dnd35e-corpus.ts` vs `refreshCompletedRowLineage()`):**
  - *Risk:* Running `audit-dnd35e-corpus.ts` before restoring `f18b4e8` + refreshing primitive fingerprints would trigger the new Layer-2 pre-flight abort (or demote rows to `'legacy-unverified'`).
  - *Resolution:* Strict execution sequence enforced in Steps 1 → 2 → 3 → 4 → 5: fix scripts → promote 5 Console families & recompute all `224` fingerprints → restore `f18b4e8` lineage & run `refreshCompletedRowLineage()` → run `audit-dnd35e-corpus.ts` → apply curated `lane_patch.ts` promotions → run `validate-audit-catalogue.ts`.
- [x] **P2 — `item_enhancements.json` Structure vs Directory-Based `readRegistryObjects`:**
  - *Risk:* Directory `.json` files in `public/data/rulesets/dnd35e/<registry>/*.json` wrap entries inside an outer object (`{ "<id>": { id, name, ... } }`), AND `item_enhancements.json` ALSO maps `{ "<id>": { id, name, ... } }` at top level! Wait — confirm every entry in `item_enhancements.json` has `id` and `name` fields (or fallback to dictionary key for `id`).
  - *Resolution:* Reuse the exact same `Object.entries(parsed)` loop for both single-file and directory `.json` files, falling back to the object key if `value['id']` is absent and verifying `typeof value['name'] === 'string'`.
- [x] **P3 — Duplicate Alias / Reverse-Gap Disjointness After Fixing `reverse_gap_records.ts:25`:**
  - *Risk:* Enabling the previously dead `sourceMatchKeys` check in `reverse_gap_records.ts:25` could fail if `reverse-gaps.jsonl` wasn't freshly regenerated after `registry_index.ts` updates.
  - *Resolution:* Step 4 runs `audit-dnd35e-corpus.ts` *after* Step 1's `registry_index.ts` updates, regenerating `reverse-gaps.jsonl` from the exact same `gameArtifacts` array that `reverse_gap_records.ts` validates.
- [x] **P4 — `m222b_declared_classes_races_rules.test.ts` vs Verbatim Test Citations in `console-primitives/*.jsonl`:**
  - *Risk:* `scripts/validate-audit-catalogue/test_references.ts` checks `source.includes(title)` verbatim! Any typo or abbreviated title in `console-primitives/*.jsonl` will fail `validate-audit-catalogue.ts`.
  - *Resolution:* Copy exact `test('...')` / `it('...')` titles directly from the source `.test.ts` files and verify via `validate-audit-catalogue.ts` in Step 2 & Step 5.
- [x] **P5 — All Remaining Reverse-Gap Spells Resolved Up Front:**
  - *Risk:* Earlier `22` spells appeared in `reverse-gaps.jsonl` due to inverted/slash corpus titles.
  - *Resolution:* Verified all `22` against `spells.jsonl` and enumerated all `17` exact canonical aliases directly in Step 1D above; only the `5` genuinely non-corpus/custom spells (`breath_of_life`, `delay_disease`, `irians_light`, `superior_resistance`, `triadspell`) remain in `reverse-gaps.jsonl`.

---

*Ready for User review. Waiting for explicit approval of `./docs/implementation_plan.md` before modifying codebase files.*
