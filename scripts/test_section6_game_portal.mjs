import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const list = readFileSync('src/pages/games/index.astro','utf8');
for (const t of ['data-game-filter','game-more','approval','articleTypeOf']) assert(list.includes(t), t);
assert(!list.includes('장르 필터') && !list.includes('플랫폼 필터'), '없는 데이터 필터 금지');
const hub = readFileSync('src/pages/games/[slug].astro','utf8');
assert(hub.includes('GameHubHeader') && hub.includes('representativeIds'), '허브 헤더와 중복 방지');
assert(hub.indexOf('최신 소식') < hub.indexOf('게시판 최신 글'), '소식 다음 게시판');
for (const sub of ['news','board','gallery']) {
  const s = readFileSync(`src/pages/games/[slug]/${sub}.astro`,'utf8');
  assert(s.includes('GameHubHeader'), sub);
}
console.log('section6 game portal ok');
