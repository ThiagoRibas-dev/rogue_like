import fs from 'fs';

const rows = fs.readFileSync('.staging/lanes/spells-f03-02.input.jsonl', 'utf8')
  .trim()
  .split('\n')
  .map(l => JSON.parse(l));

for (const r of rows) {
  const content = fs.existsSync(r.sourcePath) ? fs.readFileSync(r.sourcePath, 'utf8') : '';
  const lines = content.split('\n').map(l => l.trim());
  const hasNoDesc = content.includes('No description available') || content.includes('No Description available');
  const hasRangeDash = lines.some(l => /^(\*\*Range:\*\*|Range:)\s*--?\s*$/.test(l));
  const hasSrBlank = lines.some(l => /^(\*\*Spell Resistance:\*\*|Spell Resistance:)\s*(---|---?\s*)$/.test(l));
  const hasZeroTarget = lines.some(l => /^(\*\*Target:\*\*|\*\*Area:\*\*|\*\*Target\/Effect\/Area:\*\*)\s*0\s*$/.test(l));
  const hasLevelLine = lines.some(l => /^(#+\s*)?(\*\*Level:\*\*|Level:)/.test(l));
  
  const defects: string[] = [];
  if (hasNoDesc) defects.push('NO_DESC');
  if (hasRangeDash) defects.push('RANGE_DASH');
  if (hasSrBlank) defects.push('SR_BLANK');
  if (hasZeroTarget) defects.push('TARGET_ZERO');
  if (!hasLevelLine) defects.push('NO_LEVEL_LINE');
  if (r.limitations && r.limitations.length > 0) defects.push(...r.limitations);

  console.log(`${r.entryId} [${r.sourceQuality}]: ${defects.length > 0 ? 'DEFECTS: ' + defects.join(', ') : 'CLEAN'} | lines=${lines.length}`);
}
