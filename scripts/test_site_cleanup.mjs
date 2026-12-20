// 정리된 옛 섹션이 다시 살아나지 않는지 검사한다.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import assert from 'node:assert/strict';

for (const p of [
  'src/pages/claims.astro', 'src/pages/research.astro', 'src/pages/weekly.astro',
  'src/pages/genre/index.astro', 'src/pages/collections/[theme].astro',
  'src/pages/compare/[pair].astro', 'src/pages/tools/compare.astro',
  'src/pages/tools/spec-check.astro', 'src/pages/rumors/index.astro',
  'src/pages/rss/trends.xml.ts', 'src/pages/rss/rumors.xml.ts',
]) assert.equal(existsSync(p), false, `${p}가 남아 있습니다`);

const redirects = readFileSync('public/_redirects', 'utf8');
for (const line of [
  '/category/trends/ /category/news/ 301', '/rumors/ /category/news/ 301',
  '/claims/ /corrections/ 301', '/research/ /score/ 301', '/weekly/ / 301',
  '/genre/* /games/ 301', '/collections/* /score/ 301', '/compare/* /score/ 301',
  '/tools/compare/ /score/ 301', '/tools/spec-check/ /games/ 301',
  '/rss/trends.xml /rss.xml 301', '/rss/rumors.xml /rss.xml 301',
]) assert.ok(redirects.includes(line), `리디렉션 없음: ${line}`);

const banned = /\/category\/trends|\/rumors|\/claims|\/research|\/weekly|\/genre|\/collections|\/compare|\/tools\/|rss\/(trends|rumors)/;
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = `${dir}/${n}`;
  return statSync(p).isDirectory() ? walk(p) : [p];
});
for (const file of walk('src')) {
  if (!/\.(astro|ts|js|mjs)$/.test(file)) continue;
  assert.equal(banned.test(readFileSync(file, 'utf8')), false, `${file}에 정리된 주소 링크가 남아 있습니다`);
}

const about = readFileSync('src/pages/about.astro', 'utf8');
assert.ok(about.includes('게임 포털') && about.includes('/community/') && about.includes('/score/'));
assert.equal(/트렌드|유출 검증/.test(about), false, '소개에 옛 섹션이 남아 있습니다');
const categories = readFileSync('src/utils/categories.ts', 'utf8');
assert.equal(categories.includes("slug: 'trends'"), false);
console.log('site cleanup 테스트 통과');
