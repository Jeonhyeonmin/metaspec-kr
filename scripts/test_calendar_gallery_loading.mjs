import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const calendar = readFileSync(new URL('../src/pages/calendar.astro', import.meta.url), 'utf8');
const home = readFileSync(new URL('../src/pages/index.astro', import.meta.url), 'utf8');

// 캘린더 첫 진입: 선택 월은 컨테이너 안에서만 즉시 가운데로 맞추고,
// 이후 월 변경에서는 기존 부드러운 scrollIntoView 이동을 유지한다.
assert.ok(calendar.includes('monthsPositioned'), '첫 진입 위치 맞춤 플래그');
assert.ok(calendar.includes("monthsEl.style.scrollBehavior = 'auto'"), '첫 진입은 애니메이션 없이 즉시 위치');
assert.ok(calendar.includes('monthsEl.scrollLeft = Math.max(0, Math.min(max, target))'), '컨테이너 범위 안에서만 스크롤');
assert.ok(calendar.includes("activeMonthBtn.scrollIntoView({ block: 'nearest', inline: 'center' })"), '월 변경 시 기존 이동 유지');
assert.ok(calendar.includes('snap-x') && calendar.includes('overflow-x-auto'), '월 목록 슬라이드 유지');

// 홈 갤러리: 로딩 중 빈 상태가 번쩍이지 않게 빈 상태는 숨긴 채 시작하고,
// 실제로 보여줄 갤러리가 없을 때만 연다.
assert.ok(/id="home-gallery-empty"[^>]*\bhidden\b/.test(home), '빈 상태는 숨긴 채 시작');
assert.ok(home.includes('id="home-gallery-loading"'), '로딩 표시 존재');
assert.ok(home.includes("document.querySelector('#home-gallery-loading').hidden = true"), '목록/빈 상태 표시 시 로딩 숨김');
assert.ok(home.includes('showGalleryEmpty'), '데이터 없을 때만 빈 상태 표시');
assert.ok(!home.includes('아직 올라온 갤러리 이미지가 없습니다.</p>\n    </div>\n  </section>') || home.includes('hidden'), '빈 상태 문구는 유지하되 초기 표시 금지');
console.log('calendar initial month + home gallery loading ok');
