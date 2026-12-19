import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const calendar = readFileSync(new URL('../src/pages/calendar.astro', import.meta.url), 'utf8');
const thumbs = calendar.match(/aspect-\[16\/9\][^"`]*/g) ?? [];
assert.equal(thumbs.length, 3, `캘린더 썸네일 3곳 모두 16:9: ${thumbs.length}`);
// 목록 카드는 flex 행이라 stretch가 비율을 깨므로 self-start로 고정한다.
assert.equal(thumbs.filter((t) => t.includes('self-start')).length, 2, '목록 썸네일 stretch 방지');
console.log('calendar thumbnail 16:9 ok');
