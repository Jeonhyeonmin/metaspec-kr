import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const profile = await readFile(new URL('../functions/profile/[username].ts', import.meta.url), 'utf8');
const api = await readFile(new URL('../functions/api/portal/member-profile.ts', import.meta.url), 'utf8');
const detail = await readFile(new URL('../functions/community/posts/[id].ts', import.meta.url), 'utf8');
const layout = await readFile(new URL('../src/layouts/BaseLayout.astro', import.meta.url), 'utf8');
const authLib = await readFile(new URL('../functions/api/auth/_lib.ts', import.meta.url), 'utf8');
const shell = await readFile(new URL('../functions/_site-shell.ts', import.meta.url), 'utf8');
const settings = await readFile(new URL('../src/pages/settings.astro', import.meta.url), 'utf8');
const coverApi = await readFile(new URL('../functions/api/portal/profile-cover.ts', import.meta.url), 'utf8');
const mediaApi = await readFile(new URL('../functions/api/portal/_profile-media.ts', import.meta.url), 'utf8');
const portalLib = await readFile(new URL('../functions/api/portal/_lib.ts', import.meta.url), 'utf8');
const privacy = await readFile(new URL('../functions/api/portal/privacy.ts', import.meta.url), 'utf8');
const catalogHub = await readFile(new URL('../functions/games/[slug]/index.ts', import.meta.url), 'utf8');
const guestbookApi = await readFile(new URL('../functions/api/portal/guestbook.ts', import.meta.url), 'utf8');
const growthMigration = await readFile(new URL('../migrations/0018_profile_growth_guestbook.sql', import.meta.url), 'utf8');

// 소개 페이지: 커버·아바타·소개·링크·활동 통계·관심 게임·글/댓글 탭.
assert.match(profile, /id="profile-cover"/);
assert.match(profile, /id="profile-bio"/);
assert.match(profile, /id="profile-link"/);
assert.match(profile, /받은 추천/);
assert.match(profile, /관심 게임/);
assert.match(profile, /id="tab-posts"[\s\S]*id="tab-comments"/);
assert.match(profile, /member_public_profiles/);
assert.match(profile, /member_interest_games/);
// 개인정보는 공개 프로필에 넣지 않는다.
assert.doesNotMatch(profile, /select=[^`]*email/);
assert.match(profile, /select=id,nickname,status,created_at/);
assert.doesNotMatch(profile, /age_checks|consents/);

// 본인만 꾸미고, 설정은 프로필 안에서 따로 들어간다.
assert.match(profile, /viewerNickname = data\?\.user\?\.nickname/);
assert.match(profile, /id="profile-edit-open"[^>]*>프로필 꾸미기<\/button>/);
assert.match(profile, /href="\/settings\/">설정<\/a>/);
assert.match(profile, /\/api\/portal\/member-profile/);

// 저장 API: 본인 인증·같은 출처·https 링크만·커버 허용 목록.
assert.match(api, /requireSameOrigin\(request\)/);
assert.match(api, /requireMember\(env, request, \{ emailVerified: true \}\)/);
assert.match(api, /parsed\.protocol !== 'https:'/);
assert.match(api, /PROFILE_COVER_STYLES/);
assert.match(api, /cleanText\(body\.bio, 300\)/);

// 게시글·댓글 작성자 프로필과 닉네임이 소개 페이지로 간다. 탈퇴 회원은 제외.
assert.match(detail, /const profileHref = \(nickname: unknown, authorId: unknown\)/);
assert.match(detail, /profileHref\(post\.author_nickname, post\.author_id\)/);
assert.match(detail, /profileHref\(c\.author_nickname, c\.author_id\)/);
assert.match(detail, /author-link/);

// 헤더 프로필 아이콘은 설정이 아니라 내 소개 페이지로 간다.
assert.match(layout, /data-auth-profile[\s\S]*ownProfile/);
assert.match(layout, /'\/profile\/' \+ data\.user\.nickname \+ '\/'/);

// 탈퇴하면 공개 소개도 지운다.
assert.match(authLib, /DELETE FROM member_public_profiles WHERE user_id = \?/);

// 닉네임·가입일은 아바타 옆이 아니라 아래에 둔다. 아바타만 배너에 겹친다.
assert.match(profile, /\.profile-head\{[^}]*flex-direction:column[^}]*align-items:flex-start/);
assert.match(profile, /\.avatar\{[^}]*width:80px[^}]*margin-top:-40px/);
assert.doesNotMatch(profile, /\.profile-head\{[^}]*align-items:flex-end/);
assert.match(profile, /\.profile-title\{[^}]*margin-top:12px/);
assert.doesNotMatch(profile, /\.profile-title\{[^}]*padding-top:/);

// 프로필 이미지와 배너는 프로필 페이지에서 자르고 바꾼다.
for (const id of ['avatar-choose', 'avatar-file', 'avatar-crop-frame', 'avatar-save', 'avatar-delete',
  'banner-choose', 'banner-file', 'banner-crop-frame', 'banner-save', 'banner-delete', 'banner-preview']) {
  assert.match(profile, new RegExp(`id="${id}"`), id);
}
assert.match(profile, /endpoint: '\/api\/portal\/profile-image'/);
assert.match(profile, /endpoint: '\/api\/portal\/profile-cover'/);
assert.match(profile, /outputWidth: 1500/);
assert.match(profile, /member_profile_covers/);
assert.match(profile, /id="profile-cover-image"/);
assert.doesNotMatch(profile, /설정에서 바꿀 수 있습니다/);

// 회원 설정에는 프로필 이미지 변경 기능이 없고 닉네임 변경과 프로필 진입만 남는다.
assert.doesNotMatch(settings, /set-profile-image|set-profile-crop|loadProfileImage|showProfileImage/);
assert.match(settings, /id="set-nickname-submit"/);
assert.match(settings, /id="set-my-profile"/);
assert.match(settings, /내 프로필 보기/); assert.doesNotMatch(settings, /바꿀 수 있습니다. 작성 글/);

// 배너 API도 본인 인증·같은 출처·속도 제한·형식과 크기 검사를 거친다.
assert.match(coverApi, /member_profile_covers/);
assert.match(mediaApi, /requireMember\(env, request, \{ emailVerified: true \}\)/);
assert.match(mediaApi, /requireSameOrigin\(request\)/);
assert.match(mediaApi, /consumeRateLimit/);
assert.match(mediaApi, /sniffImage\(bytes\)/);
assert.match(mediaApi, /stripMetadata\(bytes, sniffed\.type\)/);
assert.match(portalLib, /CREATE TABLE IF NOT EXISTS member_profile_covers/);
assert.match(authLib, /DELETE FROM member_profile_covers WHERE user_id = \?/);
assert.match(privacy, /profileCover: profileCover\[0\]/);
assert.doesNotMatch(privacy, /SELECT[^`]*r2_key[^`]*FROM member_profile_covers/);

// 프로필과 게시글 상세는 정적 페이지와 같은 상하단 메뉴를 쓴다.
for (const [name, source] of [['profile', profile], ['detail', detail]]) {
  assert.match(source, /siteHeader\('community'\)/, name);
  assert.match(source, /siteFooter\(\)/, name);
  assert.match(source, /SITE_SHELL_CSS/, name);
}
for (const label of ['커뮤니티', '게임 정보', '참여', '내 계정',
  '메타스펙 스코어', '게임 일정', '사전예약', '이벤트', '메뉴', '안내']) {
  assert.match(shell, new RegExp(label), label);
  assert.match(layout, new RegExp(label), `layout ${label}`);
}

// 댓글 수는 삭제한 댓글과 삭제·숨김된 글의 댓글을 빼고 센다. 목록과 같은 기준이다.
assert.match(portalLib, /COUNT\(\*\) FROM portal_comments c JOIN portal_posts p ON p\.id = c\.post_id\s+WHERE c\.author_id = \? AND c\.status = 'published' AND p\.status = 'published'\) AS comments/);

// 서버 화면 상하단은 홈페이지(BaseLayout)와 같은 수치와 구성을 쓴다.
assert.match(shell, /\.site-header\{[^}]*box-shadow:inset 0 3px 0 #ff5500/);
assert.match(shell, /\.shell-inner\{width:100%;max-width:1240px/);
assert.match(shell, /@media\(min-width:768px\)\{\.shell-inner\{padding-left:24px;padding-right:24px\}/);
assert.match(shell, /\.shell-inner\{padding-left:32px;padding-right:32px\}/);
// shell-inner에 padding 단축을 쓰면 PC 미디어 쿼리가 footer-inner 상하 여백을 0으로 덮는다.
assert.doesNotMatch(shell, /\.shell-inner\{[^}]*[;{]padding:/);
assert.match(shell, /\.site-footer \.footer-inner\{padding-top:40px;padding-bottom:40px\}/);
// 프로필 본문 h2 규칙이 푸터 메뉴 제목까지 건드리면 안 된다.
assert.match(profile, /main h2\{display:flex;align-items:center;gap:7px;font-size:15px/);
assert.match(profile, /main h2::before\{content:"";flex:none;width:7px;height:7px;background:#ff5500\}/);
assert.doesNotMatch(profile, /(^|\n)\s*h2\{font-size:/);
// 카드 상자 반복을 걷어낸다: 통계·레벨·3문 3답·뱃지 타일에 흰/검은 카드 배경이 없다.
assert.match(profile, /class="level-text"/);
assert.doesNotMatch(profile, /level-chip/);
assert.doesNotMatch(profile, /\.level-card\{background:#16191e/);
assert.doesNotMatch(profile, /\.qa-card\{background:#fff/);
assert.doesNotMatch(profile, /\.badge\{[^}]*background:#23262d/);
assert.doesNotMatch(profile, /\.stats\{[^}]*background:#fff/);
assert.match(profile, /\.interest-card\{display:flex;align-items:center/);
assert.match(shell, /\.footer-col h2\{[^}]*font-size:12px[^}]*color:#8a94a3/);
assert.match(shell, /\.footer-col a\{display:flex;min-height:36px/);
// 본문이 짧아도 푸터 아래 빈 공간이 남지 않게 하단에 붙이고, PC 하단 메뉴 열 너비를 고정한다.
assert.match(shell, /body\{display:flex;flex-direction:column;min-height:100dvh\}/);
assert.match(shell, /main\{flex:1 0 auto;width:100%\}/);
assert.match(shell, /\.footer-nav\{flex:0 1 560px\}/);
assert.match(shell, /export function siteShellHead/);
assert.match(shell, /pretendardvariable-dynamic-subset/);
assert.match(shell, /id="search-results"/);
assert.match(shell, /본문으로 건너뛰기/);
for (const [name, source] of [['profile', profile], ['detail', detail], ['catalogHub', catalogHub]]) {
  assert.match(source, /siteShellHead\(\)/, name);
  assert.match(source, /id="main-content"/, name);
  assert.match(source, /siteFooter\(\)/, name);
}
// 프로필 본문은 헤더·푸터와 같은 1240px 컨테이너를 쓰고, PC에서 배너·아바타가 함께 커진다.
assert.match(profile, /main\{width:100%;max-width:1240px;margin:0 auto;padding:0 16px 64px\}/);
assert.match(shell, /\.site-footer\{margin-top:auto;/);
assert.match(profile, /@media\(min-width:1024px\)\{\s+main\{padding:0 32px 64px\}\s+\.cover\{height:200px;margin:0 -32px\}\s+\.avatar\{width:112px;height:112px;margin-top:-54px/);
assert.doesNotMatch(profile, /main\{max-width:760px/);
// 공개 문의 이메일은 Cloudflare 난독화에서 제외하고, 해제 스크립트도 막지 않는다.
// 제외하지 않으면 푸터에 [email protected]로 남는다.
assert.match(shell, /<!--email_off--><a href="mailto:contact@metaspecdaily\.com">contact@metaspecdaily\.com<\/a><!--\/email_off-->/);
assert.match(layout, /<!--email_off-->/);
assert.match(profile, /script-src 'self' 'unsafe-inline'/);
assert.match(catalogHub, /siteHeader\(\)/);
assert.doesNotMatch(catalogHub, /<header><a href="\/"[^>]*>METASPEC<\/a><\/header>/);


// 레벨·XP: 서버 집계에서만 계산하고 이벤트 고유 키로 중복 지급을 막는다.
assert.match(portalLib, /export const XP_RULES = \{\s+signup: 50, post: 30, comment: 10, like: 15, interest: 10, interestCap: 5, qa: 30,/);
assert.match(portalLib, /export function levelForXp/);
assert.match(portalLib, /CREATE TABLE IF NOT EXISTS member_xp_events/);
assert.match(portalLib, /INSERT OR IGNORE INTO member_xp_events/);
assert.match(portalLib, /DELETE FROM member_xp_events WHERE user_id = \? AND kind = 'post'/);
assert.match(profile, /syncMemberGrowth\(env, userId, growthStats\)/);
assert.match(profile, /class="level-card"/);
assert.match(profile, /role="progressbar"/);
assert.match(growthMigration, /CREATE TABLE IF NOT EXISTS member_xp_events/);
assert.match(growthMigration, /CREATE TABLE IF NOT EXISTS member_guestbook/);

// 배지 300종: 획득만 전시, 도감 분리, 브랜드 스타일 이미지, 카탈로그 DB, 배지 XP. 조건은 어렵게 조정됐다.
const badgeCatalog = await readFile(new URL('../src/lib/badge-catalog.ts', import.meta.url), 'utf8');
const badgeCodex = await readFile(new URL('../src/pages/badges.astro', import.meta.url), 'utf8');
const badgeApi = await readFile(new URL('../functions/api/portal/badges.ts', import.meta.url), 'utf8');
for (const name of ['오픈 멤버', '첫 글 작성', '첫 댓글', '인기 시작', '취향 공개', '자기소개 마스터', '소통왕', '베테랑 리뷰어', '첫 인사', '취향 탐험가', '서른 편의 기록', '대화의 중심', '뜨거운 반응', '만능 플레이어', '등불 지킴이', '인기의 왕관']) {
  assert.match(badgeCatalog, new RegExp(name), name);
}
assert.match(portalLib, /CREATE TABLE IF NOT EXISTS member_badges/);
assert.match(portalLib, /CREATE TABLE IF NOT EXISTS badge_catalog/);
assert.match(portalLib, /INSERT INTO badge_catalog/);
assert.match(portalLib, /collectGrowthStats/);
assert.match(portalLib, /kind = 'badge'/);
assert.match(profile, /class="badge-rail" id="badge-rail"/);
assert.match(profile, /id="badge-dialog"/);
assert.match(profile, /\.badge-rail\{display:flex;[^}]*overflow-x:auto/);
assert.match(profile, /scroll-snap-type:x mandatory/);
assert.match(profile, /earnedBadges = badges\.filter\(\(badge\) => badge\.earned\)/);
assert.match(profile, /배지 도감/);
assert.match(profile, /아직 획득한 배지가 없습니다/);
assert.doesNotMatch(profile, /badge-grid/);
// 배지 이미지는 메타스펙 브랜드 스타일 타일 파일이며, 옛 SVG 주소는 넘긴다.
const badgeImages = await readFile(new URL('../functions/badges/[key].ts', import.meta.url), 'utf8');
assert.match(badgeImages, /badgeImagePath/);
assert.match(badgeImages, /Response\.redirect/);
assert.doesNotMatch(badgeCatalog, /badgeEmblemSvg|ICON_PATHS/);
assert.match(badgeCatalog, /\/badges-art\/\$\{badgeArtwork\(def\)\}\.webp/);
assert.match(badgeCodex, /badgeImagePath\(badge\)/);
assert.match(profile, /class="badge-art" data-rarity=/);
assert.match(badgeCatalog, /BADGE_CATALOG/);
assert.match(badgeCatalog, /evaluateBadges/);
const badgeMigration = await readFile(new URL('../migrations/0020_badge_codex.sql', import.meta.url), 'utf8');
assert.match(badgeMigration, /ALTER TABLE badge_catalog ADD COLUMN category/);
assert.match(badgeCodex, /배지 도감/);
assert.match(badgeCodex, /data-status-filter="earned"/);
assert.match(badgeCodex, /\/api\/portal\/badges\?member=/);
// 도감 자물쇠는 카드 경계 밖으로 밀리지 않게 엠블럼 안쪽에 둔다.
assert.match(badgeCodex, /\.badge-lock \{ position: absolute; top: 6px; right: 6px;/);
assert.match(badgeCodex, /\.badge-emblem-wrap \{ position: relative;[^}]*overflow: hidden;/);
assert.match(badgeApi, /syncMemberGrowth/);
// 획득 조건 난이도: 최소 임계값과 등급 구간이 있어야 한다.
assert.match(badgeCatalog, /MIN_THRESHOLD/);
assert.match(badgeCatalog, /posts: 5, comments: 10/);
assert.match(badgeCatalog, /stage >= 10.*신화/s);
assert.match(profile, /배지 전시대/);
assert.doesNotMatch(profile, /활동 뱃지/);
assert.match(profile, /\.badge \.badge-progress\{[^}]*white-space:pre-line/);
// 전시대는 큼직한 세로 직사각형 카드로 유지한다(모바일 카드 118px·메달 96px, 넓은 화면 132px·108px).
assert.match(profile, /\.badge\{[^}]*flex:0 0 118px/);
assert.match(profile, /\.badge\{[^}]*background:#1d2026/);
assert.match(profile, /\.badge-art\{display:block;width:96px;height:96px/);
assert.match(profile, /\.badge\{flex-basis:132px\}/);
assert.match(profile, /\.badge-art\{width:108px;height:108px\}/);
assert.match(profile, /#badge-dialog-progress\{white-space:pre-line\}/);
// 도감 첫 로딩에는 전부 미획득으로 확정해 그리지 않고 불러오는 중 상태를 보여준다.
assert.match(badgeCodex, /id="badge-codex" class="is-pending/);
assert.match(badgeCodex, /data-badge-state>획득 상태 불러오는 중…/);
assert.doesNotMatch(badgeCodex, /data-badge-state>미획득</);
assert.match(badgeCodex, /data-status-filter="earned" class="badge-filter" disabled/);
assert.match(badgeCodex, /finishLoading\(true\)/);
// 프로필 전시대 카드 표면에도 획득 날짜를 작게 표시한다.
assert.match(profile, /class="badge-date">\$\{esc\(earnedDate\)\} 획득/);
assert.match(profile, /\.badge \.badge-date\{font-size:10\.5px/);
// 체크 표시는 제거하고, 도감 링크는 작은 회색으로 낮추며 전체 메뉴 하위에 둔다.
assert.doesNotMatch(profile, /badge-mark/);
assert.match(profile, /\.badge-codex-link\{font-size:12px;font-weight:700;color:#8a94a3/);
const baseLayout = await readFile(new URL('../src/layouts/BaseLayout.astro', import.meta.url), 'utf8');
const siteShell = await readFile(new URL('../functions/_site-shell.ts', import.meta.url), 'utf8');
assert.match(baseLayout, /href="\/badges\/">배지 도감/);
assert.match(siteShell, /href="\/badges\/">배지 도감/);
// 일러스트에 보석·단계 점 같은 장식을 얹지 않는다.
assert.doesNotMatch(badgeCatalog, /pipDots|frame\.gem/);
assert.match(badgeCatalog, /stage: i \+ 1/);

// 게이머 3문 3답: 꾸미기에서 입력하고 카드로 보여준다.
for (const q of ['요즘 빠져있는 게임', '가장 기다리는 출시작', '선호 플랫폼 / 플레이 성향']) {
  assert.match(profile, new RegExp(q), q);
}
assert.match(api, /qa_current_game/);
assert.match(api, /120자까지/);
assert.match(profile, /id="qa-write"/);
assert.match(portalLib, /qa_current_game TEXT NOT NULL DEFAULT ''/);

// 방명록: 인증·같은 출처·길이·쿨다운·삭제 권한·알림·텍스트 렌더링.
assert.match(guestbookApi, /requireMember\(env, request, \{ emailVerified: true \}\)/);
assert.match(guestbookApi, /requireSameOrigin\(request\)/);
assert.match(guestbookApi, /200자까지/);
assert.match(guestbookApi, /COOLDOWN_SECONDS = 30/);
assert.match(guestbookApi, /작성자나 프로필 주인만 지울 수 있습니다/);
assert.match(guestbookApi, /notifyMember\(env/);
assert.match(guestbookApi, /자기 프로필에는 방명록을 남길 수 없습니다/);
assert.match(profile, /id="tab-guestbook"/);
assert.match(profile, /id="guestbook-form"/);
assert.match(profile, /body\.textContent = entry\.body/);
assert.doesNotMatch(profile, /guestbookList\.innerHTML/);
assert.match(authLib, /DELETE FROM member_guestbook WHERE owner_id = \?/);
assert.match(authLib, /DELETE FROM member_xp_events WHERE user_id = \?/);

// 레이아웃: 데스크톱 2단, 배너 잔여 오버레이 제거.
assert.match(profile, /\.profile-layout\{display:grid;grid-template-columns:360px minmax\(0,1fr\)/);
assert.doesNotMatch(profile, /\.cover::after/);

// 숫자 요약은 한 줄, 관심 게임은 공식 썸네일 카드, 일정은 있을 때만 보인다.
assert.match(profile, /\.stats\{display:flex;align-items:baseline/);
assert.match(profile, /\.stat dd\{order:-1;/);
assert.match(profile, /class="interest-arrow"/);
assert.doesNotMatch(profile, /다음 레벨까지 \$\{xpNeeded\} XP ·/);
assert.doesNotMatch(profile, /\.stats\{display:grid/);
assert.match(profile, /class="interest-grid"/);
assert.match(profile, /LEFT JOIN games g ON g\.slug = i\.game_slug/);
assert.match(profile, /LEFT JOIN metaspec_score_games s ON s\.slug = i\.game_slug/);
assert.match(profile, /메타스펙 스코어 \$\{esc\(game\.score\)\}/);
assert.match(profile, /officialGameImage\(slug, item\.thumbnail\)/);
assert.match(profile, /shared\.akamai\.steamstatic\.com/);
// D1 games가 비어 있어도 카드 사진이 비지 않게 검색 색인 공식 썸네일을 폴백으로 쓴다.
assert.match(profile, /needsIndexFallback/);
assert.match(profile, /new URL\('\/search-index\.json', context\.request\.url\)/);
assert.match(profile, /officialGameImage\(slug, fallback\?\.thumb\)/);
assert.match(profile, /indexBySlug\.get\(slug\)/);
assert.doesNotMatch(profile, /class="chips"/);
assert.match(profile, /upcomingSchedule\(/);
assert.match(profile, /\$\{upcomingItems \? `<h2>다가오는 일정<\/h2>/);

console.log('member profile tests passed');
