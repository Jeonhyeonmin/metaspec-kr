import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const definition = '메타스펙(METASPEC)은 게임 소식과 리뷰, 게임별 정보와 커뮤니티, 출시 일정, 메타스펙 스코어를 데이터로 분석해 한곳에서 제공하는 게임 포털입니다.';

const index = read('src/pages/index.astro');
assert.ok(index.includes(`const brandDescription = '${definition}';`), '홈 브랜드 정의');
assert.ok(index.includes('title="메타스펙(METASPEC) 게임 포털"'), '홈 제목은 짧고 브랜드 중심');
assert.ok(index.includes(`description="${definition}"`), '홈 설명은 브랜드명으로 시작');
assert.ok(!index.includes('게임 데이터 분석, 리뷰 및 사양 웹진'), '옛 홈 제목 제거');
assert.ok(index.includes("'메타스펙 게임 포털'"), '구조화 데이터 alternateName 통일');

for (const path of ['src/pages/about.astro', 'README.md', 'public/site.webmanifest', 'src/pages/llms.txt.ts']) {
  assert.ok(read(path).includes(definition), `${path} 브랜드 정의 통일`);
}
assert.ok(!read('public/site.webmanifest').includes('게임 웹진 메타스펙'), '매니페스트 옛 정의 제거');

for (const path of ['src/layouts/BaseLayout.astro', 'functions/_site-shell.ts']) {
  const source = read(path);
  assert.ok(source.includes('>메타스펙</a>은 게임 소식과 리뷰'), `${path} 푸터 브랜드 앵커`);
  assert.ok(source.includes('https://github.com/Jeonhyeonmin/metaspec-kr'), `${path} 공식 GitHub 링크`);
  assert.ok(source.includes('?v=4') && !source.includes('?v=3'), `${path} 아이콘 버전 갱신`);
}

const robots = read('public/robots.txt');
assert.ok(!robots.includes('Disallow: /admin/'), '관리자 noindex를 읽을 수 있게 robots 차단 제거');
assert.ok(read('src/layouts/AdminLayout.astro').includes('content="noindex, nofollow"'), '관리자 메타 noindex 유지');
assert.ok(read('public/_headers').includes('/admin/*\n  Cache-Control: no-store\n  X-Robots-Tag: noindex, nofollow'), '관리자 헤더 noindex 유지');

const config = read('astro.config.mjs');
for (const path of ['/auth/callback/', '/community/gallery/']) {
  assert.ok(config.includes(`'${path}'`), `사이트맵에서 ${path} 제외`);
}

const middleware = read('functions/_middleware.ts');
assert.ok(middleware.includes('requestUrl.hostname === "metaspec-kr.pages.dev"'), 'pages.dev 중복 주소 정규화');
assert.ok(middleware.includes('requestUrl.hostname === "www.metaspecdaily.com"'), 'www 정규화');
assert.ok(middleware.includes('context.request.method === "GET"'), 'API POST는 리디렉션하지 않음');
assert.ok(middleware.includes('isPreviewHost'), '미리보기 주소 noindex');

const ping = read('scripts/ping_indexnow.py');
assert.ok(!ping.includes('/category/trends/') && !ping.includes('/rumors/'), 'IndexNow 옛 섹션 제거');
assert.ok(ping.includes('https://metaspecdaily.com/about/'), 'IndexNow 소개 페이지 포함');

console.log('brand SEO tests passed');
