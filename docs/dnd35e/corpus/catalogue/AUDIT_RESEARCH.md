# D&D 3.5e Corpus Catalogue Audit — Research and Architecture Record

## Research scope

The approved audit inventories and evaluates every canonical compendium and rules option, builds reusable Console and D&D 3.5e Cartridge primitive registries, identifies missing primitives by owning tier, and produces synchronized catalogue partitions and implementation-ready gap batches.

`docs/implementation_plan.md` is owned by another agent and is deliberately not modified by this audit. This file is the dedicated research artifact required by the project workflow.

## Existing implementation surfaces

| Concern | Existing surface | Use in audit |
| :--- | :--- | :--- |
| Actor model and generic state | `src/core/`, `src/systems/`, `src/types/` | Console primitive candidates |
| D&D laws and resolvers | `src/rulesets/dnd35e/` | Cartridge primitive candidates |
| Declarative content | `public/data/rulesets/dnd35e/` | Tier 3 artifact and semantic parity evidence |
| Console ownership | `docs/SSOT_CONSOLE.md` | Console SPOC and boundary authority |
| Cartridge ownership | `docs/SSOT_DND35E.md` | Cartridge SPOC and boundary authority |
| Architecture constraints | `docs/ARCHITECTURE.md` | Tier placement and dependency review |
| Existing catalogue | `docs/dnd35e/corpus/catalogue/` | Legacy evidence and integration surface |

## Existing primitives and fragmentation audit

The audit treats the following as candidate canonical SPOCs. Presence alone does not prove semantic parity; each family still requires source-to-runtime evidence review.

| Operation / concern | Canonical SPOC unit to reuse or extend | Bypass / duplication to prevent |
| :--- | :--- | :--- |
| Stat/modifier evaluation | Console typed modifier resolver and effect-bundle/provenance index | Per-feat bespoke modifier branches |
| Actor lifecycle | Console actor creation/level-up/equipment lifecycle | Separate player, NPC, and monster creation pipelines |
| Action budget | Console action-budget affordability SPOC | Inline standard/swift/free action checks |
| Saving throws | Console actor saving-throw resolver | Direct per-source `rollD20` calls |
| Attacks | D&D melee/ranged strike and reach-band SPOCs | Duplicate strike orchestration by feat/item/spell |
| Spell execution | D&D spellcast SPOC and declarative effect-unit resolver | Spell-specific runtime pipelines |
| Psionic execution | D&D psionic power SPOC and augmentation resolver | Treating psionics as spells without semantic mapping |
| Equipment | Console equipment-slot/inventory lifecycle | Monolithic equipment/item state |
| Status/conditions | Console status/effect lifecycle and Cartridge condition definitions | Duplicated condition semantics |
| Class progression | D&D class/level progression SPOC | Prestige-class-specific progression code |
| Creature templates | D&D template/composable overlay SPOC | Copy-pasted monster statblocks |
| Resources/scaling pools | Console resource-pool lifecycle and Tier 3 declarative pools | Hardcoded use counts and class-ID branches |
| Catalog generation | Audit generator and catalogue integrator | Concurrent writes to shared catalogue indexes |

The final primitive registry must name exact modules and exported functions. Any family that lacks a single owner is recorded as a composition or fragmentation gap rather than silently receiving a new parallel implementation.

## Three-tier placement heuristic

| Capability type | Owning tier | Rationale |
| :--- | :--- | :--- |
| Generic actor/resource/status/spatial/trigger/inventory lifecycle | Console | Reusable across RPG rulesets |
| Generic UI projection and authoring support | Console | Ruleset-agnostic host concerns |
| D&D formulas, saves/BAB, metamagic, psionic augmentation, turning, class progression | Cartridge | Tabletop-system laws |
| Concrete feats, spells, items, powers, races, classes, creatures | Tier 3 | Declarative content parameterization |
| Catalogue/audit tooling and tests | Tooling/verification | Cross-cutting audit and evidence concerns |

## Declarative purity and anti-hardcoding audit

| Behavior | Rejected imperative shortcut | Required declarative mechanism | New Content Mod litmus |
| :--- | :--- | :--- | :--- |
| Feat effects | `if (featId === '...')` in resolver | Effect bundle with modifiers, rule overrides, grants, conditions, provenance | Passes when new JSON feats work without TS edits |
| Item effects | Item-ID branches in equipment code | Generic effect bundle/activation schema | Passes when new JSON items work without TS edits |
| Spell/power effects | Spell/power-specific resolver branches | Declarative effect units and generic execution SPOC | Passes when new JSON options parameterize existing units |
| Class features | Class-ID branches for progression | Level matrices, feature definitions, scaling pools, prerequisite AST | Passes when new JSON class features work without TS edits |
| Templates/races | Bespoke template/race property branching | Composable overlays, traits, tags, modifier layers | Passes when new race/template JSON composes without TS edits |
| Numeric stacking/competition | Boolean rule keys for counts/percentages | Typed `StatModifier` values resolved through the modifier engine | Passes with arbitrary numeric values |
| Qualitative behavior | Numeric modifier misuse | `RuleOverride` only for non-numeric behavioral switches | Passes with separate typed mechanisms |

## Cascading effects matrix

| Change | Upstream | Downstream | Lateral |
| :--- | :--- | :--- | :--- |
| Canonical inventory boundaries | Compendium/rules filesystem and raw-source exclusions | Entry counts, ledgers, cache keys | Catalogue README, GAME_CONTENT, RULES_CORPUS |
| Stable entry IDs and source lineage | Git blobs, path aliases, source quality | Manual review reuse and invalidation | Domain partitions and progress tracker |
| Primitive registry | Console/Cartridge SPOCs, schemas, runtime entry points, tests | Per-entry readiness and gap ownership | RULES_AND_PRIMITIVES, future implementation batches |
| Domain readiness rows | Canonical source plus matching game artifacts | Domain catalogue partitions | Reverse catalogue and source-quality reports |
| Primitive-gap consolidation | Primitive families and dependent entry IDs | Ordered implementation batches | SSOT maps, architecture, decision log, milestones after approved implementation |
| Shared catalogue regeneration | All reviewed domain ledgers | README counts, GAME_CONTENT, RULES_CORPUS, RULES_AND_PRIMITIVES | Public links, editor assumptions, future incremental audits |
| Readiness vocabulary change | Audit contract and ledgers | Reviewer decisions and generated labels | Progress tracker and validation scripts |

No game behavior or runtime data shape changes in this audit. Therefore no save migration, game-loop ordering, or UI behavior change is authorized in this phase.

## Lineage bootstrap conclusion

The existing catalogue has no source hashes or audit revisions, and its committed history begins with the corpus expansion/move. The prior spell and monster catalogues were source/name coverage indexes, not full semantic per-entry audits. They therefore cannot qualify as reviewed entries under the new contract.

The first audit pass establishes the reviewed source blob baseline. Subsequent passes may skip a source only when:

1. its current source blob equals the reviewed blob,
2. its source quality is unchanged,
3. the governing primitive-family runtime fingerprint is unchanged, and
4. its artifact match is refreshed against current registries.

## Validation design

The audit is valid only when:

- every canonical option has exactly one ledger record;
- counts reconcile between source, ledger, and generated catalogue;
- every readiness claim has state-appropriate evidence;
- every primitive gap has an owner tier, canonical SPOC reference, dependent entries, and test requirement;
- no source or canonical catalogue link is broken;
- no unsupported “verified implemented” claim appears;
- the shared catalogue is generated by one integrator; and
- `docs/implementation_plan.md` has no diff.
