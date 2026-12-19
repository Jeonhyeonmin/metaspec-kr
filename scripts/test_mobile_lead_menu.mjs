// 모바일 대표 기사 오른쪽 잘림과 분석·게임 메뉴 제거 회귀 테스트
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const lead = read('src/components/editorial/LeadStory.astro');
assert.ok(lead.includes('w-full max-w-full overflow-hidden border border-line bg-white'), '대표 기사 섹션이 화면 폭을 넘을 수 있다');
assert.ok(lead.includes('text-balance') && lead.includes('word-break:keep-all'), '제목·요약 줄바꿈 규칙이 없다');
assert.ok(!lead.includes('line-clamp-3 w-full'), '제목 w-full이 다시 들어갔다');
const layout = read('src/layouts/BaseLayout.astro');
for (const gone of ["label: '분석'", "label: '게임'", "{label:'분석'", "{label:'게임'", 'href="/category/trends/">분석</a>', 'href="/games/">게임</a>', "'/category/trends/', '/games/'"]) {
  assert.ok(!layout.includes(gone), `제거한 메뉴가 남아 있다: ${gone}`);
}
console.log('test_mobile_lead_menu ok');
const home = read('src/pages/index.astro');
assert.ok(read('src/utils/schedule.ts').includes('slugs.has'), '일정 기사 링크 검증이 없다');
assert.ok(read('src/pages/calendar.astro').includes('data-cal-months'), '월별 캘린더가 없다');
assert.ok(home.includes('item.link ? <a href={item.link}'), '기사 있는 일정 링크가 없다');
assert.ok(!home.includes("item.link ?? '/calendar/'"), '기사 없는 일정에 링크가 붙는다');
assert.ok(layout.includes('touchmove') && layout.includes('translateX'), '스와이프 애니메이션이 없다');
const wf = read('.github/workflows/update-content.yml');
assert.ok(wf.includes('scripts/update_schedule.py') && wf.includes('src/data/schedule.json'), '일정 자동 등록이 워크플로에 없다');

assert.ok(lead.includes('block aspect-video w-full object-cover md:absolute'), '모바일 대표 기사 썸네일이 제목 위에 온전히 보여야 한다');
assert.ok(lead.includes('hidden bg-gradient-to-t') && lead.includes('md:block'), '모바일에서 그라데이션이 썸네일을 덮으면 안 된다');
assert.ok(home.includes('const withThumb = posts.filter((p) => thumb(p))'), '대표 기사는 썸네일 있는 기사에서 골라야 한다');
