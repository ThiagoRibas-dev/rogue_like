import fs from 'fs';

const rows = fs.readFileSync('.staging/lanes/spells-f03-03.input.jsonl', 'utf8')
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
  const save = lines.find(l => l.startsWith('- **Saving Throw:**')) || '';
  const hasNoDesc = content.includes('No description available') || content.includes('No Description available');
  const hasRangeDash = lines.some(l => /^(\*\*Range:\*\*|Range:)\s*--?\s*$/.test(l));
  const hasSrBlank = lines.some(l => /^(\*\*Spell Resistance:\*\*|Spell Resistance:)\s*(---|---?\s*)$/.test(l));
  const hasZeroTarget = lines.some(l => /^(\*\*Target:\*\*|\*\*Area:\*\*|\*\*Target\/Effect\/Area:\*\*)\s*0\s*$/.test(l));

  const defects: string[] = [];
  if (hasNoDesc) defects.push('NO_DESC');
  if (hasRangeDash) defects.push('RANGE_DASH');
  if (hasSrBlank) defects.push('SR_BLANK');
  if (hasZeroTarget) defects.push('TARGET_ZERO');

  console.log(`[${i}] ${r.entryId} | ${school} | ${range} | ${save} | defects=[${defects.join(', ')}] | desc: ${desc.slice(0, 80)}...`);
}
