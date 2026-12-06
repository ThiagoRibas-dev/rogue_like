import fs from 'fs';

const fps = JSON.parse(fs.readFileSync('.staging/lanes/family-fingerprints.json', 'utf8')) as Record<string, string>;

for (const file of fs.readdirSync('.staging')) {
  if (!file.startsWith('gen_') || !file.endsWith('.ts')) continue;
  const content = fs.readFileSync(`.staging/${file}`, 'utf8');
  const regex = /(?:mechanicFamilies|fams):\s*\[([^\]]+)\]/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    const list = match[1].match(/'[^']+'/g) || [];
    for (const item of list) {
      const fam = item.replace(/'/g, '');
      if (!fps[fam]) {
        console.log(`In ${file}: unknown family "${fam}"`);
      }
    }
  }
}
