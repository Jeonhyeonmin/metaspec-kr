import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const s = readFileSync('src/pages/index.astro','utf8');
for (const t of ['Latest','home-gallery']) assert(s.includes(t), t);
for (const t of ['Data Signal','Rumor Check','Industry Watch','리뷰와 구매 판단','스팀 긍정률 높은 기사','데이터와 사례로 현상을 해석하는','home-community','커뮤니티 최신 글']) assert(!s.includes(t), `제거한 섹션/문구 잔존: ${t}`);
assert(!s.includes('HotDeals') && !s.includes('QuickGameMatcher'), '위젯 모음 제거');
assert(s.includes('used.add'), '기사 반복 방지');
const layout = readFileSync('src/layouts/BaseLayout.astro','utf8');
assert(!layout.includes('/rumors/'), '글로벌 메뉴에 유출 검증 카테고리가 남아 있다');
assert(layout.includes('핵심 메뉴') && layout.includes('touchend'), '모바일 핵심 메뉴/스와이프가 없다');
for (const [label, href] of [['메타스펙 스코어', '/score/'], ['게임 일정', '/calendar/']]) {
  assert(layout.split(label).length - 1 >= 4, `글로벌 메뉴에 ${label} 누락`);
  assert(layout.split(href).length - 1 >= 5, `글로벌 메뉴/스와이프에 ${href} 누락`);
}
const lead = readFileSync('src/components/editorial/LeadStory.astro','utf8');
assert(lead.includes('max-w-full') && lead.includes('text-balance') && !lead.includes('overflow-wrap:anywhere'), '대표 기사 제목 한 글자 줄바꿈');
assert(!s.includes('심층 분석') && !s.includes('Deep Dive'), '홈 심층 분석 섹션 잔존');
console.log('section5 homepage ok');
