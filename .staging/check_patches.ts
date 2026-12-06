import fs from 'fs';

const knownFps = new Set<string>();
for (const f of ['primitives-cartridge.jsonl', 'primitives-console.jsonl']) {
  const rows = fs.readFileSync(`docs/dnd35e/corpus/catalogue/audit/${f}`, 'utf8').trim().split('\n').map(l => JSON.parse(l));
  for (const r of rows) knownFps.add(r.runtimeFingerprint);
}
const manifest = JSON.parse(fs.readFileSync('docs/dnd35e/corpus/catalogue/audit/inventory.json', 'utf8'));
const globalFp = manifest.runtimeFingerprint;

const patches = [
  'feats-f02-01', 'feats-f02-02', 'feats-f02-03', 'feats-f02-04', 'feats-f03-01', 'feats-f03-02',
  'spells-f01-01', 'spells-f01-02', 'spells-f01-03', 'spells-f01-04',
  'spells-f02-01', 'spells-f02-02', 'spells-f02-03', 'spells-f02-04',
  'spells-f03-01', 'spells-f03-02', 'spells-f03-03', 'spells-f03-04',
  'spells-f04-01', 'spells-f04-02', 'spells-f04-03', 'spells-f04-04',
  'spells-f05-01', 'spells-f05-02', 'spells-f05-03', 'spells-f05-04',
  'spells-f06-01', 'spells-f06-02', 'spells-f06-03', 'spells-f06-04',
  'spells-f07-01', 'spells-f07-02', 'spells-f07-03', 'spells-f07-04'
];

let totalErrors = 0;
for (const p of patches) {
  const filePath = `docs/dnd35e/corpus/catalogue/audit/lane-patches/${p}.jsonl`;
  if (!fs.existsSync(filePath)) {
    console.error(`Missing patch file: ${filePath}`);
    totalErrors++;
    continue;
  }
  const lines = fs.readFileSync(filePath, 'utf8').trim().split('\n');
  let errCount = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const row = JSON.parse(line);
    if (!row.reviewedRuntimeFingerprint) {
      console.log(`${p}[${i}] ${row.entryId}: missing reviewedRuntimeFingerprint`);
      errCount++;
      continue;
    }
    const fps = row.reviewedRuntimeFingerprint.split(',').map((s: string) => s.trim());
    const ok = fps.length > 0 && fps.every((fp: string) => fp === globalFp || knownFps.has(fp));
    if (!ok) {
      errCount++;
      console.log(`  ${p}[${i}] ${row.entryId} invalid fp: ${row.reviewedRuntimeFingerprint}`);
    }
  }
  if (errCount > 0) {
    console.log(`${p}: ${errCount} errors of ${lines.length}`);
    totalErrors += errCount;
  } else {
    console.log(`${p}: OK (${lines.length} rows)`);
  }
}
console.log(`Total invalid fingerprint errors: ${totalErrors}`);
