import fs from 'fs';

const lanes = ['spells-f04-01', 'spells-f04-02', 'spells-f04-03', 'spells-f04-04'];
for (const lane of lanes) {
  const rows = fs.readFileSync(`.staging/lanes/${lane}.input.jsonl`, 'utf8')
    .trim()
    .split('\n')
    .map(l => JSON.parse(l));

  console.log(`\n=== Inspection for ${lane} (${rows.length} rows) ===`);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const content = fs.existsSync(r.sourcePath) ? fs.readFileSync(r.sourcePath, 'utf8') : '';
    const lines = content.split('\n');
    const hasNoDesc = content.includes('No description available') || content.includes('No Description available');
    const hasRangeDash = lines.some(l => /^(\*\*Range:\*\*|Range:|- \*\*Range:\*\*)\s*--?\s*$/.test(l.trim()));
    const hasSrBlank = lines.some(l => /^(\*\*Spell Resistance:\*\*|Spell Resistance:|- \*\*Spell Resistance:\*\*)\s*(---|---?\s*)$/.test(l.trim()));
    const hasZeroTarget = lines.some(l => /^(\*\*Target:\*\*|\*\*Area:\*\*|\*\*Target\/Effect\/Area:\*\*|- \*\*Target:\*\*|- \*\*Area:\*\*|- \*\*Target\/Effect\/Area:\*\*)\s*0\s*$/.test(l.trim()));
    const hasLevel = lines.some(l => /^(#+\s*)?(- )?(\*\*Level:\*\*|Level:)/.test(l.trim()));

    const defects: string[] = [];
    if (hasNoDesc) defects.push('NO_DESC');
    if (hasRangeDash) defects.push('RANGE_DASH');
    if (hasSrBlank) defects.push('SR_BLANK');
    if (hasZeroTarget) defects.push('TARGET_ZERO');
    if (!hasLevel) defects.push('NO_LEVEL');
    if (r.limitations && r.limitations.length > 0) defects.push(...r.limitations);

    const art = r.gameArtifacts.length > 0 ? `[${r.gameArtifacts[0].matchKind}: ${r.gameArtifacts[0].artifactId}]` : '';
    if (defects.length > 0 || art.length > 0) {
      console.log(`  [${i}] ${r.entryId} | ${art} | defects: ${defects.join(', ')}`);
    }
  }
}
