import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const s = readFileSync('src/pages/index.astro','utf8');
for (const t of ['Latest','Data Signal','Rumor Check','Deep Dive','Industry Watch','Reviews','home-community','home-gallery']) assert(s.includes(t), t);
assert(!s.includes('HotDeals') && !s.includes('QuickGameMatcher'), '위젯 모음 제거');
assert(s.includes('used.add'), '기사 반복 방지');
console.log('section5 homepage ok');
