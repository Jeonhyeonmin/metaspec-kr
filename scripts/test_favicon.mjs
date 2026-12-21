import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const layout = readFileSync('src/layouts/BaseLayout.astro', 'utf8');
const manifest = readFileSync('public/site.webmanifest', 'utf8');
const config = readFileSync('astro.config.mjs', 'utf8');
const iconLinks = [...layout.matchAll(/<link rel="(?:icon|apple-touch-icon)"[^>]*href="([^"]+)"/g)].map((m) => m[1]);

assert.equal(iconLinks[0], '/favicon-192x192.png?v=4', '구글 검색용 큰 PNG가 첫 아이콘 선언이어야 한다');
assert.ok(iconLinks.indexOf('/favicon.svg?v=4') > iconLinks.indexOf('/favicon.ico?v=4'), 'SVG는 PNG/ICO 뒤에 선언한다');
assert.ok(iconLinks.every((href) => href.endsWith('?v=4')), '모든 아이콘 URL은 옛 로고 캐시를 끊은 ?v=4여야 한다');
assert.match(layout, /<link rel="manifest" href="\/site\.webmanifest\?v=4" \/>/, '매니페스트도 ?v=4로 캐시를 끊는다');
assert.ok(!manifest.includes('?v=3'), '매니페스트에 옛 아이콘 버전이 남으면 안 된다');
assert.equal((manifest.match(/\?v=4/g) || []).length, 2, '매니페스트 아이콘 2개 모두 ?v=4');

for (const [file, size] of [['public/favicon-48x48.png', 48], ['public/favicon-96x96.png', 96], ['public/favicon-192x192.png', 192], ['public/apple-touch-icon.png', 180]]) {
  const png = readFileSync(file);
  assert.equal(png.readUInt32BE(16), size, `${file} 너비`);
  assert.equal(png.readUInt32BE(20), size, `${file} 높이`);
}
assert.match(readFileSync('public/favicon.svg', 'utf8'), /#16191E[\s\S]*#FF5500/, '현재 M 로고 색상');

// favicon.ico 내부 프레임: 16/32/48 PNG가 임베드되고, 48px 프레임은 현재 로고로 생성된
// favicon-48x48.png와 바이트 단위로 같아야 한다(옛 로고 ICO 재유입 방지).
const ico = readFileSync('public/favicon.ico');
assert.equal(ico.readUInt16LE(0), 0, 'ICO reserved');
assert.equal(ico.readUInt16LE(2), 1, 'ICO type');
const icoCount = ico.readUInt16LE(4);
assert.equal(icoCount, 3, 'ICO 프레임 수');
const icoSizes = [];
for (let i = 0; i < icoCount; i += 1) {
  const entry = 6 + i * 16;
  const size = ico[entry];
  const bytes = ico.readUInt32LE(entry + 8);
  const offset = ico.readUInt32LE(entry + 12);
  const png = ico.subarray(offset, offset + bytes);
  assert.equal(ico[entry + 1], size, `ICO ${size}px 프레임 높이`);
  assert.equal(png.readUInt32BE(16), size, `ICO ${size}px 임베드 PNG 너비`);
  assert.equal(png.readUInt32BE(20), size, `ICO ${size}px 임베드 PNG 높이`);
  icoSizes.push(size);
  if (size === 48) {
    assert.ok(png.equals(readFileSync('public/favicon-48x48.png')), 'ICO 48px 프레임은 현재 로고 PNG와 같아야 한다');
  }
}
assert.deepEqual(icoSizes, [16, 32, 48], 'ICO 프레임 크기 구성');

assert.match(config, /path === '\/' \? latestPost/, '홈페이지 사이트맵 lastmod는 최신 기사일');
console.log('favicon tests passed');
