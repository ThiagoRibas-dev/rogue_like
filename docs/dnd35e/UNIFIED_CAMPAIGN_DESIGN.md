# The Realms of Shroudgarde — Unified D&D 3.5e Living-World World Bible

**Campaign ID:** `realms-of-shroudgarde`  
**Ruleset:** `dnd35e` (SRD 3.5e + Tier 1 Core Console Living-World Stack)  
**Milestone:** 223 — Flagship Unified D&D 3.5e Living-World Campaign

---

## 1. Continental Geography & Authored Cultural Sites (`macroWorld.authoredSites`)

| Site ID | Name | Bound Area | Archetype | Faction | Category | Demographic Profile | Preferred Biomes | Law Profile |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `site_shroudgarde` | Shroudgarde | `shroudgarde_courtyard` | `capital` | `citizens` | `small_town` | `human_frontier` | `plains`, `hills` | `shroudgarde_watch_law` |
| `site_ironhearth` | Ironhearth Hold | `ironhearth_hold` | `fortress` | `ironhearth_clan` | `small_town` | `dwarven_hold` | `hills`, `mountain` | `ironhearth_clan_law` |
| `site_sylvanmere` | Sylvanmere Enclave | `sylvanmere_enclave` | `shrine` | `sylvanmere_court` | `village` | `elven_enclave` | `forest` | `sylvanmere_warden_law` |
| `site_hearthvale` | Hearthvale Homestead | `hearthvale_homestead` | `hamlet` | `citizens` | `thorp` | `halfling_shire` | `plains` | `hearthvale_moot_law` |
| `site_saltwind` | Saltwind Port | `saltwind_port` | `town` | `saltwind_guild` | `small_town` | `coastal_port` | `coast` | `saltwind_harbor_law` |
| `site_moathouse` | Ruined Moathouse | `moathouse_surface` | `ruin` | `cultists` | `thorp` | `orcish_war_camp` | `swamp`, `forest` | *(lawless ruin)* |

`civilizedFactionIds` explicitly designates `["citizens", "ironhearth_clan", "sylvanmere_court", "saltwind_guild"]` so `buildMacroSimContext` never misclassifies civilized factions as raiders.

---

## 2. Five-Pillar Integration Matrix

1. **Tactical D&D 3.5e Combat & Megadungeon (Pillar 1):** 80 interconnected areas spanning Shroudgarde, Orlane, the four cultural settlements, La Forêt Hantée, the Mirrored Marsh, Elemental Spires, the Ruined Moathouse, the Temple of Elemental Evil, and deep Incursion vaults.
2. **Homestead, Husbandry & Economy (Pillar 2):** `hearthvale_homestead` features a hearthstone, notice board, tilled plots (`wheat`, `hearth_berry`, `moonleaf`, `winter_root`), pasture livestock (`dairy_cow`, `wool_sheep`, `barn_chicken`), husbandry yields/eggs, and settlement policies (`delegated_farming`, `weed_control`, `soil_enhancement`, `open_for_business`, `auto_shipping`, `auto_tax`).
3. **Religion, Deities & Law (Pillar 3):** Full 37-deity D&D 3.5e pantheon (19 SRD core + 18 newly authored corpus deities in `public/data/rulesets/dnd35e/deities/`) plus campaign patron `zuggtmoy_patron`. Five regional `law_profiles.json` enforce contraband tags via lawful merchant refusal (`ContrabandRefused`), fine/jail confiscation, and customs inspector checks (`customs_inspector_vance` with opposed Sleight of Hand/Bluff vs. Spot/Search concealment checks and clean/caught dialogue branching), counterbalanced by black-market fence `kestrel_fence` and generic item concealment (*Invisibility* on items, extradimensional wards, `suppressedTags` masking).
4. **Living Society, Romance & Kinship (Pillar 4):** Daily schedules, physiological needs, directed opinion axes, gossip/rumor propagation, `systemic_intimacy` romance arcs, marriage/bond exclusivity clauses, household formation, and emergent reproduction.
5. **Victory Paths, Ambitions & Epilogues (Pillar 5):** Four distinct victories (`victory_elemental_scourge`, `victory_lord_of_hearthvale`, `victory_herald_of_faith`, `victory_shadow_broker`), voluntary `retirement_golden_years`, six personal ambitions, and AwSW-style conditional epilogue fragments.
