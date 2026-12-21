// 색인 대상을 실제 가치가 있는 페이지로 좁히는 규칙이 유지되는지 검사한다.
// Search Console 미색인 사유(리디렉션·대체·noindex·404·발견됨)와
// AdSense '가치가 별로 없는 콘텐츠' 지적에 대한 회귀 방지용이다.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

// 기사 없는 게임 허브와 허브 하위 화면은 noindex다.
assert.ok(read('src/pages/games/[slug].astro').includes('noindex={hub.posts.length === 0}'), '기사 없는 허브 noindex');
for (const sub of ['board', 'news', 'info']) {
  assert.ok(read(`src/pages/games/[slug]/${sub}.astro`).includes('noindex>'), `허브 ${sub} noindex`);
}

// 게시판 카테고리 화면과 빈 이벤트·사전예약 화면은 noindex다.
assert.ok(read('src/components/portal/CommunityShell.astro').includes("noindex={category !== ''}"), '게시판 카테고리 noindex');
assert.ok(read('src/pages/events.astro').includes('noindex>'), '이벤트 noindex');
assert.ok(read('src/pages/preregistration.astro').includes('noindex>'), '사전예약 noindex');

// 사이트맵 필터는 noindex·리디렉션·옛 주소를 제외한다.
const config = read('astro.config.mjs');
for (const path of ['/community/free/', '/events/', '/preregistration/', '/posts/', '/steam/', '/category/']) {
  assert.ok(config.includes(`'${path}'`), `사이트맵에서 ${path} 제외`);
}
assert.ok(config.includes("!path.startsWith('/genre/')"), '사이트맵에서 장르 옛 주소 제외');
assert.ok(config.includes("!['news', 'reviews'].includes(category)"), '사이트맵 카테고리는 소식·리뷰만');
assert.ok(!config.includes('seedSlugByName'), '기사 없는 시드 허브를 사이트맵에 넣지 않음');

// 옛 주소는 최종 주소로 한 번에 301 한다.
const redirects = read('public/_redirects');
for (const line of [
  '/genre/* /games/ 301',
  '/category/ /category/news/ 301',
  '/category/스팀-게임/ /games/ 301',
  '/category/어드벤처/ /games/ 301',
  '/category/공포게임/ /games/ 301',
  '/category/오픈월드/ /games/ 301',
  '/category/시뮬레이션/ /games/ 301',
  '/category/무료게임/ /games/ 301',
  '/posts/ /category/news/ 301',
  '/steam/ /games/ 301',
]) assert.ok(redirects.includes(line), `리디렉션 없음: ${line}`);

// 내부 링크가 리디렉션·noindex 주소를 경유하지 않는다.
assert.ok(!read('src/components/portal/GalleryGrid.astro').includes('/gallery/"'), '갤러리 리디렉션 경유 링크 제거');
assert.ok(read('src/components/portal/GameCard.astro').includes("hub.posts.length ? undefined : 'nofollow'"), '기사 없는 허브 링크 nofollow');

console.log('index cleanup tests passed');
