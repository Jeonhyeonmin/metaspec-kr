import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const db = JSON.parse(read('src/data/games-db.json'));
const norm = (v) => String(v ?? '').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');
const searchOf = (g) => norm([g.name, g.nameKo ?? '', ...(g.aliases ?? []), g.developer ?? '', g.slug].join(' '));
const find = (q) => db.games.filter((g) => searchOf(g).includes(norm(q))).map((g) => g.slug);

// 3,000개 전부 한국어 별칭 보유
assert.ok(db.games.length >= 2900, `게임 DB ${db.games.length}개`);
assert.ok(db.games.filter((g) => /[가-힣]/.test(g.name) || (g.aliases ?? []).some((a) => /[가-힣]/.test(a))).length >= 2990, '거의 모든 게임에 한국어 이름·별칭');
// 한국어 검색
assert.ok(find('배틀그라운드').includes('pubg-battlegrounds'));
assert.ok(find('배그').includes('pubg-battlegrounds'));
assert.ok(find('엘든링').includes('elden-ring'));
assert.ok(find('도타2').includes('dota-2'));
assert.ok(find('로스트아크').includes('lost-ark'));
assert.ok(find('검은 신화 오공').includes('black-myth-wukong'));
assert.ok(find('몬스터헌터').some((s) => s.startsWith('monster-hunter')));
assert.ok(find('스타듀밸리').includes('stardew-valley'));
// 영어 검색 (띄어쓰기 무시)
assert.ok(find('PUBG').includes('pubg-battlegrounds'));
assert.ok(find('eldenring').includes('elden-ring'));
assert.ok(find('Elden Ring').includes('elden-ring'));
assert.ok(find('dota2').includes('dota-2'));
assert.ok(find('cs2').includes('counter-strike-global-offensive'));
assert.ok(find('poe2').includes('path-of-exile-2'));
// 검색 화면 연결
for (const [file, tokens] of Object.entries({
  'src/utils/games.ts': ['aliases', 'normalizeSearch', 'gameSearchText', '그랜드 테프트 오토 6'],
  'src/pages/search-index.json.ts': ['aliases', 'gameAliases', 'gameSearchText', 'registerAliases', 'seedGames'],
  'src/pages/search.astro': ['needleCompact', 'g.search', '연관 검색어', 'renderRelated', 'seenPost', 'gameAliases'],
  'src/layouts/BaseLayout.astro': ['compactQ', 'g.search', '연관 게임'],
  'src/components/portal/GameCard.astro': ['data-search', 'hub.nameKo'],
  'src/pages/games/index.astro': ['dataset.search', '한글·영어', '연관 게임', 'slice(0, 60)'],
  'src/pages/calendar.astro': ['item.search', '한글·영어'],
  'src/utils/schedule.ts': ['seed?.aliases'],
  'scripts/crawl_calendar.py': ['aliases_for', 'korean_name', 'steam_search_games', '3000'],
})) {
  const text = read(file);
  for (const token of tokens) assert.ok(text.includes(token), `${file}: ${token}`);
}
console.log(`game alias search ok: games=${db.games.length} nameKo=${db.games.filter((g) => g.nameKo).length}`);
