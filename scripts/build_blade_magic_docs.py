#!/usr/bin/env python3
"""
Fetch and compile the complete Tome of Battle Blade Magic & Martial Maneuvers reference corpus.
Authoritative sources:
- https://srd.dndtools.org/srd/magic/bladeMagic/bladeMagic.html
- https://srd.dndtools.org/srd/magic/bladeMagic/maneuvers.html
"""

import os
import re
import html
import urllib.request

URL_RULES = 'https://srd.dndtools.org/srd/magic/bladeMagic/bladeMagic.html'
URL_MANEUVERS = 'https://srd.dndtools.org/srd/magic/bladeMagic/maneuvers.html'

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS_DIR = os.path.join(ROOT_DIR, 'docs', 'dnd35e', 'corpus')
COMPENDIUM_MANEUVERS_DIR = os.path.join(DOCS_DIR, 'compendium', 'maneuvers')
SOURCES_RULES_DIR = os.path.join(DOCS_DIR, 'compendium', 'sources', 'rules')
RULES_MAGIC_DIR = os.path.join(DOCS_DIR, 'rules', 'magic')
CATALOGUE_GAME_DIR = os.path.join(DOCS_DIR, 'catalogue', 'game')

STEM_OVERRIDES = {
    "flame's blessing": "flame_s_blessing",
    "assassin's stance": "assassin_stance",
}

DISCIPLINE_NAMES = {
    "desert_wind": "Desert Wind",
    "devoted_spirit": "Devoted Spirit",
    "diamond_mind": "Diamond Mind",
    "iron_heart": "Iron Heart",
    "setting_sun": "Setting Sun",
    "shadow_hand": "Shadow Hand",
    "stone_dragon": "Stone Dragon",
    "tiger_claw": "Tiger Claw",
    "white_raven": "White Raven",
}

DISCIPLINE_KEYS = {
    "desert wind": "desert_wind",
    "devoted spirit": "devoted_spirit",
    "diamond mind": "diamond_mind",
    "iron heart": "iron_heart",
    "setting sun": "setting_sun",
    "shadow hand": "shadow_hand",
    "stone dragon": "stone_dragon",
    "tiger claw": "tiger_claw",
    "white raven": "white_raven",
}

def clean_text(s):
    if not s: return ''
    s = html.unescape(s)
    s = s.replace('\u2019', "'").replace('\u2018', "'").replace('\u201c', '"').replace('\u201d', '"').replace('\u2013', '-').replace('\u2014', '--')
    s = s.replace('&rsquo;', "'").replace('&lsquo;', "'").replace('&rdquo;', '"').replace('&ldquo;', '"')
    s = s.replace('&ndash;', '-').replace('&mdash;', '--').replace('&nbsp;', ' ')
    return s.strip()

def title_case(s):
    lowers = {'of', 'the', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'and', 'or', 'an', 'a'}
    words = clean_text(s).lower().split()
    res = []
    for i, w in enumerate(words):
        if '-' in w:
            w = '-'.join(p.capitalize() for p in w.split('-'))
        elif i > 0 and w in lowers:
            pass
        else:
            w = w.capitalize()
        res.append(w)
    s = ' '.join(res)
    s = re.sub(r"'([A-Za-z])", lambda m: "'" + m.group(1).lower(), s)
    return s

def to_stem(name):
    clean = clean_text(name).lower()
    if clean in STEM_OVERRIDES:
        return STEM_OVERRIDES[clean]
    s = clean.replace("'", '')
    s = re.sub(r'[^a-z0-9]+', '_', s)
    return s.strip('_')

def html_to_md_paragraph(p):
    p = clean_text(p)
    p = re.sub(r'<\/?(?:i|em)>', '*', p)
    p = re.sub(r'<\/?(?:b|strong)>', '**', p)
    p = re.sub(r'<[^>]+>', '', p)
    p = re.sub(r'[ \t]+', ' ', p)
    return p.strip()

def fetch_url(url):
    print(f"Fetching {url}...")
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'})
    with urllib.request.urlopen(req) as resp:
        return resp.read().decode('utf-8', errors='replace')

def convert_html_table_to_md(table_html):
    rows = re.findall(r'<tr.*?>(.*?)</tr>', table_html, re.DOTALL)
    if not rows: return ''
    md_rows = []
    header_col_count = 0
    
    for i, r in enumerate(rows):
        cells = re.findall(r'<t[hd].*?>(.*?)</t[hd]>', r, re.DOTALL)
        cell_texts = [html_to_md_paragraph(c) for c in cells]
        if i == 0:
            header_col_count = len(cell_texts)
            md_rows.append('| ' + ' | '.join(cell_texts) + ' |')
            md_rows.append('| ' + ' | '.join(['---'] * header_col_count) + ' |')
        else:
            if len(cell_texts) < header_col_count:
                cell_texts += [''] * (header_col_count - len(cell_texts))
            md_rows.append('| ' + ' | '.join(cell_texts[:header_col_count]) + ' |')
    return '\n'.join(md_rows)

def build_raw_blade_magic(raw_html):
    text = raw_html
    text = re.sub(r'<script.*?</script>', '', text, flags=re.DOTALL)
    text = re.sub(r'<style.*?</style>', '', text, flags=re.DOTALL)
    
    table_match = re.search(r'<table width="300px".*?</table>', text, re.DOTALL)
    table_md = ''
    if table_match:
        table_md = convert_html_table_to_md(table_match.group(0))
        text = text.replace(table_match.group(0), '\n\n' + table_md + '\n\n')
    
    text = re.sub(r'<h2>(.*?)</h2>', r'\n# \1\n', text)
    text = re.sub(r'<h3>(.*?)</h3>', r'\n## \1\n', text)
    text = re.sub(r'<h4>(.*?)</h4>', r'\n### \1\n', text)
    text = re.sub(r'<h5>(.*?)</h5>', r'\n#### \1\n', text)
    
    paras = re.findall(r'<p>(.*?)</p>', text, re.DOTALL)
    for p in paras:
        p_md = html_to_md_paragraph(p)
        text = text.replace(f'<p>{p}</p>', f'\n\n{p_md}\n\n')
        
    text = re.sub(r'<table border="0".*?</table>', '', text, flags=re.DOTALL)
    text = re.sub(r'<[^>]+>', '', text)
    text = clean_text(text)
    text = text.replace('fiat-footed', 'flat-footed')
    text = re.sub(r'\n{3,}', '\n\n', text)
    
    header = """# Blade Magic Overview

*(Source: Tome of Battle: The Book of Nine Swords, Chapter 3: Blade Magic)*
*(Reference: https://srd.dndtools.org/srd/magic/bladeMagic/bladeMagic.html)*

---

"""
    return header + text.strip() + "\n"

def build_raw_maneuvers_overview(raw_html):
    # Table 1: Access
    acc_match = re.search(r'<table width="450px".*?</table>', raw_html, re.DOTALL)
    acc_md = convert_html_table_to_md(acc_match.group(0)) if acc_match else ''
    
    # Discipline descriptions
    discs_md = []
    discs = re.findall(r'<h4>(.*?)</h4>(.*?)(?=<h4>|<h6><a id=|$)', raw_html, re.DOTALL)
    for d, body in discs:
        p_list = re.findall(r'<p>(.*?)</p>', body, re.DOTALL)
        body_md = '\n\n'.join(html_to_md_paragraph(p) for p in p_list if p.strip())
        discs_md.append(f"### {title_case(d)}\n\n{body_md}")
        
    disc_text = '\n\n'.join(discs_md)
    
    return f"""# Stances and Maneuvers Overview

*(Source: Tome of Battle: The Book of Nine Swords, Chapter 4: Maneuvers and Stances)*
*(Reference: https://srd.dndtools.org/srd/magic/bladeMagic/maneuvers.html)*

---

## Discipline Availability

Each of the nine disciplines of the Sublime Way is composed of a number of specific stances and maneuvers--namely, strikes, boosts, and counters. Much like a sorcerer's spells, each stance or maneuver is a specific ability that a character might know. But while a sorcerer's spells rely on arcane power that is depleted by continuous use, a martial adept's abilities are always available to him as long as he has a few minutes to prepare the maneuvers he wishes to use.

{acc_md}

---

## The Nine Disciplines

{disc_text}
"""

def normalize_action_cost(raw_action):
    a = raw_action.strip()
    low = a.lower()
    if low == '1 full round':
        return '1 full-round action'
    if low == 'standard action':
        return '1 standard action'
    return a

def parse_maneuvers(raw_html):
    pattern = re.compile(r'<h6><a id=\"(.*?)\" name=\".*?\"></a>(.*?)</h6>(.*?)(?=<h6><a id=|<h[1-5]|</body>|$)', re.DOTALL)
    matches = pattern.findall(raw_html)
    
    maneuvers = []
    
    for mid, name, body in matches:
        title = title_case(name)
        stem = to_stem(name)
        anchor = clean_text(mid)
        
        disc_span = re.search(r'<span style=\"font-style: italic;\">(.*?)</span>', body)
        disc_line = clean_text(disc_span.group(1)) if disc_span else 'Unknown'
        disc_line = re.sub(r'^(Desert Wind|Devoted Spirit|Diamond Mind|Iron Heart|Setting Sun|Shadow Hand|Stone Dragon|Tiger Claw|White Raven)\s+[1-9]\b', r'\1', disc_line, flags=re.IGNORECASE)
        
        # Base discipline key
        m_disc = re.match(r'^(Desert Wind|Devoted Spirit|Diamond Mind|Iron Heart|Setting Sun|Shadow Hand|Stone Dragon|Tiger Claw|White Raven)', disc_line, re.IGNORECASE)
        disc_name = m_disc.group(1) if m_disc else 'Universal'
        disc_key = DISCIPLINE_KEYS.get(disc_name.lower(), 'universal')
        
        # Type & Descriptor
        m_type = re.search(r'\((Strike|Boost|Counter|Stance)\)', disc_line, re.IGNORECASE)
        m_desc = re.search(r'\[(.*?)\]', disc_line)
        maneuver_type = m_type.group(1).capitalize() if m_type else 'Utility'
        descriptor = m_desc.group(1) if m_desc else None
        
        # Fields
        fields = {}
        field_pattern = re.compile(r'<span style=\"font-weight: bold;\">(.*?):</span>\s*(.*?)(?=<span style=\"font-weight: bold;\">|<p>|<br />\s*<br />|$)', re.DOTALL)
        for fld, val in field_pattern.findall(body):
            fld_clean = clean_text(fld)
            val_clean = clean_text(re.sub(r'<[^>]+>', '', val)).strip(' ,;')
            if val_clean:
                fields[fld_clean] = val_clean
                
        # Parse int level
        lvl_str = fields.get('Level', '1')
        nums = re.findall(r'\b([1-9])\b', lvl_str)
        level_int = int(nums[0]) if nums else 1
        
        # Paragraphs
        paras = re.findall(r'<p>(.*?)</p>', body, re.DOTALL)
        flavor_text = ''
        rules_text_list = []
        for i, p in enumerate(paras):
            cleaned_p = html_to_md_paragraph(p)
            if not cleaned_p: continue
            if i == 0 and ('<i>' in p or cleaned_p.startswith('*')):
                flavor_text = cleaned_p
            else:
                rules_text_list.append(cleaned_p)

        # Embedded rules tables (e.g. Death Mark, Flame's Blessing, Girallon Windmill Flesh Rip)
        tables_md = []
        for tbl_html in re.findall(r'<table.*?</table>', body, re.DOTALL):
            tbl_md = convert_html_table_to_md(tbl_html)
            if tbl_md:
                tables_md.append(tbl_md)
                
        maneuvers.append({
            'mid': anchor,
            'title': title,
            'stem': stem,
            'discipline_key': disc_key,
            'discipline_name': disc_name,
            'disc_line': disc_line,
            'maneuver_type': maneuver_type,
            'descriptor': descriptor,
            'level_int': level_int,
            'level_str': lvl_str,
            'action_cost': normalize_action_cost(fields.get('Initiation Action', '1 standard action')),
            'prerequisite': fields.get('Prerequisite', None),
            'range': fields.get('Range', None),
            'target': fields.get('Target', fields.get('Targets', None)),
            'area': fields.get('Area', None),
            'effect': fields.get('Effect', None),
            'duration': fields.get('Duration', None),
            'saving_throw': fields.get('Saving Throw', fields.get('Save', None)),
            'fields': fields,
            'flavor_text': flavor_text,
            'rules_paragraphs': rules_text_list,
            'tables_md': tables_md
        })
        
    return maneuvers

def write_maneuver_file(m):
    disc_dir = os.path.join(COMPENDIUM_MANEUVERS_DIR, m['discipline_key'])
    os.makedirs(disc_dir, exist_ok=True)
    file_path = os.path.join(disc_dir, f"{m['stem']}.md")
    
    desc_header = f"*({m['disc_line']} -- Tome of Battle)*"
    
    fields_md = []
    fields_md.append(f"- **Discipline:** {m['discipline_name']}")
    fields_md.append(f"- **Type:** {m['maneuver_type']}")
    if m['descriptor']:
        fields_md.append(f"- **Descriptor:** [{m['descriptor']}]")
    fields_md.append(f"- **Level:** {m['level_str']}")
    if m['prerequisite']:
        fields_md.append(f"- **Prerequisite:** {m['prerequisite']}")
    fields_md.append(f"- **Initiation Action:** {m['action_cost']}")
    if m['range']:
        fields_md.append(f"- **Range:** {m['range']}")
    if m['target']:
        fields_md.append(f"- **Target:** {m['target']}")
    if m['area']:
        fields_md.append(f"- **Area:** {m['area']}")
    if m['effect']:
        fields_md.append(f"- **Effect:** {m['effect']}")
    if m['duration']:
        fields_md.append(f"- **Duration:** {m['duration']}")
    if m['saving_throw']:
        fields_md.append(f"- **Saving Throw:** {m['saving_throw']}")
        
    meta_section = '\n'.join(fields_md)
    
    desc_body = []
    if m['flavor_text']:
        desc_body.append(m['flavor_text'])
    for rp in m['rules_paragraphs']:
        desc_body.append(rp)
    for tbl in m.get('tables_md', []):
        desc_body.append(tbl)
    body_section = '\n\n'.join(desc_body)
    
    content = f"""# {m['title']}

{desc_header}

{meta_section}

## Description

{body_section}

---

## Source Reference

- **Primary Source:** Tome of Battle: The Book of Nine Swords
- **SRD Reference:** https://srd.dndtools.org/srd/magic/bladeMagic/maneuvers.html#{urllib.parse.quote(m['mid'])}
- **Discipline Key:** `{m['discipline_key']}`
- **System Artifact:** `public/data/rulesets/dnd35e/maneuvers/{m['stem']}.json`
"""
    with open(file_path, 'w', encoding='utf-8') as f:
        f.write(content)

def build_compendium_readme(maneuvers, raw_html):
    # Parse level-by-level brief lists from maneuvers.html
    level_sections = re.findall(r'<h5>(\d+(?:ST|ND|RD|TH) LEVEL)</h5>(.*?)(?=<h5>|<h4>|$)', raw_html, re.DOTALL)
    level_briefs = {}
    for lvl_title, content in level_sections:
        lvl_num_match = re.search(r'\d+', lvl_title)
        lvl_num = int(lvl_num_match.group(0)) if lvl_num_match else 1
        links = re.findall(r'<p><b><a href=\"#(.*?)\".*?>([^<]+)</a>:?</b>\s*(.*?)</p>', content)
        level_briefs[lvl_num] = []
        for tag, name_str, brief in links:
            name_clean = title_case(name_str.rstrip(':'))
            brief_clean = clean_text(re.sub(r'<[^>]+>', '', brief))
            brief_clean = brief_clean.replace('--', ' - ')
            level_briefs[lvl_num].append((name_clean, brief_clean))

    def summary_match_key(name):
        s = clean_text(name).lower()
        m_rev = re.match(r'^(.+),\s+(greater|lesser|mass)$', s)
        if m_rev:
            s = f"{m_rev.group(2)} {m_rev.group(1)}"
        s = re.sub(r'\s+stance$', '', s)
        return re.sub(r'[^a-z0-9]+', '', s)

    # Build markdown index
    content = """# Martial Maneuvers & Stances Compendium

The Sublime Way consists of **nine martial disciplines** containing a total of **208 stances and maneuvers** (Levels 1st--9th).

## Discipline Summary Table

| Discipline | Key Skill | Discipline Weapons | Primary Classes | Focus |
| :--- | :--- | :--- | :--- | :--- |
| **[Desert Wind](desert_wind/)** | Tumble | Scimitar, light mace, light pick, spear, falchion | Swordsage | Mobility, fire boosts, area bursts, fiery retaliation |
| **[Devoted Spirit](devoted_spirit/)** | Intimidate | Falchion, greatclub, longsword, maul | Crusader | Healing strikes, defensive stances, alignment power, tanking |
| **[Diamond Mind](diamond_mind/)** | Concentration | Bastard sword (or katana), rapier, shortspear, trident | Swordsage, Warblade | Concentration-based defenses, precision strikes, action speed |
| **[Iron Heart](iron_heart/)** | Balance | Bastard sword, dwarven waraxe, longsword, two-bladed sword | Warblade | Pure weapon skill, multi-target whirlwinds, condition purge |
| **[Setting Sun](setting_sun/)** | Sense Motive | Quarterstaff, short sword, nunchaku, unarmed strike | Swordsage | Throws, counters, redirecting attacks, size negation |
| **[Shadow Hand](shadow_hand/)** | Hide | Dagger, sai, short sword, spiked chain, siangham, unarmed strike | Swordsage | Stealth, teleportation, ability drain, darkness, invisibility |
| **[Stone Dragon](stone_dragon/)** | Balance | Greatsword, greataxe, heavy mace, unarmed strike | All 3 | Ground power, DR penetration, hardness bypass, immobilization |
| **[Tiger Claw](tiger_claw/)** | Jump | Kukri, kama, handaxe, claw, greataxe, unarmed strike | Swordsage, Warblade | Dual-wielding, jump strikes, pounces, critical frenzies, rends |
| **[White Raven](white_raven/)** | Diplomacy | Longsword, battleaxe, greatsword, halberd, warhammer | Crusader, Warblade | Tactical coordination, granting ally attacks/moves, charge buffs |

---

## Maneuvers by Level

"""
    for lvl in range(1, 10):
        content += f"### {lvl}{'st' if lvl==1 else 'nd' if lvl==2 else 'rd' if lvl==3 else 'th'} Level\n\n"
        content += "| Maneuver | Discipline | Type | Action | Summary |\n"
        content += "| :--- | :--- | :--- | :--- | :--- |\n"
        
        lvl_maneuvers = sorted([m for m in maneuvers if m['level_int'] == lvl], key=lambda x: (x['discipline_name'], x['title']))
        
        for m in lvl_maneuvers:
            brief = ''
            m_key = summary_match_key(m['title'])
            for b_name, b_desc in level_briefs.get(lvl, []):
                if b_name.lower() == m['title'].lower() or to_stem(b_name) == m['stem'] or summary_match_key(b_name) == m_key:
                    brief = b_desc
                    break
            if not brief:
                brief = m['action_cost']
            link = f"[{m['title']}]({m['discipline_key']}/{m['stem']}.md)"
            disc_link = f"[{m['discipline_name']}]({m['discipline_key']}/)"
            content += f"| {link} | {disc_link} | {m['maneuver_type']} | {m['action_cost']} | {brief} |\n"
        content += "\n"

    content += "---\n\n## Maneuvers by Discipline\n\n"

    for disc_key, disc_name in sorted(DISCIPLINE_NAMES.items(), key=lambda x: x[1]):
        disc_mans = sorted([m for m in maneuvers if m['discipline_key'] == disc_key], key=lambda x: (x['level_int'], x['title']))
        content += f"### [{disc_name}]({disc_key}/) ({len(disc_mans)} Maneuvers)\n\n"
        content += "| Lvl | Maneuver | Type | Action | Prerequisite | Summary |\n"
        content += "| :---: | :--- | :--- | :--- | :--- | :--- |\n"
        for m in disc_mans:
            prereq = m['prerequisite'] or 'None'
            link = f"[{m['title']}]({disc_key}/{m['stem']}.md)"
            brief = ''
            m_key = summary_match_key(m['title'])
            for b_name, b_desc in level_briefs.get(m['level_int'], []):
                if b_name.lower() == m['title'].lower() or to_stem(b_name) == m['stem'] or summary_match_key(b_name) == m_key:
                    brief = b_desc
                    break
            content += f"| {m['level_int']} | {link} | {m['maneuver_type']} | {m['action_cost']} | {prereq} | {brief} |\n"
        content += "\n"

    return content

def build_curated_blade_magic_rules():
    return """# Blade Magic & The Sublime Way

*(Curated Rules Reference for D&D 3.5e Tome of Battle: The Book of Nine Swords)*

The **Sublime Way** represents an ancient martial tradition combining rigorous physical training, mental discipline, and spiritual focus. Unlike spellcasters who expend finite daily spell slots, martial adepts ready a tactical repertoire of maneuvers per encounter and recover them during battle through specific class-driven disciplines.

---

## Core Martial Concepts

### 1. Stances vs. Maneuvers
- **Stances:** Continuous postures granting passive benefits, weapon damage boosts, defenses, or tactical auras. Changing stances requires a **Swift Action**. Stances are **never expended** and remain active indefinitely until another stance is assumed or the character is incapacitated.
- **Maneuvers:** Discrete tactical strikes, defensive counters, and utility boosts. Each time a maneuver is initiated, it is **expended**. It cannot be used again until recovered.

### 2. Maneuver Types
1. **Strikes:** Special combat attacks initiated usually as a **Standard Action** (or **Full-Round Action**). Strikes replace or enhance a standard melee attack or attack routine.
2. **Boosts:** Swift actions that enhance personal mobility, weapon damage, or tactical advantages during the current turn.
3. **Counters:** Immediate actions taken outside your turn in reaction to enemy attacks, spells, or movements (e.g., rolling a Concentration check in place of a saving throw, or replacing Armor Class with an attack roll).
4. **Utility:** Subtype-less maneuvers such as supernatural teleports (*Shadow Jaunt*, *Shadow Stride*, *Shadow Blink*), condition removal (*Iron Heart Surge*), and ally tactical coordination (*Order Forged from Chaos*).

---

## Initiator Level (IL)

Your ability to initiate maneuvers depends on your **Initiator Level (IL)**:
$$\\text{IL} = \\text{Martial Class Levels} + \\frac{1}{2} \\times \\text{Non-Martial Class Levels}$$

| Initiator Level | Maximum Maneuver Level Available |
| :---: | :---: |
| 1st--2nd | 1st |
| 3rd--4th | 2nd |
| 5th--6th | 3rd |
| 7th--8th | 4th |
| 9th--10th | 5th |
| 11th--12th | 6th |
| 13th--14th | 7th |
| 15th--16th | 8th |
| 17th+ | 9th |

---

## Recovery Mechanics by Class

| Class | Readying & Granted System | In-Combat Recovery Cadence |
| :--- | :--- | :--- |
| **Crusader** | Steeled by faith: Readies 5 maneuvers (scaling up). At the start of combat, receives **2 granted maneuvers at random**. At the start of each subsequent turn, receives 1 additional granted maneuver. Once all are granted, the deck reshuffles automatically on the following turn. | **Passive & Automatic:** Crusaders never spend an action to recover maneuvers; their granted deck cyclically resets. |
| **Swordsage** | Deep meditation: Readies maneuvers through 5 minutes of exercise. | **Full-Round Action:** Expending a full-round action of quiet focus recovers a single expended maneuver. Alternatively, the **Adaptive Style** feat allows readying a completely new hand as a **Full-Round Action**. |
| **Warblade** | Instant battlefield adaptation: Readies maneuvers via 5 minutes of physical drills. | **Swift Action + Attack (or Standard Action):** A Warblade recovers **all** expended maneuvers as a swift action followed by making a melee attack or using a standard action to do nothing else in the round. He cannot initiate a maneuver or change his stance during that round. |

---

## Difficulty Class (DC) & Saving Throws

There is **no single class-wide save DC ability score** in *Tome of Battle* RAW. Each maneuver that allows a saving throw specifies its formula directly in its description:
$$\\text{DC} = 10 + \\text{Maneuver Level} + \\text{Specified Ability Modifier}$$

Across the 208 official maneuvers, the specified ability modifiers by discipline are:
- **Desert Wind:** Wisdom
- **Devoted Spirit:** Charisma
- **Diamond Mind:** Strength
- **Iron Heart:** Strength
- **Setting Sun:** Strength or Dexterity (per maneuver)
- **Shadow Hand:** Wisdom
- **Stone Dragon:** Strength
- **Tiger Claw:** Strength
- **White Raven:** *(no saving-throw DCs in official White Raven maneuvers)*

---

## Cross-References

- **Full Catalog Index:** [`compendium/maneuvers/README.md`](../../compendium/maneuvers/README.md)
- **Raw Overview Source:** [`compendium/sources/rules/blade-magic.md`](../../compendium/sources/rules/blade-magic.md)
- **Official Stances & Maneuvers Text:** [`compendium/sources/rules/blade-magic-maneuvers.md`](../../compendium/sources/rules/blade-magic-maneuvers.md)
"""

def update_catalogue_maneuvers(maneuvers):
    # Update docs/dnd35e/corpus/catalogue/game/maneuvers.md
    cat_file = os.path.join(CATALOGUE_GAME_DIR, 'maneuvers.md')
    maneuvers_dir = os.path.join(ROOT_DIR, 'public', 'data', 'rulesets', 'dnd35e', 'maneuvers')
    existing_files = sorted([f for f in os.listdir(maneuvers_dir) if f.endswith('.json')])
    
    by_stem = {m['stem']: m for m in maneuvers}
    
    rows = []
    for f in existing_files:
        stem = f[:-5]
        m = by_stem.get(stem)
        if m:
            comp_link = f"[{m['title']}](../../compendium/maneuvers/{m['discipline_key']}/{m['stem']}.md)"
            art_link = f"{m['title']} (`{stem}`)(<../../../../../public/data/rulesets/dnd35e/maneuvers/{f}>)"
            mech = f"discipline:{m['discipline_key']}; level:{m['level_int']}; type:{m['maneuver_type'].lower()}; action:{m['action_cost'].split()[1] if ' ' in m['action_cost'] else m['action_cost']}"
            rows.append(f"| {art_link} | {mech} | {comp_link} | sourceOrigin=non_srd |")
        else:
            rows.append(f"| `{stem}`(<../../../../../public/data/rulesets/dnd35e/maneuvers/{f}>) | — | N/A | sourceOrigin=non_srd |")
            
    content = f"""# Martial Maneuvers -- Implemented Registry

Reverse catalogue partition of [Implemented Game Content](../GAME_CONTENT.md). Artifacts: **{len(rows)}**. All rows already exist in the game, with direct compendium reference coverage in [`docs/dnd35e/corpus/compendium/maneuvers/`](../../compendium/maneuvers/).

| Artifact | Mechanical evidence | Compendium coverage | Data notes |
| :--- | :--- | :--- | :--- |
""" + '\n'.join(rows) + '\n'

    with open(cat_file, 'w', encoding='utf-8') as f_out:
        f_out.write(content)
    print(f"Updated {cat_file} ({len(rows)} artifacts).")

def main():
    print("=== Tome of Battle Documentation Builder ===")
    
    # 1. Fetch raw HTML
    raw_rules = fetch_url(URL_RULES)
    raw_maneuvers = fetch_url(URL_MANEUVERS)
    
    # 2. Write raw source docs
    os.makedirs(SOURCES_RULES_DIR, exist_ok=True)
    blade_magic_raw_md = build_raw_blade_magic(raw_rules)
    raw_rules_path = os.path.join(SOURCES_RULES_DIR, 'blade-magic.md')
    with open(raw_rules_path, 'w', encoding='utf-8') as f:
        f.write(blade_magic_raw_md)
    print(f"Written {raw_rules_path} ({len(blade_magic_raw_md)} bytes).")
    
    maneuvers_overview_md = build_raw_maneuvers_overview(raw_maneuvers)
    raw_man_path = os.path.join(SOURCES_RULES_DIR, 'blade-magic-maneuvers.md')
    with open(raw_man_path, 'w', encoding='utf-8') as f:
        f.write(maneuvers_overview_md)
    print(f"Written {raw_man_path} ({len(maneuvers_overview_md)} bytes).")
    
    # 3. Parse individual maneuvers
    maneuvers = parse_maneuvers(raw_maneuvers)
    print(f"Parsed {len(maneuvers)} maneuvers.")
    
    # 4. Write all 208 individual maneuver markdown files
    for m in maneuvers:
        write_maneuver_file(m)
    print(f"Successfully wrote {len(maneuvers)} individual maneuver files under {COMPENDIUM_MANEUVERS_DIR}.")
    
    # 5. Write compendium README.md index
    comp_readme = build_compendium_readme(maneuvers, raw_maneuvers)
    comp_readme_path = os.path.join(COMPENDIUM_MANEUVERS_DIR, 'README.md')
    with open(comp_readme_path, 'w', encoding='utf-8') as f:
        f.write(comp_readme)
    print(f"Written {comp_readme_path} ({len(comp_readme)} bytes).")
    
    # 6. Write curated rules guide
    os.makedirs(RULES_MAGIC_DIR, exist_ok=True)
    curated_rules = build_curated_blade_magic_rules()
    curated_path = os.path.join(RULES_MAGIC_DIR, 'blade_magic.md')
    with open(curated_path, 'w', encoding='utf-8') as f:
        f.write(curated_rules)
    print(f"Written {curated_path} ({len(curated_rules)} bytes).")
    
    # 7. Update catalogue
    update_catalogue_maneuvers(maneuvers)
    
    print("=== All Blade Magic docs built successfully! ===")

if __name__ == '__main__':
    main()
