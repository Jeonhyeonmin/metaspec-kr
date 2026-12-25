import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles/global.css', import.meta.url), 'utf8');

// 본문 사진은 16:9 크롭을 유지하되, 그래프 이미지는 크롭에서 제외돼야 한다.
// 모바일에서 로고·라벨·수치가 좌우로 잘리던 문제의 회귀 방지.
assert.ok(css.includes('.prose img {'), 'prose img rule kept');
const chartRule = css.match(/\.prose img\[src\^="\/api\/chart"\][\s\S]*?\}/);
assert.ok(chartRule, 'chart image exemption rule present');
assert.ok(chartRule[0].includes('aspect-ratio: auto'), 'chart keeps natural ratio');
assert.ok(chartRule[0].includes('object-fit: contain'), 'chart not cropped');
assert.ok(chartRule[0].includes('max-width: 100%'), 'chart fits screen width');
assert.ok(chartRule[0].includes('img[data-radar-chart]'), 'steam review chart covered');

console.log('test_chart_image_fit ok');
