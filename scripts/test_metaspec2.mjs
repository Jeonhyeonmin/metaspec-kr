// MetaSpec 2.0 회귀 테스트: IA·게임 허브·편집 위계가 되돌아가지 않게 고정한다.
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const layout = read('src/layouts/BaseLayout.astro');
for (const label of ['게임 소식', '게임 리뷰', '커뮤니티']) {
  assert.ok(layout.includes(`label: '${label}'`), `상단 메뉴에 ${label}이 없다`);
}
assert.ok(!layout.includes("label: '분석'") && !layout.includes("label: '게임'"), '제거한 분석·게임 메뉴가 남아 있다');
assert.ok(!layout.includes('href="/games/">게임</a>') && !layout.includes('href="/category/trends/">분석</a>'), '드로어·푸터에 제거한 메뉴가 남아 있다');
assert.ok(!layout.includes('>트렌드</a>'), '드로어에 옛 트렌드 표시명이 남아 있다');

const categories = read('src/utils/categories.ts');
assert.ok(categories.includes("displayName: '분석'"), '트렌드 표시명이 분석으로 분리되지 않았다');
assert.ok(categories.includes("name: '트렌드'"), '내부 category 값이 바뀌어 기존 기사가 깨진다');

const config = read('src/content.config.ts');
assert.ok(config.includes('articleType:'), '콘텐츠 유형(articleType) 스키마가 없다');
assert.ok(config.includes('featured:'), '편집자 대표 기사(featured) 스키마가 없다');

const games = read('src/utils/games.ts');
assert.ok(games.includes('hubEligible'), '허브 자격 판정이 없다');
assert.ok(games.includes('hub.posts.length >= 2 || hubDataPoints(hub) >= 2'), '얇은 허브 방지 기준이 없다');

assert.ok(existsSync(new URL('../src/pages/games/index.astro', import.meta.url)), '게임 허브 목록 페이지가 없다');
assert.ok(existsSync(new URL('../src/pages/games/[slug].astro', import.meta.url)), '게임 허브 상세 페이지가 없다');
const hubPage = read('src/pages/games/[slug].astro');
assert.ok(hubPage.includes('eligibleHubs(posts)'), '허브 상세가 자격 기준을 거치지 않는다');
assert.ok(hubPage.includes('확인된 값만 표시합니다'), '허브 기본 정보의 출처·시점 고지가 없다');

const home = read('src/pages/index.astro');
assert.ok(home.includes('p.data.featured'), '홈 대표 기사가 편집자 지정을 따르지 않는다');
assert.ok(!home.includes('심층 분석'), '홈에 심층 분석 섹션이 남아 있다');
assert.ok(home.includes('핫한 갤러리') && !home.includes('GameSpotlight'), '홈 핫한 갤러리 섹션'); // 게임으로 탐색은 핫한 갤러리로 교체
assert.ok(!home.includes('>기획 기사<'), '옛 기획 기사 섹션명이 남아 있다');

const article = read('src/pages/posts/[...slug].astro');
assert.ok(article.includes('eligibleHubs(allPosts)'), '기사가 게임 허브 자격을 확인하지 않는다');
assert.ok(article.includes('`/games/${gameHub.slug}/`'), '기사에서 게임 허브로 연결되지 않는다');
assert.ok(article.includes('categoryDisplayName(post.data.category)'), '기사 브레드크럼이 표시명을 쓰지 않는다');

const badge = read('src/components/DataBadge.astro');
assert.ok(badge.includes('articleTypeOf({ data })') && badge.includes("analysis: '분석'"), '기사 배지가 공통 유형 규칙으로 분석을 표시하지 않는다');
console.log('test_metaspec2 ok');
