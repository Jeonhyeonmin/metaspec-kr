import assert from 'node:assert'; import { readFileSync } from 'node:fs';
const s = readFileSync('src/pages/index.astro','utf8');
for (const t of ['Latest','home-gallery']) assert(s.includes(t), t);
for (const t of ['Data Signal','Rumor Check','Industry Watch','리뷰와 구매 판단','스팀 긍정률 높은 기사','데이터와 사례로 현상을 해석하는','home-community','커뮤니티 최신 글']) assert(!s.includes(t), `제거한 섹션/문구 잔존: ${t}`);
assert(!s.includes('HotDeals') && !s.includes('QuickGameMatcher'), '위젯 모음 제거');
assert(s.includes('used.add'), '기사 반복 방지');
const layout = readFileSync('src/layouts/BaseLayout.astro','utf8');
assert(!layout.includes('/rumors/'), '글로벌 메뉴에 유출 검증 카테고리가 남아 있다');
assert(layout.includes('핵심 메뉴') && layout.includes('touchend'), '모바일 핵심 메뉴/스와이프가 없다');
const navItemsBlock = layout.slice(layout.indexOf('const navItems'), layout.indexOf('const pathname'));
const coreMenuBlock = layout.slice(layout.indexOf('aria-label="핵심 메뉴"'), layout.indexOf('id="menu-overlay"'));
const drawerBlock = layout.slice(layout.indexOf('id="menu-drawer"'), layout.indexOf('</header>'));
for (const [label, href] of [['메타스펙 스코어', '/score/'], ['게임 일정', '/calendar/']]) {
  assert(!navItemsBlock.includes(label) && !navItemsBlock.includes(href), `상단 메뉴에 ${label} 잔존`);
  assert(!coreMenuBlock.includes(label) && !coreMenuBlock.includes(href), `모바일 핵심 메뉴에 ${label} 잔존`);
  assert(drawerBlock.includes(label) && drawerBlock.includes(`href="${href}"`), `전체 메뉴에 ${label} 누락`);
}
assert(!layout.includes("'/community/', '/score/', '/calendar/'"), '스와이프 순서에 스코어/일정 잔존');
// 전체 메뉴는 구역명 반복 없이 부모 항목 + 화살표 아코디언으로 구성한다.
for (const parent of ['커뮤니티', '게임 정보', '참여']) {
  assert(drawerBlock.includes(`aria-label="${parent} 하위 메뉴 열기"`), `전체 메뉴 부모 누락: ${parent}`);
}
assert(drawerBlock.includes('data-menu-toggle') && drawerBlock.includes('aria-expanded="false"'), '아코디언 화살표 누락');
for (const [label, href] of [['자유 게시판', '/community/free/'], ['글쓰기', '/community/write/'], ['배지 도감', '/badges/'], ['게임 목록', '/games/']]) {
  assert(drawerBlock.includes(label) && drawerBlock.includes(`href="${href}"`), `전체 메뉴 하위 항목 누락: ${label}`);
}
assert(drawerBlock.includes('>내 계정</h2>'), '전체 메뉴 내 계정 구역 누락');
for (const [label, href] of [['사전예약', '/preregistration/'], ['이벤트', '/events/']]) {
  assert(drawerBlock.includes(label) && drawerBlock.includes(`href="${href}"`), `전체 메뉴에 ${label} 누락`);
}
const lead = readFileSync('src/components/editorial/LeadStory.astro','utf8');
assert(lead.includes('max-w-full') && lead.includes('text-balance') && !lead.includes('overflow-wrap:anywhere'), '대표 기사 제목 한 글자 줄바꿈');
assert(!s.includes('심층 분석') && !s.includes('Deep Dive'), '홈 심층 분석 섹션 잔존');
console.log('section5 homepage ok');
