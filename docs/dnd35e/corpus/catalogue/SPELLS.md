# Spell Catalogue

This index covers every canonical Markdown file under [`docs/dnd35e/corpus/compendium/spells/`](../compendium/spells/), excluding raw `sources/` material, `_class_lists/` indexes, and the navigation [`README.md`](../compendium/spells/README.md).

All **4,654** canonical spell entries have been clause-reviewed in [`audit/spells.jsonl`](audit/spells.jsonl) (`0` pending), including Waves 1–20 and P3 `spells-m3-3` re-verification.

## Coverage summary

| Measure | Count |
| :--- | ---: |
| Canonical spell entries (`spells.jsonl`) | **4,654** |
| Partition bucket tables (`spells/*.md`) | **27** (`4,655` legacy table rows including `compendium/spells/README.md` in `spells/homebrew.md`) |
| Exact / alias game-artifact matches | **275** (**272** exact + **3** alias across 294 shipped spell artifacts; **19** reverse game-only) |
| Source quality (`spells.jsonl`) | **3,891** `complete`, **763** `partial` |

### Post-P3 Spell Readiness Breakdown (`4,654` Entries)

| Readiness | Count |
| :--- | ---: |
| `composition-required` | 3,215 |
| `source-blocked` | 825 |
| `declared-only` | 219 |
| `cartridge-primitive-missing` | 182 |
| `authorable-now` | 148 |
| `verified-implemented` | 44 |
| `console-primitive-missing` | 19 |
| `reference-only` | 2 |

## Bucket index

| Bucket | Canonical entries | Legacy partition table rows |
| :--- | ---: | ---: |
| [A](spells/A.md) | 237 | 237 |
| [B](spells/B.md) | 318 | 318 |
| [C](spells/C.md) | 442 | 442 |
| [D](spells/D.md) | 373 | 373 |
| [E](spells/E.md) | 231 | 231 |
| [F](spells/F.md) | 258 | 258 |
| [G](spells/G.md) | 132 | 132 |
| [H](spells/H.md) | 156 | 156 |
| [I](spells/I.md) | 201 | 201 |
| [J](spells/J.md) | 15 | 15 |
| [K](spells/K.md) | 37 | 37 |
| [L](spells/L.md) | 112 | 112 |
| [M](spells/M.md) | 233 | 233 |
| [N](spells/N.md) | 50 | 50 |
| [O](spells/O.md) | 59 | 59 |
| [P](spells/P.md) | 236 | 236 |
| [Q](spells/Q.md) | 15 | 15 |
| [R](spells/R.md) | 245 | 245 |
| [S](spells/S.md) | 724 | 724 |
| [T](spells/T.md) | 212 | 212 |
| [U](spells/U.md) | 67 | 67 |
| [V](spells/V.md) | 68 | 68 |
| [W](spells/W.md) | 214 | 214 |
| [X](spells/X.md) | 1 | 1 |
| [Y](spells/Y.md) | 4 | 4 |
| [Z](spells/Z.md) | 13 | 13 |
| [homebrew](spells/homebrew.md) | 1 | 2 *(includes navigation `README.md`)* |

Canonical paths are authoritative; retired duplicate extraction paths are not listed. Source defects (displaced text, truncated targets, mojibake, and `Not specified` stubs) are tracked in [`audit/VALIDATION.md`](audit/VALIDATION.md) and [`audit/spells.jsonl`](audit/spells.jsonl).
