import fs from 'fs';

const fps = JSON.parse(fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')) as Record<string, string>;

for (const patchName of ['feats-f02-01', 'feats-f02-02', 'feats-f02-03', 'feats-f02-04']) {
  const filePath = `docs/dnd35e/corpus/catalogue/audit/lane-patches/${patchName}.jsonl`;
  if (!fs.existsSync(filePath)) continue;
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
  const updatedLines: string[] = [];
  let changed = 0;
  for (const line of lines) {
    if (!line) continue;
    const row = JSON.parse(line) as {
      entryId: string;
      mechanicFamilies: string[];
      reviewedRuntimeFingerprint: string;
      [key: string]: unknown;
    };
    const newFps = Array.from(new Set(row.mechanicFamilies.map(f => {
      const fp = fps[f];
      if (!fp) throw new Error(`Unknown family "${f}" in ${row.entryId}`);
      return fp;
    }))).sort().join(',');
    if (newFps !== row.reviewedRuntimeFingerprint) {
      changed++;
      row.reviewedRuntimeFingerprint = newFps;
    }
    updatedLines.push(JSON.stringify(row));
  }
  fs.writeFileSync(filePath, updatedLines.join('\n') + '\n', 'utf8');
  console.log(`${patchName}: refreshed ${changed} of ${lines.length} rows`);
}
