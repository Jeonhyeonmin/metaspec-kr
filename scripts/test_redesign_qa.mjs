import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const config = readFileSync(new URL('../astro.config.mjs', import.meta.url), 'utf8');
for (const p of ['/login/', '/signup/', '/settings/', '/search/', '/community/write/'])
  assert.ok(config.includes(`'${p}'`), `sitemap must exclude noindex page ${p}`);
const write = readFileSync(new URL('../src/pages/community/write.astro', import.meta.url), 'utf8');
assert.ok(write.includes('img.alt = `${file.name} 미리보기`'), 'preview image needs alt text');
assert.ok(!write.includes('bg-[#E8ECF1]'), 'preview must use design token class');
console.log('redesign QA regression ok');
