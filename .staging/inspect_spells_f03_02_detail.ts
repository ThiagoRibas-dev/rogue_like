import fs from 'fs';

const rows = fs.readFileSync('.staging/lanes/spells-f03-02.input.jsonl', 'utf8')
  .trim()
  .split('\n')
  .map(l => JSON.parse(l));

for (let i = 0; i < rows.length; i++) {
  const r = rows[i];
  const content = fs.existsSync(r.sourcePath) ? fs.readFileSync(r.sourcePath, 'utf8') : '';
  const lines = content.split('\n');
  const descStart = lines.findIndex(l => l.startsWith('## Description'));
  const desc = descStart !== -1 ? lines.slice(descStart + 1, descStart + 6).join(' ').trim() : '';
  const school = lines.find(l => l.startsWith('- **School:**')) || '';
  const range = lines.find(l => l.startsWith('- **Range:**')) || '';
  const duration = lines.find(l => l.startsWith('- **Duration:**')) || '';
  const save = lines.find(l => l.startsWith('- **Saving Throw:**')) || '';
  const sr = lines.find(l => l.startsWith('- **Spell Resistance:**')) || '';

  console.log(`[${i}] ${r.entryId} | ${school} | ${range} | ${save} | descSnippet: ${desc.slice(0, 100)}...`);
}
