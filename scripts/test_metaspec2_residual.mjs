// MetaSpec 2.0 잔여 항목 회귀 테스트
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// 긍정률 단일 원천: 섹션마다 다른 값이 나오던 원천 분리를 되돌리지 않는다
const rating = read('src/utils/steamRating.ts');
assert.ok(rating.includes('steam-live.json'), '긍정률 단일 원천이 수집 파일을 쓰지 않는다');
const hotDeals = read('src/components/HotDeals.astro');
assert.ok(!hotDeals.includes('steamRatingPercent'), '할인 위젯이 CheapShark 긍정률을 다시 표시한다');
assert.ok(hotDeals.includes('steamPositiveRate'), '할인 위젯이 단일 원천 긍정률을 쓰지 않는다');
assert.ok(read('src/utils/games.ts').includes('positiveRateOf'), '게임 허브 긍정률이 단일 원천을 거치지 않는다');

// 투표 집계 로딩이 영원히 남지 않는다
const clash = read('src/components/CommunityClashWidget.astro');
assert.ok(clash.includes('AbortController') && clash.includes('다시 시도'), '투표 집계 타임아웃·재시도가 없다');

// Pagefind 전문 검색 페이지와 헤더 연결
assert.ok(existsSync(new URL('../src/pages/search.astro', import.meta.url)), '검색 페이지가 없다');
assert.ok(read('src/pages/search.astro').includes('/pagefind/pagefind.js'), '검색이 Pagefind 색인을 쓰지 않는다');
assert.ok(read('src/layouts/BaseLayout.astro').includes('action="/search/"'), '헤더 검색이 검색 페이지로 가지 않는다');

// 조회수 수집: 실제 표본이 쌓인 뒤에만 인기 섹션이 열린다
assert.ok(existsSync(new URL('../functions/api/views.ts', import.meta.url)), '조회수 수집 API가 없다');
const views = read('functions/api/views.ts');
assert.ok(views.includes('INSERT OR IGNORE') && views.includes('BOT'), '조회수 중복·봇 제외가 없다');
assert.ok(read('src/components/PopularArticles.astro').includes('< 20'), '인기 섹션 표본 하한이 없다');
assert.ok(read('src/pages/posts/[...slug].astro').includes('/api/views'), '기사 조회 비콘이 없다');

// 관심 게임 로컬 저장과 홈 연결
assert.ok(read('src/pages/games/[slug].astro').includes('ms-interest-games'), '게임 허브 관심 등록이 없다');
assert.ok(read('src/pages/index.astro').includes('InterestGames'), '홈 관심 게임 섹션이 없다');

// 디자인 토큰: 토큰 색상의 임의값 클래스가 다시 늘지 않는다
const TOKEN_HEX = /-\[#(111827|E2E5EA|FF5500|6B7280|374151|16191E|C2410C|EEF1F5|F2F4F7|4B5563)\]/i;
let offenders = [];
const walk = (dir) => {
  for (const name of readdirSync(new URL(`../${dir}`, import.meta.url))) {
    const rel = `${dir}/${name}`;
    const st = statSync(new URL(`../${rel}`, import.meta.url));
    if (st.isDirectory()) walk(rel);
    else if (/\.(astro|ts|js|css)$/.test(name) && TOKEN_HEX.test(read(rel))) offenders.push(rel);
  }
};
walk('src');
assert.deepEqual(offenders, [], `토큰 색상 하드코딩이 남아 있다: ${offenders.join(', ')}`);

console.log('test_metaspec2_residual ok');
