import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
const config = readFileSync('astro.config.mjs', 'utf8');
const iconLinks = [...layout.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);

assert.equal(iconLinks[0], '/favicon-192x192.png?v=2', '구글 검색용 큰 PNG가 첫 아이콘 선언이어야 한다');
assert.ok(iconLinks.indexOf('/favicon.svg?v=2') > iconLinks.indexOf('/favicon.ico?v=2'), 'SVG는 PNG/ICO 뒤에 선언한다');
assert.ok(!iconLinks.some((href) => href.includes('?v=3')), '아이콘 URL을 다시 바꾸지 않는다');

for (const [file, size] of [['public/favicon-48x48.png', 48], ['public/favicon-96x96.png', 96], ['public/favicon-192x192.png', 192], ['public/apple-touch-icon.png', 180]]) {
  const png = readFileSync(file);
  assert.equal(png.readUInt32BE(16), size, `${file} 너비`);
  assert.equal(png.readUInt32BE(20), size, `${file} 높이`);
}
assert.match(readFileSync('public/favicon.svg', 'utf8'), /#16191E[\s\S]*#FF5500/, '현재 M 로고 색상');
assert.match(config, /path === '\/' \? latestPost/, '홈페이지 사이트맵 lastmod는 최신 기사일');
console.log('favicon tests passed');
