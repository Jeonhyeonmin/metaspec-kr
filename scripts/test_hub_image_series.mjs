// 게임 허브 대표 이미지 독립 운영 + 시리즈 표시명 통일 + 검색 썸네일 회귀 검사
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const games = read('src/utils/games.ts');
assert(games.includes('export const hubImage'), 'hubImage 없음');
assert(games.includes('ros.rockstargames.com'), 'GTA 6 공식 이미지 없음');
assert(!games.includes('postThumbnail(hub.posts[0])'), '허브가 기사 이미지를 씀');
for (const f of ['src/pages/games/[slug].astro','src/pages/games/[slug]/board.astro','src/pages/games/[slug]/info.astro','src/pages/games/[slug]/news.astro','src/pages/games/index.astro','src/pages/search-index.json.ts','src/components/editorial/GameSpotlight.astro']) {
  const s = read(f);
  assert(s.includes('hubImage('), f + ' hubImage 미사용');
  assert(!/postThumbnail\(hub\.posts/.test(s), f + ' 기사 이미지 폴백 잔존');
}
const db = JSON.parse(read('src/data/games-db.json'));
assert.equal(db.games.filter((g) => g.headerImage).length, db.games.length, '공식 헤더 없는 게임 존재');
const search = read('src/pages/search.astro');
assert(search.includes('thumb: g.thumb') && search.includes('thumb: p.thumb'), '검색 썸네일 데이터 없음');
assert((search.match(/aspect-video w-28 shrink-0/g) || []).length >= 1, '검색 썸네일 프레임 없음');
const layout = read('src/layouts/BaseLayout.astro');
assert((layout.match(/aspect-video w-16 shrink-0/g) || []).length >= 2, '헤더 검색 게임/기사 프레임 크기 불일치');
for (const f of ['docs/EDITORIAL_GUIDELINES.md','functions/api/admin/agents/_definitions.ts','scripts/game_aliases.py']) {
  assert(read(f).includes('기사 이미지와 독립적으로'), f + ' 규칙 문구 없음');
}
assert(read('scripts/crawl_calendar.py').includes('unify_series_names(games)'), '수집 등록 시 시리즈 통일 미호출');
// GTA 작품은 따로 두되 표시명만 GTA N으로 통일하고, 한국어 정식명도 같은 작품으로 연결한다.
for (const s of ["'그랜드테프트오토6': { name: 'GTA 6'", "'그랜드테프트오토5': { name: 'GTA 5'", "'그랜드테프트오토4': { name: 'GTA 4'", "grandtheftautosanandreas: { name: 'GTA: San Andreas'"]) {
  assert(games.includes(s), 'GTA 표시명 통일 누락: ' + s);
}
const portal = read('functions/api/portal/_lib.ts');
for (const s of ["'grand-theft-auto-v-enhanced': 'GTA 5'", "'grand-theft-auto-iv-the-complete-edition': 'GTA 4'"]) {
  assert(portal.includes(s), '게시판 GTA 표시명 통일 누락: ' + s);
}
assert(read('public/_headers').includes('Cache-Control: public, max-age=0, must-revalidate'), '검색 색인 캐시 재검증 없음');
console.log('hub image/series/search thumbnail tests passed');
