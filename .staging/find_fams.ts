import fs from 'fs';

const fps = JSON.parse(fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')) as Record<string, string>;
const keys = Object.keys(fps);

for (const pattern of ['weapon', 'natural', 'music', 'social', 'disposition', 'rider']) {
  console.log(`=== Matches for ${pattern} ===`);
  for (const k of keys) {
    if (k.toLowerCase().includes(pattern)) console.log(' ', k);
  }
}
