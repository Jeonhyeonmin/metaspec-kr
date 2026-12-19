import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const calendar = readFileSync(new URL('../src/pages/calendar.astro', import.meta.url), 'utf8');
const thumbs = calendar.match(/aspect-\[16\/9\][^"`]*/g) ?? [];
assert.equal(thumbs.length, 2, `캘린더 썸네일 2곳(목록·다가오는 일정 공용 카드 포함) 모두 16:9: ${thumbs.length}`);
// 목록 카드는 items-start라 flex stretch가 비율을 깨지 않는다.
assert.ok(calendar.includes('flex items-start gap-3'), '목록 카드 stretch 방지');
// 썸네일은 프레임을 채운다. 로고형(imageFit contain)만 예외라 빈 공백이 생기지 않는다.
assert.ok(calendar.includes("item.imageFit === 'contain'"), '로고형만 contain');
assert.equal((calendar.match(/object-contain/g) ?? []).length, 1, 'contain은 thumbCls 한 곳만');
assert.ok(!calendar.includes('#${esc(t)}'), '긴 해시태그 박스 없음');
assert.ok(!calendar.includes('shortTags'), '태그 행 없음');
assert.ok(!calendar.includes('subtitle'), '부제목 없음');
assert.ok(calendar.includes('게임 알아보기') && calendar.includes('.slice(0, 2)'), '링크 최대 두 개');
assert.ok(calendar.includes('snap-x') && calendar.includes('overflow-x-auto'), '월 목록 슬라이드');
assert.ok(calendar.includes('truncate text-[15px] font-extrabold'), '제목 한 줄');
console.log('calendar thumbnail 16:9 ok');
